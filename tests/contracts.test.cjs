const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const schema = require('../contracts/db-schema-v1.json');
const contract = require('../contracts/api-contract-v1.json');

const tableMap = new Map(schema.tables.map((table) => [table.name, table]));

test('database schema retains the 38 logical tables and 382 columns', () => {
  assert.equal(schema.tables.length, 38);
  const columns = schema.tables.reduce((sum, table) => sum + table.columns.length, 0);
  assert.equal(columns, 382);
  assert.equal(tableMap.size, 38, 'table names must be unique');
});

test('all sheets have unique column names and known key tables', () => {
  for (const table of schema.tables) {
    const names = table.columns.map((column) => column.name);
    assert.equal(new Set(names).size, names.length, `${table.name} has duplicate headers`);
    assert.ok(names.length > 0, `${table.name} must have headers`);
  }
  for (const [table, required] of Object.entries({
    Users: ['user_id', 'login_identifier', 'role', 'password_hash', 'password_salt'],
    Outlets: ['outlet_id', 'outlet_code', 'wallet_account_id'],
    StockReceipts: ['receipt_id', 'supplier_id', 'terms_id', 'request_id'],
    SalesSourceAllocations: ['allocation_id', 'sales_line_id', 'receipt_id'],
    RequestIdempotency: ['request_id', 'payload_hash', 'status'],
    UserSessions: ['session_id', 'token_hash', 'expires_at']
  })) {
    const fields = new Set(tableMap.get(table).columns.map((column) => column.name));
    for (const field of required) assert.ok(fields.has(field), `${table}.${field} missing`);
  }
});

test('API contract actions are unique and reserved order phase stays separate', () => {
  assert.ok(contract.actions.length > 0);
  assert.equal(new Set(contract.actions.map((action) => action.action)).size, contract.actions.length);
  const apiActionsSource = fs.readFileSync(path.join(root, 'gas/ApiActions.gs'), 'utf8');
  const apiRegistry = vm.runInNewContext(apiActionsSource + '\nAPI_ACTIONS', {});
  assert.equal(Object.keys(apiRegistry).length, contract.actions.length);
  const activeActions = new Set(contract.actions.map((action) => action.action));
  for (const reserved of contract.reservedPhaseTwoActions) {
    assert.equal(activeActions.has(reserved.action), false, reserved.action + ' must not be both active and reserved');
  }
  assert.ok(contract.actions.some((action) => action.action === 'orders.create'));
  assert.ok(contract.actions.some((action) => action.action === 'orders.status.update'));
  assert.ok(contract.actions.some((action) => action.action === 'orders.cancel'));
  assert.ok(contract.reservedPhaseTwoActions.some((action) => action.action === 'orders.payment.record'));
  assert.ok(contract.reservedPhaseTwoActions.some((action) => action.action === 'orders.payment.refund'));
});

test('login API contract matches loginIdentifier and bootstrap response ownership', () => {
  const login = contract.actions.find((action) => action.action === 'auth.login');
  assert.ok(login);
  assert.equal(login.payload.loginIdentifier, 'string');
  assert.equal(login.payload.username, undefined);
  assert.match(login.returns, /safe user summary/);
  assert.match(login.returns, /app\.bootstrap/);
});

test('master-data API contract matches frontend payloads and backend-supported enums', () => {
  const byAction = (name) => contract.actions.find((item) => item.action === name).payload;
  const outlet = byAction('outlets.save');
  assert.ok(outlet.openingWalletAmount);
  assert.ok(outlet.active);

  const employee = byAction('employees.save');
  assert.ok(employee.loginIdentifier);
  assert.ok(employee.initialPassword);
  assert.match(employee.payRates, /fullDayRate/);
  assert.match(employee.payRates, /halfDayRate/);
  assert.equal(employee.expectedVersion, undefined);

  const supplier = byAction('suppliers.save');
  assert.ok(supplier.address);
  assert.ok(supplier.supplierType);
  assert.equal(supplier.notes, undefined);

  const agreement = byAction('agreements.save');
  assert.match(agreement.procurementType, /TITIP_JUAL/);
  assert.match(agreement.leftoverPolicy, /EXPIRE_AT_CLOSE/);
  assert.equal(agreement.effectiveTo, undefined);
  assert.equal(agreement.expectedVersion, undefined);
});

