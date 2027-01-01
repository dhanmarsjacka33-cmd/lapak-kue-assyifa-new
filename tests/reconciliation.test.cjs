const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');

function loadOperationReconciliation(fixtures) {
  const source = fs.readFileSync(path.join(root, 'gas/OperationsService.gs'), 'utf8');
  const committedRequest = 'request-1';
  const stockReceipts = fixtures.stock.map((item) => ({
    receipt_id: item.stockReceiptId, outlet_id: 'outlet-1',
    product_id: item.productId, supplier_id: item.supplierId,
    procurement_type_snapshot: item.procurementType,
    capital_unit_cost_snapshot: item.unitCost,
    supplier_entitlement_snapshot: item.supplierEntitlement,
    leftover_policy_snapshot: item.leftoverPolicy,
    qty_received: item.quantityAvailable,
    request_id: committedRequest
  }));
  const stockMovements = fixtures.stock.map((item) => ({
    stock_movement_id: 'receipt-move-' + item.stockReceiptId,
    receipt_id: item.stockReceiptId, outlet_day_id: 'day-1',
    movement_type: 'RECEIPT', qty_delta: item.quantityAvailable,
    request_id: committedRequest, created_at: '2026-12-31T06:00:00+07:00'
  })).concat((fixtures.proposals || []).map((item, index) => ({
    stock_movement_id: 'proposal-' + index, receipt_id: item.stockReceiptId,
    outlet_day_id: 'day-1', movement_type: 'DISPOSITION_PROPOSED',
    qty_delta: 0, reference_type: 'OUTLET_DAY_DISPOSITION',
    reference_id: 'day-1',
    reason: JSON.stringify({ disposition: item.disposition, quantityRemaining: item.quantityRemaining, quantityReturned: item.quantityReturned }),
    request_id: committedRequest, created_at: '2026-12-31T17:00:00+07:00'
  })));
  const context = {
    dbReadObjects_: (table) => {
      if (table === 'RequestIdempotency') return [{ request_id: committedRequest, status: 'COMMITTED' }];
      if (table === 'StockReceipts') return stockReceipts;
      if (table === 'StockMovements') return stockMovements;
      if (table === 'DailySalesLines') return (fixtures.lines || []).map((row) => Object.assign({ request_id: committedRequest }, row));
      if (table === 'Products') return Object.values(fixtures.products || {});
      if (table === 'Suppliers') return Object.values(fixtures.suppliers || {});
      return [];
    },
    mdFind_: (table, key, id) => {
      if (table === 'DailySales') return fixtures.sales;
      if (table === 'Products') return fixtures.products[id] || null;
      return null;
    }
  };
  vm.runInNewContext(source, context);
  return context.opBuildStockReconciliation_('outlet-1', 'day-1', 'sales-1');
}

test('source reconciliation works without FIFO and keeps one product across multiple suppliers', () => {
  const result = loadOperationReconciliation({
    stock: [
      { stockReceiptId: 'receipt-a', productId: 'product-1', productName: 'Roti Cokelat', supplierId: 'supplier-a', supplierName: 'Pemasok A', procurementType: 'BUY_PUTUS', quantityAvailable: 8, leftoverPolicy: 'EXPIRE_AT_CLOSE', unitCost: 2000, supplierEntitlement: null },
      { stockReceiptId: 'receipt-b', productId: 'product-1', productName: 'Roti Cokelat', supplierId: 'supplier-b', supplierName: 'Supplier B', procurementType: 'TITIP_JUAL', quantityAvailable: 5, leftoverPolicy: 'CARRY_ALLOWED', unitCost: null, supplierEntitlement: 2500 }
    ],
    proposals: [
      { stockReceiptId: 'receipt-a', quantityRemaining: 3, quantityReturned: 0, disposition: 'WRITE_OFF' },
      { stockReceiptId: 'receipt-b', quantityRemaining: 2, quantityReturned: 0, disposition: 'CARRY_NEXT_DAY' }
    ],
    sales: { daily_sales_id: 'sales-1' },
    lines: [{ daily_sales_id: 'sales-1', product_id: 'product-1', qty_sold: 8 }],
    products: { 'product-1': { product_id: 'product-1', product_name: 'Roti Cokelat' } }
  });
  assert.equal(result.issues.length, 0);
  assert.equal(result.sources.length, 2);
  assert.equal(result.sources[0].quantitySold, 5);
  assert.equal(result.sources[1].quantitySold, 3);
  assert.equal(result.productTotals['product-1'], 8);
});

