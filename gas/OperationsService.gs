/*
 * Daily operations: attendance, source-based stock, sales drafts and daily reports.
 * Every write is wrapped by the request journal. No FIFO allocation is performed.
 */

function opCommittedRequestMap_() {
  const runtimeCache = typeof DB_RUNTIME_CACHE_ !== "undefined" ? DB_RUNTIME_CACHE_ : null;
  if (runtimeCache && runtimeCache.committedRequestMap) return runtimeCache.committedRequestMap;

  const committedIds = {};
  dbReadObjects_("RequestIdempotency").forEach(function (row) {
    if (row.status === "COMMITTED") committedIds[String(row.request_id)] = true;
  });
  if (runtimeCache) runtimeCache.committedRequestMap = committedIds;
  return committedIds;
}

function opReadCommitted_(tableName) {
  const runtimeCache = typeof DB_RUNTIME_CACHE_ !== "undefined" ? DB_RUNTIME_CACHE_ : null;
  const committedTables = runtimeCache && runtimeCache.committedTables;
  if (committedTables && Object.prototype.hasOwnProperty.call(committedTables, tableName)) {
    return committedTables[tableName].map(function (row) { return Object.assign({}, row); });
  }

  const committedIds = opCommittedRequestMap_();
  const rows = dbReadObjects_(tableName);
  const committedRows = [];
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    if (row.request_id && committedIds[String(row.request_id)]) committedRows.push(row);
  }
  if (committedTables) committedTables[tableName] = committedRows;
  return committedRows.map(function (row) { return Object.assign({}, row); });
}

function opEnsureOutletDay_(context, outletId, businessDate) {
  const outlet = assertOutletAccess_(context, outletId);
  const date = mdDate_(businessDate, "Tanggal operasional", mdToday_());
  const rows = dbReadObjects_("OutletDays");
  const existing = rows.filter(function (row) {
    return String(row.outlet_id) === String(outletId) && String(row.business_date).slice(0, 10) === date;
  })[0];
  if (existing) {
    if (existing.status === "CLOSED") throw appError_("REPORT_ALREADY_SUBMITTED", "Hari operasional sudah ditutup. Perubahan memerlukan koreksi Admin.");
    if (existing.status === "CLOSING") throw appError_("REPORT_ALREADY_SUBMITTED", "Laporan hari ini sedang menunggu pemeriksaan Admin.");
    return existing;
  }
  const olderOpen = rows.filter(function (row) {
    return String(row.outlet_id) === String(outletId) && String(row.business_date).slice(0, 10) < date && row.status !== "CLOSED";
  });
  if (olderOpen.length) throw appError_("VALIDATION_ERROR", "Selesaikan laporan hari sebelumnya sebelum memulai tanggal baru.");
  const day = {
    outlet_day_id: dbNewId_(), outlet_id: outlet.outlet_id, business_date: date,
    status: "OPEN", opening_wallet_amount: 0, opened_by: context.user.user_id,
    opened_at: serverTimeIso_(), closed_by: "", closed_at: "",
    unique_outlet_date: String(outlet.outlet_id) + "|" + date
  };
  dbAppendObjects_("OutletDays", [day]);
  return day;
}

function opFindOutletDay_(outletId, businessDate) {
  const date = String(businessDate).slice(0, 10);
  return dbFindOne_("OutletDays", function (row) {
    return String(row.outlet_id) === String(outletId) && String(row.business_date).slice(0, 10) === date;
  });
}

function opPositiveInteger_(value, label) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number <= 0) throw appError_("VALIDATION_ERROR", label + " harus berupa bilangan bulat lebih dari nol.");
  return number;
}

function opStockBalance_(receiptId, includeRequestId) {
  const committed = opCommittedRequestMap_();
  return dbReadObjects_("StockMovements").filter(function (row) {
    return String(row.receipt_id) === String(receiptId) &&
      (committed[String(row.request_id)] || (includeRequestId && String(row.request_id) === String(includeRequestId)));
  }).reduce(function (sum, row) { return sum + Number(row.qty_delta || 0); }, 0);
}

function opStockForOutlet_(outletId, includeRequestId) {
  const productById = Object.create(null);
  const supplierById = Object.create(null);
  dbReadObjects_("Products").forEach(function (row) { productById[String(row.product_id)] = row; });
  dbReadObjects_("Suppliers").forEach(function (row) { supplierById[String(row.supplier_id)] = row; });
  const receipts = opReadCommitted_("StockReceipts").filter(function (row) { return String(row.outlet_id) === String(outletId); });
  const committed = opCommittedRequestMap_();
  const balances = Object.create(null);
  dbReadObjects_("StockMovements").forEach(function (movement) {
    if (committed[String(movement.request_id)] || (includeRequestId && String(movement.request_id) === String(includeRequestId))) {
      const id = String(movement.receipt_id);
      balances[id] = (balances[id] || 0) + Number(movement.qty_delta || 0);
    }
  });
  const result = [];
  receipts.forEach(function (receipt) {
    const balance = Number(balances[String(receipt.receipt_id)] || 0);
    if (balance <= 0) return;
    const product = productById[String(receipt.product_id)];
    const supplier = supplierById[String(receipt.supplier_id)];
    result.push({
      stockReceiptId: String(receipt.receipt_id), outletDayId: String(receipt.outlet_day_id),
      productId: String(receipt.product_id), productName: product ? String(product.product_name) : "(produk tidak ditemukan)",
      supplierId: String(receipt.supplier_id || ""), supplierName: supplier ? String(supplier.supplier_name) : "Tanpa supplier eksternal",
      agreementId: String(receipt.terms_id), procurementType: String(receipt.procurement_type_snapshot),
      unitCost: receipt.capital_unit_cost_snapshot === "" ? null : Number(receipt.capital_unit_cost_snapshot || 0),
      supplierEntitlement: receipt.supplier_entitlement_snapshot === "" ? null : Number(receipt.supplier_entitlement_snapshot || 0),
      leftoverPolicy: String(receipt.leftover_policy_snapshot), quantityReceived: Number(receipt.qty_received || 0),
      quantityAvailable: balance, receivedAt: String(receipt.received_at || "")
    });
  });
  return result;
}

function opEnsureMoneyAccount_(accountType, outletId) {
  const existing = dbFindOne_("MoneyAccounts", function (row) {
    return String(row.account_type) === String(accountType) &&
      String(row.outlet_id || "") === String(outletId || "") && isTrue_(row.is_active);
  });
  if (existing) return existing;
  let name = accountType === "OUTLET_WALLET" ? "Dompet Lapak" :
    accountType === "QRIS_CLEARING" ? "Saldo QRIS/Transfer" :
    accountType === "CENTRAL_CASH" ? "Kas Pusat" : accountType === "BANK" ? "Rekening Bank Pusat" : "Akun Uang";
  if (outletId) {
    const outlet = mdFind_("Outlets", "outlet_id", outletId);
    if (outlet) name += " - " + outlet.outlet_name;
  }
  const row = {
    money_account_id: dbNewId_(), account_name: name,
    account_type: accountType, outlet_id: outletId || "", is_active: true
  };
  dbAppendObjects_("MoneyAccounts", [row]);
  return row;
}

function opAppendMoney_(accountId, outletDayId, entryType, direction, amount, method, referenceType, referenceId, userId, requestId, transferGroupId) {
  const id = dbNewId_();
  dbAppendObjects_("MoneyLedger", [{
    money_entry_id: id, money_account_id: accountId, outlet_day_id: outletDayId || "",
    entry_type: entryType, direction: direction, amount: amount,
    payment_method: method || "INTERNAL", reference_type: referenceType || "",
    reference_id: referenceId || "", transfer_group_id: transferGroupId || "",
    created_by: userId, created_at: serverTimeIso_(), request_id: requestId
  }]);
  return id;
}

function opAccountBalances_() {
  const runtimeCache = typeof DB_RUNTIME_CACHE_ !== "undefined" ? DB_RUNTIME_CACHE_ : null;
  if (runtimeCache && runtimeCache.accountBalances) return runtimeCache.accountBalances;

  const balances = Object.create(null);
  opReadCommitted_("MoneyLedger").forEach(function (row) {
    const accountId = String(row.money_account_id);
    const amount = Number(row.amount || 0);
    balances[accountId] = (balances[accountId] || 0) + (row.direction === "IN" ? amount : -amount);
  });
  if (runtimeCache) runtimeCache.accountBalances = balances;
  return balances;
}

function opAccountBalance_(accountId) {
  return Number(opAccountBalances_()[String(accountId)] || 0);
}

function opAttendanceClockIn_(context, payload, request) {
  if (String(context.user.role) !== "EMPLOYEE" || !context.user.employee_id) throw appError_("FORBIDDEN", "Absensi hanya dapat dicatat oleh akun karyawan.");
  return runIdempotentWrite_(request, context.user, function (requestId) {
    const outletId = mdText_(payload.outletId, "Lapak", 80, true);
    const date = mdDate_(payload.businessDate, "Tanggal kerja", mdToday_());
    const shift = String(payload.shiftType || "").toUpperCase();
    if (["FULL", "HALF"].indexOf(shift) < 0) throw appError_("VALIDATION_ERROR", "Pilih shift sehari penuh atau setengah hari.");
    const day = opEnsureOutletDay_(context, outletId, date);
    const exists = dbFindOne_("Attendances", function (row) {
      return String(row.employee_id) === String(context.user.employee_id) &&
        String(row.outlet_id) === outletId && String(row.business_date).slice(0, 10) === date &&
        row.status !== "CANCELLED";
    });
    if (exists) throw appError_("VALIDATION_ERROR", "Absensi untuk lapak dan tanggal ini sudah tercatat.");
    const attendance = {
      attendance_id: dbNewId_(), employee_id: context.user.employee_id,
      outlet_id: outletId, outlet_day_id: day.outlet_day_id, business_date: date,
      shift_type: shift, clock_in_at: serverTimeIso_(), clock_out_at: "",
      status: "OPEN", note: "", request_id: requestId
    };
    dbAppendObjects_("Attendances", [attendance]);
    auditLog_(context.user.user_id, "attendance.clockIn", "Attendances", attendance.attendance_id, null, { outletId: outletId, businessDate: date, shiftType: shift }, requestId);
    return { attendanceId: attendance.attendance_id, outletId: outletId, businessDate: date, shiftType: shift, clockInAt: attendance.clock_in_at, status: attendance.status };
  });
}