test('GAS schema and API router are generated/present and schema matches JSON contract', () => {
  const schemaGs = fs.readFileSync(path.join(root, 'gas/DbSchema.gs'), 'utf8');
  const apiActions = fs.readFileSync(path.join(root, 'gas/ApiActions.gs'), 'utf8');
  const router = fs.readFileSync(path.join(root, 'gas/ApiRouter.gs'), 'utf8');
  assert.ok(schemaGs.includes('const DB_SCHEMA'));
  const generatedSchema = vm.runInNewContext(schemaGs + '\nDB_SCHEMA', {});
  assert.equal(JSON.stringify(generatedSchema), JSON.stringify(schema));
  for (const action of contract.actions) assert.ok(apiActions.includes(JSON.stringify(action.action)), `GAS action missing: ${action.action}`);
  assert.ok(router.includes('function bridgeDispatch(request)'));
  assert.ok(router.includes('BACKEND_ROUTE_MISSING'));
  assert.ok(router.includes('action: action'));
  assert.ok(router.includes('appVersion: APP_CONFIG.APP_VERSION'));
});

test('frontend mutation guard and persisted pending marker match the API contract', () => {
  const app = fs.readFileSync(path.join(root, 'frontend/js/app.js'), 'utf8');
  const declaration = app.match(/const MUTATING_ACTIONS = new Set\((\[[\s\S]*?\])\);/);
  assert.ok(declaration, 'frontend must explicitly identify mutating API actions');
  const frontendMutations = JSON.parse(declaration[1]).sort();
  const contractMutations = contract.actions.filter((action) => action.mutating).map((action) => action.action).sort();
  assert.deepEqual(frontendMutations, contractMutations);

  const transactionDeclaration = app.match(/const TRANSACTION_ACTIONS = new Set\((\[[\s\S]*?\])\);/);
  assert.ok(transactionDeclaration, 'only journaled mutations may persist pending transaction markers');
  const frontendTransactions = JSON.parse(transactionDeclaration[1]).sort();
  const contractTransactions = contract.actions.filter((action) =>
    action.mutating && !['auth.login', 'auth.logout', 'auth.changePassword'].includes(action.action)
  ).map((action) => action.action).sort();
  assert.deepEqual(frontendTransactions, contractTransactions);
  assert.ok(!frontendTransactions.includes('operations.status.get'));

  assert.ok(app.includes('PENDING_OPERATION_KEY_PREFIX'));
  assert.ok(app.includes('restorePendingOperation(state.user.userId)'));
  assert.ok(app.includes('PENDING_OPERATION_UNRESOLVED'));
  assert.ok(app.includes('action !== "auth.login"'));
  assert.ok(app.includes('action !== "auth.logout"'));
  assert.ok(app.includes('isSamePendingRetry'));
  assert.ok(app.includes('clearPendingOperation()'));
  assert.ok(app.includes('payload: null'));
  assert.ok(app.includes('state.pendingOperation.payload'));
  assert.ok(app.includes('error.retryable = Boolean(response.error && response.error.retryable)'));
  assert.ok(app.includes('error.uncertain = error.retryable || error.appCode === "RECOVERY_REQUIRED"'));
  assert.ok(app.includes('if (error.uncertain && TRANSACTION_ACTIONS.has(action))'));

  const persistStart = app.indexOf('function persistPendingOperation(pending)');
  const persistEnd = app.indexOf('function clearPendingOperation()', persistStart);
  assert.ok(persistStart >= 0 && persistEnd > persistStart);
  const persistFunction = app.slice(persistStart, persistEnd);
  assert.ok(persistFunction.includes('requestId: pending.requestId'));
  assert.ok(persistFunction.includes('action: pending.action'));
  assert.ok(persistFunction.includes('userId: pending.userId'));
  assert.ok(!persistFunction.includes('payload: pending.payload'), 'sensitive transaction payload must stay in memory only');
});

