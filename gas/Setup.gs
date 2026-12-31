/* Manual-only helpers. All helper names end with _ so google.script.run cannot call them. */
function setupDatabaseManually_() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) throw appError_("LOCK_TIMEOUT", "Setup database sedang berjalan. Ulangi setelah proses selesai.");
  let spreadsheet;
  try {
    let spreadsheetId = getProperty_("SPREADSHEET_ID", "");
    if (spreadsheetId) {
      try {
        spreadsheet = SpreadsheetApp.openById(spreadsheetId);
      } catch (error) {
        throw appError_("DATABASE_UNAVAILABLE", "Spreadsheet pada SPREADSHEET_ID tidak dapat dibuka. Periksa ID dan izin pemilik.");
      }
    } else {
      spreadsheet = SpreadsheetApp.create("Lapak Kue Pagi - Database");
      spreadsheetId = spreadsheet.getId();
      scriptProperties_().setProperty("SPREADSHEET_ID", spreadsheetId);
    }
  } finally {
    lock.releaseLock();
  }

  // Migration uses its own lock and always runs after the spreadsheet ID is stable.
  const result = dbMigrateSchemaManually_();
  Logger.log("Database siap: " + result.spreadsheetUrl);
  Logger.log("Versi schema: " + result.schemaVersion + "; " + result.tables + " tabel; " + result.columns + " kolom; " + result.sheetCount + " sheet.");
  return result;
}

function setupFirstAdminManually_() {
  // Ensure the database structure before taking the setup lock.
  dbEnsureSchema_();

  const props = scriptProperties_();
  const login = normalizeLogin_(props.getProperty("BOOTSTRAP_ADMIN_LOGIN"));
  const name = String(props.getProperty("BOOTSTRAP_ADMIN_NAME") || "").trim();
  const password = props.getProperty("BOOTSTRAP_ADMIN_PASSWORD");
  if (!login || !name || !password) {
    throw appError_("SETUP_CONFIG_MISSING", "Isi BOOTSTRAP_ADMIN_LOGIN, BOOTSTRAP_ADMIN_NAME, dan BOOTSTRAP_ADMIN_PASSWORD pada Script Properties.");
  }

  // Derive the password hash before locking so the database lock remains short.
  const credentials = createPasswordHash_(password);
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) throw appError_("LOCK_TIMEOUT", "Database sedang digunakan. Ulangi setup Admin.");
  let userId = "";
  try {
    const existingAdmin = dbFindOne_("Users", function (row) { return String(row.role) === "ADMIN"; });
    if (existingAdmin) throw appError_("SETUP_ALREADY_DONE", "Akun Admin sudah pernah dibuat. Setup Admin pertama tidak dapat dijalankan kembali.");
    const existing = dbFindOne_("Users", function (row) { return normalizeLogin_(row.login_identifier) === login; });
    if (existing) throw appError_("SETUP_ALREADY_DONE", "Akun dengan login tersebut sudah ada. Setup Admin pertama dihentikan.");

    const now = serverTimeIso_();
    userId = dbNewId_();
    dbAppendObjects_("Users", [{
      user_id: userId, login_identifier: login, display_name: name, role: "ADMIN",
      employee_id: "", auth_provider: "PASSWORD", password_hash: credentials.hash,
      password_salt: credentials.salt, is_active: true, last_login_at: "", created_at: now
    }]);
    props.deleteProperty("BOOTSTRAP_ADMIN_PASSWORD");

    // Audit failure must not make a successfully-created first admin appear to have failed.
    try {
      auditLog_(userId, "setup.admin.created", "User", userId, null, { loginIdentifier: login, role: "ADMIN" }, "setup-" + dbNewId_());
    } catch (auditError) {
      console.error("Initial Admin audit write failed", auditError);
    }
  } finally {
    lock.releaseLock();
  }

  Logger.log("Akun Admin awal berhasil dibuat: " + login + ". Properti password sementara telah dihapus.");
  return { userId: userId, loginIdentifier: login, role: "ADMIN" };
}

function benchmarkPasswordHashManually_() {
  const started = new Date().getTime();
  const result = createPasswordHash_("Benchmark-Only-Password-123");
  const elapsedMs = new Date().getTime() - started;
  Logger.log("PBKDF2 " + APP_CONFIG.PASSWORD_HASH_ITERATIONS + " iterations elapsed: " + elapsedMs + " ms. Test only; do not use this password.");
  return { iterations: APP_CONFIG.PASSWORD_HASH_ITERATIONS, elapsedMs: elapsedMs, sampleHashLength: result.hash.length };
}

/*
 * Read-only health check. It never creates sheets, appends headers, or seeds defaults.
 * Run dbMigrateSchemaManually_ explicitly when the report says NEEDS_MIGRATION.
 */
function healthCheckManually_() {
  const inspection = dbSchemaInspection_();
  const schemaReady = inspection.ok;
  const report = {
    status: schemaReady ? "OK" : "NEEDS_MIGRATION",
    appVersion: APP_CONFIG.APP_VERSION,
    protocolVersion: APP_CONFIG.PROTOCOL_VERSION,
    schemaVersionExpected: inspection.schemaVersionExpected,
    schemaVersionRecorded: inspection.schemaVersionRecorded,
    tablesExpected: inspection.expectedTables,
    columnsExpected: inspection.expectedColumns,
    matchingSheets: inspection.matchingSheets,
    missingSheets: inspection.missingSheets,
    missingColumns: inspection.missingColumns,
    headerProblems: inspection.headerProblems,
    outlets: schemaReady ? dbReadObjects_("Outlets").length : null,
    users: schemaReady ? dbReadObjects_("Users").length : null,
    preparedOperations: schemaReady ? dbReadObjects_("RequestIdempotency").filter(function (row) { return row.status === "PREPARED"; }).length : null,
    spreadsheetUrl: inspection.spreadsheetUrl
  };
  Logger.log(JSON.stringify(report, null, 2));
  return report;
}