function opAttendanceClockOut_(context, payload, request) {
  if (String(context.user.role) !== "EMPLOYEE" || !context.user.employee_id) throw appError_("FORBIDDEN", "Absensi hanya dapat diubah oleh karyawan pemilik akun.");
  return runIdempotentWrite_(request, context.user, function (requestId) {
    const id = mdText_(payload.attendanceId, "ID absensi", 80, true);
    const attendance = mdFind_("Attendances", "attendance_id", id);
    if (!attendance || String(attendance.employee_id) !== String(context.user.employee_id)) throw appError_("NOT_FOUND", "Data absensi tidak ditemukan.");
    if (attendance.status !== "OPEN") throw appError_("VALIDATION_ERROR", "Absensi sudah diselesaikan.");
    const note = mdText_(payload.note, "Catatan", 300, false);
    const now = serverTimeIso_();
    dbUpdateRequired_("Attendances", "attendance_id", id, { clock_out_at: now, status: "COMPLETED", note: note });
    auditLog_(context.user.user_id, "attendance.clockOut", "Attendances", id, attendance, { status: "COMPLETED", note: note }, requestId);
    return { attendanceId: id, clockOutAt: now, status: "COMPLETED" };
  });
}

function opAttendanceMine_(context, payload) {
  if (String(context.user.role) !== "EMPLOYEE" || !context.user.employee_id) throw appError_("FORBIDDEN", "Riwayat absensi hanya tersedia untuk akun karyawan.");
  const fromDate = mdDate_(payload.fromDate, "Tanggal awal", "2000-01-01");
  const toDate = mdDate_(payload.toDate, "Tanggal akhir", mdToday_());
  if (fromDate > toDate) throw appError_("VALIDATION_ERROR", "Tanggal awal tidak boleh melebihi tanggal akhir.");
  const outletById = Object.create(null);
  dbReadObjects_("Outlets").forEach(function (outlet) { outletById[String(outlet.outlet_id)] = outlet; });
  return opReadCommitted_("Attendances").filter(function (row) {
    const date = String(row.business_date).slice(0, 10);
    return String(row.employee_id) === String(context.user.employee_id) && date >= fromDate && date <= toDate;
  }).map(function (row) {
    const outlet = outletById[String(row.outlet_id)];
    return { attendanceId: String(row.attendance_id), outletId: String(row.outlet_id), outletName: outlet ? String(outlet.outlet_name) : "", businessDate: String(row.business_date).slice(0, 10), shiftType: String(row.shift_type), clockInAt: String(row.clock_in_at), clockOutAt: String(row.clock_out_at || ""), status: String(row.status), note: String(row.note || "") };
  }).sort(function (a, b) { return b.businessDate.localeCompare(a.businessDate); });
}

function opStockReceive_(context, payload, request) {
  return runIdempotentWrite_(request, context.user, function (requestId) {
    const outletId = mdText_(payload.outletId, "Lapak", 80, true);
    const date = mdDate_(payload.businessDate, "Tanggal operasional", mdToday_());
    const productId = mdText_(payload.productId, "Produk", 80, true);
    const agreementId = mdText_(payload.agreementId, "Kesepakatan supplier", 80, true);
    const quantity = opPositiveInteger_(payload.quantity, "Jumlah diterima");
    const planLineId = mdText_(payload.stockPlanLineId, "Baris persiapan stok", 80, false);
    const planLine = planLineId ? mdFind_("StockPlanLines", "plan_line_id", planLineId) : null;
    if (planLineId && !planLine) throw appError_("NOT_FOUND", "Baris persiapan stok tidak ditemukan.");
    if (planLine && (String(planLine.product_id) !== productId || String(planLine.terms_id) !== agreementId)) throw appError_("VALIDATION_ERROR", "Produk atau kesepakatan tidak cocok dengan persiapan stok.");
    const previouslyReceived = planLine ? Number(planLine.qty_received || 0) : 0;
    const previouslyDamaged = planLine ? Number(planLine.qty_damaged_before_acceptance || 0) : 0;
    const previouslyRejected = planLine ? Number(planLine.qty_rejected || 0) : 0;
    const planned = planLine ? Number(planLine.qty_planned || 0) :
      (payload.plannedQuantity === undefined || payload.plannedQuantity === "" ? quantity : opPositiveInteger_(payload.plannedQuantity, "Jumlah rencana"));
    const damagedBefore = mdMoney_(payload.damagedBeforeAcceptance === undefined ? 0 : payload.damagedBeforeAcceptance, "Jumlah rusak sebelum diterima", true);
    const rejected = mdMoney_(payload.rejectedQuantity === undefined ? 0 : payload.rejectedQuantity, "Jumlah ditolak", true);
    const cumulativeAccounted = previouslyReceived + previouslyDamaged + previouslyRejected + quantity + damagedBefore + rejected;
    if (cumulativeAccounted > planned) throw appError_("VALIDATION_ERROR", "Akumulasi penerimaan + rusak + ditolak tidak boleh melebihi jumlah rencana.");
    if (payload.deliveryComplete !== false && cumulativeAccounted !== planned && !mdText_(payload.discrepancyReason, "Alasan selisih penerimaan", 500, true)) {
      throw appError_("VALIDATION_ERROR", "Alasan selisih jumlah rencana dan penerimaan wajib diisi.");
    }
    const day = opEnsureOutletDay_(context, outletId, date);
    const product = mdFind_("Products", "product_id", productId);
    if (!product || !isTrue_(product.is_active)) throw appError_("VALIDATION_ERROR", "Produk tidak aktif atau tidak ditemukan.");
    const terms = mdFind_("ProductSupplierTerms", "terms_id", agreementId);
    if (!terms || !isTrue_(terms.is_active) || String(terms.product_id) !== productId) throw appError_("AGREEMENT_INACTIVE", "Kesepakatan produk-supplier tidak aktif atau tidak cocok.");
    const validFrom = dateOnly_(terms.valid_from);
    const validTo = terms.valid_to ? dateOnly_(terms.valid_to) : "9999-12-31";
    if (date < validFrom || date > validTo) throw appError_("AGREEMENT_INACTIVE", "Kesepakatan tidak berlaku pada tanggal penerimaan.");
    const supplier = terms.supplier_id ? mdFind_("Suppliers", "supplier_id", terms.supplier_id) : null;
    const cost = terms.procurement_type === "BUY_PUTUS" ?
      (payload.unitCost === undefined || payload.unitCost === "" ? Number(terms.capital_unit_cost || 0) : mdMoney_(payload.unitCost, "Modal per unit", true)) : "";
    if (terms.procurement_type === "BUY_PUTUS" && (!Number.isSafeInteger(Number(cost)) || Number(cost) <= 0)) throw appError_("VALIDATION_ERROR", "Modal Beli Putus harus lebih dari nol.");
    const receiptId = dbNewId_();
    dbAppendObjects_("StockReceipts", [{
      receipt_id: receiptId, outlet_day_id: day.outlet_day_id, outlet_id: outletId,
      product_id: productId, supplier_id: terms.supplier_id || "", terms_id: agreementId,
      procurement_type_snapshot: terms.procurement_type,
      capital_unit_cost_snapshot: cost,
      supplier_entitlement_snapshot: terms.procurement_type === "TITIP_JUAL" ? Number(terms.supplier_entitlement_per_unit || 0) : "",
      leftover_policy_snapshot: terms.leftover_policy, qty_received: quantity,
      received_by: context.user.user_id, received_at: serverTimeIso_(),
      notes: mdText_(payload.note, "Catatan", 500, false), request_id: requestId,
      qty_planned: planned, qty_damaged_before_acceptance: damagedBefore,
      qty_rejected: rejected, discrepancy_reason: mdText_(payload.discrepancyReason, "Alasan selisih penerimaan", 500, false),
      stock_plan_line_id: planLine ? planLineId : ""
    }]);
    if (planLine) dbUpdateRequired_("StockPlanLines", "plan_line_id", planLineId, {
      qty_received: previouslyReceived + quantity,
      qty_damaged_before_acceptance: previouslyDamaged + damagedBefore,
      qty_rejected: previouslyRejected + rejected
    });
    dbAppendObjects_("StockMovements", [{
      stock_movement_id: dbNewId_(), receipt_id: receiptId, outlet_day_id: day.outlet_day_id,
      movement_type: "RECEIPT", qty_delta: quantity, reference_type: "STOCK_RECEIPT",
      reference_id: receiptId, reason: "Penerimaan aktual", created_by: context.user.user_id,
      created_at: serverTimeIso_(), request_id: requestId, damage_stage: "", responsible_party: ""
    }]);
    auditLog_(context.user.user_id, "stock.receive", "StockReceipts", receiptId, null, {
      productId: productId, supplierId: supplier ? supplier.supplier_id : "",
      planned: planned, received: quantity, damagedBeforeAcceptance: damagedBefore, rejected: rejected
    }, requestId);
    return {
      stockReceiptId: receiptId, outletDayId: day.outlet_day_id, productName: product.product_name,
      supplierName: supplier ? supplier.supplier_name : "Tanpa supplier eksternal",
      quantityPlanned: planned, quantityReceived: quantity, quantityAvailable: quantity,
      quantityDamagedBeforeAcceptance: damagedBefore, quantityRejected: rejected,
      procurementType: terms.procurement_type
    };
  });
}
function opStockAvailable_(context, payload) {
  const outletId = mdText_(payload.outletId, "Lapak", 80, true);
  const date = mdDate_(payload.businessDate, "Tanggal", mdToday_());
  assertOutletAccess_(context, outletId);
  const day = opFindOutletDay_(outletId, date);
  const stock = opStockForOutlet_(outletId);
  return { outletId: outletId, businessDate: date, outletDayId: day ? day.outlet_day_id : null, items: stock };
}

