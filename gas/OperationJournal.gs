function operationPayloadHash_(request) {
  return sha256Hex_(canonicalJson_({ action: request.action, payload: request.payload || {} }));
}

/*
 * Shared write wrapper for the upcoming transaction modules.
 * The lock intentionally spans the short critical read/validate/write/commit section.
 * Do not call network services or perform large report calculations inside writer().
 */
function operationAssertSessionCurrent_(request, user) {
  const sessionId = String(request && request._authSessionId || "");
  const userId = String(request && request._authUserId || "");
  // Direct unit tests and manual internal calls may omit API auth metadata.
  if (!sessionId || !userId) return;

  const session = dbFindFreshOne_("UserSessions", function (row) {
    return String(row.session_id) === sessionId && String(row.user_id) === userId;
  });
  if (!session || session.revoked_at) {
    throw appError_("UNAUTHENTICATED", "Sesi sudah dicabut. Login kembali sebelum menyimpan perubahan.");
  }
  const expiry = new Date(session.expires_at);
  if (isNaN(expiry.getTime()) || expiry.getTime() <= serverNow_().getTime()) {
    throw appError_("SESSION_EXPIRED", "Sesi sudah berakhir. Login kembali sebelum menyimpan perubahan.");
  }

  const latestUser = dbFindFreshOne_("Users", function (row) {
    return String(row.user_id) === userId;
  });
  if (!latestUser || !isTrue_(latestUser.is_active) ||
      (typeof authEmployeeIsActive_ === "function" && !authEmployeeIsActive_(latestUser, true))) {
    throw appError_("ACCOUNT_DISABLED", "Akun ini sudah tidak aktif.");
  }
  if (String(latestUser.role) !== String(user.role) ||
      String(latestUser.employee_id || "") !== String(user.employee_id || "")) {
    throw appError_("SESSION_CONTEXT_CHANGED", "Hak akses akun berubah. Login kembali sebelum melanjutkan.");
  }
}

function runIdempotentWrite_(request, user, writer) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(APP_CONFIG.LOCK_WAIT_MS)) throw appError_("LOCK_TIMEOUT", "Server sedang memproses transaksi lain. Silakan ulangi dengan request yang sama.", true);
  let journalRecord = null;
  try {
    operationAssertSessionCurrent_(request, user);
    const requestId = String(request.requestId);
    const payloadHash = operationPayloadHash_(request);
    journalRecord = dbFindOne_("RequestIdempotency", function (row) { return String(row.request_id) === requestId; });
    if (journalRecord) {
      if (String(journalRecord.user_id) !== String(user.user_id) || String(journalRecord.action) !== String(request.action) || String(journalRecord.payload_hash) !== payloadHash) {
        throw appError_("IDEMPOTENCY_CONFLICT", "ID request sudah pernah digunakan untuk data yang berbeda.");
      }
      if (journalRecord.status === "COMMITTED") {
        try { return JSON.parse(journalRecord.result_json || "{}"); }
        catch (error) { throw appError_("JOURNAL_RESULT_CORRUPT", "Hasil transaksi tersimpan tidak dapat dibaca. Periksa journal sebelum melanjutkan."); }
      }
      if (journalRecord.status === "PREPARED") throw appError_("REQUEST_IN_PROGRESS", "Transaksi masih diproses. Periksa kembali sebelum mengirim ulang.", true);
      if (journalRecord.status === "FAILED_VALIDATION") throw appError_("REQUEST_REJECTED", "Permintaan sebelumnya ditolak sebelum data ditulis. Perbaiki formulir dan kirim sebagai transaksi baru.");
      throw appError_("RECOVERY_REQUIRED", "Transaksi sebelumnya memerlukan pemeriksaan Admin.");
    }

    dbAppendObjects_("RequestIdempotency", [{
      request_id: requestId, user_id: user.user_id, action: request.action,
      payload_hash: payloadHash, status: "PREPARED", result_json: "",
      created_at: serverTimeIso_(), completed_at: ""
    }]);

    const tracker = { requestId: requestId, writeStarted: false };
    CURRENT_OPERATION_WRITE_TRACKER_ = tracker;
    try {
      const result = writer(requestId) || {};
      const committed = dbUpdateByKey_("RequestIdempotency", "request_id", requestId, {
        status: "COMMITTED", result_json: JSON.stringify(result), completed_at: serverTimeIso_()
      });
      if (!committed) throw appError_("JOURNAL_COMMIT_FAILED", "Penanda transaksi selesai gagal disimpan. Status transaksi perlu diperiksa Admin.", true);
      return result;
    } catch (error) {
      const uncertain = tracker.writeStarted || (error && error.appCode === "JOURNAL_COMMIT_FAILED");
      const status = uncertain ? "FAILED_RECOVERY" : "FAILED_VALIDATION";
      try {
        dbUpdateByKey_("RequestIdempotency", "request_id", requestId, {
          status: status, completed_at: serverTimeIso_()
        });
      } catch (journalError) {
        console.error("Transaction journal status update failed", journalError);
      }
      if (uncertain) {
        throw appError_(
          "RECOVERY_REQUIRED",
          "Sebagian perubahan mungkin sudah terjadi. Periksa status transaksi dan minta Admin memeriksa data sebelum mencoba lagi.",
          true
        );
      }
      throw error;
    } finally {
      CURRENT_OPERATION_WRITE_TRACKER_ = null;
    }
  } finally {
    lock.releaseLock();
  }
}

function operationIsCommitted_(requestId) {
  const row = dbFindOne_("RequestIdempotency", function (item) { return String(item.request_id) === String(requestId); });
  return Boolean(row && row.status === "COMMITTED");
}