test('Admin recovery UI is wired to the read-only paginated API', () => {
  const index = fs.readFileSync(path.join(root, 'frontend/index.html'), 'utf8');
  const app = fs.readFileSync(path.join(root, 'frontend/js/app.js'), 'utf8');
  assert.ok(index.includes('data-app-view="recovery"'));

  const start = app.indexOf('async function renderAdminRecovery(root)');
  const end = app.indexOf('async function renderAdminDashboard(root)', start);
  assert.ok(start >= 0 && end > start, 'Admin recovery renderer must exist');
  const renderer = app.slice(start, end);
  assert.ok(renderer.includes('"operations.recovery.list"'));
  assert.ok(renderer.includes('nextOffset'));
  assert.ok(renderer.includes('hasMore'));
  assert.ok(renderer.includes('Muat 50 berikutnya'));
  assert.ok(renderer.includes('tidak melakukan retry atau rollback otomatis'));
  assert.doesNotMatch(renderer, /operations\.(?:replay|rollback|resolve)\./);
});

test('GAS source package workflow validates and packages the complete Apps Script project', () => {
  const workflow = fs.readFileSync(path.join(root, '.github/workflows/gas-package.yml'), 'utf8');
  assert.ok(workflow.includes('node-version: 20'));
  assert.ok(workflow.includes('run: npm run check'));
  assert.ok(workflow.includes('zip -r'));
  assert.ok(workflow.includes('gas'));
  assert.ok(workflow.includes('contracts/db-schema-v1.json'));
  assert.ok(workflow.includes('.claspignore'));
  assert.ok(workflow.includes('.clasp.json.example'));
  assert.ok(workflow.includes('package.json'));
  assert.ok(workflow.includes('docs/gas-sync-package.md'));
  assert.ok(workflow.includes('actions/upload-artifact@v4'));
  assert.ok(!workflow.includes('clasp push --force'), 'deployment packaging must not force-delete unknown remote files');
});

test('GitHub Pages deploy workflow must pass foundation checks before publishing', () => {
  const workflow = fs.readFileSync(path.join(root, '.github/workflows/pages.yml'), 'utf8');
  assert.ok(workflow.includes('node-version: 20'));
  const checkStep = workflow.indexOf('run: npm run check');
  const uploadStep = workflow.indexOf('Upload frontend only');
  assert.ok(checkStep >= 0 && uploadStep > checkStep, 'CI must complete before the Pages artifact is uploaded');
});

test('Apps Script manifest uses only required spreadsheet scope and V8 runtime', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'gas/appsscript.json'), 'utf8'));
  assert.equal(manifest.timeZone, 'Asia/Jakarta');
  assert.equal(manifest.runtimeVersion, 'V8');
  assert.deepEqual(manifest.oauthScopes, ['https://www.googleapis.com/auth/spreadsheets']);
  assert.equal(manifest.webapp.executeAs, 'USER_DEPLOYING');
  assert.equal(manifest.webapp.access, 'ANYONE_ANONYMOUS');
});

test('frontend never hardcodes a database ID or secrets', () => {
  const frontend = fs.readFileSync(path.join(root, 'frontend/js/config.js'), 'utf8');
  assert.ok(frontend.includes('https://script.google.com/macros/s/'));
  assert.ok(frontend.includes('/exec'));
  assert.match(frontend, /REQUEST_TIMEOUT_MS:\s*90000/);
  assert.ok(!frontend.includes('SPREADSHEET_ID'));
  assert.ok(!frontend.toLowerCase().includes('password_hash'));
});

test('pending transaction state survives status lookup until the same request resolves', () => {
  const app = fs.readFileSync(path.join(root, 'frontend/js/app.js'), 'utf8');
  assert.match(app, /state\.pendingOperation\.action === action/);
  assert.match(app, /state\.pendingOperation\.requestId === requestId/);
  assert.match(app, /status\.status === "FAILED_VALIDATION"/);
  assert.match(app, /status\.validationFailed/);
  assert.match(app, /operations\.status\.get/);
  assert.match(app, /state\.pendingOperation = null/);
});

test('GAS release archive filename derives from APP_VERSION instead of a hard-coded release', () => {
  const workflow = fs.readFileSync(path.join(root, '.github/workflows/gas-package.yml'), 'utf8');
  assert.match(workflow, /APP_VERSION=.*gas\/Config\.gs/);
  assert.match(workflow, /lapak-kue-assyifa-gas-v\$\{APP_VERSION\}-\$\{SHORT_SHA\}\.zip/);
  assert.doesNotMatch(workflow, /lapak-kue-assyifa-gas-v0\.5\.2-/);
});

