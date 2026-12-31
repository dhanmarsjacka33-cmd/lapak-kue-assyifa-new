const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');

const root = path.resolve(__dirname, '..');

function readSource(relativePath) {
  return fs.readFileSync(path.join(root, relativePath), 'utf8');
}

function createSheet(name, initialRows) {
  const cells = (initialRows || []).map((row) => row.slice());
  let writeCount = 0;

  function ensureCell(row, column) {
    while (cells.length < row) cells.push([]);
    while (cells[row - 1].length < column) cells[row - 1].push('');
  }

  return {
    name,
    getLastRow() {
      for (let i = cells.length - 1; i >= 0; i -= 1) {
        if (cells[i].some((value) => value !== '' && value !== null && value !== undefined)) return i + 1;
      }
      return 0;
    },
    getLastColumn() {
      let last = 0;
      cells.forEach((row) => row.forEach((value, index) => {
        if (value !== '' && value !== null && value !== undefined) last = Math.max(last, index + 1);
      }));
      return last;
    },
    getRange(row, column, numRows, numColumns) {
      return {
        getValues() {
          const output = [];
          for (let r = 0; r < numRows; r += 1) {
            const values = [];
            for (let c = 0; c < numColumns; c += 1) {
              values.push((cells[row + r - 1] || [])[column + c - 1] ?? '');
            }
            output.push(values);
          }
          return output;
        },
        setValues(values) {
          values.forEach((line, r) => line.forEach((value, c) => {
            ensureCell(row + r, column + c);
            cells[row + r - 1][column + c - 1] = value;
          }));
          writeCount += 1;
          return this;
        },
        setFontWeight() { return this; },
        setBackground() { return this; },
        setFontColor() { return this; }
      };
    },
    setFrozenRows() {},
    setName(newName) { this.name = newName; },
    autoResizeColumns() {},
    snapshot() { const width = this.getLastColumn(); return cells.map((row) => Array.from({ length: width }, (_, index) => row[index] ?? '')); },
    getWriteCount() { return writeCount; }
  };
}

function createMigrationHarness(schema, initialSheets) {
  const sheets = new Map();
  (initialSheets || []).forEach((sheet) => {
    sheets.set(sheet.name, sheet);
    const originalSetName = sheet.setName.bind(sheet);
    sheet.setName = (newName) => {
      sheets.delete(sheet.name);
      originalSetName(newName);
      sheets.set(newName, sheet);
    };
  });
  const properties = {};
  let idCounter = 0;
  const ss = {
    getSheetByName(name) { return sheets.get(name) || null; },
    insertSheet(name) {
      if (sheets.has(name)) throw new Error('Sheet already exists: ' + name);
      const sheet = createSheet(name, []);
      sheets.set(name, sheet);
      return sheet;
    },
    getSheets() { return Array.from(sheets.values()); },
    getUrl() { return 'https://docs.google.com/spreadsheets/d/test/edit'; }
  };

  const context = {
    DB_SCHEMA: schema,
    DB_RUNTIME_CACHE_: { spreadsheet: null, tables: {} },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    dbSpreadsheet_: () => ss,
    appError_: (code, message) => Object.assign(new Error(message), { appCode: code }),
    getProperty_: (key, fallback) => Object.prototype.hasOwnProperty.call(properties, key) ? properties[key] : fallback,
    PropertiesService: { getScriptProperties: () => ({
      setProperty: (key, value) => { properties[key] = String(value); },
      getProperty: (key) => Object.prototype.hasOwnProperty.call(properties, key) ? properties[key] : null
    }) },
    Utilities: { getUuid: () => 'test-id-' + (++idCounter) },
    Logger: { log() {} },
    isTrue_: (value) => value === true || String(value).toUpperCase() === 'TRUE' || String(value) === '1',
    dbNewId_: () => 'new-id-' + (++idCounter)
  };

  context.dbReadObjects_ = (tableName) => {
    const table = schema.tables.find((item) => item.name === tableName);
    const sheet = ss.getSheetByName(tableName);
    if (!table || !sheet || sheet.getLastRow() < 2) return [];
    const headers = table.columns.map((column) => column.name);
    const values = sheet.getRange(2, 1, sheet.getLastRow() - 1, headers.length).getValues();
    return values.filter((row) => row.some((value) => value !== '' && value !== null)).map((row) => {
      const record = {};
      headers.forEach((header, index) => { record[header] = row[index]; });
      return record;
    });
  };
  context.dbAppendObjects_ = (tableName, records) => {
    const table = schema.tables.find((item) => item.name === tableName);
    const sheet = ss.getSheetByName(tableName);
    if (!table || !sheet) throw new Error('Missing table ' + tableName);
    const headers = table.columns.map((column) => column.name);
    const start = sheet.getLastRow() + 1;
    sheet.getRange(start, 1, records.length, headers.length).setValues(records.map((record) =>
      headers.map((header) => record[header] === undefined || record[header] === null ? '' : record[header])
    ));
    return records.length;
  };
  context.dbFindOne_ = (tableName, predicate) => context.dbReadObjects_(tableName).find(predicate) || null;

  vm.runInNewContext(readSource('gas/DbMigration.gs'), context);
  return { context, ss, sheets, properties };
}