function opStockDamage_(context, payload, request) {
  return runIdempotentWrite_(request, context.user, function (requestId) {
    const outletId = mdText_(payload.outletId, "Lapak", 80, true);
    const receiptId = mdText_(payload.stockReceiptId, "Sumber stok", 80, true);
    const date = mdDate_(payload.businessDate, "Tanggal kerusakan", mdToday_());
    const quantity = opPositiveInteger_(payload.quantity, "Jumlah rusak");
    const stage = String(payload.damageStage || "AT_OUTLET").toUpperCase();
    if (stage !== "AT_OUTLET") throw appError_("VALIDATION_ERROR", "Kerusakan sebelum diterima harus dicatat pada form selisih penerimaan.");
    const reason = mdText_(payload.note, "Alasan kerusakan", 500, true);
    const receipt = mdFind_("StockReceipts", "receipt_id", receiptId);
    if (!receipt || String(receipt.outlet_id) !== outletId) throw appError_("NOT_FOUND", "Sumber stok tidak ditemukan pada lapak ini.");
    const day = opEnsureOutletDay_(context, outletId, date);
    const balance = opStockBalance_(receiptId);
    if (quantity > balance) throw appError_("INSUFFICIENT_STOCK", "Jumlah rusak melebihi stok yang tersedia.");
    const responsible = receipt.procurement_type_snapshot === "BUY_PUTUS" ? "BUSINESS" : "OUTLET";
    dbAppendObjects_("StockMovements", [{
      stock_movement_id: dbNewId_(), receipt_id: receiptId, outlet_day_id: day.outlet_day_id,
      movement_type: "DAMAGED", qty_delta: -quantity, reference_type: "DAMAGE_REPORT",
      reference_id: receiptId, reason: reason, created_by: context.user.user_id,
      created_at: serverTimeIso_(), request_id: requestId, damage_stage: stage,
      responsible_party: responsible
    }]);
    auditLog_(context.user.user_id, "stock.damage", "StockReceipts", receiptId, { quantityAvailable: balance }, { quantityDamaged: quantity, responsible: responsible }, requestId);
    return { stockReceiptId: receiptId, quantityDamaged: quantity, quantityAvailable: balance - quantity, responsibleParty: responsible };
  });
}
function opSalesDraftGet_(context, payload) {
  const outletId = mdText_(payload.outletId, "Lapak", 80, true);
  const date = mdDate_(payload.businessDate, "Tanggal", mdToday_());
  assertOutletAccess_(context, outletId);
  const day = opFindOutletDay_(outletId, date);
  if (!day) return { outletId: outletId, businessDate: date, dailySalesId: null, status: "EMPTY", paymentTotals: { CASH: 0, QRIS_TF: 0 }, productLines: [], stock: opStockForOutlet_(outletId) };
  const sales = opReadCommitted_("DailySales").filter(function (row) {
    return String(row.outlet_day_id) === String(day.outlet_day_id) && ["DRAFT", "SUBMITTED", "APPROVED"].indexOf(String(row.status)) >= 0;
  }).sort(function (a, b) { return String(b.created_at).localeCompare(String(a.created_at)); })[0];
  if (!sales) return { outletId: outletId, businessDate: date, outletDayId: day.outlet_day_id, dailySalesId: null, status: "EMPTY", paymentTotals: { CASH: 0, QRIS_TF: 0 }, productLines: [], stock: opStockForOutlet_(outletId) };
  const lines = opReadCommitted_("DailySalesLines").filter(function (row) { return String(row.daily_sales_id) === String(sales.daily_sales_id); });
  const productById = Object.create(null);
  dbReadObjects_("Products").forEach(function (product) { productById[String(product.product_id)] = product; });
  const allocationsByLine = Object.create(null);
  opReadCommitted_("SalesSourceAllocations").forEach(function (allocation) {
    const id = String(allocation.sales_line_id);
    if (!allocationsByLine[id]) allocationsByLine[id] = [];
    allocationsByLine[id].push(allocation);
  });
  const paymentTotals = { CASH: 0, QRIS_TF: 0 };
  const paymentSeen = Object.create(null);
  opReadCommitted_("DailyPaymentBreakdown").forEach(function (row) {
    if (String(row.daily_sales_id) !== String(sales.daily_sales_id)) return;
    const channel = String(row.channel);
    if ((channel === "CASH" || channel === "QRIS_TF") && !paymentSeen[channel]) {
      paymentTotals[channel] = Number(row.amount || 0);
      paymentSeen[channel] = true;
    }
  });
  return {
    outletId: outletId, businessDate: date, outletDayId: day.outlet_day_id,
    dailySalesId: sales.daily_sales_id, status: sales.status,
    grossSalesAmount: Number(sales.gross_sales_amount || 0), totalQtySold: Number(sales.total_qty_sold || 0),
    paymentTotals: paymentTotals,
    productLines: lines.map(function (line) {
      const product = productById[String(line.product_id)];
      return {
        productId: String(line.product_id), productName: product ? String(product.product_name) : "",
        quantitySold: Number(line.qty_sold || 0), unitSellingPrice: Number(line.unit_selling_price_snapshot || 0),
        grossSalesAmount: Number(line.gross_sales_amount || 0),
        sourceAllocations: (allocationsByLine[String(line.sales_line_id)] || []).map(function (allocation) {
          return { stockReceiptId: String(allocation.receipt_id), quantity: Number(allocation.allocated_qty || 0) };
        })
      };
    }),
    stock: opStockForOutlet_(outletId)
  };
}

function opSalesDraftSave_(context, payload, request) {
  return runIdempotentWrite_(request, context.user, function (requestId) {
    const outletId = mdText_(payload.outletId, "Lapak", 80, true);
    const date = mdDate_(payload.businessDate, "Tanggal penjualan", mdToday_());
    const day = opEnsureOutletDay_(context, outletId, date);
    const productLines = Array.isArray(payload.productLines) ? payload.productLines : [];
    const payments = payload.paymentTotals || {};
    const cash = mdMoney_(payments.CASH === undefined ? 0 : payments.CASH, "Pembayaran tunai", true);
    const qris = mdMoney_(payments.QRIS_TF === undefined ? 0 : payments.QRIS_TF, "Pembayaran QRIS/transfer", true);
    const usedProducts = {};
    let gross = 0;
    let totalQty = 0;
    const preparedLines = [];
    productLines.forEach(function (line) {
      const productId = mdText_(line.productId, "Produk terjual", 80, true);
      if (usedProducts[productId]) throw appError_("VALIDATION_ERROR", "Setiap produk hanya boleh muncul satu kali pada daftar penjualan.");
      usedProducts[productId] = true;
      const product = mdFind_("Products", "product_id", productId);
      if (!product || !isTrue_(product.is_active)) throw appError_("VALIDATION_ERROR", "Produk tidak aktif atau tidak ditemukan.");
      const quantity = opPositiveInteger_(line.quantitySold, "Jumlah terjual");
      const price = line.unitSellingPrice === undefined || line.unitSellingPrice === "" ?
        Number(product.default_selling_price || 0) : mdMoney_(line.unitSellingPrice, "Harga jual satuan", true);
      if (!Number.isSafeInteger(price) || price < 0) throw appError_("VALIDATION_ERROR", "Harga jual produk belum valid.");
      gross += quantity * price;
      totalQty += quantity;
      preparedLines.push({ product: product, quantity: quantity, price: price, gross: quantity * price });
    });
    if (cash + qris !== gross) throw appError_("VALIDATION_ERROR", "Total tunai + QRIS/transfer harus sama dengan total penjualan.");
    const previousDraft = opReadCommitted_("DailySales").filter(function (row) {
      return String(row.outlet_day_id) === String(day.outlet_day_id) && row.status === "DRAFT";
    });
    previousDraft.forEach(function (row) { dbUpdateRequired_("DailySales", "daily_sales_id", row.daily_sales_id, { status: "SUPERSEDED" }); });
    const salesId = dbNewId_();
    dbAppendObjects_("DailySales", [{
      daily_sales_id: salesId, outlet_day_id: day.outlet_day_id,
      gross_sales_amount: gross, total_qty_sold: totalQty,
      status: "DRAFT", created_by: context.user.user_id,
      created_at: serverTimeIso_(), request_id: requestId
    }]);
    preparedLines.forEach(function (line) {
      dbAppendObjects_("DailySalesLines", [{
        sales_line_id: dbNewId_(), daily_sales_id: salesId,
        product_id: line.product.product_id, qty_sold: line.quantity,
        unit_selling_price_snapshot: line.price,
        gross_sales_amount: line.gross, notes: "", request_id: requestId
      }]);
    });
    if (cash > 0) dbAppendObjects_("DailyPaymentBreakdown", [{ payment_breakdown_id: dbNewId_(), daily_sales_id: salesId, channel: "CASH", amount: cash, money_entry_id: "", created_at: serverTimeIso_(), request_id: requestId }]);
    if (qris > 0) dbAppendObjects_("DailyPaymentBreakdown", [{ payment_breakdown_id: dbNewId_(), daily_sales_id: salesId, channel: "QRIS_TF", amount: qris, money_entry_id: "", created_at: serverTimeIso_(), request_id: requestId }]);
    auditLog_(context.user.user_id, "sales.draft.saved", "DailySales", salesId, null, { grossSales: gross, totalQty: totalQty }, requestId);
    return { dailySalesId: salesId, outletDayId: day.outlet_day_id, grossSalesAmount: gross, totalQtySold: totalQty, status: "DRAFT" };
  });
}
function opLatestDispositionProposals_(outletDayId) {
  const rows = opReadCommitted_("StockMovements").filter(function (row) {
    return row.movement_type === "DISPOSITION_PROPOSED" &&
      row.reference_type === "OUTLET_DAY_DISPOSITION" &&
      String(row.reference_id) === String(outletDayId);
  }).sort(function (a, b) { return String(a.created_at).localeCompare(String(b.created_at)); });
  const latest = {};
  rows.forEach(function (row) { latest[String(row.receipt_id)] = row; });
  return Object.keys(latest).map(function (id) {
    const row = latest[id];
    let details = { disposition: String(row.reason), quantityRemaining: null };
    try { details = JSON.parse(row.reason); } catch (error) {}
    return { stockReceiptId: id, disposition: String(details.disposition || row.reason), quantityRemaining: details.quantityRemaining === undefined ? null : Number(details.quantityRemaining), quantityReturned: details.quantityReturned === undefined ? 0 : Number(details.quantityReturned), proposedBy: String(row.created_by), createdAt: String(row.created_at) };
  });
}

