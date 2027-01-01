const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const read = (relativePath) => fs.readFileSync(path.join(root, relativePath), 'utf8');

function makeBridgeHarness() {
  const listeners = new Map();
  const sent = [];
  const iframeWindow = {
    postMessage(message, targetOrigin) {
      sent.push({ message, targetOrigin });
    }
  };
  const nestedFrame = {
    parent: iframeWindow,
    postMessage(message, targetOrigin) {
      sent.push({ message, targetOrigin });
    }
  };
  const iframe = { src: '', contentWindow: iframeWindow };
  let uuid = 0;
  const crypto = { randomUUID: () => 'bridge-request-' + (++uuid) };
  const window = {
    crypto,
    setTimeout,
    clearTimeout,
    addEventListener(type, handler) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(handler);
    },
    removeEventListener(type, handler) {
      if (listeners.has(type)) listeners.get(type).delete(handler);
    }
  };
  const context = { window, crypto, URL, Promise, Map, Set, Error };
  vm.runInNewContext(read('frontend/js/bridge-client.js'), context);
  return {
    Bridge: window.GasBridgeClient,
    iframe,
    iframeWindow,
    nestedFrame,
    sent,
    dispatch(event) {
      for (const handler of listeners.get('message') || []) handler(event);
    },
    listenerCount() {
      return (listeners.get('message') || new Set()).size;
    }
  };
}

async function connectHarness(harness, origin = 'https://abc-script.googleusercontent.com') {
  const bridge = new harness.Bridge({
    url: 'https://script.google.com/macros/s/test-deployment/exec',
    allowedOrigins: ['https://script.google.com'],
    timeoutMs: 500,
    iframe: harness.iframe
  });
  const connected = bridge.connect();
  assert.equal(harness.iframe.src, 'https://script.google.com/macros/s/test-deployment/exec');
  harness.dispatch({
    source: harness.nestedFrame,
    origin,
    data: { protocol: 1, type: 'BRIDGE_READY' }
  });
  await connected;
  return bridge;
}

function extractApiCall() {
  const source = read('frontend/js/app.js');
  const start = source.indexOf('  async function apiCall(');
  const end = source.indexOf('\n  async function selectView(', start);
  assert.ok(start >= 0 && end > start, 'apiCall function must remain present');
  return source.slice(start, end);
}

function makeApiCallHarness(request) {
  let nextRequestId = 0;
  const state = {
    api: { request },
    sessionToken: 'session-token',
    user: { userId: 'employee-1' },
    pendingOperation: null,
    mutationInFlight: null,
    masterLoadedAt: {}
  };
  const logoutButton = { disabled: false };
  const context = {
    state,
    transientReadCache: new Map(),
    transientReadCacheEpoch: 0,
    $: () => logoutButton,
    handleSessionAuthError: () => false,
    MUTATING_ACTIONS: new Set(['auth.login', 'auth.logout', 'sales.draft.save', 'orders.create', 'operations.status.get']),
    TRANSACTION_ACTIONS: new Set(['sales.draft.save', 'orders.create']),
    createRequestId: () => 'request-' + (++nextRequestId),
    persistPendingOperation: (pending) => { state.pendingOperation = pending; },
    clearPendingOperation: () => { state.pendingOperation = null; }
  };
  vm.runInNewContext(extractApiCall() + '\nthis.__apiCall = apiCall;', context);
  return { call: context.__apiCall, state, logoutButton };
}

test('bridge handshake accepts only an allowed descendant frame', async () => {
  const harness = makeBridgeHarness();
  const bridge = new harness.Bridge({
    url: 'https://script.google.com/macros/s/test-deployment/exec',
    allowedOrigins: ['https://script.google.com'],
    timeoutMs: 500,
    iframe: harness.iframe
  });
  const connected = bridge.connect();

  harness.dispatch({
    source: harness.iframeWindow,
    origin: 'https://attacker.example',
    data: { protocol: 1, type: 'BRIDGE_READY' }
  });
  assert.equal(bridge.ready, false);

  harness.dispatch({
    source: { parent: {} },
    origin: 'https://script.google.com',
    data: { protocol: 1, type: 'BRIDGE_READY' }
  });
  assert.equal(bridge.ready, false);

  harness.dispatch({
    source: harness.nestedFrame,
    origin: 'https://abc-script.googleusercontent.com',
    data: { protocol: 1, type: 'BRIDGE_READY' }
  });
  await connected;
  assert.equal(bridge.ready, true);
  assert.equal(bridge.bridgeOrigin, 'https://abc-script.googleusercontent.com');
  bridge.destroy();
});

test('bridge request uses exact origin and resolves only a matching response', async () => {
  const harness = makeBridgeHarness();
  const bridge = await connectHarness(harness);
  const expected = { ok: true, data: { total: 12000 } };
  const responsePromise = bridge.request({
    protocolVersion: 1,
    requestId: 'app-request-12345678',
    action: 'dashboard.summary.get',
    payload: { businessDate: '2026-12-31' }
  });

  assert.equal(harness.sent.length, 1);
  const sent = harness.sent[0];
  assert.equal(sent.targetOrigin, 'https://abc-script.googleusercontent.com');
  assert.equal(sent.message.type, 'API_REQUEST');
  assert.equal(sent.message.request.action, 'dashboard.summary.get');
  assert.equal(sent.message.request.requestId, 'app-request-12345678');

  harness.dispatch({
    source: harness.iframeWindow,
    origin: 'https://abc-script.googleusercontent.com',
    data: {
      protocol: 1,
      type: 'API_RESPONSE',
      bridgeRequestId: sent.message.bridgeRequestId,
      response: { ok: false, error: { message: 'wrong frame' } }
    }
  });
  harness.dispatch({
    source: harness.nestedFrame,
    origin: 'https://attacker.example',
    data: {
      protocol: 1,
      type: 'API_RESPONSE',
      bridgeRequestId: sent.message.bridgeRequestId,
      response: { ok: false, error: { message: 'wrong origin' } }
    }
  });

  harness.dispatch({
    source: harness.nestedFrame,
    origin: 'https://abc-script.googleusercontent.com',
    data: {
      protocol: 1,
      type: 'API_RESPONSE',
      bridgeRequestId: sent.message.bridgeRequestId,
      response: expected
    }
  });
  assert.deepEqual(await responsePromise, expected);
  bridge.destroy();
});