function createJournalHarness(initialRows) {
  let context;
  const rows = { RequestIdempotency: (initialRows || []).map((row) => Object.assign({}, row)) };
  const lockState = { acquired: 0, released: 0 };
  context = {
    APP_CONFIG: { LOCK_WAIT_MS: 5000, LOGIN_MAX_ATTEMPTS: 5, LOGIN_LOCK_SECONDS: 900 },
    serverNow_: () => new Date('2026-12-31T12:00:00+07:00'),
    isTrue_: (value) => value === true || String(value).toUpperCase() === 'TRUE' || String(value) === '1',
    LockService: { getScriptLock: () => ({
      tryLock: () => { lockState.acquired += 1; return true; },
      releaseLock: () => { lockState.released += 1; }
    }) },
    sha256Hex_: (value) => crypto.createHash('sha256').update(String(value)).digest('hex'),
    canonicalJson_: (value) => JSON.stringify(value),
    serverTimeIso_: () => '2026-12-31T12:00:00+07:00',
    appError_: (code, message, retryable) => Object.assign(new Error(message), { appCode: code, retryable: Boolean(retryable) }),
    dbFindOne_: (table, predicate) => (rows[table] || []).find(predicate) || null,
    dbFindFreshOne_: (table, predicate) => (rows[table] || []).find(predicate) || null,
    dbReadObjects_: (table) => (rows[table] || []).map((row) => Object.assign({}, row))
  };
  context.dbAppendObjects_ = (table, records) => {
    if (!rows[table]) rows[table] = [];
    records.forEach((record) => rows[table].push(Object.assign({}, record)));
    if (context.CURRENT_OPERATION_WRITE_TRACKER_) context.CURRENT_OPERATION_WRITE_TRACKER_.writeStarted = true;
    return records.length;
  };
  context.dbUpdateByKey_ = (table, key, value, patch) => {
    const row = (rows[table] || []).find((item) => String(item[key]) === String(value));
    if (!row) return false;
    Object.assign(row, patch);
    if (context.CURRENT_OPERATION_WRITE_TRACKER_) context.CURRENT_OPERATION_WRITE_TRACKER_.writeStarted = true;
    return true;
  };
  vm.runInNewContext(readSource('gas/OperationJournal.gs'), context);
  return { context, rows, lockState };
}

test('first-admin bootstrap cannot create a second Admin under another login', () => {
  const properties = new Map([
    ['BOOTSTRAP_ADMIN_LOGIN', 'new-admin@example.test'],
    ['BOOTSTRAP_ADMIN_NAME', 'New Admin'],
    ['BOOTSTRAP_ADMIN_PASSWORD', 'Temporary-Password-123']
  ]);
  const existingUsers = [
    { user_id: 'admin-existing', login_identifier: 'owner@example.test', role: 'ADMIN', is_active: true }
  ];
  let appended = 0;
  const context = {
    dbEnsureSchema_: () => ({ status: 'OK' }),
    scriptProperties_: () => ({
      getProperty: (key) => properties.has(key) ? properties.get(key) : null,
      deleteProperty: (key) => properties.delete(key)
    }),
    normalizeLogin_: (value) => String(value || '').trim().toLowerCase(),
    createPasswordHash_: () => ({ hash: 'hash', salt: 'salt' }),
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    dbFindOne_: (table, predicate) => table === 'Users' ? existingUsers.find(predicate) || null : null,
    dbAppendObjects_: () => { appended += 1; },
    dbNewId_: () => 'new-id',
    serverTimeIso_: () => '2026-12-31T12:00:00+07:00',
    auditLog_: () => {},
    appError_: (code, message) => Object.assign(new Error(message), { appCode: code }),
    Logger: { log() {} }
  };
  vm.runInNewContext(readSource('gas/Setup.gs'), context);
  assert.throws(
    () => context.setupFirstAdminManually_(),
    (error) => error.appCode === 'SETUP_ALREADY_DONE'
  );
  assert.equal(appended, 0);
  assert.equal(properties.has('BOOTSTRAP_ADMIN_PASSWORD'), true, 'do not consume bootstrap config if setup was rejected');
});

test('schema migration preflights every sheet before making any change', () => {
  const schema = { version: '1.2.5', tables: [
    { name: 'First', columns: [{ name: 'id' }, { name: 'new_field' }] },
    { name: 'Second', columns: [{ name: 'wrong_id' }] }
  ] };
  const first = createSheet('First', [['id'], ['KEEP-ME']]);
  const second = createSheet('Second', [['different_id'], ['UNCHANGED']]);
  const harness = createMigrationHarness(schema, [first, second]);

  assert.throws(() => harness.context.dbMigrateSchemaManually_(), (error) => error.appCode === 'SCHEMA_MISMATCH');
  assert.deepEqual(first.snapshot(), [['id'], ['KEEP-ME']]);
  assert.deepEqual(second.snapshot(), [['different_id'], ['UNCHANGED']]);
  assert.equal(first.getWriteCount(), 0, 'a valid prefix must not be extended before all tables pass preflight');
});

