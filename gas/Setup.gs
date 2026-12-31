/* Manual-only helpers. All helper names end with _ so google.script.run cannot call them. */
function setupDatabaseManually_() {
  let spreadsheetId = getProperty_("SPREADSHEET_ID", "");
  let spreadsheet;
  if (spreadsheetId) {
    spreadsheet = SpreadsheetApp.openById(spreadsheetId);
  } else {
    spreadsheet = SpreadsheetApp.create("Lapak Kue Pagi - Database");
    spreadsheetId = spreadsheet.getId();
    scriptProperties_().setProperty("SPREADSHEET_ID", spreadsheetId);
  }
  const result = dbEnsureSchema_();
  Logger.log("Database siap: " + result.spreadsheetUrl);
  Logger.log("Spreadsheet ID disimpan pada Script Property SPREADSHEET_ID. Tab: " + result.sheetCount);
  return result;
}

function setupFirstAdminManually_() {
  dbEnsureSchema_();
  const props = scriptProperties_();
  const login = normalizeLogin_(props.getProperty("BOOTSTRAP_ADMIN_LOGIN"));
  const name = String(props.getProperty("BOOTSTRAP_ADMIN_NAME") || "").trim();
  const password = props.getProperty("BOOTSTRAP_ADMIN_PASSWORD");
  if (!login || !name || !password) {
    throw appError_("SETUP_CONFIG_MISSING", "Isi BOOTSTRAP_ADMIN_LOGIN, BOOTSTRAP_ADMIN_NAME, dan BOOTSTRAP_ADMIN_PASSWORD pada Script Properties.");
  }
  const existing = dbFindOne_("Users", function (row) { return normalizeLogin_(row.login_identifier) === login; });
  if (existing) throw appError_("SETUP_ALREADY_DONE", "Akun dengan login tersebut sudah ada. Setup Admin pertama dihentikan.");
  const credentials = createPasswordHash_(password);
  const now = serverTimeIso_();
  const userId = dbNewId_();
  dbAppendObjects_("Users", [{
    user_id: userId, login_identifier: login, display_name: name, role: "ADMIN",
    employee_id: "", auth_provider: "PASSWORD", password_hash: credentials.hash,
    password_salt: credentials.salt, is_active: true, last_login_at: "", created_at: now
  }]);
  props.deleteProperty("BOOTSTRAP_ADMIN_PASSWORD");
  auditLog_(userId, "setup.admin.created", "User", userId, null, { loginIdentifier: login, role: "ADMIN" }, "setup-" + dbNewId_());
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

function healthCheckManually_() {
  const result = dbEnsureSchema_();
  const report = {
    status: "OK",
    appVersion: APP_CONFIG.APP_VERSION,
    protocolVersion: APP_CONFIG.PROTOCOL_VERSION,
    tables: DB_SCHEMA.tables.length,
    columns: DB_SCHEMA.tables.reduce(function (sum, table) { return sum + table.columns.length; }, 0),
    outlets: dbReadObjects_("Outlets").length,
    users: dbReadObjects_("Users").length,
    preparedOperations: dbReadObjects_("RequestIdempotency").filter(function (row) { return row.status === "PREPARED"; }).length,
    spreadsheetUrl: result.spreadsheetUrl
  };
  Logger.log(JSON.stringify(report, null, 2));
  return report;
}