test('frontend shell and cache versions agree while backend compatibility remains explicit', () => {
  const frontendConfig = fs.readFileSync(path.join(root, 'frontend/js/config.js'), 'utf8');
  const serviceWorker = fs.readFileSync(path.join(root, 'frontend/sw.js'), 'utf8');
  const cacheVersion = serviceWorker.match(/const CACHE_NAME = "lapak-kue-assyifa-shell-v([^"]+)"/);
  const visibleVersion = fs.readFileSync(path.join(root, 'frontend/index.html'), 'utf8').match(/Operasional v([0-9.]+)/);
  const requiredBackendVersion = frontendConfig.match(/REQUIRED_BACKEND_VERSION:\s*"([^"]+)"/);
  assert.ok(cacheVersion, 'PWA shell cache must carry an explicit version');
  assert.ok(visibleVersion, 'visible app version must be present');
  assert.equal(cacheVersion[1], visibleVersion[1], 'PWA shell cache and visible frontend versions must match');
  assert.ok(requiredBackendVersion, 'frontend must declare its minimum compatible GAS version');
  const backendConfig = vm.runInNewContext(fs.readFileSync(path.join(root, 'gas/Config.gs'), 'utf8') + '\nAPP_CONFIG', {});
  assert.equal(requiredBackendVersion[1], backendConfig.APP_VERSION, 'frontend compatibility gate must match backend release');
});

test('service worker caches only explicit PWA shell assets and preserves unrelated origin caches', async () => {
  const source = fs.readFileSync(path.join(root, 'frontend/sw.js'), 'utf8');
  const listeners = {};
  const origin = 'https://dhanmarsjacka33-cmd.github.io';
  const deletedCaches = [];
  const self = {
    location: { href: origin + '/lapak-kue-assyifa-new/sw.js', origin },
    addEventListener: (name, handler) => { listeners[name] = handler; },
    clients: { claim: () => Promise.resolve() },
    skipWaiting: () => Promise.resolve()
  };
  const shellCache = {
    addAll: () => Promise.resolve(),
    put: () => Promise.resolve(),
    match: () => Promise.resolve({ cached: true })
  };
  vm.runInNewContext(source, {
    self, URL, Promise, Response: { error: () => ({ error: true }) },
    caches: {
      open: () => Promise.resolve(shellCache),
      match: () => Promise.resolve({ cached: true }),
      keys: () => Promise.resolve([
        'lapak-kue-assyifa-shell-v0.4.0',
        'another-app-shell-v2',
        'lapak-kue-assyifa-shell-v0.5.1',
        'lapak-kue-assyifa-shell-v0.5.2'
      ]),
      delete: (key) => { deletedCaches.push(key); return Promise.resolve(true); }
    },
    fetch: () => Promise.resolve({ ok: true, type: 'basic', clone: () => ({ cachedCopy: true }) })
  });

  function isIntercepted(url, method) {
    let intercepted = false;
    listeners.fetch({
      request: { url, method },
      waitUntil() {},
      respondWith() { intercepted = true; }
    });
    return intercepted;
  }
  assert.equal(isIntercepted(origin + '/lapak-kue-assyifa-new/js/app.js', 'GET'), true);
  assert.equal(isIntercepted(origin + '/lapak-kue-assyifa-new/api/private-data', 'GET'), false);
  assert.equal(isIntercepted(origin + '/lapak-kue-assyifa-new/data.json', 'GET'), false);
  assert.equal(isIntercepted('https://script.google.com/macros/s/test/exec', 'GET'), false);
  assert.equal(isIntercepted(origin + '/lapak-kue-assyifa-new/index.html', 'POST'), false);

  let activation;
  listeners.activate({ waitUntil(promise) { activation = promise; } });
  await activation;
  assert.deepEqual(deletedCaches, [
    'lapak-kue-assyifa-shell-v0.4.0',
    'lapak-kue-assyifa-shell-v0.5.1',
    'lapak-kue-assyifa-shell-v0.5.2'
  ]);
});