test('schema migration rejects blank header gaps and data without a header', () => {
  const schema = { version: '1', tables: [{ name: 'Records', columns: [{ name: 'id' }, { name: 'middle' }, { name: 'tail' }] }] };
  const gapped = createSheet('Records', [['id', '', 'tail'], ['R-1', 'value', 'kept']]);
  const gapHarness = createMigrationHarness(schema, [gapped]);
  assert.throws(() => gapHarness.context.dbMigrateSchemaManually_(), (error) => error.appCode === 'SCHEMA_MISMATCH');
  assert.deepEqual(gapped.snapshot(), [['id', '', 'tail'], ['R-1', 'value', 'kept']]);

  const unheaded = createSheet('Records', [[''], ['DO-NOT-OVERWRITE']]);
  const dataHarness = createMigrationHarness(schema, [unheaded]);
  assert.throws(() => dataHarness.context.dbMigrateSchemaManually_(), (error) => error.appCode === 'SCHEMA_HEADER_MISSING');
  assert.deepEqual(unheaded.snapshot(), [[''], ['DO-NOT-OVERWRITE']]);
});

test('schema migration appends only missing headers, preserves rows, and is repeatable', () => {
  const schema = { version: '1.2.5', tables: [
    { name: 'Records', columns: [{ name: 'id' }, { name: 'extra' }] },
    { name: 'ExpenseCategories', columns: [{ name: 'expense_category_id' }, { name: 'category_name' }, { name: 'is_active' }] },
    { name: 'MoneyAccounts', columns: [{ name: 'money_account_id' }, { name: 'account_name' }, { name: 'account_type' }, { name: 'outlet_id' }, { name: 'is_active' }] }
  ] };
  const records = createSheet('Records', [['id'], ['ROW-1']]);
  const harness = createMigrationHarness(schema, [records]);

  const first = harness.context.dbMigrateSchemaManually_();
  assert.equal(first.status, 'OK');
  assert.deepEqual(records.snapshot(), [['id', 'extra'], ['ROW-1', '']]);
  assert.equal(harness.context.dbReadObjects_('ExpenseCategories').length, 6);
  assert.equal(harness.context.dbReadObjects_('MoneyAccounts').length, 2);
  assert.equal(harness.context.dbSchemaInspection_().ok, true);

  const second = harness.context.dbMigrateSchemaManually_();
  assert.equal(second.createdSheets.length, 0);
  assert.equal(second.addedColumns.length, 0);
  assert.equal(second.expenseCategoriesAdded, 0);
  assert.equal(second.moneyAccountsAdded, 0);
  assert.deepEqual(records.snapshot(), [['id', 'extra'], ['ROW-1', '']]);
});

test('new database reuses only a truly empty default Sheet1', () => {
  const schema = { version: '1.2.5', tables: [
    { name: 'AppSettings', columns: [{ name: 'setting_key' }] },
    { name: 'ExpenseCategories', columns: [{ name: 'expense_category_id' }, { name: 'category_name' }, { name: 'is_active' }] },
    { name: 'MoneyAccounts', columns: [{ name: 'money_account_id' }, { name: 'account_name' }, { name: 'account_type' }, { name: 'outlet_id' }, { name: 'is_active' }] }
  ] };
  const blankDefault = createSheet('Sheet1', []);
  const harness = createMigrationHarness(schema, [blankDefault]);
  const report = harness.context.dbMigrateSchemaManually_();

  assert.ok(harness.ss.getSheetByName('AppSettings'));
  assert.equal(harness.ss.getSheetByName('Sheet1'), null);
  assert.equal(report.sheetCount, 3);
  assert.equal(harness.context.dbSchemaInspection_().ok, true);
});

test('schema inspection reports a mismatched recorded schema version', () => {
  const schema = { version: '2.0.0', tables: [{ name: 'Records', columns: [{ name: 'id' }] }] };
  const sheet = createSheet('Records', [['id']]);
  const harness = createMigrationHarness(schema, [sheet]);
  const inspection = harness.context.dbSchemaInspection_();
  assert.equal(inspection.versionMismatch, true);
  assert.equal(inspection.ok, false);
});

test('health check is read-only and does not invoke schema migration', () => {
  const source = readSource('gas/Setup.gs');
  const start = source.indexOf('function healthCheckManually_()');
  const block = source.slice(start);
  assert.ok(start >= 0);
  assert.ok(block.includes('dbSchemaInspection_()'));
  assert.ok(!block.includes('dbEnsureSchema_()'));
  assert.ok(!block.includes('dbMigrateSchemaManually_()'));
});

