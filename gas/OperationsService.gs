/*
 * Daily operations: attendance, source-based stock, sales drafts and daily reports.
 * Every write is wrapped by the request journal. No FIFO allocation is performed.
 */

function opCommittedRequestMap_() {
  const committedIds = {};
  dbReadObjects_("RequestIdempotency").forEach(function (row) {
    if (row.status === "COMMITTED") committedIds[String(row.request_id)] = true;
  });
  return committedIds;
}

function opReadCommitted_(tableName) {
  const committedIds = opCommittedRequestMap_();
  return dbReadObjects_(tableName).filter(function (row) {
    return row.request_id && committedIds[String(row.request_id)];
  });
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
  const products = dbReadObjects_("Products");
  const suppliers = dbReadObjects_("Suppliers");
  const receipts = dbReadObjects_("StockReceipts").filter(function (row) { return String(row.outlet_id) === String(outletId); });
  const committed = opCommittedRequestMap_();
  const balances = {};
  dbReadObjects_("StockMovements").forEach(function (movement) {
    if (committed[String(movement.request_id)] || (includeRequestId && String(movement.request_id) === String(includeRequestId))) {
      const id = String(movement.receipt_id);
      balances[id] = (balances[id] || 0) + Number(movement.qty_delta || 0);
    }
  });
  return receipts.map(function (receipt) {
    const balance = Number(balances[String(receipt.receipt_id)] || 0);
    if (balance <= 0) return null;
    const product = products.filter(function (row) { return String(row.product_id) === String(receipt.product_id); })[0];
    const supplier = suppliers.filter(function (row) { return String(row.supplier_id) === String(receipt.supplier_id); })[0];
    return {
      stockReceiptId: String(receipt.receipt_id), outletDayId: String(receipt.outlet_day_id),
      productId: String(receipt.product_id), productName: product ? String(product.product_name) : "(produk tidak ditemukan)",
      supplierId: String(receipt.supplier_id || ""), supplierName: supplier ? String(supplier.supplier_name) : "Tanpa supplier eksternal",
      agreementId: String(receipt.terms_id), procurementType: String(receipt.procurement_type_snapshot),
      unitCost: receipt.capital_unit_cost_snapshot === "" ? null : Number(receipt.capital_unit_cost_snapshot || 0),
      supplierEntitlement: receipt.supplier_entitlement_snapshot === "" ? null : Number(receipt.supplier_entitlement_snapshot || 0),
      leftoverPolicy: String(receipt.leftover_policy_snapshot), quantityReceived: Number(receipt.qty_received || 0),
      quantityAvailable: balance, receivedAt: String(receipt.received_at || "")
    };
  }).filter(Boolean);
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

function opAccountBalance_(accountId) {
  return opReadCommitted_("MoneyLedger").filter(function (row) {
    return String(row.money_account_id) === String(accountId);
  }).reduce(function (sum, row) {
    const amount = Number(row.amount || 0);
    return sum + (row.direction === "IN" ? amount : -amount);
  }, 0);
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
    dbUpdateByKey_("Attendances", "attendance_id", id, { clock_out_at: now, status: "COMPLETED", note: note });
    auditLog_(context.user.user_id, "attendance.clockOut", "Attendances", id, attendance, { status: "COMPLETED", note: note }, requestId);
    return { attendanceId: id, clockOutAt: now, status: "COMPLETED" };
  });
}

function opAttendanceMine_(context, payload) {
  if (String(context.user.role) !== "EMPLOYEE" || !context.user.employee_id) throw appError_("FORBIDDEN", "Riwayat absensi hanya tersedia untuk akun karyawan.");
  const fromDate = mdDate_(payload.fromDate, "Tanggal awal", "2000-01-01");
  const toDate = mdDate_(payload.toDate, "Tanggal akhir", mdToday_());
  if (fromDate > toDate) throw appError_("VALIDATION_ERROR", "Tanggal awal tidak boleh melebihi tanggal akhir.");
  return opReadCommitted_("Attendances").filter(function (row) {
    const date = String(row.business_date).slice(0, 10);
    return String(row.employee_id) === String(context.user.employee_id) && date >= fromDate && date <= toDate;
  }).map(function (row) {
    const outlet = mdFind_("Outlets", "outlet_id", row.outlet_id);
    return { attendanceId: String(row.attendance_id), outletId: String(row.outlet_id), outletName: outlet ? String(outlet.outlet_name) : "", businessDate: String(row.business_date).slice(0, 10), shiftType: String(row.shift_type), clockInAt: String(row.clock_in_at), clockOutAt: String(row.clock_out_at || ""), status: String(row.status), note: String(row.note || "") };
  }).sort(function (a, b) { return b.businessDate.localeCompare(a.businessDate); });
}