test('service worker serves cached shell immediately and refreshes it in the background', async () => {
  const source = fs.readFileSync(path.join(root, 'frontend/sw.js'), 'utf8');
  const listeners = {};
  const origin = 'https://dhanmarsjacka33-cmd.github.io';
  const oldCached = { version: 'cached-old' };
  const latestNetwork = { version: 'network-latest' };
  let cached = oldCached;
  let networkOnline = true;
  let networkCalls = 0;
  let cacheWrites = 0;
  const shellCache = {
    put: async (request, response) => { cacheWrites += 1; cached = response; },
    match: async () => cached
  };
  const self = {
    location: { href: origin + '/lapak-kue-assyifa-new/sw.js', origin },
    addEventListener: (name, handler) => { listeners[name] = handler; },
    clients: { claim: () => Promise.resolve() },
    skipWaiting: () => Promise.resolve()
  };
  vm.runInNewContext(source, {
    self, URL, Promise, Response: { error: () => ({ error: true }) },
    caches: {
      open: async () => shellCache,
      match: async () => cached
    },
    fetch: async () => {
      networkCalls += 1;
      if (!networkOnline) throw new Error('offline');
      return { ok: true, type: 'basic', clone: () => latestNetwork, version: 'network-latest' };
    }
  });

  async function request(url) {
    let responsePromise;
    const background = [];
    const event = {
      request: { url, method: 'GET' },
      waitUntil(promise) { background.push(promise); },
      respondWith(promise) { responsePromise = promise; }
    };
    listeners.fetch(event);
    assert.ok(responsePromise, 'explicit shell request must be intercepted');
    const response = await responsePromise;
    await Promise.all(background);
    return response;
  }

  const onlineResponse = await request(origin + '/lapak-kue-assyifa-new/js/app.js');
  assert.equal(onlineResponse.version, 'cached-old', 'cached shell should be returned without waiting for the network refresh');
  assert.equal(networkCalls, 1);
  assert.equal(cacheWrites, 1);
  assert.equal(cached.version, 'network-latest', 'network response should refresh the shell cache in the background');

  networkOnline = false;
  const offlineResponse = await request(origin + '/lapak-kue-assyifa-new/js/app.js');
  assert.equal(offlineResponse.version, 'network-latest', 'last verified cached shell should remain available offline');
  assert.equal(networkCalls, 2);
});

test('bridge supports nested HtmlService frames with exact-origin messaging', () => {
  const bridge = fs.readFileSync(path.join(root, 'gas/Bridge.html'), 'utf8');
  const parent = fs.readFileSync(path.join(root, 'frontend/js/bridge-client.js'), 'utf8');
  const index = fs.readFileSync(path.join(root, 'frontend/index.html'), 'utf8');
  assert.ok(bridge.includes('event.source !== window.top'));
  assert.ok(bridge.includes('APP_ORIGINS.indexOf(event.origin) < 0'));
  assert.ok(bridge.includes('window.top.postMessage(payload, origin)'));
  assert.ok(parent.includes('_isFrameDescendant(event.source)'));
  assert.ok(parent.includes('event.source !== this.bridgeWindow'));
  assert.ok(parent.includes('this.bridgeWindow.postMessage('));
  assert.ok(parent.includes('[a-z0-9-]+-script\\.googleusercontent\\.com'));
  assert.ok(index.includes('https://*.googleusercontent.com'));
  assert.ok(!bridge.includes('postMessage(payload, "*")'));
  const inlineScript = bridge.match(/<script>([\s\S]*?)<\/script>/)[1].replace('<?!= appOriginJson ?>', '["https://example.github.io"]');
  assert.doesNotThrow(() => new vm.Script(inlineScript), 'GAS bridge inline JavaScript must parse');
});


test('bridge client accepts only the GAS frame tree and recognized Google iframe hosts', () => {
  const bridgeSource = fs.readFileSync(path.join(root, 'frontend/js/bridge-client.js'), 'utf8');
  const fakeWindow = { addEventListener() {}, removeEventListener() {} };
  const context = { window: fakeWindow, URL, crypto: {}, console };
  vm.runInNewContext(bridgeSource, context);
  const outerFrame = {};
  const innerBridge = { parent: outerFrame };
  const client = new fakeWindow.GasBridgeClient({
    url: 'https://script.google.com/macros/s/test/exec',
    iframe: { contentWindow: outerFrame },
    allowedOrigins: []
  });
  assert.equal(client._isFrameDescendant(innerBridge), true);
  assert.equal(client._isFrameDescendant({ parent: {} }), false);
  assert.equal(client._isAllowedBridgeOrigin('https://n-abc123-script.googleusercontent.com'), true);
  assert.equal(client._isAllowedBridgeOrigin('https://script.google.com'), true);
  assert.equal(client._isAllowedBridgeOrigin('https://evil.googleusercontent.com'), false);
  client.destroy();
});