test('required database updates fail the transaction instead of silently succeeding', () => {
  const sheet = {
    getLastRow: () => 1,
    getRange: () => ({ getValues: () => [] })
  };
  const context = {
    DB_SCHEMA: { tables: [{ name: 'Employees', columns: [{ name: 'employee_id' }] }] },
    DB_RUNTIME_CACHE_: { spreadsheet: null, tables: {} },
    getProperty_: () => 'spreadsheet-id',
    SpreadsheetApp: { openById: () => ({ getSheetByName: () => sheet }) },
    appError_: (code, message) => Object.assign(new Error(message), { appCode: code })
  };
  vm.runInNewContext(readSource('gas/Db.gs'), context);
  assert.throws(
    () => context.dbUpdateRequired_('Employees', 'employee_id', 'employee-missing', { employment_status: 'INACTIVE' }),
    (error) => error.appCode === 'DATABASE_UPDATE_TARGET_MISSING'
  );
});

test('domain services never ignore a missing update target', () => {
  for (const file of [
    'gas/OperationsService.gs',
    'gas/MasterDataService.gs',
    'gas/FinanceService.gs',
    'gas/PayrollService.gs',
    'gas/PayrollRequestsService.gs'
  ]) {
    const source = readSource(file);
    assert.ok(source.includes('dbUpdateRequired_('), file + ' must use required updates');
    assert.ok(!source.includes('dbUpdateByKey_('), file + ' must not ignore a missing update target');
  }
});

test('transaction journal rejects inactive employee status even when user and session rows remain active', () => {
  const harness = createJournalHarness();
  harness.rows.UserSessions = [{
    session_id: 'session-employee', user_id: 'user-employee',
    expires_at: '2027-01-30T12:00:00+07:00', revoked_at: ''
  }];
  harness.rows.Users = [{
    user_id: 'user-employee', role: 'EMPLOYEE',
    employee_id: 'employee-1', is_active: true
  }];
  harness.context.authEmployeeIsActive_ = () => false;

  assert.throws(
    () => harness.context.runIdempotentWrite_({
      requestId: 'request-inactive-employee', action: 'records.save', payload: {},
      _authSessionId: 'session-employee', _authUserId: 'user-employee'
    }, { user_id: 'user-employee', role: 'EMPLOYEE', employee_id: 'employee-1' }, () => {
      harness.context.dbAppendObjects_('Records', [{ value: 'should-not-write' }]);
      return { ok: true };
    }),
    (error) => error.appCode === 'ACCOUNT_DISABLED'
  );
  assert.equal(harness.rows.RequestIdempotency.length, 0);
  assert.equal(harness.rows.Records, undefined);
});

test('a request waiting for the write lock is rejected after its session is revoked', () => {
  const harness = createJournalHarness();
  harness.rows.UserSessions = [{
    session_id: 'session-1', user_id: 'user-1',
    expires_at: '2027-01-30T12:00:00+07:00', revoked_at: '2026-12-31T11:59:00+07:00'
  }];
  harness.rows.Users = [{ user_id: 'user-1', role: 'EMPLOYEE', employee_id: 'employee-1', is_active: true }];

  assert.throws(
    () => harness.context.runIdempotentWrite_({
      requestId: 'request-revoked', action: 'records.save', payload: {},
      _authSessionId: 'session-1', _authUserId: 'user-1'
    }, { user_id: 'user-1', role: 'EMPLOYEE', employee_id: 'employee-1' }, () => {
      harness.context.dbAppendObjects_('Records', [{ value: 'should-not-write' }]);
      return { ok: true };
    }),
    (error) => error.appCode === 'UNAUTHENTICATED'
  );
  assert.equal(harness.rows.RequestIdempotency.length, 0);
  assert.equal(harness.rows.Records, undefined);
});

test('employee authentication gate rejects inactive employment even when the user row is active', () => {
  let employmentStatus = 'ACTIVE';
  const employee = { employee_id: 'employee-auth', employment_status: employmentStatus };
  const context = {
    dbFindOne_: (table, predicate) => table === 'Employees' ? (predicate(employee) ? employee : null) : null,
    dbFindFreshOne_: (table, predicate) => table === 'Employees' ? (predicate(employee) ? employee : null) : null
  };
  vm.runInNewContext(readSource('gas/AuthService.gs'), context);
  const user = { user_id: 'user-auth', role: 'EMPLOYEE', employee_id: 'employee-auth', is_active: true };

  assert.equal(context.authEmployeeIsActive_(user, false), true);
  assert.equal(context.authEmployeeIsActive_(user, true), true);
  employee.employment_status = 'INACTIVE';
  assert.equal(context.authEmployeeIsActive_(user, false), false);
  assert.equal(context.authEmployeeIsActive_(user, true), false);
  assert.equal(context.authEmployeeIsActive_({ role: 'ADMIN' }, true), true);
});

