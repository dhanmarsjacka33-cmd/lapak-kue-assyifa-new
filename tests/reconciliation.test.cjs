const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');

function loadOperationReconciliation(fixtures) {
  const source = fs.readFileSync(path.join(root, 'gas/OperationsService.gs'), 'utf8');
  const context = {
    opStockForOutlet_: () => fixtures.stock,
    opLatestDispositionProposals_: () => fixtures.proposals,
    mdFind_: (table, key, id) => {
      if (table === 'DailySales') return fixtures.sales;
      if (table === 'Products') return fixtures.products[id] || null;
      return null;
    },
    dbReadObjects_: (table) => table === 'DailySalesLines' ? fixtures.lines : []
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
  assert.equal(shortReturn.issues.some((issue) => issue.code === 'RETURN_SHORTAGE'), true);
});

test('operating profit subtracts Beli Putus capital, supplier rights and expenses exactly once', () => {
  const source = fs.readFileSync(path.join(root, 'gas/FinanceService.gs'), 'utf8');
  const context = {
    dbReadObjects_: (table) => {
      const data = {
        OutletDays: [{ outlet_day_id: 'day-1', outlet_id: 'outlet-1', business_date: '2026-12-31', status: 'CLOSED' }],
        DailySales: [{ daily_sales_id: 'sales-1', outlet_day_id: 'day-1', status: 'APPROVED', gross_sales_amount: 1000 }],
        StockReceipts: [
          { receipt_id: 'receipt-a', outlet_id: 'outlet-1', outlet_day_id: 'day-1', procurement_type_snapshot: 'BUY_PUTUS', qty_received: 10, capital_unit_cost_snapshot: 20 },
          { receipt_id: 'receipt-b', outlet_id: 'outlet-1', outlet_day_id: 'day-1', procurement_type_snapshot: 'TITIP_JUAL', qty_received: 5, capital_unit_cost_snapshot: '' }
        ],
        DailySalesLines: [{ sales_line_id: 'line-1', daily_sales_id: 'sales-1', product_id: 'product-1', qty_sold: 5 }],
        SalesSourceAllocations: [
          { sales_line_id: 'line-1', receipt_id: 'receipt-b', procurement_type_snapshot: 'TITIP_JUAL', supplier_right_amount: 100 }
        ],
        Expenses: [{ expense_id: 'expense-1', outlet_day_id: 'day-1', amount: 50 }]
      };
      return data[table] || [];
    },
    opReadCommitted_: (table) => table === 'StockMovements' ? [
      { receipt_id: 'receipt-a', outlet_day_id: 'day-1', movement_type: 'EXPIRED_LOSS', qty_delta: -2, responsible_party: 'BUSINESS' }
    ] : [],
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