function opBuildStockReconciliation_(outletId, outletDayId, salesId) {
  const available = opStockForOutlet_(outletId);
  const proposals = opLatestDispositionProposals_(outletDayId);
  const proposalMap = {};
  proposals.forEach(function (item) { proposalMap[item.stockReceiptId] = item; });
  const sourceRows = [];
  const productTotals = {};
  const issues = [];
  const warnings = [];
  available.forEach(function (stock) {
    const proposal = proposalMap[stock.stockReceiptId];
    if (!proposal) {
      issues.push({ code: "SOURCE_NOT_COUNTED", productName: stock.productName, supplierName: stock.supplierName, stockReceiptId: stock.stockReceiptId });
      return;
    }
    const remaining = Number(proposal.quantityRemaining);
    if (!Number.isSafeInteger(remaining) || remaining < 0 || remaining > stock.quantityAvailable) {
      issues.push({ code: "INVALID_REMAINING", productName: stock.productName, supplierName: stock.supplierName, stockReceiptId: stock.stockReceiptId });
      return;
    }
    const sold = stock.quantityAvailable - remaining;
    productTotals[stock.productId] = (productTotals[stock.productId] || 0) + sold;
    const returned = Number(proposal.quantityReturned || 0);
    if (!Number.isSafeInteger(returned) || returned < 0 || returned > remaining) {
      issues.push({ code: "INVALID_RETURN", productName: stock.productName, supplierName: stock.supplierName, stockReceiptId: stock.stockReceiptId });
    }
    sourceRows.push({
      stockReceiptId: stock.stockReceiptId, productId: stock.productId,
      productName: stock.productName, supplierId: stock.supplierId,
      supplierName: stock.supplierName, procurementType: stock.procurementType,
      quantityBeforeClose: stock.quantityAvailable, quantitySold: sold,
      quantityRemaining: remaining, quantityReturned: returned,
      disposition: proposal.disposition, leftoverPolicy: stock.leftoverPolicy,
      unitCost: stock.unitCost, supplierEntitlement: stock.supplierEntitlement
    });
    if (returned < remaining && proposal.disposition === "RETURN_TO_SUPPLIER") {
      warnings.push({ code: "RETURN_SHORTAGE", productName: stock.productName, supplierName: stock.supplierName, quantity: remaining - returned, stockReceiptId: stock.stockReceiptId });
    }
  });
  const sales = salesId ? mdFind_("DailySales", "daily_sales_id", salesId) : null;
  const lines = sales ? opReadCommitted_("DailySalesLines").filter(function (row) { return String(row.daily_sales_id) === String(salesId); }) : [];
  lines.forEach(function (line) {
    const reconciled = Number(productTotals[String(line.product_id)] || 0);
    if (reconciled !== Number(line.qty_sold || 0)) {
      const product = mdFind_("Products", "product_id", line.product_id);
      issues.push({
        code: "SALES_STOCK_MISMATCH", productName: product ? product.product_name : "",
        quantitySoldOnSales: Number(line.qty_sold || 0), quantityDerivedFromSources: reconciled,
        difference: reconciled - Number(line.qty_sold || 0)
      });
    }
  });
  Object.keys(productTotals).forEach(function (productId) {
    const line = lines.filter(function (row) { return String(row.product_id) === productId; })[0];
    if (!line && productTotals[productId] > 0) {
      const product = mdFind_("Products", "product_id", productId);
      issues.push({ code: "SOURCE_SOLD_WITHOUT_SALE", productName: product ? product.product_name : "", quantityDerivedFromSources: productTotals[productId] });
    }
  });
  return { sources: sourceRows, productTotals: productTotals, issues: issues, warnings: warnings };
}

function opStockDispositionSave_(context, payload, request) {
  return runIdempotentWrite_(request, context.user, function (requestId) {
    const outletId = mdText_(payload.outletId, "Lapak", 80, true);
    const date = mdDate_(payload.businessDate, "Tanggal", mdToday_());
    const day = opEnsureOutletDay_(context, outletId, date);
    if (!Array.isArray(payload.items)) throw appError_("VALIDATION_ERROR", "Data sisa stok tidak valid.");
    const available = opStockForOutlet_(outletId);
    const inputMap = {};
    payload.items.forEach(function (item) { inputMap[String(item.stockReceiptId)] = item; });
    if (Object.keys(inputMap).length !== available.length) throw appError_("VALIDATION_ERROR", "Isi sisa untuk setiap sumber stok yang masih tersedia.");
    const saved = [];
    available.forEach(function (stock) {
      const item = inputMap[stock.stockReceiptId];
      if (!item) throw appError_("VALIDATION_ERROR", "Sumber stok " + stock.productName + " — " + stock.supplierName + " belum dihitung.");
      const remaining = Number(item.quantityRemaining);
      if (!Number.isSafeInteger(remaining) || remaining < 0 || remaining > stock.quantityAvailable) throw appError_("VALIDATION_ERROR", "Jumlah sisa tidak valid untuk " + stock.productName + ".");
      const returned = item.quantityReturned === undefined || item.quantityReturned === "" ? 0 : Number(item.quantityReturned);
      if (!Number.isSafeInteger(returned) || returned < 0 || returned > remaining) throw appError_("VALIDATION_ERROR", "Jumlah retur tidak valid untuk " + stock.productName + ".");
      let disposition = String(item.disposition || "").toUpperCase();
      if (stock.procurementType === "BUY_PUTUS") {
        disposition = remaining > 0 ? "WRITE_OFF" : "NONE";
        if (returned > 0) throw appError_("VALIDATION_ERROR", "Sisa Beli Putus tidak menggunakan retur supplier.");
      } else if (remaining === 0) {
        disposition = "NONE";
      } else {
        if (stock.leftoverPolicy === "EXPIRE_AT_CLOSE" && disposition !== "RETURN_TO_SUPPLIER") {
          throw appError_("VALIDATION_ERROR", "Sisa Titip Jual wajib dikembalikan kepada supplier sesuai kesepakatan.");
        }
        if (stock.leftoverPolicy === "CARRY_ALLOWED" && ["CARRY_NEXT_DAY", "RETURN_TO_SUPPLIER"].indexOf(disposition) < 0) {
          throw appError_("VALIDATION_ERROR", "Pilih sisa dibawa atau dikembalikan untuk " + stock.productName + ".");
        }
        if (disposition === "CARRY_NEXT_DAY" && returned > 0) throw appError_("VALIDATION_ERROR", "Stok yang dibawa tidak boleh dicatat sebagai retur.");
        if (disposition !== "CARRY_NEXT_DAY" && disposition !== "RETURN_TO_SUPPLIER") throw appError_("VALIDATION_ERROR", "Disposisi sisa tidak valid.");
      }
      dbAppendObjects_("StockMovements", [{
        stock_movement_id: dbNewId_(), receipt_id: stock.stockReceiptId,
        outlet_day_id: day.outlet_day_id, movement_type: "DISPOSITION_PROPOSED",
        qty_delta: 0, reference_type: "OUTLET_DAY_DISPOSITION",
        reference_id: day.outlet_day_id,
        reason: JSON.stringify({ disposition: disposition, quantityRemaining: remaining, quantityReturned: returned }),
        created_by: context.user.user_id, created_at: serverTimeIso_(),
        request_id: requestId, damage_stage: "", responsible_party: ""
      }]);
      saved.push({ stockReceiptId: stock.stockReceiptId, quantityBeforeClose: stock.quantityAvailable, quantityRemaining: remaining, quantitySold: stock.quantityAvailable - remaining, quantityReturned: returned, disposition: disposition });
    });

    const cashActual = mdMoney_(payload.cashActualAmount, "Uang tunai fisik aktual", true);
    const cashDifferenceNote = mdText_(payload.cashDifferenceNote, "Keterangan selisih kas", 500, false);
    const sales = opReadCommitted_("DailySales").filter(function (row) { return String(row.outlet_day_id) === String(day.outlet_day_id) && row.status === "DRAFT"; }).sort(function (a, b) { return String(b.created_at).localeCompare(a.created_at); })[0];
    const paymentRows = sales ? opReadCommitted_("DailyPaymentBreakdown").filter(function (row) { return String(row.daily_sales_id) === String(sales.daily_sales_id); }) : [];
    const cashSales = paymentRows.filter(function (row) { return row.channel === "CASH"; }).reduce(function (sum, row) { return sum + Number(row.amount || 0); }, 0);
    const outlet = mdFind_("Outlets", "outlet_id", outletId);
    const wallet = mdFind_("MoneyAccounts", "money_account_id", outlet.wallet_account_id);
    const cashExpected = opAccountBalance_(wallet.money_account_id) + cashSales;
    const cashDifference = cashActual - cashExpected;
    if (cashDifference !== 0 && !cashDifferenceNote) throw appError_("VALIDATION_ERROR", "Keterangan selisih uang fisik wajib diisi.");
    dbUpdateRequired_("OutletDays", "outlet_day_id", day.outlet_day_id, {
      cash_expected_amount: cashExpected, cash_actual_amount: cashActual,
      cash_difference_amount: cashDifference, cash_difference_note: cashDifferenceNote
    });
    return { outletDayId: day.outlet_day_id, items: saved, cashExpected: cashExpected, cashActual: cashActual, cashDifference: cashDifference };
  });
}
function opStockAfterDraftSales_(outletId, outletDayId, salesId) {
  const stock = opStockForOutlet_(outletId);
  const sales = salesId ? mdFind_("DailySales", "daily_sales_id", salesId) :
    opReadCommitted_("DailySales").filter(function (row) { return String(row.outlet_day_id) === String(outletDayId) && ["DRAFT", "SUBMITTED"].indexOf(String(row.status)) >= 0; }).sort(function (a, b) { return String(b.created_at).localeCompare(String(a.created_at)); })[0];
  if (!sales) return stock;
  const lines = opReadCommitted_("DailySalesLines").filter(function (row) { return String(row.daily_sales_id) === String(sales.daily_sales_id); });
  const allocations = opReadCommitted_("SalesSourceAllocations");
  const sold = {};
  lines.forEach(function (line) {
    allocations.filter(function (allocation) { return String(allocation.sales_line_id) === String(line.sales_line_id); }).forEach(function (allocation) {
      sold[String(allocation.receipt_id)] = (sold[String(allocation.receipt_id)] || 0) + Number(allocation.allocated_qty || 0);
    });
  });
  return stock.map(function (item) {
    const remaining = item.quantityAvailable - Number(sold[item.stockReceiptId] || 0);
    return Object.assign({}, item, { quantityAvailable: Math.max(0, remaining) });
  }).filter(function (item) { return item.quantityAvailable > 0; });
}