test('source reconciliation blocks approval when source-derived sold total differs from sales', () => {
  const result = loadOperationReconciliation({
    stock: [
      { stockReceiptId: 'receipt-a', productId: 'product-1', productName: 'Roti', supplierId: 'supplier-a', supplierName: 'Supplier A', procurementType: 'BUY_PUTUS', quantityAvailable: 8, leftoverPolicy: 'EXPIRE_AT_CLOSE', unitCost: 2000, supplierEntitlement: null }
    ],
    proposals: [{ stockReceiptId: 'receipt-a', quantityRemaining: 3, quantityReturned: 0, disposition: 'WRITE_OFF' }],
    sales: { daily_sales_id: 'sales-1' },
    lines: [{ daily_sales_id: 'sales-1', product_id: 'product-1', qty_sold: 6 }],
    products: { 'product-1': { product_id: 'product-1', product_name: 'Roti' } }
  });
  assert.equal(result.issues.length, 1);
  assert.equal(result.issues[0].code, 'SALES_STOCK_MISMATCH');
  assert.equal(result.issues[0].difference, -1);
});

test('source reconciliation blocks an incomplete count and incomplete supplier return', () => {
  const incomplete = loadOperationReconciliation({
    stock: [
      { stockReceiptId: 'receipt-a', productId: 'product-1', productName: 'Roti', supplierId: 'supplier-a', supplierName: 'Supplier A', procurementType: 'TITIP_JUAL', quantityAvailable: 8, leftoverPolicy: 'EXPIRE_AT_CLOSE', unitCost: null, supplierEntitlement: 2500 }
    ],
    proposals: [],
    sales: { daily_sales_id: 'sales-1' },
    lines: [{ daily_sales_id: 'sales-1', product_id: 'product-1', qty_sold: 0 }],
    products: { 'product-1': { product_id: 'product-1', product_name: 'Roti' } }
  });
  assert.equal(incomplete.issues[0].code, 'SOURCE_NOT_COUNTED');

  const shortReturn = loadOperationReconciliation({
    stock: [
      { stockReceiptId: 'receipt-a', productId: 'product-1', productName: 'Roti', supplierId: 'supplier-a', supplierName: 'Supplier A', procurementType: 'TITIP_JUAL', quantityAvailable: 8, leftoverPolicy: 'EXPIRE_AT_CLOSE', unitCost: null, supplierEntitlement: 2500 }
    ],
    proposals: [{ stockReceiptId: 'receipt-a', quantityRemaining: 5, quantityReturned: 3, disposition: 'RETURN_TO_SUPPLIER' }],
    sales: { daily_sales_id: 'sales-1' },
    lines: [{ daily_sales_id: 'sales-1', product_id: 'product-1', qty_sold: 3 }],
    products: { 'product-1': { product_id: 'product-1', product_name: 'Roti' } }
  });
  assert.equal(shortReturn.issues.some((issue) => issue.code === 'RETURN_SHORTAGE'), false);
  assert.equal(shortReturn.sources[0].quantityReturned, 3);
  assert.equal(shortReturn.warnings.some((warning) => warning.code === 'RETURN_SHORTAGE'), true);
  assert.equal(shortReturn.warnings.find((warning) => warning.code === 'RETURN_SHORTAGE').quantity, 2);
});

test('finalizing a partial supplier return records returned quantity and shortage separately', () => {
  const source = fs.readFileSync(path.join(root, 'gas/OperationsService.gs'), 'utf8');
  const start = source.indexOf('function opFinalizeDispositions_(');
  const end = source.indexOf('\nfunction opPostApprovedSales_', start);
  assert.ok(start >= 0 && end > start, 'stock disposition finalizer must exist');

  const movements = [];
  let id = 0;
  const context = {
    opBuildStockReconciliation_: () => ({
      issues: [],
      sources: [{
        stockReceiptId: 'receipt-1',
        quantityRemaining: 5,
        quantityReturned: 3,
        disposition: 'RETURN_TO_SUPPLIER',
        procurementType: 'TITIP_JUAL'
      }]
    }),
    dbAppendObjects_: (table, rows) => movements.push({ table, rows }),
    dbNewId_: () => 'movement-' + (++id),
    serverTimeIso_: () => '2026-12-31T21:00:00+07:00',
    appError_: (code, message) => Object.assign(new Error(message), { code })
  };
  vm.runInNewContext(source.slice(start, end) + '\nthis.opFinalizeDispositions_ = opFinalizeDispositions_;', context);
  const day = { outlet_day_id: 'day-1' };
  const result = context.opFinalizeDispositions_({ user: { user_id: 'admin-1' } }, day, { daily_sales_id: 'sales-1' }, 'request-1');

  assert.equal(result[0].quantityReturned, 3);
  assert.equal(result[0].shortage, 2);
  assert.deepEqual(movements.map((entry) => entry.rows[0].movement_type), ['RETURN_TO_SUPPLIER', 'RETURN_SHORTAGE']);
  assert.equal(movements[0].rows[0].qty_delta, -3);
  assert.equal(movements[1].rows[0].qty_delta, -2);
  assert.equal(movements[1].rows[0].responsible_party, 'OUTLET');
});

