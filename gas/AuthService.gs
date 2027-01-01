function normalizeLogin_(value) { return String(value || "").trim().toLowerCase(); }

function isTrue_(value) { return value === true || String(value).toUpperCase() === "TRUE" || String(value) === "1"; }

function userSafe_(user) {
  return {
    userId: String(user.user_id),
    loginIdentifier: String(user.login_identifier),
    displayName: String(user.display_name),
    role: String(user.role),
    employeeId: user.employee_id ? String(user.employee_id) : null
  };
}

function authEmployeeIsActive_(user, forceFresh) {
  if (String(user.role) !== "EMPLOYEE") return true;
  if (!user.employee_id) return false;
  const find = forceFresh && typeof dbFindFreshOne_ === "function" ? dbFindFreshOne_ : dbFindOne_;
  return Boolean(find("Employees", function (row) {
    return String(row.employee_id) === String(user.employee_id) &&
      String(row.employment_status) === "ACTIVE";
  }));
}

function loginThrottleKey_(loginIdentifier) { return "login:" + sha256Hex_(normalizeLogin_(loginIdentifier)); }

function authReserveLoginAttempt_(cache, throttleKey) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(APP_CONFIG.LOCK_WAIT_MS)) {
    throw appError_("LOCK_TIMEOUT", "Server sedang sibuk. Coba login kembali.", true);
  }
  try {
    const attempts = Number(cache.get(throttleKey) || 0);
    if (attempts >= APP_CONFIG.LOGIN_MAX_ATTEMPTS) {
      throw appError_("RATE_LIMITED", "Terlalu banyak percobaan login. Coba kembali setelah 15 menit.", true);
    }
    const reserved = attempts + 1;
    cache.put(throttleKey, String(reserved), APP_CONFIG.LOGIN_LOCK_SECONDS);
    return reserved;
  } finally {
    lock.releaseLock();
  }
}

function authLogin_(payload, requestId) {
  const login = normalizeLogin_(payload.loginIdentifier);
  const password = payload.password;
  if (!login || typeof password !== "string" || !password) {
    throw appError_("VALIDATION_ERROR", "Isi email/username dan password.", false, { loginIdentifier: "Wajib diisi." });
  }
  if (login.length > 254 || password.length > 256) {
    throw appError_("VALIDATION_ERROR", "Email/username atau password melewati batas panjang yang diizinkan.");
  }

  const cache = CacheService.getScriptCache();
  const throttleKey = loginThrottleKey_(login);
  authReserveLoginAttempt_(cache, throttleKey);

  const user = dbFindOne_("Users", function (row) { return normalizeLogin_(row.login_identifier) === login; });
  const valid = user && isTrue_(user.is_active) && user.auth_provider === "PASSWORD" &&
    authEmployeeIsActive_(user, false) &&
    verifyPassword_(password, user.password_salt, user.password_hash);
  if (!valid) throw appError_("UNAUTHENTICATED", "Email/username atau password tidak cocok.");

  const token = opaqueSessionToken_();
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(APP_CONFIG.LOCK_WAIT_MS)) {
    throw appError_("LOCK_TIMEOUT", "Server sedang menyimpan sesi login. Silakan coba kembali.", true);
  }
  let sessionData = null;
  let bootstrapUser = null;
  try {
    // A password change or account disable may have completed while PBKDF2 was running.
    const latestUser = dbFindFreshOne_("Users", function (row) {
      return normalizeLogin_(row.login_identifier) === login;
    });
    if (!latestUser || !isTrue_(latestUser.is_active) || latestUser.auth_provider !== "PASSWORD" ||
        !authEmployeeIsActive_(latestUser, true) ||
        !constantTimeEqual_(String(latestUser.password_hash || ""), String(user.password_hash || "")) ||
        !constantTimeEqual_(String(latestUser.password_salt || ""), String(user.password_salt || ""))) {
      throw appError_("UNAUTHENTICATED", "Email/username atau password tidak cocok.");
    }

    const createdAt = serverTimeIso_();
    const expiresAt = new Date(serverNow_().getTime() + sessionTtlDays_() * 86400000);
    const expiresIso = Utilities.formatDate(expiresAt, APP_CONFIG.TIMEZONE, "yyyy-MM-dd'T'HH:mm:ssXXX");
    // Appending sessions under ScriptLock prevents two concurrent logins from choosing the same row.
    dbAppendObjects_("UserSessions", [{
      session_id: dbNewId_(), user_id: latestUser.user_id, token_hash: sha256Hex_(token),
      created_at: createdAt, expires_at: expiresIso, last_seen_at: createdAt,
      revoked_at: "", device_label: String(payload.deviceLabel || "Web/PWA").slice(0, 80)
    }]);

    try { dbUpdateByKey_("Users", "user_id", latestUser.user_id, { last_login_at: createdAt }); }
    catch (lastLoginError) { console.error("Last-login timestamp update failed", lastLoginError); }
    try { cache.remove(throttleKey); }
    catch (cacheError) { console.error("Login throttle reset failed", cacheError); }
    try { auditLog_(latestUser.user_id, "auth.login", "User", latestUser.user_id, null, { loginIdentifier: latestUser.login_identifier }, requestId); }
    catch (auditError) { console.error("Login audit write failed", auditError); }

    sessionData = { sessionToken: token, expiresAt: expiresIso, user: userSafe_(latestUser) };
    bootstrapUser = latestUser;
  } finally {
    lock.releaseLock();
  }

  // Resolve outlet access after releasing the global script lock so login bootstrap
  // does not hold up unrelated users while reading operational reference data.
  sessionData.outlets = authListOutlets_({ user: bootstrapUser });
  sessionData.appVersion = APP_CONFIG.APP_VERSION;
  sessionData.protocolVersion = APP_CONFIG.PROTOCOL_VERSION;
  return sessionData;
}