test('employee outlet access requires both active employment and active assignment', () => {
  let employmentStatus = 'ACTIVE';
  const accessRows = [{
    employee_id: 'employee-1', outlet_id: 'outlet-1', is_active: true,
    valid_from: '2026-01-01', valid_to: ''
  }];
  const context = {
    APP_CONFIG: { TIMEZONE: 'Asia/Jakarta' },
    serverNow_: () => new Date('2026-12-31T12:00:00+07:00'),
    Utilities: { formatDate: () => '2026-12-31' },
    isTrue_: (value) => value === true || String(value).toUpperCase() === 'TRUE' || String(value) === '1',
    dbFindOne_: (table, predicate) => table === 'Employees' ?
      ([{ employee_id: 'employee-1', employment_status: employmentStatus }].find(predicate) || null) : null,
    dbReadObjects_: (table) => table === 'EmployeeOutletAccess' ? accessRows : []
  };
  vm.runInNewContext(readSource('gas/AuthService.gs'), context);

  const employeeUser = { role: 'EMPLOYEE', employee_id: 'employee-1' };
  assert.equal(context.employeeCanAccessOutlet_(employeeUser, 'outlet-1'), true);
  employmentStatus = 'INACTIVE';
  assert.equal(context.employeeCanAccessOutlet_(employeeUser, 'outlet-1'), false);
  employmentStatus = 'ACTIVE';
  accessRows[0].is_active = false;
  assert.equal(context.employeeCanAccessOutlet_(employeeUser, 'outlet-1'), false);
  assert.equal(context.employeeCanAccessOutlet_({ role: 'ADMIN' }, 'outlet-1'), true);
});

test('password change rechecks a fresh, active, unexpired session', () => {
  let currentSession = {
    session_id: 'session-auth', user_id: 'user-auth',
    expires_at: '2027-01-30T12:00:00+07:00', revoked_at: ''
  };
  const context = {
    session: { session_id: 'session-auth' },
    user: { user_id: 'user-auth' },
    serverNow_: () => new Date('2026-12-31T12:00:00+07:00'),
    dbFindFreshOne_: (table, predicate) => table === 'UserSessions' && predicate(currentSession) ? currentSession : null,
    appError_: (code, message) => Object.assign(new Error(message), { appCode: code })
  };
  vm.runInNewContext(readSource('gas/AuthService.gs'), context);
  assert.equal(context.authAssertSessionActive_(context).session_id, 'session-auth');

  currentSession = Object.assign({}, currentSession, { revoked_at: '2026-12-31T11:59:00+07:00' });
  assert.throws(
    () => context.authAssertSessionActive_(context),
    (error) => error.appCode === 'UNAUTHENTICATED'
  );

  currentSession = Object.assign({}, currentSession, {
    revoked_at: '', expires_at: '2026-12-31T11:59:59+07:00'
  });
  assert.throws(
    () => context.authAssertSessionActive_(context),
    (error) => error.appCode === 'SESSION_EXPIRED'
  );
});

test('login attempt reservations are serialized and count every attempt', () => {
  const state = { values: new Map(), acquired: 0, released: 0, ttl: 0 };
  const context = {
    APP_CONFIG: { LOCK_WAIT_MS: 5000, LOGIN_MAX_ATTEMPTS: 5, LOGIN_LOCK_SECONDS: 900 },
    LockService: { getScriptLock: () => ({
      tryLock: () => { state.acquired += 1; return true; },
      releaseLock: () => { state.released += 1; }
    }) },
    appError_: (code, message, retryable) => Object.assign(new Error(message), { appCode: code, retryable: Boolean(retryable) })
  };
  vm.runInNewContext(readSource('gas/AuthService.gs'), context);
  const cache = {
    get: (key) => state.values.get(key) || null,
    put: (key, value, ttl) => { state.values.set(key, value); state.ttl = ttl; }
  };
  for (let i = 1; i <= 5; i += 1) {
    assert.equal(context.authReserveLoginAttempt_(cache, 'login:test'), i);
  }
  assert.throws(
    () => context.authReserveLoginAttempt_(cache, 'login:test'),
    (error) => error.appCode === 'RATE_LIMITED'
  );
  assert.equal(state.values.get('login:test'), '5');
  assert.equal(state.ttl, 900);
  assert.equal(state.acquired, 6);
  assert.equal(state.released, 6);
});

test('idempotent write commits once and returns the original result on safe replay', () => {
  const harness = createJournalHarness();
  const request = { requestId: 'request-0001', action: 'records.save', payload: { value: 7 } };
  const user = { user_id: 'user-1' };
  let executions = 0;
  const first = harness.context.runIdempotentWrite_(request, user, (requestId) => {
    executions += 1;
    harness.context.dbAppendObjects_('Records', [{ value: 7, request_id: requestId }]);
    return { savedId: 'row-1' };
  });
  const replay = harness.context.runIdempotentWrite_(request, user, () => {
    executions += 1;
    return { savedId: 'duplicate' };
  });

  assert.equal(first.savedId, 'row-1');
  assert.equal(replay.savedId, 'row-1');
  assert.equal(executions, 1);
  assert.equal(harness.rows.Records.length, 1);
  assert.equal(harness.rows.RequestIdempotency[0].status, 'COMMITTED');
  assert.equal(harness.lockState.acquired, 2);
  assert.equal(harness.lockState.released, 2);
});