function opDailyReportSnapshot_(day, sales, reconciliation) {
  const lines = opReadCommitted_("DailySalesLines").filter(function (row) { return String(row.daily_sales_id) === String(sales.daily_sales_id); });
  const allocations = opReadCommitted_("SalesSourceAllocations");
  const payments = opReadCommitted_("DailyPaymentBreakdown").filter(function (row) { return String(row.daily_sales_id) === String(sales.daily_sales_id); });
  return {
    outletDayId: day.outlet_day_id, outletId: day.outlet_id, businessDate: dateOnly_(day.business_date),
    dailySalesId: sales.daily_sales_id, grossSalesAmount: Number(sales.gross_sales_amount || 0),
    totalQtySold: Number(sales.total_qty_sold || 0),
    paymentTotals: { CASH: Number((payments.filter((r) => r.channel === "CASH")[0] || {}).amount || 0), QRIS_TF: Number((payments.filter((r) => r.channel === "QRIS_TF")[0] || {}).amount || 0) },
    lines: lines.map(function (line) {
      return { salesLineId: line.sales_line_id, productId: line.product_id, quantity: Number(line.qty_sold || 0), unitPrice: Number(line.unit_selling_price_snapshot || 0), gross: Number(line.gross_sales_amount || 0), allocations: allocations.filter(function (a) { return String(a.sales_line_id) === String(line.sales_line_id); }).map(function (a) { return { allocationId: a.allocation_id, receiptId: a.receipt_id, quantity: Number(a.allocated_qty || 0), procurementType: a.procurement_type_snapshot, supplierRight: Number(a.supplier_right_amount || 0) }; }) };
    }),
    stock: reconciliation ? reconciliation.sources.filter(function (source) { return source.quantityRemaining > 0; }) : opStockForOutlet_(day.outlet_id),
    dispositions: opLatestDispositionProposals_(day.outlet_day_id)
  };
}

function opDailyReportSubmit_(context, payload, request) {
  if (String(context.user.role) !== "EMPLOYEE") throw appError_("FORBIDDEN", "Pengajuan laporan harian dilakukan dari akun karyawan.");
  return runIdempotentWrite_(request, context.user, function (requestId) {
    const outletId = mdText_(payload.outletId, "Lapak", 80, true);
    const date = mdDate_(payload.businessDate, "Tanggal laporan", mdToday_());
    const day = opFindOutletDay_(outletId, date);
    if (!day || day.status !== "OPEN") throw appError_("REPORT_NOT_REVIEWABLE", "Hari operasional belum terbuka atau sudah dikirim.");
    assertOutletAccess_(context, outletId);
    const sales = opReadCommitted_("DailySales").filter(function (row) {
      return String(row.outlet_day_id) === String(day.outlet_day_id) && row.status === "DRAFT";
    }).sort(function (a, b) { return String(b.created_at).localeCompare(String(a.created_at)); })[0];
    if (!sales) throw appError_("VALIDATION_ERROR", "Simpan rekap penjualan terlebih dahulu, termasuk bila tidak ada penjualan.");
    if (day.cash_actual_amount === "" || day.cash_actual_amount === null || day.cash_actual_amount === undefined) {
      throw appError_("VALIDATION_ERROR", "Hitung dan simpan uang fisik aktual sebelum mengirim laporan.");
    }
    const reconciliation = opBuildStockReconciliation_(outletId, day.outlet_day_id, sales.daily_sales_id);
    if (reconciliation.issues.length) throw appError_("STOCK_RECONCILIATION_MISMATCH", "Rekonsiliasi penjualan dan sisa stok belum cocok. Periksa jumlah sumber stok sebelum mengirim laporan.", false, { issues: reconciliation.issues });
    const revision = opReadCommitted_("DailyReports").filter(function (row) { return String(row.outlet_day_id) === String(day.outlet_day_id); }).reduce(function (max, row) { return Math.max(max, Number(row.revision_no || 0)); }, 0) + 1;
    const snapshot = opDailyReportSnapshot_(day, sales, reconciliation);
    snapshot.stockReconciliation = reconciliation;
    snapshot.cashReconciliation = {
      expected: Number(day.cash_expected_amount || 0), actual: Number(day.cash_actual_amount || 0),
      difference: Number(day.cash_difference_amount || 0), note: String(day.cash_difference_note || "")
    };
    const reportId = dbNewId_();
    dbAppendObjects_("DailyReports", [{
      daily_report_id: reportId, outlet_day_id: day.outlet_day_id,
      revision_no: revision, status: "SUBMITTED",
      submitted_by: context.user.user_id, submitted_at: serverTimeIso_(),
      reviewed_by: "", reviewed_at: "", rejection_reason: "", locked_at: "",
      snapshot_json: JSON.stringify(snapshot), request_id: requestId
    }]);
    dbUpdateRequired_("DailySales", "daily_sales_id", sales.daily_sales_id, { status: "SUBMITTED" });
    dbUpdateRequired_("OutletDays", "outlet_day_id", day.outlet_day_id, { status: "CLOSING" });
    auditLog_(context.user.user_id, "dailyReport.submitted", "DailyReports", reportId, null, { revision: revision, stockSources: reconciliation.sources.length, cashDifference: Number(day.cash_difference_amount || 0) }, requestId);
    return { reportId: reportId, revision: revision, status: "SUBMITTED", grossSalesAmount: snapshot.grossSalesAmount, totalQtySold: snapshot.totalQtySold, cashDifference: Number(day.cash_difference_amount || 0) };
  });
}
function opDailyReportReview_(context, payload) {
  requireRole_(context, ["ADMIN"]);
  const outletId = mdText_(payload.outletId, "Lapak", 80, true);
  const date = mdDate_(payload.businessDate, "Tanggal laporan", mdToday_());
  const day = opFindOutletDay_(outletId, date);
  if (!day) throw appError_("NOT_FOUND", "Hari operasional tidak ditemukan.");
  const report = opReadCommitted_("DailyReports").filter(function (row) { return String(row.outlet_day_id) === String(day.outlet_day_id); }).sort(function (a, b) { return Number(b.revision_no) - Number(a.revision_no); })[0];
  if (!report) throw appError_("NOT_FOUND", "Laporan harian belum diajukan.");
  let snapshot = {};
  try { snapshot = JSON.parse(report.snapshot_json || "{}"); } catch (error) {}
  return {
    reportId: report.daily_report_id, revision: Number(report.revision_no || 0),
    status: report.status, rejectionReason: String(report.rejection_reason || ""),
    submittedAt: String(report.submitted_at || ""), snapshot: snapshot,
    currentStock: opStockForOutlet_(outletId)
  };
}