test('approved sales posting rejects blocking reconciliation before reading or writing money', () => {
  const source = fs.readFileSync(path.join(root, 'gas/OperationsService.gs'), 'utf8');
  const start = source.indexOf('function opPostApprovedSales_(');
  const end = source.indexOf('\nfunction opBuildAttendanceEarningsPlan_', start);
  assert.ok(start >= 0 && end > start, 'approved sales posting helper must exist');

  let readCount = 0;
  let writeCount = 0;
  const context = {
    opBuildStockReconciliation_: () => ({ issues: [{ code: 'SALES_STOCK_MISMATCH' }], sources: [] }),
    opReadCommitted_: () => { readCount += 1; return []; },
    dbAppendObjects_: () => { writeCount += 1; },
    appError_: (code, message) => Object.assign(new Error(message), { code })
  };
  vm.runInNewContext(source.slice(start, end) + '\nthis.opPostApprovedSales_ = opPostApprovedSales_;', context);
  assert.throws(
    () => context.opPostApprovedSales_({}, { outlet_id: 'outlet-1', outlet_day_id: 'day-1' }, { daily_sales_id: 'sales-1' }, 'request-1'),
    (error) => error.code === 'STOCK_RECONCILIATION_MISMATCH'
  );
  assert.equal(readCount, 0);
  assert.equal(writeCount, 0);
});

test('report approval preflight blocks stock issues and missing return notes before salary planning', () => {
  const source = fs.readFileSync(path.join(root, 'gas/OperationsService.gs'), 'utf8');
  const start = source.indexOf('function opReportApprovalPreflight_(day, sales, note) {');
  const end = source.indexOf('\nfunction opDailyReportApprove_', start);
  assert.ok(start >= 0 && end > start, 'approval preflight helper must exist');

  function loadPreflight(reconciliation, plan) {
    const calls = { attendancePlan: 0 };
    const context = {
      opBuildStockReconciliation_: () => reconciliation,
      opBuildAttendanceEarningsPlan_: () => { calls.attendancePlan += 1; return plan; },
      appError_: (code, message) => Object.assign(new Error(message), { code })
    };
    vm.runInNewContext(source.slice(start, end) + '\nthis.opReportApprovalPreflight_ = opReportApprovalPreflight_;', context);
    return { call: context.opReportApprovalPreflight_, calls };
  }

  const blocking = loadPreflight({ issues: [{ code: 'SOURCE_NOT_COUNTED' }], sources: [], warnings: [] }, []);
  assert.throws(() => blocking.call({ outlet_id: 'outlet-1', outlet_day_id: 'day-1' }, { daily_sales_id: 'sales-1' }, 'Catatan'), (error) => error.code === 'STOCK_RECONCILIATION_MISMATCH');
  assert.equal(blocking.calls.attendancePlan, 0);

  const shortage = loadPreflight({
    issues: [],
    sources: [{ disposition: 'RETURN_TO_SUPPLIER', quantityRemaining: 5, quantityReturned: 3 }],
    warnings: [{ code: 'RETURN_SHORTAGE', quantity: 2 }]
  }, []);
  assert.throws(() => shortage.call({ outlet_id: 'outlet-1', outlet_day_id: 'day-1' }, { daily_sales_id: 'sales-1' }, ''), (error) => error.code === 'VALIDATION_ERROR');
  assert.equal(shortage.calls.attendancePlan, 0);

  const accepted = loadPreflight({
    issues: [],
    sources: [{ disposition: 'RETURN_TO_SUPPLIER', quantityRemaining: 5, quantityReturned: 3 }],
    warnings: [{ code: 'RETURN_SHORTAGE', quantity: 2 }]
  }, [{ attendanceId: 'attendance-1', amount: 50000 }]);
  const result = accepted.call({ outlet_id: 'outlet-1', outlet_day_id: 'day-1' }, { daily_sales_id: 'sales-1' }, 'Supplier hanya menerima 3 dari 5');
  assert.equal(result.returnShortageCount, 1);
  assert.equal(result.attendanceEarningsPlan.length, 1);
  assert.equal(accepted.calls.attendancePlan, 1);
});