test('idempotency rejects request ID reuse with a different payload or user', () => {
  const harness = createJournalHarness();
  const request = { requestId: 'request-0002', action: 'records.save', payload: { value: 1 } };
  harness.context.runIdempotentWrite_(request, { user_id: 'user-1' }, () => ({ ok: true }));

  assert.throws(
    () => harness.context.runIdempotentWrite_({ requestId: 'request-0002', action: 'records.save', payload: { value: 2 } }, { user_id: 'user-1' }, () => ({})),
    (error) => error.appCode === 'IDEMPOTENCY_CONFLICT'
  );
  assert.throws(
    () => harness.context.runIdempotentWrite_(request, { user_id: 'user-2' }, () => ({})),
    (error) => error.appCode === 'IDEMPOTENCY_CONFLICT'
  );
});

test('a failed COMMITTED marker never returns success and becomes recovery-required', () => {
  const harness = createJournalHarness();
  const originalUpdate = harness.context.dbUpdateByKey_;
  let failCommitMarker = true;
  harness.context.dbUpdateByKey_ = (table, key, value, patch) => {
    if (table === 'RequestIdempotency' && patch.status === 'COMMITTED' && failCommitMarker) {
      failCommitMarker = false;
      return false;
    }
    return originalUpdate(table, key, value, patch);
  };

  assert.throws(
    () => harness.context.runIdempotentWrite_(
      { requestId: 'request-commit-fail', action: 'records.save', payload: { value: 9 } },
      { user_id: 'user-1' },
      (requestId) => {
        harness.context.dbAppendObjects_('Records', [{ value: 9, request_id: requestId }]);
        return { savedId: 'row-9' };
      }
    ),
    (error) => error.appCode === 'RECOVERY_REQUIRED' && error.retryable === true
  );
  assert.equal(harness.rows.RequestIdempotency[0].status, 'FAILED_RECOVERY');
  assert.equal(harness.rows.Records.length, 1);
  assert.equal(harness.context.operationIsCommitted_('request-commit-fail'), false);
});

test('validation failures are distinguished from uncertain partial writes', () => {
  const validation = createJournalHarness();
  assert.throws(
    () => validation.context.runIdempotentWrite_({ requestId: 'request-0003', action: 'records.save', payload: {} }, { user_id: 'user-1' }, () => {
      throw validation.context.appError_('VALIDATION_ERROR', 'Invalid form');
    }),
    (error) => error.appCode === 'VALIDATION_ERROR'
  );
  assert.equal(validation.rows.RequestIdempotency[0].status, 'FAILED_VALIDATION');
  assert.equal(validation.rows.Records, undefined);

  const partial = createJournalHarness();
  assert.throws(
    () => partial.context.runIdempotentWrite_({ requestId: 'request-0004', action: 'records.save', payload: {} }, { user_id: 'user-1' }, (requestId) => {
      partial.context.dbAppendObjects_('Records', [{ request_id: requestId }]);
      throw new Error('simulated write interruption');
    }),
    (error) => error.appCode === 'RECOVERY_REQUIRED' && error.retryable === true
  );
  assert.equal(partial.rows.RequestIdempotency[0].status, 'FAILED_RECOVERY');
  assert.equal(partial.context.operationIsCommitted_('request-0004'), false);
});

test('journal status write failure does not hide an uncertain partial write', () => {
  const harness = createJournalHarness();
  const update = harness.context.dbUpdateByKey_;
  harness.context.dbUpdateByKey_ = (table, key, value, patch) => {
    if (table === 'RequestIdempotency' && patch.status === 'FAILED_RECOVERY') {
      throw new Error('journal sheet unavailable');
    }
    return update(table, key, value, patch);
  };

  assert.throws(
    () => harness.context.runIdempotentWrite_(
      { requestId: 'request-journal-update-fail', action: 'records.save', payload: {} },
      { user_id: 'user-1' },
      (requestId) => {
        harness.context.dbAppendObjects_('Records', [{ value: 'partially-written', request_id: requestId }]);
        throw new Error('domain write interrupted');
      }
    ),
    (error) => error.appCode === 'RECOVERY_REQUIRED' && error.retryable === true
  );
  assert.equal(harness.rows.Records.length, 1);
  assert.equal(harness.rows.RequestIdempotency[0].status, 'PREPARED', 'journal stays visible for Admin recovery when final status write fails');
});