test('master data API actions are implemented and routed', () => {
  const actions = fs.readFileSync(path.join(root, 'gas/ApiActions.gs'), 'utf8');
  const router = fs.readFileSync(path.join(root, 'gas/ApiRouter.gs'), 'utf8');
  const service = fs.readFileSync(path.join(root, 'gas/MasterDataService.gs'), 'utf8');
  for (const action of ['outlets.save', 'employees.list', 'employees.save', 'employees.disable', 'products.list', 'products.save', 'products.archive', 'suppliers.list', 'suppliers.save', 'suppliers.archive', 'agreements.list', 'agreements.save', 'agreements.deactivate']) {
    assert.ok(actions.includes(JSON.stringify(action)), 'API action missing: ' + action);
    assert.ok(router.includes('action === "' + action + '"'), 'API route missing: ' + action);
  }
  for (const fn of ['masterOutletsSave_', 'masterEmployeesList_', 'masterEmployeesSave_', 'masterEmployeesDisable_', 'masterProductsList_', 'masterProductsSave_', 'masterProductsArchive_', 'masterSuppliersList_', 'masterSuppliersSave_', 'masterSuppliersArchive_', 'masterAgreementsList_', 'masterAgreementsSave_', 'masterAgreementsDeactivate_']) {
    assert.ok(service.includes('function ' + fn), 'Master data handler missing: ' + fn);
  }
});

test('operations service implements routed attendance, stock, sales and report actions', () => {
  const router = fs.readFileSync(path.join(root, 'gas/ApiRouter.gs'), 'utf8');
  const service = fs.readFileSync(path.join(root, 'gas/OperationsService.gs'), 'utf8');
  for (const action of ['attendance.clockIn', 'attendance.clockOut', 'attendance.mine', 'attendance.list', 'stock.receive', 'stock.available', 'stock.damage.record', 'sales.draft.get', 'sales.draft.save', 'dailyReport.stockDisposition.save', 'dailyReport.submit', 'dailyReport.review', 'dailyReport.approve', 'dailyReport.reject', 'reports.daily.list', 'reports.supplier.get']) {
    assert.ok(router.includes('action === "' + action + '"'), 'API route missing: ' + action);
  }
  for (const fn of ['opAttendanceClockIn_', 'opAttendanceClockOut_', 'opAttendanceMine_', 'opStockReceive_', 'opStockAvailable_', 'opStockDamage_', 'opSalesDraftGet_', 'opSalesDraftSave_', 'opStockDispositionSave_', 'opDailyReportSubmit_', 'opDailyReportReview_', 'opDailyReportApprove_', 'opDailyReportReject_', 'opReportsDailyList_', 'opReportsSupplierGet_']) {
    assert.ok(service.includes('function ' + fn), 'Operations handler missing: ' + fn);
  }
  assert.ok(service.includes('function opBuildStockReconciliation_'));
  assert.ok(service.includes('quantityRemaining'));
  assert.ok(service.includes('CARRY_FORWARD_EVENT'));
  assert.ok(service.includes('DISPOSITION_PROPOSED'));
});