function opFinalizeDispositions_(context, day, sales, requestId, suppliedReconciliation) {
  const reconciliation = suppliedReconciliation || opBuildStockReconciliation_(day.outlet_id, day.outlet_day_id, sales.daily_sales_id);
  if (reconciliation.issues.length) throw appError_("STOCK_RECONCILIATION_MISMATCH", "Rekonsiliasi sumber stok belum lulus.");
  const finalized = [];
  reconciliation.sources.forEach(function (source) {
    const remaining = source.quantityRemaining;
    const action = source.disposition;
    if (source.procurementType === "BUY_PUTUS") {
      if (remaining > 0) {
        dbAppendObjects_("StockMovements", [{
          stock_movement_id: dbNewId_(), receipt_id: source.stockReceiptId,
          outlet_day_id: day.outlet_day_id, movement_type: "EXPIRED_LOSS",
          qty_delta: -remaining, reference_type: "DAILY_REPORT",
          reference_id: day.outlet_day_id, reason: "Sisa Beli Putus menjadi kerugian hari tersebut",
          created_by: context.user.user_id, created_at: serverTimeIso_(),
          request_id: requestId, damage_stage: "", responsible_party: "BUSINESS"
        }]);
      }
      finalized.push({ stockReceiptId: source.stockReceiptId, disposition: "WRITE_OFF", quantity: remaining, lossCost: remaining * Number(source.unitCost || 0) });
      return;
    }
    if (remaining <= 0) {
      finalized.push({ stockReceiptId: source.stockReceiptId, disposition: "NONE", quantity: 0 });
      return;
    }
    if (action === "CARRY_NEXT_DAY") {
      dbAppendObjects_("StockMovements", [{
        stock_movement_id: dbNewId_(), receipt_id: source.stockReceiptId,
        outlet_day_id: day.outlet_day_id, movement_type: "CARRY_FORWARD_EVENT",
        qty_delta: 0, reference_type: "DAILY_REPORT", reference_id: day.outlet_day_id,
        reason: "Sisa Titip Jual dibawa ke hari berikutnya dengan sumber yang sama",
        created_by: context.user.user_id, created_at: serverTimeIso_(),
        request_id: requestId, damage_stage: "", responsible_party: ""
      }]);
      finalized.push({ stockReceiptId: source.stockReceiptId, disposition: action, quantity: remaining });
      return;
    }
    if (action === "RETURN_TO_SUPPLIER") {
      const returned = Number(source.quantityReturned || 0);
      const shortage = remaining - returned;
      if (returned > 0) {
        dbAppendObjects_("StockMovements", [{
          stock_movement_id: dbNewId_(), receipt_id: source.stockReceiptId,
          outlet_day_id: day.outlet_day_id, movement_type: "RETURN_TO_SUPPLIER",
          qty_delta: -returned, reference_type: "DAILY_REPORT",
          reference_id: day.outlet_day_id, reason: "Retur aktual kepada supplier",
          created_by: context.user.user_id, created_at: serverTimeIso_(),
          request_id: requestId, damage_stage: "", responsible_party: "SUPPLIER"
        }]);
      }
      if (shortage > 0) {
        dbAppendObjects_("StockMovements", [{
          stock_movement_id: dbNewId_(), receipt_id: source.stockReceiptId,
          outlet_day_id: day.outlet_day_id, movement_type: "RETURN_SHORTAGE",
          qty_delta: -shortage, reference_type: "DAILY_REPORT",
          reference_id: day.outlet_day_id, reason: "Sisa tidak seluruhnya berhasil dikembalikan; wajib ditinjau Admin",
          created_by: context.user.user_id, created_at: serverTimeIso_(),
          request_id: requestId, damage_stage: "RETURN_SHORTAGE", responsible_party: "OUTLET"
        }]);
      }
      finalized.push({ stockReceiptId: source.stockReceiptId, disposition: action, quantityReturned: returned, shortage: shortage });
      return;
    }
    throw appError_("VALIDATION_ERROR", "Disposisi sisa Titip Jual belum diputuskan.");
  });
  return finalized;
}
function opPostApprovedSales_(context, day, sales, requestId, suppliedReconciliation) {
  // Validate stock/sales reconciliation before creating money entries or stock allocations.
  const reconciliation = suppliedReconciliation || opBuildStockReconciliation_(day.outlet_id, day.outlet_day_id, sales.daily_sales_id);
  if (reconciliation.issues.length) throw appError_("STOCK_RECONCILIATION_MISMATCH", "Stok tidak cocok ketika Admin menyetujui laporan.");
  const lines = opReadCommitted_("DailySalesLines").filter(function (row) { return String(row.daily_sales_id) === String(sales.daily_sales_id); });
  const payments = opReadCommitted_("DailyPaymentBreakdown").filter(function (row) { return String(row.daily_sales_id) === String(sales.daily_sales_id); });
  const outlet = mdFind_("Outlets", "outlet_id", day.outlet_id);
  const wallet = outlet ? mdFind_("MoneyAccounts", "money_account_id", outlet.wallet_account_id) : null;
  if (!wallet) throw appError_("DATABASE_NOT_CONFIGURED", "Akun dompet fisik lapak tidak ditemukan.");
  const qris = opEnsureMoneyAccount_("QRIS_CLEARING", day.outlet_id);
  payments.forEach(function (payment) {
    const account = payment.channel === "CASH" ? wallet : qris;
    const moneyId = opAppendMoney_(account.money_account_id, day.outlet_day_id, "SALES_RECEIPT", "IN", Number(payment.amount || 0), payment.channel, "DAILY_SALES", sales.daily_sales_id, context.user.user_id, requestId);
    dbUpdateRequired_("DailyPaymentBreakdown", "payment_breakdown_id", payment.payment_breakdown_id, { money_entry_id: moneyId });
  });
  const receipts = {};
  reconciliation.sources.forEach(function (source) { receipts[source.stockReceiptId] = source; });
  lines.forEach(function (line) {
    reconciliation.sources.filter(function (source) { return String(source.productId) === String(line.product_id) && source.quantitySold > 0; }).forEach(function (source) {
      const receipt = mdFind_("StockReceipts", "receipt_id", source.stockReceiptId);
      const supplierRight = source.procurementType === "TITIP_JUAL" ? Number(source.supplierEntitlement || 0) * Number(source.quantitySold) : 0;
      const allocationId = dbNewId_();
      dbAppendObjects_("SalesSourceAllocations", [{
        allocation_id: allocationId, sales_line_id: line.sales_line_id,
        receipt_id: source.stockReceiptId, allocated_qty: source.quantitySold,
        procurement_type_snapshot: source.procurementType,
        capital_unit_cost_snapshot: source.unitCost === null ? "" : source.unitCost,
        supplier_entitlement_snapshot: source.supplierEntitlement === null ? "" : source.supplierEntitlement,
        supplier_right_amount: supplierRight,
        created_by: context.user.user_id, created_at: serverTimeIso_(), request_id: requestId
      }]);
      dbAppendObjects_("StockMovements", [{
        stock_movement_id: dbNewId_(), receipt_id: source.stockReceiptId,
        outlet_day_id: day.outlet_day_id, movement_type: "SOLD",
        qty_delta: -source.quantitySold, reference_type: "DAILY_SALES_LINE",
        reference_id: line.sales_line_id, reason: "Terjual berdasarkan rekonsiliasi sisa per sumber",
        created_by: context.user.user_id, created_at: serverTimeIso_(),
        request_id: requestId, damage_stage: "", responsible_party: ""
      }]);
      if (supplierRight > 0) {
        dbAppendObjects_("SupplierPayablesLedger", [{
          payable_entry_id: dbNewId_(), supplier_id: receipt ? receipt.supplier_id : "",
          outlet_id: day.outlet_id, outlet_day_id: day.outlet_day_id,
          entry_type: "SALE_ACCRUAL", amount_signed: supplierRight,
          allocation_id: allocationId, supplier_payment_line_id: "",
          reference_id: allocationId, created_by: context.user.user_id,
          created_at: serverTimeIso_(), request_id: requestId
        }]);
      }
    });
  });
}
function opBuildAttendanceEarningsPlan_(day) {
  const attendances = opReadCommitted_("Attendances").filter(function (row) {
    return String(row.outlet_day_id) === String(day.outlet_day_id) && row.status === "COMPLETED";
  });
  const rates = dbReadObjects_("EmployeeCompensationTerms");
  const existingEntries = opReadCommitted_("EmployeeEarningsLedger");
  return attendances.map(function (attendance) {
    const rate = rates.filter(function (row) {
      return String(row.employee_id) === String(attendance.employee_id) &&
        String(row.outlet_id) === String(day.outlet_id) &&
        dateOnly_(row.valid_from) <= dateOnly_(day.business_date) &&
        (!row.valid_to || dateOnly_(row.valid_to) >= dateOnly_(day.business_date));
    }).sort(function (a, b) { return dateOnly_(b.valid_from).localeCompare(dateOnly_(a.valid_from)); })[0];
    if (!rate) throw appError_("VALIDATION_ERROR", "Tarif penghasilan belum diatur untuk salah satu karyawan yang hadir.");
    const amount = Number(attendance.shift_type === "HALF" ? rate.half_day_rate : rate.full_day_rate);
    if (!Number.isSafeInteger(amount) || amount <= 0) throw appError_("VALIDATION_ERROR", "Tarif penghasilan karyawan tidak valid.");
    const exists = existingEntries.some(function (row) {
      return String(row.reference_id) === String(attendance.attendance_id) && row.entry_type === "SALARY";
    });
    return {
      attendanceId: String(attendance.attendance_id),
      employeeId: String(attendance.employee_id),
      amount: amount,
      description: attendance.shift_type === "HALF" ? "Gaji setengah hari" : "Gaji sehari penuh",
      alreadyAccrued: exists
    };
  });
}