test('a PREPARED request is never executed twice automatically', () => {
  const harness = createJournalHarness([{
    request_id: 'request-0005', user_id: 'user-1', action: 'records.save',
    payload_hash: crypto.createHash('sha256').update('{"action":"records.save","payload":{}}').digest('hex'),
    status: 'PREPARED', result_json: ''
  }]);
  assert.throws(
    () => harness.context.runIdempotentWrite_({ requestId: 'request-0005', action: 'records.save', payload: {} }, { user_id: 'user-1' }, () => {
      throw new Error('must not execute');
    }),
    (error) => error.appCode === 'REQUEST_IN_PROGRESS'
  );
});


test('transaction status lookup is private to the request owner and Admin', () => {
  const rows = [{
    request_id: 'request-private-1', user_id: 'user-1', action: 'sales.draft.save',
    status: 'COMMITTED', result_json: '{"dailySalesId":"sales-1"}',
    created_at: '2026-12-31T11:00:00+07:00', completed_at: '2026-12-31T11:01:00+07:00'
  }];
  const context = {
    user: { user_id: 'user-1', role: 'EMPLOYEE' },
    mdText_: (value, label, max, required) => {
      const result = String(value || '').trim();
      if (required && !result) throw Object.assign(new Error(label + ' required'), { appCode: 'VALIDATION_ERROR' });
      if (result.length > max) throw Object.assign(new Error(label + ' too long'), { appCode: 'VALIDATION_ERROR' });
      return result;
    },
    mdFind_: (table, key, value) => table === 'RequestIdempotency' ? rows.find(row => String(row[key]) === String(value)) || null : null,
    appError_: (code, message) => Object.assign(new Error(message), { appCode: code })
  };
  vm.runInNewContext(readSource('gas/OperationStatusService.gs'), context);

  const own = JSON.parse(JSON.stringify(context.operationStatusGet_(context, { requestId: 'request-private-1' })));
  assert.equal(own.status, 'COMMITTED');
  assert.deepEqual(own.result, { dailySalesId: 'sales-1' });

  const otherUser = Object.assign({}, context, { user: { user_id: 'user-2', role: 'EMPLOYEE' } });
  assert.throws(
    () => context.operationStatusGet_(otherUser, { requestId: 'request-private-1' }),
    (error) => error.appCode === 'FORBIDDEN'
  );

  const admin = Object.assign({}, context, { user: { user_id: 'admin-1', role: 'ADMIN' } });
  assert.equal(context.operationStatusGet_(admin, { requestId: 'request-private-1' }).status, 'COMMITTED');
  const missing = context.operationStatusGet_(otherUser, { requestId: 'request-not-found' });
  assert.equal(missing.status, 'NOT_FOUND');
  assert.equal(missing.retrySafe, true);
});

test('Admin recovery endpoint lists uncertain records read-only and denies employees', () => {
  const rows = [
    { request_id: 'request-old', action: 'sales.draft.save', user_id: 'user-1', status: 'PREPARED', created_at: '2026-12-31T11:00:00+07:00' },
    { request_id: 'request-new', action: 'stock.receive', user_id: 'user-2', status: 'FAILED_RECOVERY', created_at: '2026-12-31T11:05:00+07:00' },
    { request_id: 'request-ok', action: 'expense.create', user_id: 'user-1', status: 'COMMITTED', created_at: '2026-12-31T11:08:00+07:00' },
    { request_id: 'request-invalid', action: 'expense.create', user_id: 'user-1', status: 'FAILED_VALIDATION', created_at: '2026-12-31T11:09:00+07:00' }
  ];
  const before = JSON.stringify(rows);
  const context = {
    user: { role: 'ADMIN' },
    serverNow_: () => new Date('2026-12-31T12:10:00+07:00'),
    dbReadObjects_: (table) => table === 'RequestIdempotency' ? rows : [
      { user_id: 'user-1', display_name: 'Admin', login_identifier: 'admin' },
      { user_id: 'user-2', display_name: 'Karyawan', login_identifier: 'staff' }
    ],
    requireRole_: (ctx, roles) => {
      if (roles.indexOf(ctx.user.role) < 0) throw Object.assign(new Error('Forbidden'), { appCode: 'FORBIDDEN' });
    },
    appError_: (code, message) => Object.assign(new Error(message), { appCode: code })
  };
  vm.runInNewContext(readSource('gas/OperationStatusService.gs'), context);
  const result = context.operationRecoveryList_(context, { limit: 1 });
  const json = JSON.parse(JSON.stringify(result));

  assert.equal(json.totalCount, 2);
  assert.equal(json.items.length, 1);
  assert.equal(json.items[0].requestId, 'request-new');
  assert.equal(json.items[0].classification, 'PARTIAL_WRITE_UNCERTAIN');
  assert.equal(json.items[0].userName, 'Karyawan');
  assert.equal(json.offset, 0);
  assert.equal(json.nextOffset, 1);
  assert.equal(json.hasMore, true);
  assert.equal(json.automaticResolution, false);

  const secondPage = JSON.parse(JSON.stringify(context.operationRecoveryList_(context, { limit: 1, offset: json.nextOffset })));
  assert.equal(secondPage.offset, 1);
  assert.equal(secondPage.nextOffset, 2);
  assert.equal(secondPage.items[0].requestId, 'request-old');
  assert.equal(secondPage.hasMore, false);
  assert.equal(JSON.stringify(rows), before, 'recovery listing must not change transaction records');

  const employeeContext = Object.assign({}, context, { user: { role: 'EMPLOYEE' } });
  assert.throws(() => context.operationRecoveryList_(employeeContext, {}), (error) => error.appCode === 'FORBIDDEN');
  assert.throws(() => context.operationRecoveryList_(context, { limit: 0 }), (error) => error.appCode === 'VALIDATION_ERROR');
});