test('finance and payroll services are present and routed', () => {
  const router = fs.readFileSync(path.join(root, 'gas/ApiRouter.gs'), 'utf8');
  const finance = fs.readFileSync(path.join(root, 'gas/FinanceService.gs'), 'utf8');
  const payroll = fs.readFileSync(path.join(root, 'gas/PayrollService.gs'), 'utf8');
  for (const action of ['expenseCategories.list', 'expenseCategories.save', 'expenses.create', 'supplierPayments.create', 'cash.movement.create', 'cash.summary.get', 'cashAdvance.request', 'cashAdvance.review', 'cashAdvance.decide', 'cashAdvance.disburse', 'earnings.mine', 'earnings.adjust', 'earnings.withdrawal.request', 'earnings.withdrawal.pay', 'dashboard.summary.get']) {
    assert.ok(router.includes('action === "' + action + '"'), 'API route missing: ' + action);
  }
  for (const fn of ['financeExpenseCategoriesList_', 'financeExpenseCategoriesSave_', 'financeExpensesCreate_', 'financeSupplierPaymentsCreate_', 'financeCashMovementCreate_', 'financeCashSummaryGet_', 'financeDashboardSummary_']) {
    assert.ok(finance.includes('function ' + fn), 'Finance handler missing: ' + fn);
  }
  for (const fn of ['payrollCashAdvanceRequest_', 'payrollCashAdvanceReview_', 'payrollCashAdvanceDecide_', 'payrollCashAdvanceDisburse_', 'payrollEarningsMine_', 'payrollEarningsAdjust_', 'payrollWithdrawalRequest_', 'payrollWithdrawalPay_']) {
    assert.ok(payroll.includes('function ' + fn), 'Payroll handler missing: ' + fn);
  }
});

test('employee dashboard summary avoids admin-only finance aggregation and never falls back to all outlets', () => {
  const finance = fs.readFileSync(path.join(root, 'gas/FinanceService.gs'), 'utf8');
  const start = finance.indexOf('function financeDashboardSummary_(context, payload) {');
  const end = finance.indexOf('\n\nfunction financeProfitForOutletPeriod_', start);
  assert.ok(start >= 0 && end > start, 'Dashboard summary function must be present');
  const summary = finance.slice(start, end);
  const employeeStart = summary.indexOf('if (String(context.user.role) === "EMPLOYEE") {');
  const adminPathStart = summary.indexOf('if (outletId) assertOutletAccess_(context, outletId);');
  assert.ok(employeeStart >= 0 && adminPathStart > employeeStart, 'Employee path must return before Admin aggregation');
  const employeePath = summary.slice(employeeStart, adminPathStart);
  assert.match(employeePath, /payrollEmployeeOutlet_\(context\.user\.employee_id\)/);
  assert.match(employeePath, /assertOutletAccess_\(context, outletId\)/);
  assert.match(employeePath, /myEarningsBalance: payrollEmployeeBalance_\(context\.user\.employee_id\)/);
  assert.doesNotMatch(employeePath, /financeProfitForOutletPeriod_|CENTRAL_CASH|QRIS_CLEARING|DailyReports/);
  assert.doesNotMatch(employeePath, /dbReadObjects_\("Outlets"\)\.filter/);
});

test('hot-path backend readers avoid repeated nested scans and order reads are paginated', () => {
  const operations = fs.readFileSync(path.join(root, 'gas/OperationsService.gs'), 'utf8');
  const orders = fs.readFileSync(path.join(root, 'gas/OrderService.gs'), 'utf8');
  const master = fs.readFileSync(path.join(root, 'gas/MasterDataService.gs'), 'utf8');
  const finance = fs.readFileSync(path.join(root, 'gas/FinanceService.gs'), 'utf8');

  const stock = operations.slice(operations.indexOf('function opStockForOutlet_('), operations.indexOf('\nfunction opEnsureMoneyAccount_', operations.indexOf('function opStockForOutlet_(')));
  assert.match(stock, /productById/);
  assert.match(stock, /supplierById/);
  assert.doesNotMatch(stock, /receipts\.map[\s\S]*?products\.filter|receipts\.map[\s\S]*?suppliers\.filter/);

  const orderListStart = orders.indexOf('function ordersList_(');
  const orderListEnd = orders.indexOf('\nfunction ordersUpdateStatus_', orderListStart);
  const orderList = orders.slice(orderListStart, orderListEnd);
  assert.match(orderList, /limit: limit, offset: offset, total: total, hasMore:/);
  assert.match(orderList, /pageOrderIds/);
  assert.doesNotMatch(orderList, /outlets\.filter|products\.filter|lines\.filter/);

  const employeeListStart = master.indexOf('function masterEmployeesList_(');
  const employeeListEnd = master.indexOf('\nfunction masterEmployeesSave_', employeeListStart);
  const employeeList = master.slice(employeeListStart, employeeListEnd);
  assert.match(employeeList, /userByEmployee/);
  assert.match(employeeList, /accessByEmployee/);
  assert.match(employeeList, /outletById/);
  assert.match(employeeList, /ratesByEmployee/);
  assert.doesNotMatch(employeeList, /users\.filter|access\.filter|outlets\.filter|rates\.filter/);

  const payableStart = finance.indexOf('function financeSupplierPayablesList_(');
  const payableEnd = finance.indexOf('\nfunction financeSupplierPaymentsCreate_', payableStart);
  const payableList = finance.slice(payableStart, payableEnd);
  assert.match(payableList, /balanceBySupplier/);
  assert.doesNotMatch(payableList, /ledger\.filter/);
});