function opAccrueAttendance_(context, day, requestId, suppliedPlan) {
  const plan = suppliedPlan || opBuildAttendanceEarningsPlan_(day);
  const created = [];
  plan.forEach(function (item) {
    if (item.alreadyAccrued) return;
    const earningId = dbNewId_();
    dbAppendObjects_("EmployeeEarningsLedger", [{
      earning_entry_id: earningId, employee_id: item.employeeId,
      outlet_id: day.outlet_id, outlet_day_id: day.outlet_day_id,
      entry_type: "SALARY", amount_signed: item.amount,
      description: item.description, reference_id: item.attendanceId,
      created_by: context.user.user_id, created_at: serverTimeIso_(),
      request_id: requestId
    }]);
    created.push(earningId);
  });
  return created;
}

function opReportApprovalPreflight_(day, sales, note) {
  const reconciliation = opBuildStockReconciliation_(day.outlet_id, day.outlet_day_id, sales.daily_sales_id);
  if (reconciliation.issues.length) {
    throw appError_("STOCK_RECONCILIATION_MISMATCH", "Rekonsiliasi sumber stok belum lulus.");
  }
  const returnShortages = reconciliation.sources.filter(function (source) {
    return source.disposition === "RETURN_TO_SUPPLIER" &&
      Number(source.quantityReturned || 0) < Number(source.quantityRemaining || 0);
  });
  if (returnShortages.length && !note) {
    throw appError_("VALIDATION_ERROR", "Admin wajib memberi catatan saat menyetujui selisih retur supplier.");
  }
  const attendanceEarningsPlan = opBuildAttendanceEarningsPlan_(day);
  return {
    reconciliation: reconciliation,
    attendanceEarningsPlan: attendanceEarningsPlan,
    returnShortageCount: returnShortages.length
  };
}

function opDailyReportApprove_(context, payload, request) {
  requireRole_(context, ["ADMIN"]);
  return runIdempotentWrite_(request, context.user, function (requestId) {
    const reportId = mdText_(payload.reportId, "ID laporan", 80, true);
    const note = mdText_(payload.note, "Catatan", 500, false);
    const report = mdFind_("DailyReports", "daily_report_id", reportId);
    if (!report || report.status !== "SUBMITTED") throw appError_("REPORT_NOT_REVIEWABLE", "Laporan tidak ditemukan atau sudah diproses.");
    const day = mdFind_("OutletDays", "outlet_day_id", report.outlet_day_id);
    const snapshot = JSON.parse(report.snapshot_json || "{}");
    const sales = mdFind_("DailySales", "daily_sales_id", snapshot.dailySalesId);
    if (!day || !sales || sales.status !== "SUBMITTED") throw appError_("REPORT_NOT_REVIEWABLE", "Data penjualan atau hari operasional tidak sesuai.");
    const openAttendance = opReadCommitted_("Attendances").filter(function (row) {
      return String(row.outlet_day_id) === String(day.outlet_day_id) && row.status === "OPEN";
    });
    if (openAttendance.length) throw appError_("VALIDATION_ERROR", "Belum semua karyawan melakukan absen keluar. Minta karyawan menyelesaikan absensi sebelum laporan disetujui.");
    const preflight = opReportApprovalPreflight_(day, sales, note);
    opPostApprovedSales_(context, day, sales, requestId, preflight.reconciliation);
    const dispositions = opFinalizeDispositions_(context, day, sales, requestId, preflight.reconciliation);
    const earningEntries = opAccrueAttendance_(context, day, requestId, preflight.attendanceEarningsPlan);
    const now = serverTimeIso_();
    dbUpdateRequired_("DailySales", "daily_sales_id", sales.daily_sales_id, { status: "APPROVED" });
    dbUpdateRequired_("DailyReports", "daily_report_id", reportId, {
      status: "APPROVED", reviewed_by: context.user.user_id,
      reviewed_at: now, locked_at: now,
      snapshot_json: JSON.stringify({ report: snapshot, adminNote: note, approvedDispositions: dispositions })
    });
    dbUpdateRequired_("OutletDays", "outlet_day_id", day.outlet_day_id, {
      status: "CLOSED", closed_by: context.user.user_id, closed_at: now
    });
    auditLog_(context.user.user_id, "dailyReport.approved", "DailyReports", reportId, { status: report.status }, { status: "APPROVED", earningEntries: earningEntries.length }, requestId);
    return { reportId: reportId, status: "APPROVED", approvedAt: now, earningEntries: earningEntries.length, dispositions: dispositions };
  });
}

function opDailyReportReject_(context, payload, request) {
  requireRole_(context, ["ADMIN"]);
  return runIdempotentWrite_(request, context.user, function (requestId) {
    const reportId = mdText_(payload.reportId, "ID laporan", 80, true);
    const reason = mdText_(payload.reason, "Alasan penolakan", 1000, true);
    const report = mdFind_("DailyReports", "daily_report_id", reportId);
    if (!report || report.status !== "SUBMITTED") throw appError_("REPORT_NOT_REVIEWABLE", "Laporan tidak ditemukan atau sudah diproses.");
    const day = mdFind_("OutletDays", "outlet_day_id", report.outlet_day_id);
    const snapshot = JSON.parse(report.snapshot_json || "{}");
    const sales = snapshot.dailySalesId ? mdFind_("DailySales", "daily_sales_id", snapshot.dailySalesId) : null;
    dbUpdateRequired_("DailyReports", "daily_report_id", reportId, {
      status: "REJECTED", reviewed_by: context.user.user_id,
      reviewed_at: serverTimeIso_(), rejection_reason: reason
    });
    if (sales) dbUpdateRequired_("DailySales", "daily_sales_id", sales.daily_sales_id, { status: "DRAFT" });
    if (day) dbUpdateRequired_("OutletDays", "outlet_day_id", day.outlet_day_id, { status: "OPEN" });
    auditLog_(context.user.user_id, "dailyReport.rejected", "DailyReports", reportId, { status: report.status }, { status: "REJECTED", reason: reason }, requestId);
    return { reportId: reportId, status: "REJECTED", reason: reason };
  });
}

function opReportsDailyList_(context, payload) {
  requireRole_(context, ["ADMIN"]);
  const fromDate = mdDate_(payload.fromDate, "Tanggal awal", "2000-01-01");
  const toDate = mdDate_(payload.toDate, "Tanggal akhir", mdToday_());
  if (fromDate > toDate) throw appError_("VALIDATION_ERROR", "Tanggal awal tidak boleh melebihi tanggal akhir.");
  const dayById = Object.create(null);
  const outletById = Object.create(null);
  dbReadObjects_("OutletDays").forEach(function (day) { dayById[String(day.outlet_day_id)] = day; });
  dbReadObjects_("Outlets").forEach(function (outlet) { outletById[String(outlet.outlet_id)] = outlet; });
  return opReadCommitted_("DailyReports").filter(function (report) {
    const day = dayById[String(report.outlet_day_id)];
    if (!day) return false;
    const date = dateOnly_(day.business_date);
    if (date < fromDate || date > toDate) return false;
    if (payload.outletId && String(day.outlet_id) !== String(payload.outletId)) return false;
    if (payload.status && String(report.status) !== String(payload.status)) return false;
    return true;
  }).map(function (report) {
    const day = dayById[String(report.outlet_day_id)];
    const outlet = outletById[String(day.outlet_id)];
    let snapshot = {};
    try { snapshot = JSON.parse(report.snapshot_json || "{}"); } catch (error) {}
    return { reportId: String(report.daily_report_id), outletId: String(day.outlet_id), outletName: outlet ? String(outlet.outlet_name) : "", businessDate: dateOnly_(day.business_date), revision: Number(report.revision_no || 0), status: String(report.status), grossSalesAmount: Number(snapshot.grossSalesAmount || (snapshot.report && snapshot.report.grossSalesAmount) || 0), submittedAt: String(report.submitted_at || ""), rejectionReason: String(report.rejection_reason || "") };
  }).sort(function (a, b) { return b.businessDate.localeCompare(a.businessDate); });
}