function authRevokeExpiredSessionBestEffort_(sessionId) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(0)) return false;
  try {
    const fresh = dbFindFreshOne_("UserSessions", function (row) {
      return String(row.session_id) === String(sessionId);
    });
    if (!fresh || fresh.revoked_at) return false;
    const expiry = new Date(fresh.expires_at);
    if (!isNaN(expiry.getTime()) && expiry.getTime() <= serverNow_().getTime()) {
      return dbUpdateByKey_("UserSessions", "session_id", sessionId, { revoked_at: serverTimeIso_() });
    }
    return false;
  } catch (error) {
    console.error("Expired-session cleanup failed", error);
    return false;
  } finally {
    lock.releaseLock();
  }
}

function activeSession_(token) {
  if (typeof token !== "string" || token.length < 40 || token.length > 160) throw appError_("UNAUTHENTICATED", "Silakan login kembali.");
  const tokenHash = sha256Hex_(token);
  const session = dbFindOne_("UserSessions", function (row) {
    return row.token_hash === tokenHash && !row.revoked_at;
  });
  if (!session) throw appError_("UNAUTHENTICATED", "Sesi tidak valid. Silakan login kembali.");
  const expiry = new Date(session.expires_at);
  if (isNaN(expiry.getTime()) || expiry.getTime() <= serverNow_().getTime()) {
    authRevokeExpiredSessionBestEffort_(session.session_id);
    throw appError_("SESSION_EXPIRED", "Sesi sudah berakhir. Silakan login kembali.");
  }
  const user = dbFindOne_("Users", function (row) { return String(row.user_id) === String(session.user_id); });
  if (!user) throw appError_("UNAUTHENTICATED", "Akun tidak ditemukan.");
  if (!isTrue_(user.is_active) || !authEmployeeIsActive_(user, false)) {
    throw appError_("ACCOUNT_DISABLED", "Akun ini sudah dinonaktifkan. Hubungi Admin.");
  }
  return { session: session, user: user };
}

function authMe_(context) {
  // Activity timestamps are best-effort and never delay session restoration.
  const lock = LockService.getScriptLock();
  if (lock.tryLock(0)) {
    try {
      authAssertSessionActive_(context);
      const session = dbFindFreshOne_("UserSessions", function (row) {
        return String(row.session_id) === String(context.session.session_id);
      });
      if (session) dbUpdateByKey_("UserSessions", "session_id", session.session_id, { last_seen_at: serverTimeIso_() });
    } catch (error) {
      console.error("Session activity timestamp update failed", error);
    } finally {
      lock.releaseLock();
    }
  }
  return { user: userSafe_(context.user) };
}