test('attendance salary plan validates every rate before any accrual write', () => {
  const source = fs.readFileSync(path.join(root, 'gas/OperationsService.gs'), 'utf8');
  const start = source.indexOf('function opBuildAttendanceEarningsPlan_(day) {');
  const end = source.indexOf('\nfunction opAccrueAttendance_', start);
  assert.ok(start >= 0 && end > start, 'attendance plan helper must exist');

  const day = { outlet_day_id: 'day-1', outlet_id: 'outlet-1', business_date: '2026-12-31' };
  const attendances = [
    { attendance_id: 'attendance-1', employee_id: 'employee-1', outlet_day_id: 'day-1', status: 'COMPLETED', shift_type: 'FULL' },
    { attendance_id: 'attendance-2', employee_id: 'employee-2', outlet_day_id: 'day-1', status: 'COMPLETED', shift_type: 'HALF' }
  ];
  const rates = [
    { employee_id: 'employee-1', outlet_id: 'outlet-1', valid_from: '2026-01-01', valid_to: '', full_day_rate: 100000, half_day_rate: 50000 }
  ];
  const context = {
    opReadCommitted_: (table) => table === 'Attendances' ? attendances : table === 'EmployeeEarningsLedger' ? [{ reference_id: 'attendance-1', entry_type: 'SALARY' }] : [],
    dbReadObjects_: () => rates,
    dateOnly_: (value) => String(value).slice(0, 10),
    appError_: (code, message) => Object.assign(new Error(message), { code })
  };
  vm.runInNewContext(source.slice(start, end) + '\nthis.opBuildAttendanceEarningsPlan_ = opBuildAttendanceEarningsPlan_;', context);
  assert.throws(() => context.opBuildAttendanceEarningsPlan_(day), (error) => error.code === 'VALIDATION_ERROR');

  rates.push({ employee_id: 'employee-2', outlet_id: 'outlet-1', valid_from: '2026-01-01', valid_to: '', full_day_rate: 100000, half_day_rate: 45000 });
  const plan = context.opBuildAttendanceEarningsPlan_(day);
  assert.equal(plan.length, 2);
  assert.equal(plan[0].alreadyAccrued, true);
  assert.equal(plan[1].amount, 45000);
  assert.equal(plan[1].alreadyAccrued, false);
});

test('report approval performs all blocking checks before posting cash, stock or salary entries', () => {
  const source = fs.readFileSync(path.join(root, 'gas/OperationsService.gs'), 'utf8');
  const approveStart = source.indexOf('function opDailyReportApprove_(context, payload, request) {');
  const approveEnd = source.indexOf('\nfunction opDailyReportReject_', approveStart);
  const approve = source.slice(approveStart, approveEnd);
  assert.ok(approveStart >= 0 && approveEnd > approveStart);
  assert.ok(approve.indexOf('opReportApprovalPreflight_(day, sales, note)') < approve.indexOf('opPostApprovedSales_('));
  assert.ok(approve.indexOf('opReportApprovalPreflight_(day, sales, note)') < approve.indexOf('opFinalizeDispositions_('));
  assert.ok(approve.indexOf('opReportApprovalPreflight_(day, sales, note)') < approve.indexOf('opAccrueAttendance_('));

  const postStart = source.indexOf('function opPostApprovedSales_(');
  const postEnd = source.indexOf('\nfunction opAccrueAttendance_', postStart);
  const post = source.slice(postStart, postEnd);
  assert.ok(post.indexOf('opBuildStockReconciliation_(') < post.indexOf('opEnsureMoneyAccount_('));
  assert.ok(post.indexOf('STOCK_RECONCILIATION_MISMATCH') < post.indexOf('opAppendMoney_('));
});