function opReportsSupplierGet_(context, payload) {
  requireRole_(context, ["ADMIN"]);
  const supplierId = mdText_(payload.supplierId, "Supplier", 80, true);
  const fromDate = mdDate_(payload.fromDate, "Tanggal awal", "2000-01-01");
  const toDate = mdDate_(payload.toDate, "Tanggal akhir", mdToday_());
  if (fromDate > toDate) throw appError_("VALIDATION_ERROR", "Tanggal awal tidak boleh melebihi tanggal akhir.");
  const supplier = mdFind_("Suppliers", "supplier_id", supplierId);
  if (!supplier) throw appError_("NOT_FOUND", "Supplier tidak ditemukan.");
  const days = dbReadObjects_("OutletDays");
  const dayMap = {};
  days.forEach(function (day) { dayMap[String(day.outlet_day_id)] = day; });
  const inPeriodDay = function (dayId, outletId) {
    const day = dayMap[String(dayId)];
    return Boolean(day && dateOnly_(day.business_date) >= fromDate && dateOnly_(day.business_date) <= toDate &&
      (!payload.outletId || String(outletId || day.outlet_id) === String(payload.outletId)));
  };
  const receipts = opReadCommitted_("StockReceipts").filter(function (row) {
    return String(row.supplier_id) === supplierId && inPeriodDay(row.outlet_day_id, row.outlet_id);
  });
  const receiptIds = {};
  receipts.forEach(function (row) { receiptIds[String(row.receipt_id)] = true; });
  const allocations = opReadCommitted_("SalesSourceAllocations").filter(function (row) { return receiptIds[String(row.receipt_id)]; });
  const payable = opReadCommitted_("SupplierPayablesLedger").filter(function (row) {
    return String(row.supplier_id) === supplierId && inPeriodDay(row.outlet_day_id, row.outlet_id);
  });
  const payments = opReadCommitted_("SupplierPayments").filter(function (row) {
    const date = String(row.paid_at || "").slice(0, 10);
    return String(row.supplier_id) === supplierId && date >= fromDate && date <= toDate &&
      (!payload.outletId || String(row.outlet_id) === String(payload.outletId));
  });
  const rightsAccrued = payable.filter(function (row) { return Number(row.amount_signed || 0) > 0; }).reduce(function (sum, row) { return sum + Number(row.amount_signed || 0); }, 0);
  const paid = payments.reduce(function (sum, row) { return sum + Number(row.total_amount || 0); }, 0);
  return {
    supplier: { supplierId: supplierId, name: supplier.supplier_name, phone: supplier.phone || "" },
    period: { fromDate: fromDate, toDate: toDate },
    received: receipts.reduce(function (sum, row) { return sum + Number(row.qty_received || 0); }, 0),
    damagedBeforeAcceptance: receipts.reduce(function (sum, row) { return sum + Number(row.qty_damaged_before_acceptance || 0); }, 0),
    remaining: receipts.reduce(function (sum, row) { return sum + Math.max(0, opStockBalance_(row.receipt_id)); }, 0),
    soldAllocated: allocations.reduce(function (sum, row) { return sum + Number(row.allocated_qty || 0); }, 0),
    supplierRightsAccrued: rightsAccrued,
    payments: paid,
    periodPayableMovement: payable.reduce(function (sum, row) { return sum + Number(row.amount_signed || 0); }, 0),
    periodPayableBalanceChange: rightsAccrued - paid,
    paymentRecords: payments.map(function (row) {
      return { paymentId: String(row.supplier_payment_id), date: String(row.paid_at), amount: Number(row.total_amount || 0), method: String(row.payment_method), note: String(row.note || "") };
    })
  };
}function opStockPlanGet_(context, payload) {
  const outletId = mdText_(payload.outletId, "Lapak", 80, true);
  const date = mdDate_(payload.businessDate, "Tanggal persiapan", mdToday_());
  assertOutletAccess_(context, outletId);
  const plan = opReadCommitted_("StockPlans").filter(function (row) {
    return String(row.outlet_id) === outletId && dateOnly_(row.business_date) === date;
  }).sort(function (a, b) { return String(b.created_at).localeCompare(String(a.created_at)); })[0] || null;
  const lines = plan ? opReadCommitted_("StockPlanLines").filter(function (row) { return String(row.stock_plan_id) === String(plan.stock_plan_id); }) : [];
  const products = dbReadObjects_("Products").filter(function (row) { return isTrue_(row.is_active); });
  const suppliers = dbReadObjects_("Suppliers");
  const agreements = dbReadObjects_("ProductSupplierTerms").filter(function (row) {
    return isTrue_(row.is_active) && dateOnly_(row.valid_from) <= date && (!row.valid_to || dateOnly_(row.valid_to) >= date);
  });
  return {
    outletId: outletId, businessDate: date,
    planId: plan ? String(plan.stock_plan_id) : null,
    status: plan ? String(plan.status) : "EMPTY",
    items: lines.filter(function (row) { return Number(row.qty_planned || 0) > 0; }).map(function (row) {
      const product = products.filter(function (item) { return String(item.product_id) === String(row.product_id); })[0];
      const agreement = agreements.filter(function (item) { return String(item.terms_id) === String(row.terms_id); })[0];
      const supplier = agreement ? suppliers.filter(function (item) { return String(item.supplier_id) === String(agreement.supplier_id); })[0] : null;
      return {
        planLineId: String(row.plan_line_id), productId: String(row.product_id),
        productName: product ? String(product.product_name) : "",
        agreementId: String(row.terms_id), supplierId: agreement ? String(agreement.supplier_id || "") : "",
        supplierName: supplier ? String(supplier.supplier_name) : "Tanpa supplier eksternal",
        procurementType: agreement ? String(agreement.procurement_type) : "",
        quantityPlanned: Number(row.qty_planned || 0), quantityReceived: Number(row.qty_received || 0),
        quantityOutstanding: Math.max(0, Number(row.qty_planned || 0) - Number(row.qty_received || 0) - Number(row.qty_damaged_before_acceptance || 0) - Number(row.qty_rejected || 0)),
        notes: String(row.notes || "")
      };
    }),
    products: products.map(function (row) {
      return { productId: String(row.product_id), name: String(row.product_name), category: String(row.category || ""), unit: String(row.unit_label), price: Number(row.default_selling_price || 0) };
    }),
    agreements: agreements.map(function (row) {
      const product = products.filter(function (item) { return String(item.product_id) === String(row.product_id); })[0];
      const supplier = suppliers.filter(function (item) { return String(item.supplier_id) === String(row.supplier_id); })[0];
      return {
        agreementId: String(row.terms_id), productId: String(row.product_id),
        productName: product ? String(product.product_name) : "",
        supplierId: String(row.supplier_id || ""), supplierName: supplier ? String(supplier.supplier_name) : "Tanpa supplier eksternal",
        procurementType: String(row.procurement_type), purchaseCost: Number(row.capital_unit_cost || 0),
        supplierEntitlement: Number(row.supplier_entitlement_per_unit || 0), leftoverPolicy: String(row.leftover_policy)
      };
    })
  };
}

function opStockPlanSave_(context, payload, request) {
  return runIdempotentWrite_(request, context.user, function (requestId) {
    const outletId = mdText_(payload.outletId, "Lapak", 80, true);
    const date = mdDate_(payload.businessDate, "Tanggal persiapan", mdToday_());
    const day = opEnsureOutletDay_(context, outletId, date);
    if (!Array.isArray(payload.items)) throw appError_("VALIDATION_ERROR", "Daftar persiapan stok tidak valid.");
    let plan = opReadCommitted_("StockPlans").filter(function (row) {
      return String(row.outlet_id) === outletId && dateOnly_(row.business_date) === date;
    }).sort(function (a, b) { return String(b.created_at).localeCompare(String(a.created_at)); })[0] || null;
    if (plan && plan.status !== "DRAFT") throw appError_("REPORT_ALREADY_SUBMITTED", "Persiapan stok sudah dikunci.");
    if (!plan) {
      plan = {
        stock_plan_id: dbNewId_(), outlet_id: outletId, business_date: date,
        status: "DRAFT", created_by: context.user.user_id,
        created_at: serverTimeIso_(), request_id: requestId
      };
      dbAppendObjects_("StockPlans", [plan]);
    }
    const existingLines = opReadCommitted_("StockPlanLines").filter(function (row) { return String(row.stock_plan_id) === String(plan.stock_plan_id); });
    const incomingKeys = {};
    const saved = [];
    payload.items.forEach(function (item) {
      const productId = mdText_(item.productId, "Produk", 80, true);
      const agreementId = mdText_(item.agreementId, "Kesepakatan", 80, true);
      const quantity = opPositiveInteger_(item.quantityPlanned, "Jumlah rencana");
      const product = mdFind_("Products", "product_id", productId);
      const agreement = mdFind_("ProductSupplierTerms", "terms_id", agreementId);
      if (!product || !isTrue_(product.is_active) || !agreement || !isTrue_(agreement.is_active) || String(agreement.product_id) !== productId) {
        throw appError_("VALIDATION_ERROR", "Produk atau kesepakatan supplier tidak valid.");
      }
      if (dateOnly_(agreement.valid_from) > date || (agreement.valid_to && dateOnly_(agreement.valid_to) < date)) throw appError_("AGREEMENT_INACTIVE", "Kesepakatan tidak berlaku pada tanggal persiapan.");
      const key = productId + "|" + agreementId;
      if (incomingKeys[key]) throw appError_("VALIDATION_ERROR", "Produk dan sumber yang sama tidak boleh dimasukkan dua kali dalam daftar persiapan.");
      incomingKeys[key] = true;
      const old = existingLines.filter(function (row) { return String(row.product_id) === productId && String(row.terms_id) === agreementId; })[0];
      const alreadyReceived = old ? Number(old.qty_received || 0) : 0;
      if (quantity < alreadyReceived) throw appError_("VALIDATION_ERROR", "Jumlah rencana tidak boleh kurang dari jumlah yang sudah diterima.");
      const lineId = old ? String(old.plan_line_id) : dbNewId_();
      const line = {
        plan_line_id: lineId, stock_plan_id: plan.stock_plan_id,
        product_id: productId, supplier_id: agreement.supplier_id || "",
        terms_id: agreementId, qty_planned: quantity, qty_received: alreadyReceived,
        notes: mdText_(item.notes, "Catatan rencana", 300, false), request_id: requestId
      };
      if (old) dbUpdateRequired_("StockPlanLines", "plan_line_id", lineId, line);
      else dbAppendObjects_("StockPlanLines", [line]);
      saved.push({ planLineId: lineId, productId: productId, agreementId: agreementId, quantityPlanned: quantity, quantityReceived: alreadyReceived });
    });
    existingLines.forEach(function (old) {
      const key = String(old.product_id) + "|" + String(old.terms_id);
      if (!incomingKeys[key] && Number(old.qty_received || 0) === 0) dbUpdateRequired_("StockPlanLines", "plan_line_id", old.plan_line_id, { qty_planned: 0, notes: "Dihapus dari daftar persiapan" });
    });
    auditLog_(context.user.user_id, "stock.plan.saved", "StockPlans", plan.stock_plan_id, null, { outletId: outletId, businessDate: date, items: saved.length }, requestId);
    return { planId: plan.stock_plan_id, outletDayId: day.outlet_day_id, status: "DRAFT", items: saved };
  });
}