test('API actions, contract and router are synchronized', () => {
  const actionsSource = fs.readFileSync(path.join(root, 'gas/ApiActions.gs'), 'utf8');
  const router = fs.readFileSync(path.join(root, 'gas/ApiRouter.gs'), 'utf8');
  const actions = Array.from(actionsSource.matchAll(/^  "([^"]+)":/gm)).map((match) => match[1]).sort();
  const contractActions = contract.actions.map((action) => action.action).sort();
  assert.deepEqual(actions, contractActions);
  for (const action of contractActions) {
    assert.ok(router.includes('action === "' + action + '"'), 'API route missing: ' + action);
  }
});

test('order service reserves source stock and protects supplier cancellation without inventing payment recognition', () => {
  const service = fs.readFileSync(path.join(root, 'gas/OrderService.gs'), 'utf8');
  for (const token of ['ORDER_RESERVED', 'ORDER_RESERVATION_RELEASE', 'ORDER_CANNOT_CANCEL', 'SUPPLIER_CONFIRMATION_REQUIRED']) {
    assert.ok(service.includes(token), 'Order rule missing: ' + token);
  }
  assert.ok(service.includes('Financial recognition for customer orders remains intentionally inactive'));
  assert.ok(!service.includes('ORDER_SALE_ACCRUAL'));
});

test('safe schema migration appends new headers without deleting data', () => {
  const migration = fs.readFileSync(path.join(root, 'gas/DbMigration.gs'), 'utf8');
  assert.ok(migration.includes('expected.slice(actual.length)'));
  assert.ok(migration.includes('Preflight all sheets first'));
  assert.ok(migration.includes('SCHEMA_MISMATCH'));
  assert.ok(migration.includes('SCHEMA_HEADER_MISSING'));
  assert.ok(!migration.includes('deleteSheet('));
});

test('supplier settlement allocates original payable entries and records prepayments separately', () => {
  const finance = fs.readFileSync(path.join(root, 'gas/FinanceService.gs'), 'utf8');
  assert.ok(finance.includes('payable_entry_id: item.entry.payable_entry_id'));
  assert.ok(finance.includes('entry_type: "SUPPLIER_PREPAYMENT"'));
  assert.ok(finance.includes('paidFrom === "BANK"'));
  assert.ok(finance.includes('opEnsureMoneyAccount_(paidFrom, "")'));
});

test('employee workflows and role based frontend have matching destinations', () => {
  const app = fs.readFileSync(path.join(root, 'frontend/js/app.js'), 'utf8');
  const index = fs.readFileSync(path.join(root, 'frontend/index.html'), 'utf8');
  for (const id of ['adminNav', 'employeeNav', 'adminOperationalPanel', 'employeeModuleRoot']) {
    assert.ok(index.includes('id="' + id + '"'), 'Frontend root missing: ' + id);
  }
  for (const action of ['stock.plan.get', 'stock.plan.save', 'stock.receive', 'stock.damage.record', 'sales.draft.save', 'dailyReport.stockDisposition.save', 'dailyReport.submit', 'supplierPayments.create', 'expenses.create', 'cash.movement.create', 'cashAdvance.request', 'earnings.mine', 'earnings.withdrawal.request', 'orders.create', 'orders.status.update', 'orders.cancel']) {
    assert.ok(app.includes('"' + action + '"'), 'Frontend workflow missing: ' + action);
  }
});

test('admin service handlers exist for attendance review and supplier balances', () => {
  const attendance = fs.readFileSync(path.join(root, 'gas/AttendanceAdminService.gs'), 'utf8');
  const finance = fs.readFileSync(path.join(root, 'gas/FinanceService.gs'), 'utf8');
  assert.ok(attendance.includes('function opAttendanceList_'));
  assert.ok(finance.includes('function financeSupplierPayablesList_'));
});