test('operating profit subtracts Beli Putus capital, supplier rights and expenses exactly once', () => {
  const operationsSource = fs.readFileSync(path.join(root, 'gas/OperationsService.gs'), 'utf8');
  const financeSource = fs.readFileSync(path.join(root, 'gas/FinanceService.gs'), 'utf8');
  const source = operationsSource + '\n' + financeSource;
  const data = {
    RequestIdempotency: [{ request_id: 'request-1', status: 'COMMITTED' }],
    OutletDays: [{ outlet_day_id: 'day-1', outlet_id: 'outlet-1', business_date: '2026-12-31', status: 'CLOSED' }],
    DailySales: [{ daily_sales_id: 'sales-1', outlet_day_id: 'day-1', status: 'APPROVED', gross_sales_amount: 1000, request_id: 'request-1' }],
    StockReceipts: [
      { receipt_id: 'receipt-a', outlet_id: 'outlet-1', outlet_day_id: 'day-1', procurement_type_snapshot: 'BUY_PUTUS', qty_received: 10, capital_unit_cost_snapshot: 20, request_id: 'request-1' },
      { receipt_id: 'receipt-b', outlet_id: 'outlet-1', outlet_day_id: 'day-1', procurement_type_snapshot: 'TITIP_JUAL', qty_received: 5, capital_unit_cost_snapshot: '', request_id: 'request-1' }
    ],
    DailySalesLines: [{ sales_line_id: 'line-1', daily_sales_id: 'sales-1', product_id: 'product-1', qty_sold: 5, request_id: 'request-1' }],
    SalesSourceAllocations: [
      { sales_line_id: 'line-1', receipt_id: 'receipt-b', procurement_type_snapshot: 'TITIP_JUAL', supplier_right_amount: 100, request_id: 'request-1' }
    ],
    Expenses: [{ expense_id: 'expense-1', outlet_day_id: 'day-1', amount: 50, request_id: 'request-1' }],
    StockMovements: [
      { receipt_id: 'receipt-a', outlet_day_id: 'day-1', movement_type: 'EXPIRED_LOSS', qty_delta: -2, responsible_party: 'BUSINESS', request_id: 'request-1' }
    ]
  };
  const context = {
    dbReadObjects_: (table) => data[table] || [],
    dateOnly_: (value) => String(value).slice(0, 10)
  };
  vm.runInNewContext(source, context);
  const result = context.financeProfitForOutletPeriod_('outlet-1', '2026-12-31', '2026-12-31');
  assert.equal(result.revenue, 1000);
  assert.equal(result.buyPutusCapitalCost, 200);
  assert.equal(result.buyPutusLeftoverLossIncluded, 40);
  assert.equal(result.supplierRights, 100);
  assert.equal(result.operationalExpenses, 50);
  assert.equal(result.operatingProfit, 650);
});


test('committed operation snapshots are reused and invalidated after journal or ledger writes', () => {
  const dbSource = fs.readFileSync(path.join(root, 'gas/Db.gs'), 'utf8');
  const operationsSource = fs.readFileSync(path.join(root, 'gas/OperationsService.gs'), 'utf8');
  const tables = {
    RequestIdempotency: [
      { request_id: 'r-1', status: 'COMMITTED' },
      { request_id: 'r-pending', status: 'PREPARED' }
    ],
    MoneyLedger: [
      { money_account_id: 'wallet-1', amount: 100, direction: 'IN', request_id: 'r-1' },
      { money_account_id: 'wallet-1', amount: 50, direction: 'OUT', request_id: 'r-pending' }
    ]
  };
  const reads = Object.create(null);
  const context = {};
  vm.runInNewContext(dbSource, context);
  context.dbReadObjects_ = (table) => {
    reads[table] = (reads[table] || 0) + 1;
    return (tables[table] || []).map((row) => Object.assign({}, row));
  };
  vm.runInNewContext(operationsSource, context);

  const first = context.opReadCommitted_('MoneyLedger');
  const second = context.opReadCommitted_('MoneyLedger');
  assert.equal(first.length, 1);
  assert.equal(second.length, 1);
  assert.equal(reads.RequestIdempotency, 1, 'Committed request journal should only be indexed once');
  assert.equal(reads.MoneyLedger, 1, 'Committed ledger rows should be filtered once');
  first[0].amount = 999;
  assert.equal(context.opReadCommitted_('MoneyLedger')[0].amount, 100, 'Consumers must not mutate the cached snapshot');

  tables.RequestIdempotency.push({ request_id: 'r-2', status: 'COMMITTED' });
  tables.MoneyLedger.push({ money_account_id: 'wallet-1', amount: 25, direction: 'IN', request_id: 'r-2' });
  context.dbInvalidateDerivedCaches_('RequestIdempotency');
  const afterCommit = context.opReadCommitted_('MoneyLedger');
  assert.equal(afterCommit.length, 2);
  assert.equal(reads.RequestIdempotency, 2);
  assert.equal(reads.MoneyLedger, 2);

  const firstBalance = context.opAccountBalances_()['wallet-1'];
  assert.equal(firstBalance, 125);
  context.dbInvalidateDerivedCaches_('MoneyLedger');
  tables.MoneyLedger.push({ money_account_id: 'wallet-1', amount: 10, direction: 'OUT', request_id: 'r-2' });
  const nextBalance = context.opAccountBalances_()['wallet-1'];
  assert.equal(nextBalance, 115, 'Ledger writes must invalidate the derived balance index');
});