function authLogout_(context, requestId) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(APP_CONFIG.LOCK_WAIT_MS)) {
    throw appError_("LOCK_TIMEOUT", "Server sedang memproses sesi. Coba keluar kembali.", true);
  }
  try {
    const session = dbFindFreshOne_("UserSessions", function (row) {
      return String(row.session_id) === String(context.session.session_id);
    });
    if (session && !session.revoked_at) {
      const revoked = dbUpdateByKey_("UserSessions", "session_id", session.session_id, { revoked_at: serverTimeIso_() });
      if (!revoked) throw appError_("SESSION_REVOKE_FAILED", "Sesi belum berhasil dicabut. Ulangi proses keluar.");
      try { auditLog_(context.user.user_id, "auth.logout", "User", context.user.user_id, null, null, requestId); }
      catch (auditError) { console.error("Logout audit write failed", auditError); }
    }
    return { loggedOut: true };
  } finally {
    lock.releaseLock();
  }
}

function authAssertSessionActive_(context) {
  const session = dbFindFreshOne_("UserSessions", function (row) {
    return String(row.session_id) === String(context.session.session_id) &&
      String(row.user_id) === String(context.user.user_id);
  });
  if (!session || session.revoked_at) {
    throw appError_("UNAUTHENTICATED", "Sesi sudah dicabut. Login kembali sebelum melanjutkan.");
  }
  const expiresAt = new Date(session.expires_at);
  if (isNaN(expiresAt.getTime()) || expiresAt.getTime() <= serverNow_().getTime()) {
    throw appError_("SESSION_EXPIRED", "Sesi sudah berakhir. Login kembali sebelum melanjutkan.");
  }
  return session;
}

function authChangePassword_(context, payload, requestId) {
  const currentPassword = typeof payload.currentPassword === "string" ? payload.currentPassword : "";
  const newPassword = payload.newPassword;
  const originalHash = String(context.user.password_hash || "");
  const originalSalt = String(context.user.password_salt || "");
  if (currentPassword.length > 256 || !verifyPassword_(currentPassword, originalSalt, originalHash)) {
    throw appError_("UNAUTHENTICATED", "Password saat ini tidak sesuai.");
  }
  if (typeof newPassword !== "string") {
    throw appError_("VALIDATION_ERROR", "Password baru harus berupa teks.");
  }
  const updated = createPasswordHash_(newPassword);
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(APP_CONFIG.LOCK_WAIT_MS)) throw appError_("LOCK_TIMEOUT", "Server sedang memproses perubahan akun. Silakan ulangi.", true);
  try {
    authAssertSessionActive_(context);
    const latestUser = dbFindFreshOne_("Users", function (row) {
      return String(row.user_id) === String(context.user.user_id);
    });
    if (!latestUser || !isTrue_(latestUser.is_active) || !authEmployeeIsActive_(latestUser, true)) throw appError_("ACCOUNT_DISABLED", "Akun ini sudah dinonaktifkan.");
    if (!constantTimeEqual_(String(latestUser.password_hash || ""), originalHash) ||
        !constantTimeEqual_(String(latestUser.password_salt || ""), originalSalt)) {
      throw appError_("PASSWORD_CHANGED", "Password akun sudah berubah pada sesi lain. Login kembali sebelum mencoba lagi.");
    }

    const now = serverTimeIso_();
    // Revoke sessions first. If a later write fails, the account remains protected.
    dbReadFreshObjects_("UserSessions").filter(function (row) {
      return String(row.user_id) === String(context.user.user_id) && !row.revoked_at;
    }).forEach(function (row) {
      const revoked = dbUpdateByKey_("UserSessions", "session_id", row.session_id, { revoked_at: now });
      if (!revoked) throw appError_("SESSION_REVOKE_FAILED", "Tidak semua sesi berhasil dicabut. Password belum diubah; ulangi proses.");
    });
    const passwordSaved = dbUpdateByKey_("Users", "user_id", context.user.user_id, {
      password_salt: updated.salt, password_hash: updated.hash
    });
    if (!passwordSaved) throw appError_("PASSWORD_UPDATE_FAILED", "Password belum berhasil disimpan. Silakan ulangi.");
    try {
      auditLog_(context.user.user_id, "auth.changePassword", "User", context.user.user_id, null, { passwordChanged: true }, requestId);
    } catch (auditError) {
      console.error("Password-change audit write failed", auditError);
    }
    return { passwordChanged: true, mustLoginAgain: true };
  } finally {
    lock.releaseLock();
  }
}
function requireRole_(context, allowedRoles) {
  if (allowedRoles.indexOf(String(context.user.role)) < 0) throw appError_("FORBIDDEN", "Anda tidak memiliki izin untuk tindakan ini.");
}