test('bridge rejects malformed requests and removes its message listener on destroy', async () => {
  const harness = makeBridgeHarness();
  const bridge = await connectHarness(harness);
  await assert.rejects(
    bridge.request({ protocolVersion: 2, requestId: 'x', action: 'bad', payload: {} }),
    /Format request tidak valid/
  );
  assert.equal(harness.listenerCount(), 1);
  bridge.destroy();
  assert.equal(harness.listenerCount(), 0);
});

test('ApiClient builds the documented request envelope and forwards the session token', async () => {
  let captured;
  const bridge = { request: (envelope) => { captured = envelope; return Promise.resolve({ ok: true }); } };
  const crypto = { randomUUID: () => 'api-request-id' };
  const window = { APP_CONFIG: { PROTOCOL_VERSION: 1 } };
  vm.runInNewContext(read('frontend/js/api-client.js'), { window, crypto });
  const api = new window.ApiClient(bridge);
  await api.request('attendance.clockIn', { outletId: 'outlet-1' }, 'session-1');
  assert.deepEqual(JSON.parse(JSON.stringify(captured)), {
    protocolVersion: 1,
    requestId: 'api-request-id',
    action: 'attendance.clockIn',
    payload: { outletId: 'outlet-1' },
    sessionToken: 'session-1'
  });
});

test('frontend blocks a second transaction while the first tap is still in flight', async () => {
  let resolveFirst;
  let callCount = 0;
  const harness = makeApiCallHarness(() => {
    callCount += 1;
    if (callCount > 1) return Promise.resolve({ ok: true, data: { saved: true } });
    return new Promise((resolve) => { resolveFirst = resolve; });
  });
  const first = harness.call('sales.draft.save', { outletId: 'outlet-1' });
  assert.equal(harness.state.mutationInFlight, 'request-1');

  await assert.rejects(
    harness.call('sales.draft.save', { outletId: 'outlet-1' }),
    /Transaksi lain sedang disimpan/
  );
  assert.equal(callCount, 1);

  resolveFirst({ ok: true, data: { saved: true } });
  assert.deepEqual(await first, { saved: true });
  assert.equal(harness.state.mutationInFlight, null);

  await harness.call('sales.draft.save', { outletId: 'outlet-1' });
  assert.equal(callCount, 2);
  assert.equal(harness.state.mutationInFlight, null);
});

test('uncertain transaction persists a pending marker and blocks a new request ID', async () => {
  const harness = makeApiCallHarness(async () => {
    const error = new Error('response timeout');
    error.uncertain = true;
    throw error;
  });
  await assert.rejects(harness.call('sales.draft.save', { total: 12000 }), /response timeout/);
  assert.equal(harness.state.mutationInFlight, null);
  assert.equal(harness.state.pendingOperation.requestId, 'request-1');
  assert.equal(harness.state.pendingOperation.payload.total, 12000);
  await assert.rejects(
    harness.call('sales.draft.save', { total: 12000 }),
    /Transaksi sebelumnya belum jelas statusnya/
  );
});

test('logout is disabled during a write and pending marker keeps the initiating user', async () => {
  let rejectWrite;
  const harness = makeApiCallHarness(() => new Promise((resolve, reject) => { rejectWrite = reject; }));
  const write = harness.call('sales.draft.save', { total: 12000 });
  assert.equal(harness.logoutButton.disabled, true);

  // Simulate an auth-state transition while the request is still unresolved.
  harness.state.user = null;
  const error = new Error('response timeout');
  error.uncertain = true;
  rejectWrite(error);

  await assert.rejects(write, /response timeout/);
  assert.equal(harness.logoutButton.disabled, false);
  assert.equal(harness.state.pendingOperation.userId, 'employee-1');
});