test('PBKDF2 implementation matches the standard HMAC-SHA256 vector', () => {
  const toBuffer = (bytes) => Buffer.from(bytes.map((value) => (value + 256) % 256));
  const signed = (bytes) => Array.from(bytes, (value) => value > 127 ? value - 256 : value);
  const context = {
    Utilities: {
      newBlob: (value) => ({ getBytes: () => signed(Buffer.from(String(value), 'utf8')) }),
      computeHmacSha256Signature: (value, key) => signed(
        crypto.createHmac('sha256', toBuffer(key)).update(toBuffer(value)).digest()
      )
    }
  };
  vm.runInNewContext(readSource('gas/Security.gs'), context);

  const saltHex = '00112233445566778899aabbccddeeff';
  const salt = Buffer.from(saltHex, 'hex');
  const password = 'Assyifa-Password-123';
  [1, 2, 7, 64].forEach((iterations) => {
    const expected = crypto.pbkdf2Sync(password, salt, iterations, 32, 'sha256').toString('hex');
    assert.equal(context.pbkdf2Sha256_(password, saltHex, iterations), expected);
  });

  const iterations = 10000;
  const expected = crypto.pbkdf2Sync(password, salt, iterations, 32, 'sha256').toString('hex');
  const stored = 'pbkdf2-sha256$' + iterations + '$' + expected;
  assert.equal(context.verifyPassword_(password, saltHex, stored), true);
  assert.equal(context.verifyPassword_('wrong-password', saltHex, stored), false);
  assert.equal(context.verifyPassword_(password, saltHex, 'pbkdf2-sha256$999999$' + expected), false);
});

test('API envelope validation rejects malformed IDs, unknown actions, oversized requests and invalid payloads', () => {
  const context = {
    APP_CONFIG: { PROTOCOL_VERSION: 1, MAX_REQUEST_CHARS: 180 },
    appError_: (code, message) => Object.assign(new Error(message), { appCode: code })
  };
  vm.runInNewContext(readSource('gas/ApiActions.gs') + '\n' + readSource('gas/ApiRouter.gs'), context);
  const valid = { protocolVersion: 1, requestId: 'request-0001', action: 'auth.login', payload: { loginIdentifier: 'admin', password: 'example' } };
  assert.doesNotThrow(() => context.validateRequest_(valid));
  assert.throws(() => context.validateRequest_(Object.assign({}, valid, { requestId: 'short' })), (error) => error.appCode === 'INVALID_REQUEST');
  assert.throws(() => context.validateRequest_(Object.assign({}, valid, { action: 'unknown.action' })), (error) => error.appCode === 'INVALID_REQUEST');
  for (const action of ['constructor', 'toString', '__proto__']) {
    assert.throws(
      () => context.validateRequest_(Object.assign({}, valid, { action })),
      (error) => error.appCode === 'INVALID_REQUEST'
    );
  }
  assert.throws(() => context.validateRequest_(Object.assign({}, valid, { payload: [] })), (error) => error.appCode === 'INVALID_REQUEST');
  assert.throws(() => context.validateRequest_(Object.assign({}, valid, { payload: { detail: 'x'.repeat(300) } })), (error) => error.appCode === 'INVALID_REQUEST');
});

test('origin allowlist refuses an empty or insecure configuration', () => {
  const source = readSource('gas/Config.gs');
  function loadOrigins(raw) {
    const context = {
      PropertiesService: { getScriptProperties: () => ({ getProperty: () => raw }) },
      appError_: (code, message) => Object.assign(new Error(message), { appCode: code })
    };
    vm.runInNewContext(source, context);
    return JSON.parse(JSON.stringify(context.appOrigins_()));
  }
  assert.throws(() => loadOrigins(''), (error) => error.appCode === 'CONFIG_ERROR');
  assert.throws(() => loadOrigins('http://example.com'), (error) => error.appCode === 'CONFIG_ERROR');
  assert.throws(() => loadOrigins('*'), (error) => error.appCode === 'CONFIG_ERROR');
  assert.deepEqual(loadOrigins('https://example.github.io https://example.github.io'), ['https://example.github.io']);
});