function employeeAccessibleOutletIds_(user) {
  const allowed = Object.create(null);
  if (!user || String(user.role) === "ADMIN" || !user.employee_id) return allowed;

  // Read employment once and build the complete current access set once.
  // The caller can safely reuse this set when filtering many rows.
  const employee = dbFindOne_("Employees", function (row) {
    return String(row.employee_id) === String(user.employee_id) && String(row.employment_status) === "ACTIVE";
  });
  if (!employee) return allowed;

  const today = Utilities.formatDate(serverNow_(), APP_CONFIG.TIMEZONE, "yyyy-MM-dd");
  dbReadObjects_("EmployeeOutletAccess").forEach(function (row) {
    const from = dateOnly_(row.valid_from);
    const to = row.valid_to ? dateOnly_(row.valid_to) : "9999-12-31";
    if (String(row.employee_id) === String(user.employee_id) && isTrue_(row.is_active) && from <= today && today <= to) {
      allowed[String(row.outlet_id)] = true;
    }
  });
  return allowed;
}

function employeeCanAccessOutlet_(user, outletId) {
  if (String(user && user.role) === "ADMIN") return true;
  const allowed = employeeAccessibleOutletIds_(user);
  return allowed[String(outletId)] === true;
}

function dateOnly_(value) {
  if (value instanceof Date) return Utilities.formatDate(value, APP_CONFIG.TIMEZONE, "yyyy-MM-dd");
  return String(value || "").slice(0, 10);
}

function assertOutletAccess_(context, outletId) {
  if (!outletId) throw appError_("VALIDATION_ERROR", "Lapak wajib dipilih.", false, { outletId: "Wajib dipilih." });
  if (!employeeCanAccessOutlet_(context.user, outletId)) throw appError_("OUTLET_FORBIDDEN", "Anda tidak memiliki akses ke lapak tersebut.");
  const outlet = dbFindOne_("Outlets", function (row) { return String(row.outlet_id) === String(outletId) && isTrue_(row.is_active); });
  if (!outlet) throw appError_("NOT_FOUND", "Lapak tidak ditemukan atau tidak aktif.");
  return outlet;
}

function authListOutlets_(context) {
  const isAdmin = String(context.user.role) === "ADMIN";
  const allowedOutletIds = isAdmin ? null : employeeAccessibleOutletIds_(context.user);
  const outlets = dbReadObjects_("Outlets").filter(function (row) {
    return isTrue_(row.is_active) && (isAdmin || allowedOutletIds[String(row.outlet_id)] === true);
  });
  return outlets.map(function (row) {
    return { outletId: String(row.outlet_id), outletCode: String(row.outlet_code), outletName: String(row.outlet_name), address: row.address || "", timezone: row.timezone || APP_CONFIG.TIMEZONE };
  });
}

function appBootstrap_(context) {
  return { user: userSafe_(context.user), outlets: authListOutlets_(context), appVersion: APP_CONFIG.APP_VERSION, protocolVersion: APP_CONFIG.PROTOCOL_VERSION };
}

function auditLog_(actorUserId, action, entityType, entityId, beforeValue, afterValue, requestId) {
  dbAppendObjects_("AuditLog", [{
    audit_id: dbNewId_(), actor_user_id: actorUserId || "", action: action,
    entity_type: entityType, entity_id: entityId || "",
    before_json: beforeValue ? JSON.stringify(beforeValue) : "",
    after_json: afterValue ? JSON.stringify(afterValue) : "",
    request_id: requestId || "", created_at: serverTimeIso_()
  }]);
}