test('HTML/PWA assets preserve mobile and security foundations', () => {
  const html = read('frontend/index.html');
  const config = read('frontend/js/config.js');
  const sw = read('frontend/sw.js');
  const manifest = JSON.parse(read('frontend/manifest.webmanifest'));

  assert.match(html, /<html lang="id">/);
  assert.match(html, /name="viewport"[^>]*viewport-fit=cover/);
  assert.match(html, /content="default-src 'self'; script-src 'self'; style-src 'self'/);
  assert.match(html, /frame-src https:\/\/script\.google\.com/);
  assert.match(html, /id="loginIdentifier" name="loginIdentifier"/);
  assert.match(html, /id="connectionMessage" role="status" aria-live="polite"/);
  assert.match(html, /<script src="\.\/js\/config\.js" defer><\/script>[\s\S]*<script src="\.\/js\/app\.js" defer><\/script>/);

  assert.match(config, /https:\/\/script\.google\.com\/macros\/s\/.+\/exec/);
  assert.doesNotMatch(config, /SPREADSHEET_ID|password|api[_-]?key/i);
  assert.match(sw, /url\.origin !== self\.location\.origin/);
  assert.match(sw, /key\.startsWith\("lapak-kue-assyifa-shell-"\)/);
  assert.doesNotMatch(sw, /cache\.put\([^,]*api|sessionToken/i);

  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.start_url, './');
  assert.equal(manifest.scope, './');
  assert.equal(manifest.icons[0].type, 'image/svg+xml');
});

test('Admin reconciliation findings explain actionable stock and sales discrepancies', () => {
  const app = read('frontend/js/app.js');
  const start = app.indexOf('  function reconciliationFindingText(item) {');
  const end = app.indexOf('\n  function money(', start);
  assert.ok(start >= 0 && end > start, 'reconciliation finding formatter must exist');
  const context = {};
  vm.runInNewContext(app.slice(start, end) + '\nthis.reconciliationFindingText = reconciliationFindingText;', context);

  assert.match(context.reconciliationFindingText({ code: 'SOURCE_NOT_COUNTED', productName: 'Roti Cokelat', supplierName: 'Supplier A' }), /Belum dihitung: Roti Cokelat — Supplier A/);
  assert.match(context.reconciliationFindingText({ code: 'RETURN_SHORTAGE', productName: 'Roti', supplierName: 'Supplier B', quantity: 3 }), /3 unit .* belum diterima supplier/);
  assert.match(context.reconciliationFindingText({ code: 'SALES_STOCK_MISMATCH', productName: 'Donat', quantitySoldOnSales: 10, quantityDerivedFromSources: 8 }), /catatan penjualan 10 unit, hasil hitung sumber 8 unit/);
  assert.match(app, /const warnings = snap\.stockReconciliation && snap\.stockReconciliation\.warnings \|\| \[\]/);
  assert.match(app, /warnings\.map\(\(item\) => '<div class="data-row"><div class="data-row-main"><strong>Peringatan/);
});

test('frontend CSS includes accessible focus states and mobile touch target sizing', () => {
  const css = read('frontend/styles.css');
  assert.match(css, /:focus-visible/);
  assert.match(css, /\.nav-button\s*\{\s*min-height:\s*44px/);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
});

test('expired or revoked sessions return to login without discarding pending transaction markers', () => {
  const app = read('frontend/js/app.js');
  const start = app.indexOf('  function isSessionAuthErrorCode(code) {');
  const end = app.indexOf('\n  function showDashboard(', start);
  assert.ok(start >= 0 && end > start, 'session expiry helpers must exist');

  const removed = [];
  let loginShown = false;
  const dashboardClasses = [];
  const loginError = { textContent: '' };
  const context = {
    state: {
      sessionToken: 'expired-session',
      user: { userId: 'employee-1' },
      pendingOperation: { requestId: 'request-12345678', userId: 'employee-1' }
    },
    localStorage: { removeItem: (key) => removed.push(key) },
    $: (selector) => selector === '#dashboardPanel'
      ? { classList: { add: (name) => dashboardClasses.push(name) } }
      : loginError,
    showLogin: () => { loginShown = true; },
    showError: (element, message) => { element.textContent = message; },
    console
  };
  vm.runInNewContext(app.slice(start, end) + '\nthis.handleSessionAuthError = handleSessionAuthError;', context);

  assert.equal(context.handleSessionAuthError({ appCode: 'SESSION_EXPIRED' }), true);
  assert.equal(context.state.sessionToken, null);
  assert.equal(context.state.user, null);
  assert.deepEqual(removed, ['lapak.sessionToken']);
  assert.deepEqual(dashboardClasses, ['hidden']);
  assert.equal(loginShown, true);
  assert.match(loginError.textContent, /Silakan masuk kembali/);
  assert.equal(context.state.pendingOperation.requestId, 'request-12345678');

  const freshContext = {
    state: { sessionToken: 'valid-session', user: { userId: 'employee-2' }, pendingOperation: null },
    localStorage: { removeItem: () => { throw new Error('must not remove'); } },
    $: () => { throw new Error('must not touch DOM'); },
    showLogin: () => { throw new Error('must not show login'); },
    showError: () => { throw new Error('must not show error'); },
    console
  };
  vm.runInNewContext(app.slice(start, end) + '\nthis.handleSessionAuthError = handleSessionAuthError;', freshContext);
  assert.equal(freshContext.handleSessionAuthError({ appCode: 'VALIDATION_ERROR' }), false);
  assert.equal(freshContext.state.sessionToken, 'valid-session');
  assert.match(app, /catch \(error\) \{\s*handleSessionAuthError\(error\);/);
});

test('daily report submit uses the outlet and date selected in the closing form', () => {
  const app = read('frontend/js/app.js');
  const start = app.indexOf('  function applyClosingFormContext(form) {');
  const end = app.indexOf('\n  function syncClosingSourceRow(', start);
  assert.ok(start >= 0 && end > start, 'closing context helper must exist');
  const context = { state: { selectedOutletId: 'old-outlet', businessDate: '2026-01-01' } };
  vm.runInNewContext(app.slice(start, end) + '\nthis.applyClosingFormContext = applyClosingFormContext;', context);

  const values = { outletId: 'selected-outlet', businessDate: '2026-12-31' };
  const form = { querySelector(selector) {
    if (selector === '[name="outletId"]') return { value: values.outletId };
    if (selector === '[name="businessDate"]') return { value: values.businessDate };
    return null;
  } };
  const result = context.applyClosingFormContext(form);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), values);
  assert.equal(context.state.selectedOutletId, 'selected-outlet');
  assert.equal(context.state.businessDate, '2026-12-31');
  assert.match(app, /const closingContext = applyClosingFormContext\(\$\("#closingForm"\)\);\s*await apiCall\("dailyReport\.submit", closingContext\)/);
});

test('closing inventory keeps return quantities inside remaining stock and disables return when carrying', () => {
  const app = read('frontend/js/app.js');
  const start = app.indexOf('  function syncClosingSourceRow(row) {');
  const end = app.indexOf('\n  function setModuleStatus(', start);
  assert.ok(start >= 0 && end > start, 'closing source synchronizer must exist');
  const context = {};
  vm.runInNewContext(app.slice(start, end) + '\nthis.syncClosingSourceRow = syncClosingSourceRow;', context);

  function createRow(procurementType, remaining, returned, disposition) {
    const fields = {
      remaining: { value: remaining, max: '8' },
      returned: { value: returned, max: '8', disabled: false },
      sold: { value: '8' },
      disposition: disposition === null ? null : { value: disposition }
    };
    return {
      fields,
      dataset: { procurementType },
      querySelector(selector) {
        if (selector === '[name^="remaining-"]') return fields.remaining;
        if (selector === '[name^="returned-"]') return fields.returned;
        if (selector === '[name^="sold-"]') return fields.sold;
        if (selector === '[name^="disposition-"]') return fields.disposition;
        return null;
      }
    };
  }

  const carry = createRow('TITIP_JUAL', '3', '2', 'CARRY_NEXT_DAY');
  context.syncClosingSourceRow(carry);
  assert.equal(carry.fields.returned.disabled, true);
  assert.equal(carry.fields.returned.value, '0');
  assert.equal(carry.fields.returned.max, '3');
  assert.equal(carry.fields.sold.value, '5');

  carry.fields.disposition.value = 'RETURN_TO_SUPPLIER';
  carry.fields.returned.value = '7';
  context.syncClosingSourceRow(carry);
  assert.equal(carry.fields.returned.disabled, false);
  assert.equal(carry.fields.returned.value, '3');
  assert.equal(carry.fields.returned.max, '3');

  const buyPutus = createRow('BUY_PUTUS', '4', '0', null);
  context.syncClosingSourceRow(buyPutus);
  assert.equal(buyPutus.fields.returned.disabled, true);
  assert.equal(buyPutus.fields.returned.value, '0');

  const soldOut = createRow('TITIP_JUAL', '0', '0', 'RETURN_TO_SUPPLIER');
  context.syncClosingSourceRow(soldOut);
  assert.equal(soldOut.fields.returned.disabled, true);
  assert.equal(soldOut.fields.returned.value, '0');
});


test('High-fidelity v2 shell provides role-aware desktop sidebar and mobile bottom navigation', () => {
  const html = read('frontend/index.html');
  const css = read('frontend/styles.css');
  const app = read('frontend/js/app.js');

  assert.match(html, /id="adminNav"/);
  assert.match(html, /id="employeeNav"/);
  assert.match(html, /id="employeeBottomNav"/);
  assert.match(html, /id="adminBottomNav"/);
  assert.match(html, /data-mobile-more-toggle/);
  assert.match(html, /id="profileSummary"/);
  assert.match(app, /function showDashboard\(data\)/);
  assert.match(app, /#employeeBottomNav/);
  assert.match(app, /#adminBottomNav/);
  assert.match(app, /function showAppView\(view\)/);
  assert.match(css, /\.app-layout\s*\{[\s\S]*grid-template-columns:\s*256px/);
  assert.match(css, /@media\s*\(max-width:\s*760px\)/);
  assert.match(css, /\.bottom-nav\s*\{/);
  assert.match(css, /\.nav-button\s*\{\s*min-height:\s*44px/);
});

test('Employee home, stock tabs, sales quantity controls, and closing wizard preserve live API actions', () => {
  const app = read('frontend/js/app.js');
  const css = read('frontend/styles.css');

  assert.match(app, /async function renderEmployeeHome\(root\)/);
  assert.match(app, /attendance\.clockIn/);
  assert.match(app, /attendance\.clockOut/);
  assert.match(app, /data-stock-tab="prep"/);
  assert.match(app, /data-stock-tab="receive"/);
  assert.match(app, /data-stock-tab="leftover"/);
  assert.match(app, /stock\.plan\.save/);
  assert.match(app, /stock\.receive/);
  assert.match(app, /stock\.damage\.record/);
  assert.match(app, /data-quantity-step="-1"/);
  assert.match(app, /data-quantity-step="1"/);
  assert.match(app, /sales\.draft\.save/);
  assert.match(app, /data-closing-step="1"/);
  assert.match(app, /data-closing-step="2"/);
  assert.match(app, /data-closing-step="3"/);
  assert.match(app, /data-closing-step="4"/);
  assert.match(app, /dailyReport\.stockDisposition\.save/);
  assert.match(app, /const closingContext = applyClosingFormContext\(\$\("#closingForm"\)\);\s*await apiCall\("dailyReport\.submit", closingContext\)/);
  assert.match(css, /\.stock-tabs\s*\{/);
  assert.match(css, /\.stepper\s*\.step\.active/);
});

test('Admin dashboard prioritizes report attention before business KPIs', () => {
  const app = read('frontend/js/app.js');
  const start = app.indexOf('  async function renderAdminDashboard(root) {');
  const end = app.indexOf('\n  async function renderEmployeeHome(', start);
  assert.ok(start >= 0 && end > start, 'Admin dashboard renderer must remain present');
  const dashboard = app.slice(start, end);
  assert.ok(dashboard.indexOf('Perlu perhatian') >= 0, 'attention queue heading must be rendered');
  assert.ok(dashboard.indexOf('reports.daily.list') >= 0, 'dashboard must read the current report queue');
  assert.ok(dashboard.indexOf('Perlu perhatian') < dashboard.indexOf('Ringkasan usaha'), 'attention queue must precede KPI summary');
  assert.match(dashboard, /outlet-grid/);
  assert.match(dashboard, /Kas gabungan tersedia/);
});


test('Admin report detail supports product, supplier and procurement-type drill-down filters', () => {
  const app = read('frontend/js/app.js');
  const css = read('frontend/styles.css');
  assert.match(app, /id="reportProductFilter"/);
  assert.match(app, /id="reportSupplierFilter"/);
  assert.match(app, /id="reportProcurementFilter"/);
  assert.match(app, /function applyReportDetailFilters\(\)/);
  assert.match(app, /report-source-row/);
  assert.match(app, /report-product-row/);
  assert.match(css, /\.report-detail-filter/);
});


test('frontend blocks an outdated GAS backend before opening operational views', () => {
  const config = read('frontend/js/config.js');
  const app = read('frontend/js/app.js');
  const sw = read('frontend/sw.js');
  const index = read('frontend/index.html');

  assert.match(config, /REQUIRED_BACKEND_VERSION:\s*"0\.5\.4"/);
  assert.match(app, /function assertBackendCompatibility\(bootstrapData\)/);
  assert.match(app, /assertBackendCompatibility\(boot\.data\)/);
  assert.match(app, /BACKEND_VERSION_MISMATCH/);
  assert.match(app, /error\.apiAction = action/);
  assert.match(app, /Backend GAS tidak memiliki route aktif untuk action/);
  assert.match(sw, /lapak-kue-assyifa-shell-v0\.6\.4/);
  assert.match(index, /Operasional v0\.6\.4/);
});

test('backend route mismatch no longer uses the misleading authentication/database placeholder', () => {
  const router = read('gas/ApiRouter.gs');
  assert.match(router, /BACKEND_ROUTE_MISSING/);
  assert.match(router, /action: action/);
  assert.match(router, /Sinkronkan seluruh file source folder gas/);
  assert.doesNotMatch(router, /Fondasi autentikasi dan database sedang diuji terlebih dahulu/);
});

test('Independent page requests run concurrently and session restore skips redundant auth.me', () => {
  const app = read('frontend/js/app.js');
  const connectStart = app.indexOf('  async function connect() {');
  const connectEnd = app.indexOf('\n  $("#loginForm")', connectStart);
  const connect = app.slice(connectStart, connectEnd);
  assert.ok(connect.includes('state.api.request("app.bootstrap"'));
  assert.equal(connect.includes('state.api.request("auth.me"'), false);

  const ranges = [
    ['renderAdminDashboard(root)', 'renderEmployeeHome(', ['dashboard.summary.get', 'reports.daily.list']],
    ['renderEmployeeHome(root)', 'renderEmployeeAttendance(', ['dashboard.summary.get', 'attendance.mine']],
    ['renderEmployeeStock(root)', 'function activateStockTab(', ['stock.plan.get', 'stock.available']],
    ['renderEmployeeSales(root)', 'function updateQuantityTotal(', ['products.list', 'sales.draft.get']],
    ['renderAdminFinance(root)', 'renderAdminStaff(', ['cash.summary.get', 'expenseCategories.list', 'supplierPayables.list']]
  ];
  for (const [startName, endName, actions] of ranges) {
    const start = app.indexOf('async function ' + startName);
    const end = app.indexOf(endName, start + 1);
    assert.ok(start >= 0 && end > start, startName + ' must remain present');
    const section = app.slice(start, end);
    const parallelLoader = startName === 'renderEmployeeHome(root)' ? 'Promise.allSettled(' : 'Promise.all(';
    assert.ok(section.includes(parallelLoader), startName + ' should load independent data without blocking the page');
    for (const action of actions) assert.ok(section.includes(action), startName + ' must retain ' + action);
  }
});

test('PWA app shell serves cached assets immediately and keeps operational text readable', () => {
  const sw = read('frontend/sw.js');
  const css = read('frontend/styles.css');
  assert.ok(sw.includes('v0.6.4'));
  assert.ok(sw.includes('caches.match(event.request)'));
  assert.ok(sw.includes('event.waitUntil(updatePromise.catch'));
  assert.ok(css.includes('.module-form input, .module-form select, .module-form textarea'));
  assert.ok(css.includes('font-size: 14px'));
  assert.ok(css.includes('.nav-button { font-size: 13px; }'));
  assert.ok(css.includes('.small-button { min-height: 42px; font-size: 12px; }'));
});

test('v0.6 shell keeps role-aware navigation, contextual page headings and accessible active states', () => {
  const html = read('frontend/index.html');
  const app = read('frontend/js/app.js');
  const css = read('frontend/styles.css');
  assert.match(html, /id="pageWelcome"/);
  assert.match(html, /class="nav-group"/);
  assert.match(html, /data-app-view="master-data"><span class="nav-icon"/);
  assert.match(html, /aria-label="Navigasi utama Admin"/);
  assert.match(html, /aria-label="Navigasi utama Karyawan"/);
  assert.match(app, /button\.setAttribute\("aria-current", "page"\)/);
  assert.match(app, /#pageWelcome/);
  assert.match(app, /const overflowViews = isAdmin/);
  assert.match(css, /Lapak Assyifa UI System v0\.6/);
  assert.match(css, /\.nav-group\s*\{/);
  assert.match(css, /\.bottom-nav button\.active/);
});

test('dashboard pages use one clear heading while other pages use their own module heading', () => {
  const app = read('frontend/js/app.js');
  const adminStart = app.indexOf('  async function renderAdminDashboard(root) {');
  const adminEnd = app.indexOf('\n  async function renderEmployeeHome(', adminStart);
  const employeeStart = adminEnd;
  const employeeEnd = app.indexOf('\n  async function renderEmployeeAttendance(', employeeStart);
  assert.ok(adminStart >= 0 && adminEnd > adminStart);
  assert.ok(employeeStart >= 0 && employeeEnd > employeeStart);
  assert.doesNotMatch(app.slice(adminStart,adminEnd), /moduleHeader\("Dashboard seluruh lapak"/);
  assert.doesNotMatch(app.slice(employeeStart,employeeEnd), /moduleHeader\("Aktivitas hari ini"/);
  assert.match(app, /const dashboardView = view === "admin-dashboard" \|\| view === "employee-home"/);
});

test('Admin dashboard translates operational states and exposes an actionable outlet status overview', () => {
  const app = read('frontend/js/app.js');
  const start = app.indexOf('  async function renderAdminDashboard(root) {');
  const end = app.indexOf('  async function renderEmployeeHome(', start);
  const dashboard = app.slice(start,end);
  assert.match(dashboard, /outlet-status-overview/);
  assert.match(dashboard, /Sedang beroperasi/);
  assert.match(dashboard, /Sudah ditutup/);
  assert.match(dashboard, /Belum dibuka/);
  assert.match(dashboard, /statusLabels/);
});

test('Admin report list groups report statuses and gives review detail a clear close action', () => {
  const app = read('frontend/js/app.js');
  assert.match(app, /dailyReportSummary/);
  assert.match(app, /report-summary-item is-waiting/);
  assert.match(app, /Menunggu pemeriksaan/);
  assert.match(app, /Perlu koreksi/);
  assert.match(app, /closeReportReview/);
  assert.match(app, /Tinjau laporan/);
});

test('Admin attendance dashboard limits the default list to the last 30 days without deleting history', () => {
  const app = read('frontend/js/app.js');
  const start = app.indexOf('  async function renderAdminStaff(root) {');
  const end = app.indexOf('  async function renderOrdersPlaceholder(', start);
  const staff = app.slice(start,end);
  assert.match(staff, /Date\.UTC\(dateParts\[0\], dateParts\[1\] - 1, dateParts\[2\] - 29\)/);
  assert.match(staff, /attendance\.list", \{ fromDate: attendanceFromDate, toDate: state\.businessDate \}\)/);
  assert.match(staff, /30 hari terakhir/);
  assert.doesNotMatch(staff, /fromDate: "2000-01-01"/);
});

test('Admin Master Data supports client-side search and active/inactive filtering without changing API actions', () => {
  const html = read('frontend/index.html');
  const app = read('frontend/js/app.js');
  const css = read('frontend/styles.css');
  assert.match(html, /id="masterSearch"/);
  assert.match(html, /id="masterStatusFilter"/);
  assert.match(html, /id="masterResultCount"/);
  assert.match(app, /const allRows = state\.master\[state\.view\] \|\| \[\]/);
  assert.match(app, /getMasterSearchText\(row\)\.includes\(query\)/);
  assert.match(app, /toLocaleLowerCase\("id"\)/);
  assert.match(app, /statusFilter === "INACTIVE"/);
  assert.match(app, /#masterSearch/);
  assert.match(css, /\.master-list-toolbar/);
});

test('Admin finance keeps balances separate and groups actions into a responsive workspace', () => {
  const app = read('frontend/js/app.js');
  const css = read('frontend/styles.css');
  const start = app.indexOf('  async function renderAdminFinance(root) {');
  const end = app.indexOf('  async function renderAdminStaff(', start);
  const finance = app.slice(start,end);
  assert.match(finance, /finance-balance-grid/);
  assert.match(finance, /finance-action-grid/);
  assert.match(finance, /cash\.movement\.create/);
  assert.match(finance, /supplierPayments\.create/);
  assert.match(finance, /expenses\.create/);
  assert.match(css, /\.finance-action-grid\s*\{/);
});

test('Employee home prioritizes attendance and shows a localized outlet status', () => {
  const app = read('frontend/js/app.js');
  const start = app.indexOf('  async function renderEmployeeHome(root) {');
  const end = app.indexOf('  async function renderEmployeeAttendance(', start);
  const home = app.slice(start,end);
  assert.match(home, /dayStatusLabels/);
  assert.match(home, /dayStatusText/);
  assert.match(home, /employeeHero\.before\(attendanceCard\)/);
  assert.match(home, /Absensi hari ini/);
  assert.match(home, /PENGHASILAN SAYA/);
  assert.doesNotMatch(home, /reportStatus/);
});

test('Employee stock context is applied before saving and tabs expose accessible state', () => {
  const app = read('frontend/js/app.js');
  const start = app.indexOf('  async function renderEmployeeStock(root) {');
  const end = app.indexOf('  async function renderEmployeeSales(', start);
  const stock = app.slice(start,end);
  assert.match(stock, /id="stockContextForm"/);
  assert.match(stock, /\$\("#stockContextForm"\)\.addEventListener\("submit"/);
  assert.match(stock, /state\.selectedOutletId = form\.querySelector\('\[name="outletId"\]'\)\.value/);
  assert.match(stock, /aria-pressed/);
  assert.match(stock, /id="stockPanelPrep"/);
  assert.match(stock, /id="stockPanelReceive"/);
  assert.match(stock, /id="stockPanelLeftover"/);
  assert.match(stock, /stock\.plan\.save/);
  assert.match(stock, /stock\.receive/);
  assert.match(stock, /stock\.damage\.record/);
});

test('Employee closing wizard announces the active step to assistive technology', () => {
  const app = read('frontend/js/app.js');
  const start = app.indexOf('    function activateClosingStep(step) {');
  const end = app.indexOf('  function renderEmployeeAdvance(', start);
  const closing = app.slice(start,end);
  assert.match(closing, /setAttribute\("aria-current", "step"\)/);
  assert.match(closing, /setAttribute\("aria-pressed", String\(current\)\)/);
  assert.match(closing, /dailyReport\.submit/);
});

test('Sales context changes reload the correct draft and protect unsaved product/payment input', () => {
  const app = read('frontend/js/app.js');
  const start = app.indexOf('  async function renderEmployeeSales(root) {');
  const end = app.indexOf('  async function renderEmployeeClosing(', start);
  const sales = app.slice(start,end);
  assert.match(sales, /id="salesContextForm"/);
  assert.match(sales, /salesContextForm.*submit|salesContextForm/);
  assert.match(sales, /sales\.draft\.get/);
  assert.match(sales, /hasUnsavedQuantities/);
  assert.match(sales, /hasUnsavedPayments/);
  assert.match(sales, /Ganti lapak\/tanggal dan buang perubahan tersebut/);
  assert.match(sales, /state\.selectedOutletId = nextOutletId/);
  assert.match(sales, /await renderEmployeeSales\(root\)/);
  assert.doesNotMatch(sales.slice(sales.indexOf('$("#salesForm").addEventListener("submit"')), /state\.selectedOutletId = form\.querySelector/);
});

test('Form labels are connected to their controls after dynamic views render', () => {
  const app = read('frontend/js/app.js');
  assert.match(app, /function bindFieldLabels\(scope\)/);
  assert.match(app, /label\.htmlFor = control\.id/);
  assert.match(app, /scope\.querySelectorAll\("\.field > label, \.module-form > label"\)/);
  assert.match(app, /bindFieldLabels\(root\)/);
  assert.match(app, /bindFieldLabels\(\$\("#editorPanel"\)\)/);
});

test('Mobile accessibility keeps touch targets, visible keyboard focus and reduced-motion support', () => {
  const css = read('frontend/styles.css');
  assert.match(css, /\.small-button \{ min-height:44px; \}/);
  assert.match(css, /\.text-link \{ min-height:44px;/);
  assert.match(css, /:focus-visible/);
  assert.match(css, /prefers-reduced-motion: reduce/);
  assert.match(css, /max-width:360px/);
  assert.match(css, /env\(safe-area-inset-bottom\)/);
});


test('rapid navigation keeps the latest selected menu and ignores stale server responses', () => {
  const app = read('frontend/js/app.js');
  assert.match(app, /viewRequestId:\s*0/);
  assert.match(app, /function isCurrentAppView\(view, requestId\)/);
  assert.match(app, /const requestId = \+\+state\.viewRequestId/);
  assert.match(app, /if \(!isCurrentAppView\(view, requestId\)\) return/);
  for (const route of ['admin-dashboard', 'reports', 'finance', 'staff', 'recovery', 'employee-home', 'attendance', 'stock', 'sales', 'closing', 'earnings', 'orders']) {
    assert.ok(app.includes('isCurrentAppView("' + route + '", renderRequestId)'), 'stale render guard missing for ' + route);
  }
  assert.match(app, /setAttribute\("aria-busy", "true"\)/);
  assert.match(app, /setAttribute\("aria-busy", "false"\)/);
});

test('master-data tabs ignore delayed responses from tabs no longer selected', () => {
  const app = read('frontend/js/app.js');
  assert.match(app, /masterViewRequestId:\s*0/);
  assert.match(app, /const requestId = \+\+state\.masterViewRequestId/);
  assert.match(app, /requestId !== state\.masterViewRequestId \|\| state\.activeAppView !== "master-data" \|\| state\.view !== view/);
});

test('read-only menu requests have a bounded retryable timeout while mutations retain the longer window', () => {
  const config = read('frontend/js/config.js');
  const app = read('frontend/js/app.js');
  const api = read('frontend/js/api-client.js');
  const bridge = read('frontend/js/bridge-client.js');
  assert.match(config, /READ_REQUEST_TIMEOUT_MS:\s*25000/);
  assert.match(app, /READ_REQUEST_TIMEOUT_MS \|\| 25000/);
  assert.match(app, /REQUEST_TIMEOUT_MS \|\| 90000/);
  assert.match(api, /this\.bridge\.request\(envelope, options \|\| \{\}\)/);
  assert.match(bridge, /Number\(options\.timeoutMs\) \|\| this\.timeoutMs/);
  assert.match(bridge, /error\.uncertain = options\.uncertain === true/);
});


test('master-data lists render in bounded batches and avoid rebuilding the full DOM on every search keystroke', () => {
  const app = read('frontend/js/app.js');
  const html = read('frontend/index.html');
  assert.match(app, /MASTER_ROWS_PER_PAGE = 40/);
  assert.match(app, /rows\.slice\(0, state\.masterVisibleCount\)/);
  assert.match(app, /masterVisibleCount \+= MASTER_ROWS_PER_PAGE/);
  assert.match(app, /new WeakMap\(\)/);
  assert.match(app, /setTimeout\(\(\) => renderEntityRows\(true\), 160\)/);
  assert.match(html, /id="masterLoadMoreButton"/);
  assert.match(html, /master-load-more-wrap/);
});

test('master-data tab changes reset visible rows and never expose an unbounded result render', () => {
  const app = read('frontend/js/app.js');
  assert.match(app, /state\.masterVisibleCount = 40;\s*state\.view = view/);
  assert.match(app, /state\.masterVisibleCount = 40;/);
  assert.match(app, /if \(loadMore\) \{[\s\S]*?loadMore\.hidden = remaining <= 0/);
});

test('customer order screen loads bounded pages and appends later pages without replacing the form', () => {
  const app = read('frontend/js/app.js');
  const start = app.indexOf('  async function renderOrdersPlaceholder(root) {');
  const end = app.indexOf('  function reportConnectionError(error)', start);
  const section = app.slice(start, end);
  assert.ok(start >= 0 && end > start);
  assert.match(section, /limit: pageLimit/);
  assert.match(section, /const pageLimit = 50/);
  assert.match(section, /orderList\.insertAdjacentHTML\("beforeend"/);
  assert.match(section, /data-app-view="orders"/);
  assert.match(section, /Muat pesanan lainnya/);
  assert.match(section, /Promise\.all\(/);
});

test('employee home renders usable navigation before waiting for independent dashboard reads', () => {
  const app = read('frontend/js/app.js');
  const config = read('frontend/js/config.js');
  const start = app.indexOf('  async function renderEmployeeHome(root) {');
  const end = app.indexOf('  async function renderEmployeeAttendance(root) {', start);
  const home = app.slice(start, end);
  assert.ok(start >= 0 && end > start);
  const shellIndex = home.indexOf('root.innerHTML =');
  const quickIndex = home.indexOf('quickHtml', shellIndex);
  const waitIndex = home.indexOf('Promise.allSettled(');
  assert.ok(shellIndex >= 0 && quickIndex > shellIndex && waitIndex > quickIndex,
    'Quick navigation must be visible before any dashboard request is awaited');
  assert.match(home, /Promise\.allSettled\(/);
  assert.doesNotMatch(home, /Promise\.all\(/);
  assert.match(home, /Muat ulang status absensi/);
  assert.match(home, /Coba muat ulang/);
  assert.match(config, /DASHBOARD_REQUEST_TIMEOUT_MS:\s*12000/);
  assert.match(app, /isEmployeeHomeRead[\s\S]*?DASHBOARD_REQUEST_TIMEOUT_MS/);
});

test('login returns bootstrap data in one request and frontend keeps old-backend fallback', () => {
  const auth = read('gas/AuthService.gs');
  const app = read('frontend/js/app.js');
  assert.match(auth, /sessionData\.outlets = authListOutlets_\(\{ user: bootstrapUser \}\)/);
  assert.match(auth, /lock\.releaseLock\(\);[\s\S]*sessionData\.outlets/);
  assert.match(auth, /appVersion:\s*APP_CONFIG\.APP_VERSION/);
  const start = app.indexOf('$("#loginForm").addEventListener("submit"');
  const end = app.indexOf('document.querySelectorAll(".tab-button")', start);
  const login = app.slice(start, end);
  assert.match(login, /Array\.isArray\(bootstrapData\.outlets\)/);
  assert.match(login, /state\.api\.request\("app\.bootstrap"/);
  assert.match(login, /assertBackendCompatibility\(bootstrapData\)/);
});

test('master and catalog reference data use short cache windows invalidated by confirmed writes', () => {
  const app = read('frontend/js/app.js');
  assert.match(app, /MASTER_TAB_CACHE_TTL_MS = 15000/);
  assert.match(app, /Date\.now\(\) - cachedAt < MASTER_TAB_CACHE_TTL_MS/);
  assert.match(app, /apiCallCached\("products\.list"/);
  assert.match(app, /apiCallCached\("suppliers\.list"/);
  assert.match(app, /transientReadCacheEpoch \+= 1/);
  assert.match(app, /state\.masterLoadedAt = \{\}/);
});

test('single-row Sheets updates use server-side exact key search and touch only the matching row', () => {
  const db = read('gas/Db.gs');
  const start = db.indexOf('function dbUpdateByKey_(');
  const end = db.indexOf('function dbReadFreshObjects_', start);
  const update = db.slice(start, end);
  assert.match(update, /createTextFinder\(String\(keyValue\)\)\.matchCase\(true\)\.matchEntireCell\(true\)\.findNext\(\)/);
  assert.match(update, /rowRange\.getValues\(\)/);
  assert.match(update, /rowRange\.setValues\(\[row\]\)/);
  assert.doesNotMatch(update, /getRange\(2, 1, lastRow - 1, headers\.length\)/);
});

test('GAS bridge connects automatically and login provides clear processing feedback', () => {
  const app = read('frontend/js/app.js');
  assert.match(app, /startAutoConnect = \(\) => connect\(\)\.catch\(reportConnectionError\)/);
  assert.match(app, /loginButton\.setAttribute\("aria-busy", "true"\)/);
  assert.match(app, /loginButton\.textContent = "Sedang masuk…"/);
});