function opStockReceive_(context, payload, request) {
  return runIdempotentWrite_(request, context.user, function (requestId) {
    const outletId = mdText_(payload.outletId, "Lapak", 80, true);
    const date = mdDate_(payload.businessDate, "Tanggal operasional", mdToday_());
    const productId = mdText_(payload.productId, "Produk", 80, true);
    const agreementId = mdText_(payload.agreementId, "Kesepakatan supplier", 80, true);
    const quantity = opPositiveInteger_(payload.quantity, "Jumlah kue");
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
    const receiptId = dbNewId_();
    dbAppendObjects_("StockReceipts", [{
      receipt_id: receiptId, outlet_day_id: day.outlet_day_id, outlet_id: outletId,
      product_id: productId, supplier_id: terms.supplier_id || "", terms_id: agreementId,
      procurement_type_snapshot: terms.procurement_type,
      capital_unit_cost_snapshot: cost,
      supplier_entitlement_snapshot: terms.procurement_type === "TITIP_JUAL" ? Number(terms.supplier_entitlement_per_unit || 0) : "",
      leftover_policy_snapshot: terms.leftover_policy, qty_received: quantity,
      received_by: context.user.user_id, received_at: serverTimeIso_(),
      notes: mdText_(payload.note, "Catatan", 500, false), request_id: requestId
    }]);
    dbAppendObjects_("StockMovements", [{
      stock_movement_id: dbNewId_(), receipt_id: receiptId, outlet_day_id: day.outlet_day_id,
      movement_type: "RECEIPT", qty_delta: quantity, reference_type: "STOCK_RECEIPT",
      reference_id: receiptId, reason: "Penerimaan stok", created_by: context.user.user_id,
      created_at: serverTimeIso_(), request_id: requestId, damage_stage: "", responsible_party: ""
    }]);
    auditLog_(context.user.user_id, "stock.receive", "StockReceipts", receiptId, null, { productId: productId, supplierId: supplier ? supplier.supplier_id : "", quantity: quantity }, requestId);
    return { stockReceiptId: receiptId, outletDayId: day.outlet_day_id, productName: product.product_name, supplierName: supplier ? supplier.supplier_name : "Tanpa supplier eksternal", quantityReceived: quantity, quantityAvailable: quantity, procurementType: terms.procurement_type };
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
    const quantity = opPositiveInteger_(payload.quantity, "Jumlah rusak");
    const stage = String(payload.damageStage || "").toUpperCase();
    if (["AT_OUTLET", "BEFORE_OUTLET"].indexOf(stage) < 0) throw appError_("VALIDATION_ERROR", "Tahap kerusakan tidak valid.");
    const reason = mdText_(payload.note, "Alasan kerusakan", 500, true);
    const receipt = mdFind_("StockReceipts", "receipt_id", receiptId);
    if (!receipt || String(receipt.outlet_id) !== outletId) throw appError_("NOT_FOUND", "Sumber stok tidak ditemukan pada lapak ini.");
    const day = opEnsureOutletDay_(context, outletId, mdToday_());
    const balance = opStockBalance_(receiptId);
    if (quantity > balance) throw appError_("INSUFFICIENT_STOCK", "Jumlah rusak melebihi stok yang tersedia.");
    const responsible = receipt.procurement_type_snapshot === "BUY_PUTUS" ? "BUSINESS" :
      (stage === "AT_OUTLET" ? "OUTLET" : "SUPPLIER");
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
  const sales = dbReadObjects_("DailySales").filter(function (row) {
    return String(row.outlet_day_id) === String(day.outlet_day_id) && ["DRAFT", "SUBMITTED", "APPROVED"].indexOf(String(row.status)) >= 0;
  }).sort(function (a, b) { return String(b.created_at).localeCompare(String(a.created_at)); })[0];
  if (!sales) return { outletId: outletId, businessDate: date, outletDayId: day.outlet_day_id, dailySalesId: null, status: "EMPTY", paymentTotals: { CASH: 0, QRIS_TF: 0 }, productLines: [], stock: opStockForOutlet_(outletId) };
  const lines = dbReadObjects_("DailySalesLines").filter(function (row) { return String(row.daily_sales_id) === String(sales.daily_sales_id); });
  const allocations = dbReadObjects_("SalesSourceAllocations");
  const products = dbReadObjects_("Products");
  const paymentRows = dbReadObjects_("DailyPaymentBreakdown").filter(function (row) { return String(row.daily_sales_id) === String(sales.daily_sales_id); });
  return {
    outletId: outletId, businessDate: date, outletDayId: day.outlet_day_id,
    dailySalesId: sales.daily_sales_id, status: sales.status,
    grossSalesAmount: Number(sales.gross_sales_amount || 0), totalQtySold: Number(sales.total_qty_sold || 0),
    paymentTotals: { CASH: Number((paymentRows.filter((r) => r.channel === "CASH")[0] || {}).amount || 0), QRIS_TF: Number((paymentRows.filter((r) => r.channel === "QRIS_TF")[0] || {}).amount || 0) },
    productLines: lines.map(function (line) {
      const product = products.filter(function (p) { return String(p.product_id) === String(line.product_id); })[0];
      return {
        productId: String(line.product_id), productName: product ? String(product.product_name) : "",
        quantitySold: Number(line.qty_sold || 0), unitSellingPrice: Number(line.unit_selling_price_snapshot || 0),
        grossSalesAmount: Number(line.gross_sales_amount || 0),
        sourceAllocations: allocations.filter(function (a) { return String(a.sales_line_id) === String(line.sales_line_id); }).map(function (a) {
          return { stockReceiptId: String(a.receipt_id), quantity: Number(a.allocated_qty || 0) };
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
    const usedReceipts = {};
    const stockBalances = {};
    opStockForOutlet_(outletId).forEach(function (item) { stockBalances[item.stockReceiptId] = item.quantityAvailable; });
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
      const price = Number(product.default_selling_price || 0);
      if (!Number.isSafeInteger(price) || price < 0) throw appError_("VALIDATION_ERROR", "Harga jual produk belum valid.");
      const allocs = Array.isArray(line.sourceAllocations) ? line.sourceAllocations : [];
      if (!allocs.length) throw appError_("STOCK_ALLOCATION_REQUIRED", "Setiap penjualan harus dialokasikan ke sumber stok supplier.");
      let allocTotal = 0;
      const lineAllocs = [];
      allocs.forEach(function (allocation) {
        const receiptId = mdText_(allocation.stockReceiptId, "Sumber stok", 80, true);
        const qty = opPositiveInteger_(allocation.quantity, "Jumlah alokasi");
        const receipt = mdFind_("StockReceipts", "receipt_id", receiptId);
        if (!receipt || String(receipt.outlet_id) !== outletId || String(receipt.product_id) !== productId) throw appError_("VALIDATION_ERROR", "Sumber stok tidak cocok dengan produk atau lapak.");
        usedReceipts[receiptId] = (usedReceipts[receiptId] || 0) + qty;
        if (usedReceipts[receiptId] > Number(stockBalances[receiptId] || 0)) throw appError_("INSUFFICIENT_STOCK", "Alokasi melebihi stok yang tersedia dari salah satu supplier.");
        allocTotal += qty;
        lineAllocs.push({ receipt: receipt, quantity: qty });
      });
      if (allocTotal !== quantity) throw appError_("STOCK_ALLOCATION_REQUIRED", "Total alokasi sumber supplier harus sama dengan jumlah produk terjual.");
      gross += quantity * price;
      totalQty += quantity;
      preparedLines.push({ product: product, quantity: quantity, price: price, gross: quantity * price, allocations: lineAllocs });
    });
    if (cash + qris !== gross) throw appError_("VALIDATION_ERROR", "Total tunai + QRIS/transfer harus sama dengan total penjualan.");
    const previousDraft = dbReadObjects_("DailySales").filter(function (row) {
      return String(row.outlet_day_id) === String(day.outlet_day_id) && row.status === "DRAFT";
    });
    previousDraft.forEach(function (row) { dbUpdateByKey_("DailySales", "daily_sales_id", row.daily_sales_id, { status: "SUPERSEDED" }); });

    const salesId = dbNewId_();
    dbAppendObjects_("DailySales", [{
      daily_sales_id: salesId, outlet_day_id: day.outlet_day_id,
      gross_sales_amount: gross, total_qty_sold: totalQty,
      status: "DRAFT", created_by: context.user.user_id,
      created_at: serverTimeIso_(), request_id: requestId
    }]);
    preparedLines.forEach(function (line) {
      const lineId = dbNewId_();
      dbAppendObjects_("DailySalesLines", [{
        sales_line_id: lineId, daily_sales_id: salesId,
        product_id: line.product.product_id, qty_sold: line.quantity,
        unit_selling_price_snapshot: line.price,
        gross_sales_amount: line.gross, notes: "", request_id: requestId
      }]);
      line.allocations.forEach(function (allocation) {
        const receipt = allocation.receipt;
        const isConsignment = receipt.procurement_type_snapshot === "TITIP_JUAL";
        const supplierRight = isConsignment ? Number(receipt.supplier_entitlement_snapshot || 0) * allocation.quantity : 0;
        dbAppendObjects_("SalesSourceAllocations", [{
          allocation_id: dbNewId_(), sales_line_id: lineId, receipt_id: receipt.receipt_id,
          allocated_qty: allocation.quantity,
          procurement_type_snapshot: receipt.procurement_type_snapshot,
          capital_unit_cost_snapshot: receipt.capital_unit_cost_snapshot,
          supplier_entitlement_snapshot: receipt.supplier_entitlement_snapshot,
          supplier_right_amount: supplierRight,
          created_by: context.user.user_id, created_at: serverTimeIso_(), request_id: requestId
        }]);
      });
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
    return { stockReceiptId: id, disposition: String(details.disposition || row.reason), quantityRemaining: details.quantityRemaining === undefined ? null : Number(details.quantityRemaining), proposedBy: String(row.created_by), createdAt: String(row.created_at) };
  });
}

function opStockDispositionSave_(context, payload, request) {
  return runIdempotentWrite_(request, context.user, function (requestId) {
    const outletId = mdText_(payload.outletId, "Lapak", 80, true);
    const date = mdDate_(payload.businessDate, "Tanggal", mdToday_());
    const day = opEnsureOutletDay_(context, outletId, date);
    if (!Array.isArray(payload.items) || !payload.items.length) throw appError_("VALIDATION_ERROR", "Pilih minimal satu sisa stok untuk diproses.");
    const available = opStockAfterDraftSales_(outletId, day.outlet_day_id);
    const saved = [];
    payload.items.forEach(function (item) {
      const receiptId = mdText_(item.stockReceiptId, "Sumber stok", 80, true);
      const disposition = String(item.disposition || "").toUpperCase();
      if (["CARRY_NEXT_DAY", "RETURN_TO_SUPPLIER", "WRITE_OFF"].indexOf(disposition) < 0) throw appError_("VALIDATION_ERROR", "Jenis disposisi sisa tidak valid.");
      const stock = available.filter(function (row) { return row.stockReceiptId === receiptId; })[0];
      if (!stock) throw appError_("NOT_FOUND", "Sumber stok sisa tidak ditemukan.");
      const quantityRemaining = opPositiveInteger_(item.quantityRemaining, "Jumlah sisa");
      if (quantityRemaining !== stock.quantityAvailable) throw appError_("VERSION_CONFLICT", "Jumlah stok berubah. Muat ulang daftar stok sebelum menyimpan disposisi.");
      if (disposition === "CARRY_NEXT_DAY" && stock.leftoverPolicy !== "CARRY_ALLOWED") throw appError_("VALIDATION_ERROR", "Kesepakatan produk ini tidak mengizinkan sisa dibawa ke hari berikutnya.");
      if (disposition === "RETURN_TO_SUPPLIER" && stock.procurementType !== "TITIP_JUAL") throw appError_("VALIDATION_ERROR", "Pengembalian ke supplier hanya tersedia untuk stok Titip Jual.");
      if (disposition === "WRITE_OFF" && String(context.user.role) !== "ADMIN") throw appError_("FORBIDDEN", "Penghapusan sisa stok menjadi kerugian harus ditetapkan Admin.");
      dbAppendObjects_("StockMovements", [{
        stock_movement_id: dbNewId_(), receipt_id: receiptId,
        outlet_day_id: day.outlet_day_id, movement_type: "DISPOSITION_PROPOSED",
        qty_delta: 0, reference_type: "OUTLET_DAY_DISPOSITION",
        reference_id: day.outlet_day_id, reason: JSON.stringify({ disposition: disposition, quantityRemaining: quantityRemaining }),
        created_by: context.user.user_id, created_at: serverTimeIso_(),
        request_id: requestId, damage_stage: "", responsible_party: ""
      }]);
      saved.push({ stockReceiptId: receiptId, quantityRemaining: quantityRemaining, disposition: disposition });
    });
    return { outletDayId: day.outlet_day_id, proposals: saved };
  });
}

function opStockAfterDraftSales_(outletId, outletDayId, salesId) {
  const stock = opStockForOutlet_(outletId);
  const sales = salesId ? mdFind_("DailySales", "daily_sales_id", salesId) :
    dbReadObjects_("DailySales").filter(function (row) { return String(row.outlet_day_id) === String(outletDayId) && ["DRAFT", "SUBMITTED"].indexOf(String(row.status)) >= 0; }).sort(function (a, b) { return String(b.created_at).localeCompare(String(a.created_at)); })[0];
  if (!sales) return stock;
  const lines = dbReadObjects_("DailySalesLines").filter(function (row) { return String(row.daily_sales_id) === String(sales.daily_sales_id); });
  const allocations = dbReadObjects_("SalesSourceAllocations");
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

function opDailyReportSnapshot_(day, sales) {
  const lines = dbReadObjects_("DailySalesLines").filter(function (row) { return String(row.daily_sales_id) === String(sales.daily_sales_id); });
  const allocations = dbReadObjects_("SalesSourceAllocations");
  const payments = dbReadObjects_("DailyPaymentBreakdown").filter(function (row) { return String(row.daily_sales_id) === String(sales.daily_sales_id); });
  return {
    outletDayId: day.outlet_day_id, outletId: day.outlet_id, businessDate: dateOnly_(day.business_date),
    dailySalesId: sales.daily_sales_id, grossSalesAmount: Number(sales.gross_sales_amount || 0),
    totalQtySold: Number(sales.total_qty_sold || 0),
    paymentTotals: { CASH: Number((payments.filter((r) => r.channel === "CASH")[0] || {}).amount || 0), QRIS_TF: Number((payments.filter((r) => r.channel === "QRIS_TF")[0] || {}).amount || 0) },
    lines: lines.map(function (line) {
      return { salesLineId: line.sales_line_id, productId: line.product_id, quantity: Number(line.qty_sold || 0), unitPrice: Number(line.unit_selling_price_snapshot || 0), gross: Number(line.gross_sales_amount || 0), allocations: allocations.filter(function (a) { return String(a.sales_line_id) === String(line.sales_line_id); }).map(function (a) { return { allocationId: a.allocation_id, receiptId: a.receipt_id, quantity: Number(a.allocated_qty || 0), procurementType: a.procurement_type_snapshot, supplierRight: Number(a.supplier_right_amount || 0) }; }) };
    }),
    stock: opStockAfterDraftSales_(day.outlet_id, day.outlet_day_id, sales.daily_sales_id),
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
    const sales = dbReadObjects_("DailySales").filter(function (row) {
      return String(row.outlet_day_id) === String(day.outlet_day_id) && row.status === "DRAFT";
    }).sort(function (a, b) { return String(b.created_at).localeCompare(String(a.created_at)); })[0];
    if (!sales) throw appError_("VALIDATION_ERROR", "Simpan draft penjualan terlebih dahulu, termasuk bila tidak ada penjualan.");
    const openAttendance = dbReadObjects_("Attendances").filter(function (row) {
      return String(row.outlet_day_id) === String(day.outlet_day_id) && row.status === "OPEN";
    });
    if (openAttendance.length) throw appError_("VALIDATION_ERROR", "Masih ada karyawan yang belum melakukan clock-out.");
    const revision = dbReadObjects_("DailyReports").filter(function (row) { return String(row.outlet_day_id) === String(day.outlet_day_id); }).reduce(function (max, row) { return Math.max(max, Number(row.revision_no || 0)); }, 0) + 1;
    const snapshot = opDailyReportSnapshot_(day, sales);
    const reportId = dbNewId_();
    dbAppendObjects_("DailyReports", [{
      daily_report_id: reportId, outlet_day_id: day.outlet_day_id,
      revision_no: revision, status: "SUBMITTED",
      submitted_by: context.user.user_id, submitted_at: serverTimeIso_(),
      reviewed_by: "", reviewed_at: "", rejection_reason: "", locked_at: "",
      snapshot_json: JSON.stringify(snapshot), request_id: requestId
    }]);
    dbUpdateByKey_("DailySales", "daily_sales_id", sales.daily_sales_id, { status: "SUBMITTED" });
    dbUpdateByKey_("OutletDays", "outlet_day_id", day.outlet_day_id, { status: "CLOSING" });
    auditLog_(context.user.user_id, "dailyReport.submitted", "DailyReports", reportId, null, { revision: revision }, requestId);
    return { reportId: reportId, revision: revision, status: "SUBMITTED", grossSalesAmount: snapshot.grossSalesAmount, totalQtySold: snapshot.totalQtySold };
  });
}

function opDailyReportReview_(context, payload) {
  requireRole_(context, ["ADMIN"]);
  const outletId = mdText_(payload.outletId, "Lapak", 80, true);
  const date = mdDate_(payload.businessDate, "Tanggal laporan", mdToday_());
  const day = opFindOutletDay_(outletId, date);
  if (!day) throw appError_("NOT_FOUND", "Hari operasional tidak ditemukan.");
  const report = dbReadObjects_("DailyReports").filter(function (row) { return String(row.outlet_day_id) === String(day.outlet_day_id); }).sort(function (a, b) { return Number(b.revision_no) - Number(a.revision_no); })[0];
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

function opFinalizeDispositions_(context, day, requestId) {
  const current = opStockForOutlet_(day.outlet_id, requestId);
  const proposals = opLatestDispositionProposals_(day.outlet_day_id);
  const proposalMap = {};
  proposals.forEach(function (item) { proposalMap[item.stockReceiptId] = item.disposition; });
  const finalized = [];
  current.forEach(function (stock) {
    const action = proposalMap[stock.stockReceiptId] || (stock.leftoverPolicy === "CARRY_ALLOWED" ? "CARRY_NEXT_DAY" : "");
    if (!action) throw appError_("VALIDATION_ERROR", "Sisa " + stock.productName + " dari supplier " + stock.supplierName + " belum diputuskan Admin.");
    const proposal = proposals.filter(function (item) { return item.stockReceiptId === stock.stockReceiptId; })[0];
    if (proposal && proposal.quantityRemaining !== null && proposal.quantityRemaining !== stock.quantityAvailable) throw appError_("VERSION_CONFLICT", "Jumlah sisa " + stock.productName + " berubah setelah disposisi disimpan. Muat ulang dan simpan disposisi kembali.");
    if (action === "CARRY_NEXT_DAY") {
      if (stock.leftoverPolicy !== "CARRY_ALLOWED") throw appError_("VALIDATION_ERROR", "Sisa produk " + stock.productName + " tidak boleh dibawa ke hari berikutnya.");
      dbAppendObjects_("StockMovements", [{
        stock_movement_id: dbNewId_(), receipt_id: stock.stockReceiptId, outlet_day_id: day.outlet_day_id,
        movement_type: "CARRY_FORWARD_EVENT", qty_delta: 0, reference_type: "DAILY_REPORT",
        reference_id: day.outlet_day_id, reason: "Disetujui untuk dibawa ke hari berikutnya",
        created_by: context.user.user_id, created_at: serverTimeIso_(), request_id: requestId,
        damage_stage: "", responsible_party: ""
      }]);
    } else if (action === "RETURN_TO_SUPPLIER" || action === "WRITE_OFF") {
      if (action === "RETURN_TO_SUPPLIER" && stock.procurementType !== "TITIP_JUAL") throw appError_("VALIDATION_ERROR", "Hanya stok Titip Jual yang dapat dikembalikan ke supplier.");
      const responsible = action === "RETURN_TO_SUPPLIER" ? "SUPPLIER" : (stock.procurementType === "BUY_PUTUS" ? "BUSINESS" : "OUTLET");
      dbAppendObjects_("StockMovements", [{
        stock_movement_id: dbNewId_(), receipt_id: stock.stockReceiptId, outlet_day_id: day.outlet_day_id,
        movement_type: action === "RETURN_TO_SUPPLIER" ? "RETURN_TO_SUPPLIER" : "EXPIRED_LOSS",
        qty_delta: -stock.quantityAvailable, reference_type: "DAILY_REPORT",
        reference_id: day.outlet_day_id, reason: "Disposisi sisa disetujui Admin",
        created_by: context.user.user_id, created_at: serverTimeIso_(), request_id: requestId,
        damage_stage: "", responsible_party: responsible
      }]);
    }
    finalized.push({ stockReceiptId: stock.stockReceiptId, disposition: action, quantity: stock.quantityAvailable });
  });
  return finalized;
}

function opPostApprovedSales_(context, day, sales, requestId) {
  const lines = dbReadObjects_("DailySalesLines").filter(function (row) { return String(row.daily_sales_id) === String(sales.daily_sales_id); });
  const allocationRows = dbReadObjects_("SalesSourceAllocations");
  const payments = dbReadObjects_("DailyPaymentBreakdown").filter(function (row) { return String(row.daily_sales_id) === String(sales.daily_sales_id); });
  const outlet = mdFind_("Outlets", "outlet_id", day.outlet_id);
  const wallet = outlet ? mdFind_("MoneyAccounts", "money_account_id", outlet.wallet_account_id) : null;
  if (!wallet) throw appError_("DATABASE_NOT_CONFIGURED", "Akun dompet fisik lapak tidak ditemukan.");
  const qris = opEnsureMoneyAccount_("QRIS_CLEARING", day.outlet_id);
  payments.forEach(function (payment) {
    const account = payment.channel === "CASH" ? wallet : qris;
    const moneyId = opAppendMoney_(account.money_account_id, day.outlet_day_id, "SALES_RECEIPT", "IN", Number(payment.amount || 0), payment.channel, "DAILY_SALES", sales.daily_sales_id, context.user.user_id, requestId);
    dbUpdateByKey_("DailyPaymentBreakdown", "payment_breakdown_id", payment.payment_breakdown_id, { money_entry_id: moneyId });
  });
  lines.forEach(function (line) {
    allocationRows.filter(function (row) { return String(row.sales_line_id) === String(line.sales_line_id); }).forEach(function (allocation) {
      if (allocation.procurement_type_snapshot === "TITIP_JUAL" && Number(allocation.supplier_right_amount || 0) > 0) {
        const receipt = mdFind_("StockReceipts", "receipt_id", allocation.receipt_id);
        dbAppendObjects_("SupplierPayablesLedger", [{
          payable_entry_id: dbNewId_(), supplier_id: receipt ? receipt.supplier_id : "",
          outlet_id: day.outlet_id, outlet_day_id: day.outlet_day_id,
          entry_type: "SALE_ACCRUAL", amount_signed: Number(allocation.supplier_right_amount || 0),
          allocation_id: allocation.allocation_id, supplier_payment_line_id: "",
          reference_id: allocation.allocation_id, created_by: context.user.user_id,
          created_at: serverTimeIso_(), request_id: requestId
        }]);
      }
    });
    const qty = Number(line.qty_sold || 0);
    dbReadObjects_("SalesSourceAllocations").filter(function (allocation) { return String(allocation.sales_line_id) === String(line.sales_line_id); }).forEach(function (allocation) {
      dbAppendObjects_("StockMovements", [{
        stock_movement_id: dbNewId_(), receipt_id: allocation.receipt_id, outlet_day_id: day.outlet_day_id,
        movement_type: "SOLD", qty_delta: -Number(allocation.allocated_qty || 0),
        reference_type: "DAILY_SALES_LINE", reference_id: line.sales_line_id,
        reason: "Penjualan disetujui", created_by: context.user.user_id,
        created_at: serverTimeIso_(), request_id: requestId, damage_stage: "", responsible_party: ""
      }]);
    });
  });
}

function opAccrueAttendance_(context, day, requestId) {
  const attendances = dbReadObjects_("Attendances").filter(function (row) {
    return String(row.outlet_day_id) === String(day.outlet_day_id) && row.status === "COMPLETED";
  });
  const rates = dbReadObjects_("EmployeeCompensationTerms");
  const created = [];
  attendances.forEach(function (attendance) {
    const rate = rates.filter(function (row) {
      return String(row.employee_id) === String(attendance.employee_id) &&
        String(row.outlet_id) === String(day.outlet_id) &&
        dateOnly_(row.valid_from) <= dateOnly_(day.business_date) &&
        (!row.valid_to || dateOnly_(row.valid_to) >= dateOnly_(day.business_date));
    }).sort(function (a, b) { return dateOnly_(b.valid_from).localeCompare(dateOnly_(a.valid_from)); })[0];
    if (!rate) throw appError_("VALIDATION_ERROR", "Tarif penghasilan belum diatur untuk salah satu karyawan yang hadir.");
    const amount = Number(attendance.shift_type === "HALF" ? rate.half_day_rate : rate.full_day_rate);
    if (!Number.isSafeInteger(amount) || amount <= 0) throw appError_("VALIDATION_ERROR", "Tarif penghasilan karyawan tidak valid.");
    const exists = opReadCommitted_("EmployeeEarningsLedger").some(function (row) {
      return String(row.reference_id) === String(attendance.attendance_id) && row.entry_type === "SALARY";
    });
    if (!exists) {
      const earningId = dbNewId_();
      dbAppendObjects_("EmployeeEarningsLedger", [{
        earning_entry_id: earningId, employee_id: attendance.employee_id,
        outlet_id: day.outlet_id, outlet_day_id: day.outlet_day_id,
        entry_type: "SALARY", amount_signed: amount,
        description: attendance.shift_type === "HALF" ? "Gaji setengah hari" : "Gaji sehari penuh",
        reference_id: attendance.attendance_id, created_by: context.user.user_id,
        created_at: serverTimeIso_(), request_id: requestId
      }]);
      created.push(earningId);
    }
  });
  return created;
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
    opPostApprovedSales_(context, day, sales, requestId);
    const dispositions = opFinalizeDispositions_(context, day, requestId);
    const earningEntries = opAccrueAttendance_(context, day, requestId);
    const now = serverTimeIso_();
    dbUpdateByKey_("DailySales", "daily_sales_id", sales.daily_sales_id, { status: "APPROVED" });
    dbUpdateByKey_("DailyReports", "daily_report_id", reportId, {
      status: "APPROVED", reviewed_by: context.user.user_id,
      reviewed_at: now, locked_at: now,
      snapshot_json: JSON.stringify({ report: snapshot, adminNote: note, approvedDispositions: dispositions })
    });
    dbUpdateByKey_("OutletDays", "outlet_day_id", day.outlet_day_id, {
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
    dbUpdateByKey_("DailyReports", "daily_report_id", reportId, {
      status: "REJECTED", reviewed_by: context.user.user_id,
      reviewed_at: serverTimeIso_(), rejection_reason: reason
    });
    if (sales) dbUpdateByKey_("DailySales", "daily_sales_id", sales.daily_sales_id, { status: "DRAFT" });
    if (day) dbUpdateByKey_("OutletDays", "outlet_day_id", day.outlet_day_id, { status: "OPEN" });
    auditLog_(context.user.user_id, "dailyReport.rejected", "DailyReports", reportId, { status: report.status }, { status: "REJECTED", reason: reason }, requestId);
    return { reportId: reportId, status: "REJECTED", reason: reason };
  });
}

function opReportsDailyList_(context, payload) {
  requireRole_(context, ["ADMIN"]);
  const fromDate = mdDate_(payload.fromDate, "Tanggal awal", "2000-01-01");
  const toDate = mdDate_(payload.toDate, "Tanggal akhir", mdToday_());
  if (fromDate > toDate) throw appError_("VALIDATION_ERROR", "Tanggal awal tidak boleh melebihi tanggal akhir.");
  const days = dbReadObjects_("OutletDays");
  const outlets = dbReadObjects_("Outlets");
  return dbReadObjects_("DailyReports").filter(function (report) {
    const day = days.filter(function (item) { return String(item.outlet_day_id) === String(report.outlet_day_id); })[0];
    if (!day) return false;
    const date = dateOnly_(day.business_date);
    if (date < fromDate || date > toDate) return false;
    if (payload.outletId && String(day.outlet_id) !== String(payload.outletId)) return false;
    if (payload.status && String(report.status) !== String(payload.status)) return false;
    return true;
  }).map(function (report) {
    const day = days.filter(function (item) { return String(item.outlet_day_id) === String(report.outlet_day_id); })[0];
    const outlet = outlets.filter(function (item) { return String(item.outlet_id) === String(day.outlet_id); })[0];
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
  const supplier = mdFind_("Suppliers", "supplier_id", supplierId);
  if (!supplier) throw appError_("NOT_FOUND", "Supplier tidak ditemukan.");
  const days = dbReadObjects_("OutletDays");
  const receipts = dbReadObjects_("StockReceipts").filter(function (row) {
    const day = days.filter(function (item) { return String(item.outlet_day_id) === String(row.outlet_day_id); })[0];
    return String(row.supplier_id) === supplierId && day && dateOnly_(day.business_date) >= fromDate && dateOnly_(day.business_date) <= toDate && (!payload.outletId || String(row.outlet_id) === String(payload.outletId));
  });
  const allocations = dbReadObjects_("SalesSourceAllocations");
  const payable = opReadCommitted_("SupplierPayablesLedger").filter(function (row) {
    return String(row.supplier_id) === supplierId && (!payload.outletId || String(row.outlet_id) === String(payload.outletId));
  });
  const paymentRows = dbReadObjects_("SupplierPayments");
  return {
    supplier: { supplierId: supplierId, name: supplier.supplier_name, phone: supplier.phone || "" },
    received: receipts.reduce(function (sum, row) { return sum + Number(row.qty_received || 0); }, 0),
    remaining: receipts.reduce(function (sum, row) { return sum + Math.max(0, opStockBalance_(row.receipt_id)); }, 0),
    soldAllocated: allocations.filter(function (allocation) { return receipts.some(function (receipt) { return String(receipt.receipt_id) === String(allocation.receipt_id); }); }).reduce(function (sum, row) { return sum + Number(row.allocated_qty || 0); }, 0),
    supplierRightsAccrued: payable.filter(function (row) { return Number(row.amount_signed || 0) > 0; }).reduce(function (sum, row) { return sum + Number(row.amount_signed || 0); }, 0),
    payments: paymentRows.filter(function (row) { return String(row.supplier_id) === supplierId && (!payload.outletId || String(row.outlet_id) === String(payload.outletId)); }).reduce(function (sum, row) { return sum + Number(row.total_amount || 0); }, 0),
    payableBalance: payable.reduce(function (sum, row) { return sum + Number(row.amount_signed || 0); }, 0)
  };
}
