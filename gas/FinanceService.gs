/*
 * Money, supplier settlement and expenses.
 * Cash, QRIS/transfer clearing, central cash and bank are separate accounts.
 * Supplier settlement changes cash and payable balance only; it is not a second expense.
 */

function setupOperationalDefaultsManually_() {
  dbEnsureSchema_();
  const defaults = ["Operasional Lapak", "Bahan dan Kemasan", "Transportasi", "Konsumsi", "Perbaikan", "Lain-lain"];
  const existing = dbReadObjects_("ExpenseCategories");
  defaults.forEach(function (name) {
    if (!existing.some(function (row) { return String(row.category_name).toLowerCase() === name.toLowerCase(); })) {
      dbAppendObjects_("ExpenseCategories", [{ expense_category_id: dbNewId_(), category_name: name, is_active: true }]);
    }
  });
  opEnsureMoneyAccount_("CENTRAL_CASH", "");
  opEnsureMoneyAccount_("BANK", "");
  return {
    status: "OK",
    tables: DB_SCHEMA.tables.length,
    columns: DB_SCHEMA.tables.reduce(function (sum, table) { return sum + table.columns.length; }, 0),
    expenseCategories: dbReadObjects_("ExpenseCategories").length,
    centralCashAccountReady: true,
    bankAccountReady: true
  };
}

function financeExpenseCategoriesList_(context) {
  return dbReadObjects_("ExpenseCategories").filter(function (row) {
    return String(context.user.role) === "ADMIN" || isTrue_(row.is_active);
  }).map(function (row) {
    return { categoryId: String(row.expense_category_id), name: String(row.category_name), active: isTrue_(row.is_active) };
  }).sort(function (a, b) { return a.name.localeCompare(b.name); });
}

function financeExpenseCategoriesSave_(context, payload, request) {
  requireRole_(context, ["ADMIN"]);
  return runIdempotentWrite_(request, context.user, function (requestId) {
    const categoryId = mdText_(payload.categoryId, "ID kategori", 80, false);
    const name = mdText_(payload.name, "Nama kategori", 80, true);
    const existing = categoryId ? mdFind_("ExpenseCategories", "expense_category_id", categoryId) : null;
    if (categoryId && !existing) throw appError_("NOT_FOUND", "Kategori pengeluaran tidak ditemukan.");
    mdEnsureUnique_("ExpenseCategories", "category_name", name, "expense_category_id", categoryId);
    const active = payload.active === undefined ? true : payload.active !== false;
    const id = existing ? categoryId : dbNewId_();
    if (existing) dbUpdateRequired_("ExpenseCategories", "expense_category_id", id, { category_name: name, is_active: active });
    else dbAppendObjects_("ExpenseCategories", [{ expense_category_id: id, category_name: name, is_active: active }]);
    auditLog_(context.user.user_id, existing ? "expenseCategory.updated" : "expenseCategory.created", "ExpenseCategories", id, existing, { name: name, active: active }, requestId);
    return { categoryId: id, name: name, active: active };
  });
}

function financeExpensesCreate_(context, payload, request) {
  return runIdempotentWrite_(request, context.user, function (requestId) {
    const outletId = mdText_(payload.outletId, "Lapak", 80, true);
    const date = mdDate_(payload.businessDate, "Tanggal pengeluaran", mdToday_());
    const amount = opPositiveInteger_(payload.amount, "Nominal pengeluaran");
    const categoryId = mdText_(payload.categoryId, "Kategori pengeluaran", 80, true);
    const description = mdText_(payload.note, "Keterangan pengeluaran", 500, true);
    const paidFrom = String(payload.paidFrom || "").toUpperCase();
    if (["OUTLET_WALLET", "CENTRAL_CASH", "BANK"].indexOf(paidFrom) < 0) throw appError_("VALIDATION_ERROR", "Sumber pembayaran pengeluaran tidak valid.");
    if (String(context.user.role) === "EMPLOYEE" && paidFrom !== "OUTLET_WALLET") throw appError_("FORBIDDEN", "Karyawan hanya dapat mencatat pengeluaran dari dompet fisik lapak.");
    const day = opEnsureOutletDay_(context, outletId, date);
    const category = mdFind_("ExpenseCategories", "expense_category_id", categoryId);
    if (!category || !isTrue_(category.is_active)) throw appError_("VALIDATION_ERROR", "Kategori pengeluaran tidak aktif atau tidak ditemukan.");
    const outlet = mdFind_("Outlets", "outlet_id", outletId);
    const account = paidFrom === "OUTLET_WALLET" ?
      mdFind_("MoneyAccounts", "money_account_id", outlet.wallet_account_id) :
      opEnsureMoneyAccount_(paidFrom, "");
    if (!account) throw appError_("DATABASE_NOT_CONFIGURED", "Akun uang untuk pengeluaran tidak ditemukan.");
    const balance = opAccountBalance_(account.money_account_id);
    if (balance < amount) throw appError_("BALANCE_EXCEEDED", "Saldo akun tidak mencukupi untuk pengeluaran ini.");
    const expenseId = dbNewId_();
    const moneyId = opAppendMoney_(account.money_account_id, day.outlet_day_id, "EXPENSE_PAYMENT", "OUT", amount, paidFrom === "BANK" ? "TRANSFER" : "CASH", "EXPENSE", expenseId, context.user.user_id, requestId);
    dbAppendObjects_("Expenses", [{
      expense_id: expenseId, outlet_day_id: day.outlet_day_id,
      expense_category_id: categoryId, description: description,
      amount: amount, paid_from_account_id: account.money_account_id,
      money_entry_id: moneyId, recorded_by: context.user.user_id,
      recorded_at: serverTimeIso_(), approval_status: "APPROVED", request_id: requestId
    }]);
    auditLog_(context.user.user_id, "expense.created", "Expenses", expenseId, null, { amount: amount, categoryId: categoryId, paidFrom: paidFrom }, requestId);
    return { expenseId: expenseId, amount: amount, categoryName: category.category_name, paidFrom: paidFrom, status: "APPROVED" };
  });
}

function financeSupplierPayablesList_(context, payload) {
  const outletId = mdText_(payload.outletId, "Lapak", 80, true);
  assertOutletAccess_(context, outletId);
  const suppliers = dbReadObjects_("Suppliers");
  const ledger = opReadCommitted_("SupplierPayablesLedger").filter(function (row) {
    return String(row.outlet_id) === outletId;
  });
  const balanceBySupplier = Object.create(null);
  ledger.forEach(function (row) {
    const id = String(row.supplier_id);
    balanceBySupplier[id] = (balanceBySupplier[id] || 0) + Number(row.amount_signed || 0);
  });
  return suppliers.filter(function (supplier) {
    return String(supplier.supplier_type) === "EXTERNAL";
  }).map(function (supplier) {
    const balance = Number(balanceBySupplier[String(supplier.supplier_id)] || 0);
    return {
      supplierId: String(supplier.supplier_id), supplierName: String(supplier.supplier_name),
      phone: String(supplier.phone || ""),
      outstandingAmount: Math.max(0, balance), creditAmount: Math.max(0, -balance)
    };
  }).sort(function (a, b) { return a.supplierName.localeCompare(b.supplierName); });
}
function financeSupplierPaymentsCreate_(context, payload, request) {
  return runIdempotentWrite_(request, context.user, function (requestId) {
    const outletId = mdText_(payload.outletId, "Lapak", 80, true);
    const supplierId = mdText_(payload.supplierId, "Supplier", 80, true);
    const agreementId = mdText_(payload.agreementId, "Kesepakatan supplier", 80, false);
    const amount = opPositiveInteger_(payload.amount, "Nominal pembayaran supplier");
    const paidAt = String(payload.paidAt || serverTimeIso_());
    const date = mdDate_(paidAt.slice(0, 10), "Tanggal pembayaran", mdToday_());
    const paidFrom = String(payload.paidFrom || "").toUpperCase();
    const method = String(payload.method || "").toUpperCase();
    if (["OUTLET_WALLET", "CENTRAL_CASH", "BANK"].indexOf(paidFrom) < 0) throw appError_("VALIDATION_ERROR", "Sumber pembayaran supplier tidak valid.");
    if (["CASH", "TRANSFER"].indexOf(method) < 0) throw appError_("VALIDATION_ERROR", "Metode pembayaran supplier tidak valid.");
    if (String(context.user.role) === "EMPLOYEE" && paidFrom !== "OUTLET_WALLET") throw appError_("FORBIDDEN", "Karyawan hanya dapat membayar supplier dari dompet lapak.");
    if (paidFrom === "BANK" && method !== "TRANSFER") throw appError_("VALIDATION_ERROR", "Pembayaran dari rekening bank harus menggunakan transfer.");
    if (paidFrom === "OUTLET_WALLET" && method !== "CASH") throw appError_("VALIDATION_ERROR", "Pembayaran dari dompet lapak harus berupa uang tunai.");
    if (paidFrom === "CENTRAL_CASH" && method !== "CASH") throw appError_("VALIDATION_ERROR", "Pembayaran dari kas pusat fisik harus menggunakan tunai.");
    const outletDay = paidFrom === "OUTLET_WALLET" ? opEnsureOutletDay_(context, outletId, date) : null;
    const supplier = mdFind_("Suppliers", "supplier_id", supplierId);
    if (!supplier || supplier.supplier_type !== "EXTERNAL") throw appError_("VALIDATION_ERROR", "Pembayaran hanya untuk supplier Titip Jual, bukan kontak pemasok Beli Putus.");
    if (agreementId) {
      const agreement = mdFind_("ProductSupplierTerms", "terms_id", agreementId);
      if (!agreement || String(agreement.supplier_id || "") !== supplierId || agreement.procurement_type !== "TITIP_JUAL") {
        throw appError_("VALIDATION_ERROR", "Kesepakatan harus merupakan hubungan Titip Jual dengan supplier ini.");
      }
    }
    const outlet = mdFind_("Outlets", "outlet_id", outletId);
    const account = paidFrom === "OUTLET_WALLET" ?
      mdFind_("MoneyAccounts", "money_account_id", outlet.wallet_account_id) :
      opEnsureMoneyAccount_(paidFrom, "");
    if (!account) throw appError_("DATABASE_NOT_CONFIGURED", "Akun pembayaran tidak ditemukan.");
    if (opAccountBalance_(account.money_account_id) < amount) throw appError_("BALANCE_EXCEEDED", "Saldo akun pembayaran tidak mencukupi.");

    const ledgerRows = opReadCommitted_("SupplierPayablesLedger").filter(function (row) {
      return String(row.supplier_id) === supplierId && String(row.outlet_id) === outletId;
    });
    const paidByEntry = {};
    opReadCommitted_("SupplierPaymentLines").forEach(function (line) {
      if (line.payable_entry_id) {
        const id = String(line.payable_entry_id);
        paidByEntry[id] = (paidByEntry[id] || 0) + Number(line.amount || 0);
      }
    });
    const openEntries = ledgerRows.filter(function (row) {
      return Number(row.amount_signed || 0) > 0;
    }).map(function (row) {
      return {
        entry: row,
        openAmount: Math.max(0, Number(row.amount_signed || 0) - Number(paidByEntry[String(row.payable_entry_id)] || 0))
      };
    }).filter(function (row) { return row.openAmount > 0; })
      .sort(function (a, b) { return String(a.entry.created_at).localeCompare(String(b.entry.created_at)); });
    const payableBalance = ledgerRows.reduce(function (sum, row) { return sum + Number(row.amount_signed || 0); }, 0);
    const openEntryTotal = openEntries.reduce(function (sum, row) { return sum + row.openAmount; }, 0);

    const paymentId = dbNewId_();
    dbAppendObjects_("SupplierPayments", [{
      supplier_payment_id: paymentId, supplier_id: supplierId, outlet_id: outletId,
      paid_at: paidAt, payer_user_id: context.user.user_id,
      source_money_account_id: account.money_account_id, payment_method: method,
      total_amount: amount, note: mdText_(payload.note, "Catatan pembayaran", 500, false),
      status: "COMPLETED", request_id: requestId
    }]);
    const moneyId = opAppendMoney_(account.money_account_id, outletDay ? outletDay.outlet_day_id : "", "SUPPLIER_PAYMENT", "OUT", amount, method, "SUPPLIER_PAYMENT", paymentId, context.user.user_id, requestId);
    let remainingPayment = amount;
    const paymentLines = [];
    openEntries.forEach(function (item) {
      if (remainingPayment <= 0) return;
      const allocated = Math.min(remainingPayment, item.openAmount);
      const paymentLineId = dbNewId_();
      dbAppendObjects_("SupplierPaymentLines", [{
        payment_line_id: paymentLineId, supplier_payment_id: paymentId,
        outlet_day_id: item.entry.outlet_day_id || "", amount: allocated,
        payable_entry_id: item.entry.payable_entry_id, request_id: requestId
      }]);
      dbAppendObjects_("SupplierPayablesLedger", [{
        payable_entry_id: dbNewId_(), supplier_id: supplierId, outlet_id: outletId,
        outlet_day_id: item.entry.outlet_day_id || "", entry_type: "SUPPLIER_PAYMENT",
        amount_signed: -allocated, allocation_id: item.entry.allocation_id || "",
        supplier_payment_line_id: paymentLineId,
        reference_id: item.entry.payable_entry_id, created_by: context.user.user_id,
        created_at: serverTimeIso_(), request_id: requestId
      }]);
      paymentLines.push({ payableEntryId: String(item.entry.payable_entry_id), amount: allocated });
      remainingPayment -= allocated;
    });
    if (remainingPayment > 0) {
      const paymentLineId = dbNewId_();
      dbAppendObjects_("SupplierPaymentLines", [{
        payment_line_id: paymentLineId, supplier_payment_id: paymentId,
        outlet_day_id: "", amount: remainingPayment,
        payable_entry_id: "", request_id: requestId
      }]);
      dbAppendObjects_("SupplierPayablesLedger", [{
        payable_entry_id: dbNewId_(), supplier_id: supplierId, outlet_id: outletId,
        outlet_day_id: "", entry_type: "SUPPLIER_PREPAYMENT",
        amount_signed: -remainingPayment, allocation_id: "", supplier_payment_line_id: paymentLineId,
        reference_id: paymentId, created_by: context.user.user_id,
        created_at: serverTimeIso_(), request_id: requestId
      }]);
      paymentLines.push({ payableEntryId: "", amount: remainingPayment, type: "PREPAYMENT" });
      remainingPayment = 0;
    }
    auditLog_(context.user.user_id, "supplierPayment.created", "SupplierPayments", paymentId,
      { payableBalanceBefore: payableBalance },
      { amount: amount, payableBalanceAfter: payableBalance - amount, openEntryTotalBefore: openEntryTotal, moneyEntryId: moneyId, allocations: paymentLines }, requestId);
    return {
      supplierPaymentId: paymentId, amount: amount,
      payableBalanceBefore: payableBalance, payableBalanceAfter: payableBalance - amount,
      paidFrom: paidFrom, method: method, moneyEntryId: moneyId, allocations: paymentLines
    };
  });
}

function financeCashMovementCreate_(context, payload, request) {
  return runIdempotentWrite_(request, context.user, function (requestId) {
    const outletId = mdText_(payload.outletId, "Lapak", 80, true);
    const date = mdDate_(payload.businessDate, "Tanggal mutasi kas", mdToday_());
    const type = String(payload.movementType || "").toUpperCase();
    const amount = opPositiveInteger_(payload.amount, "Nominal mutasi kas");
    const note = mdText_(payload.note, "Keterangan mutasi kas", 500, true);
    const admin = String(context.user.role) === "ADMIN";
    if (["FLOAT_IN", "CASH_REMIT_TO_CENTRAL", "CENTRAL_TRANSFER_TO_OUTLET", "QRIS_TF_SETTLEMENT", "ADMIN_ADJUSTMENT"].indexOf(type) < 0) {
      throw appError_("VALIDATION_ERROR", "Jenis mutasi kas tidak dikenal.");
    }
    if (!admin && ["FLOAT_IN", "CENTRAL_TRANSFER_TO_OUTLET", "QRIS_TF_SETTLEMENT", "ADMIN_ADJUSTMENT"].indexOf(type) >= 0) {
      throw appError_("FORBIDDEN", "Jenis mutasi ini hanya dapat dilakukan Admin.");
    }
    const day = opEnsureOutletDay_(context, outletId, date);
    const outlet = mdFind_("Outlets", "outlet_id", outletId);
    const wallet = mdFind_("MoneyAccounts", "money_account_id", outlet.wallet_account_id);
    const central = opEnsureMoneyAccount_("CENTRAL_CASH", "");
    const qris = opEnsureMoneyAccount_("QRIS_CLEARING", outletId);
    const bank = opEnsureMoneyAccount_("BANK", "");
    const transferId = dbNewId_();
    const entries = [];
    if (type === "FLOAT_IN") {
      const id = opAppendMoney_(wallet.money_account_id, day.outlet_day_id, type, "IN", amount, "CASH", "CASH_MOVEMENT", transferId, context.user.user_id, requestId, transferId);
      entries.push(id);
    } else if (type === "CASH_REMIT_TO_CENTRAL") {
      if (opAccountBalance_(wallet.money_account_id) < amount) throw appError_("BALANCE_EXCEEDED", "Saldo dompet lapak tidak cukup untuk disetor ke pusat.");
      entries.push(opAppendMoney_(wallet.money_account_id, day.outlet_day_id, type, "OUT", amount, "CASH", "CASH_MOVEMENT", transferId, context.user.user_id, requestId, transferId));
      entries.push(opAppendMoney_(central.money_account_id, "", type, "IN", amount, "CASH", "CASH_MOVEMENT", transferId, context.user.user_id, requestId, transferId));
    } else if (type === "CENTRAL_TRANSFER_TO_OUTLET") {
      if (opAccountBalance_(central.money_account_id) < amount) throw appError_("BALANCE_EXCEEDED", "Saldo kas pusat tidak cukup.");
      entries.push(opAppendMoney_(central.money_account_id, "", type, "OUT", amount, "CASH", "CASH_MOVEMENT", transferId, context.user.user_id, requestId, transferId));
      entries.push(opAppendMoney_(wallet.money_account_id, day.outlet_day_id, type, "IN", amount, "CASH", "CASH_MOVEMENT", transferId, context.user.user_id, requestId, transferId));
    } else if (type === "QRIS_TF_SETTLEMENT") {
      if (opAccountBalance_(qris.money_account_id) < amount) throw appError_("BALANCE_EXCEEDED", "Saldo QRIS/transfer belum cukup untuk diselesaikan.");
      entries.push(opAppendMoney_(qris.money_account_id, day.outlet_day_id, type, "OUT", amount, "TRANSFER", "CASH_MOVEMENT", transferId, context.user.user_id, requestId, transferId));
      entries.push(opAppendMoney_(bank.money_account_id, "", type, "IN", amount, "TRANSFER", "CASH_MOVEMENT", transferId, context.user.user_id, requestId, transferId));
    } else {
      const direction = String(payload.direction || "").toUpperCase();
      if (["IN", "OUT"].indexOf(direction) < 0) throw appError_("VALIDATION_ERROR", "Penyesuaian Admin harus memilih uang masuk atau uang keluar.");
      if (direction === "OUT" && opAccountBalance_(wallet.money_account_id) < amount) throw appError_("BALANCE_EXCEEDED", "Saldo dompet lapak tidak cukup untuk penyesuaian keluar.");
      entries.push(opAppendMoney_(wallet.money_account_id, day.outlet_day_id, type, direction, amount, "CASH", "CASH_MOVEMENT", transferId, context.user.user_id, requestId, transferId));
    }
    auditLog_(context.user.user_id, "cash.movement", "MoneyLedger", transferId, null, { type: type, amount: amount, moneyEntryIds: entries }, requestId);
    return { movementId: transferId, movementType: type, amount: amount, moneyEntryIds: entries };
  });
}

function financeCashSummaryGet_(context, payload) {
  const outletId = mdText_(payload.outletId, "Lapak", 80, true);
  assertOutletAccess_(context, outletId);
  const fromDate = mdDate_(payload.fromDate, "Tanggal awal", "2000-01-01");
  const toDate = mdDate_(payload.toDate, "Tanggal akhir", mdToday_());
  if (fromDate > toDate) throw appError_("VALIDATION_ERROR", "Tanggal awal tidak boleh melebihi tanggal akhir.");
  const outlet = mdFind_("Outlets", "outlet_id", outletId);
  const wallet = mdFind_("MoneyAccounts", "money_account_id", outlet.wallet_account_id);
  const qris = dbFindOne_("MoneyAccounts", function (row) {
    return row.account_type === "QRIS_CLEARING" && String(row.outlet_id) === outletId && isTrue_(row.is_active);
  });
  const moneyRows = opReadCommitted_("MoneyLedger");
  const walletRows = moneyRows.filter(function (row) { return String(row.money_account_id) === String(wallet.money_account_id); });
  const qrisRows = qris ? moneyRows.filter(function (row) { return String(row.money_account_id) === String(qris.money_account_id); }) : [];
  const dayMap = {};
  dbReadObjects_("OutletDays").forEach(function (day) { dayMap[String(day.outlet_day_id)] = day; });
  function rangeTotals(rows) {
    const filtered = rows.filter(function (row) {
      if (!row.outlet_day_id) return false;
      const day = dayMap[String(row.outlet_day_id)];
      if (!day) return false;
      const date = dateOnly_(day.business_date);
      return date >= fromDate && date <= toDate;
    });
    return {
      inAmount: filtered.filter(function (row) { return row.direction === "IN"; }).reduce(function (sum, row) { return sum + Number(row.amount || 0); }, 0),
      outAmount: filtered.filter(function (row) { return row.direction === "OUT"; }).reduce(function (sum, row) { return sum + Number(row.amount || 0); }, 0)
    };
  }
  const central = String(context.user.role) === "ADMIN" ? dbFindOne_("MoneyAccounts", function (row) { return row.account_type === "CENTRAL_CASH" && !row.outlet_id && isTrue_(row.is_active); }) : null;
  const bank = String(context.user.role) === "ADMIN" ? dbFindOne_("MoneyAccounts", function (row) { return row.account_type === "BANK" && !row.outlet_id && isTrue_(row.is_active); }) : null;
  return {
    outletId: outletId, outletName: String(outlet.outlet_name),
    period: { fromDate: fromDate, toDate: toDate },
    physicalWallet: { balance: opAccountBalance_(wallet.money_account_id), period: rangeTotals(walletRows) },
    qrisTransfer: { balanceAwaitingSettlement: qris ? opAccountBalance_(qris.money_account_id) : 0, period: rangeTotals(qrisRows) },
    centralCashBalance: central ? opAccountBalance_(central.money_account_id) : null,
    bankBalance: bank ? opAccountBalance_(bank.money_account_id) : null
  };
}

function financeDashboardSummary_(context, payload) {
  const date = mdDate_(payload.businessDate, "Tanggal dashboard", mdToday_());
  let outletId = mdText_(payload.outletId, "Lapak", 80, false);

  // Karyawan hanya membutuhkan ringkasan lapak tugas dan saldo penghasilannya.
  // Jangan jalankan kalkulasi laba/rekap kas pusat milik Admin pada setiap login Karyawan.
  if (String(context.user.role) === "EMPLOYEE") {
    if (!context.user.employee_id) throw appError_("FORBIDDEN", "Akun karyawan belum terhubung ke data karyawan.");

    if (!outletId) {
      const assignedOutlet = payrollEmployeeOutlet_(context.user.employee_id);
      outletId = assignedOutlet ? String(assignedOutlet.outlet_id) : "";
    }

    if (!outletId) {
      return {
        businessDate: date,
        outlets: [],
        pendingReports: 0,
        totals: {
          grossSales: 0, physicalWallet: 0, centralCash: 0, bankBalance: 0,
          cashConsolidated: 0, qrisTransferAwaitingSettlement: 0,
          operatingProfit: 0, buyPutusCapitalCost: 0, supplierRights: 0,
          operationalExpenses: 0
        },
        myEarningsBalance: payrollEmployeeBalance_(context.user.employee_id)
      };
    }

    const outlet = assertOutletAccess_(context, outletId);
    const day = opFindOutletDay_(outlet.outlet_id, date);
    const sales = day ? opReadCommitted_("DailySales")
      .filter(function (row) {
        return String(row.outlet_day_id) === String(day.outlet_day_id) &&
          ["DRAFT", "SUBMITTED", "APPROVED"].indexOf(String(row.status)) >= 0;
      })
      .sort(function (a, b) { return String(b.created_at).localeCompare(String(a.created_at)); })[0] : null;
    const stock = opStockForOutlet_(outlet.outlet_id);
    const stockUnits = stock.reduce(function (sum, item) {
      return sum + Number(item.quantityAvailable || 0);
    }, 0);
    const physicalWallet = opAccountBalance_(outlet.wallet_account_id);
    const item = {
      outletId: String(outlet.outlet_id),
      outletName: String(outlet.outlet_name),
      dayStatus: day ? String(day.status) : "NOT_OPEN",
      grossSales: sales ? Number(sales.gross_sales_amount || 0) : 0,
      quantitySold: sales ? Number(sales.total_qty_sold || 0) : 0,
      stockUnits: stockUnits,
      productsInStock: stock.length,
      physicalWallet: physicalWallet
    };

    return {
      businessDate: date,
      outlets: [item],
      pendingReports: 0,
      totals: {
        grossSales: item.grossSales,
        physicalWallet: physicalWallet,
        centralCash: 0,
        bankBalance: 0,
        cashConsolidated: physicalWallet,
        qrisTransferAwaitingSettlement: 0,
        operatingProfit: 0,
        buyPutusCapitalCost: 0,
        supplierRights: 0,
        operationalExpenses: 0
      },
      myEarningsBalance: payrollEmployeeBalance_(context.user.employee_id)
    };
  }

  if (outletId) assertOutletAccess_(context, outletId);
  const outlets = outletId ? [mdFind_("Outlets", "outlet_id", outletId)] : dbReadObjects_("Outlets").filter(function (row) { return isTrue_(row.is_active); });
  const results = outlets.filter(Boolean).map(function (outlet) {
    const day = opFindOutletDay_(outlet.outlet_id, date);
    const sales = day ? opReadCommitted_("DailySales").filter(function (row) { return String(row.outlet_day_id) === String(day.outlet_day_id) && ["DRAFT", "SUBMITTED", "APPROVED"].indexOf(String(row.status)) >= 0; }).sort(function (a, b) { return String(b.created_at).localeCompare(String(a.created_at)); })[0] : null;
    const stock = opStockForOutlet_(outlet.outlet_id);
    return {
      outletId: outlet.outlet_id, outletName: outlet.outlet_name,
      dayStatus: day ? day.status : "NOT_OPEN",
      grossSales: sales ? Number(sales.gross_sales_amount || 0) : 0,
      quantitySold: sales ? Number(sales.total_qty_sold || 0) : 0,
      stockUnits: stock.reduce(function (sum, item) { return sum + item.quantityAvailable; }, 0),
      productsInStock: stock.length,
      physicalWallet: opAccountBalance_(outlet.wallet_account_id),
      profit: financeProfitForOutletPeriod_(outlet.outlet_id, date, date)
    };
  });
  const totalProfit = results.reduce(function (sum, item) { return sum + Number(item.profit.operatingProfit || 0); }, 0);
  const accounts = dbReadObjects_("MoneyAccounts").filter(function (row) { return isTrue_(row.is_active); });
  const centralAccount = accounts.filter(function (row) { return row.account_type === "CENTRAL_CASH" && !row.outlet_id; })[0] || null;
  const bankAccount = accounts.filter(function (row) { return row.account_type === "BANK" && !row.outlet_id; })[0] || null;
  const centralBalance = centralAccount ? opAccountBalance_(centralAccount.money_account_id) : 0;
  const bankBalance = bankAccount ? opAccountBalance_(bankAccount.money_account_id) : 0;
  const qrisPending = accounts.filter(function (row) { return row.account_type === "QRIS_CLEARING"; }).reduce(function (sum, row) { return sum + opAccountBalance_(row.money_account_id); }, 0);
  const physicalWalletTotal = results.reduce(function (sum, item) { return sum + item.physicalWallet; }, 0);
  const pendingReports = opReadCommitted_("DailyReports").filter(function (row) { return row.status === "SUBMITTED"; }).length;
  return {
    businessDate: date, outlets: results, pendingReports: pendingReports,
    totals: {
      grossSales: results.reduce(function (sum, item) { return sum + item.grossSales; }, 0),
      physicalWallet: physicalWalletTotal,
      centralCash: centralBalance,
      bankBalance: bankBalance,
      cashConsolidated: physicalWalletTotal + centralBalance + bankBalance,
      qrisTransferAwaitingSettlement: qrisPending,
      operatingProfit: totalProfit,
      buyPutusCapitalCost: results.reduce(function (sum, item) { return sum + Number(item.profit.buyPutusCapitalCost || 0); }, 0),
      supplierRights: results.reduce(function (sum, item) { return sum + Number(item.profit.supplierRights || 0); }, 0),
      operationalExpenses: results.reduce(function (sum, item) { return sum + Number(item.profit.operationalExpenses || 0); }, 0)
    },
    pendingReports: pendingReports,
    myEarningsBalance: null
  };
}

function financeProfitForOutletPeriod_(outletId, fromDate, toDate) {
  const dayMap = {};
  dbReadObjects_("OutletDays").forEach(function (day) { dayMap[String(day.outlet_day_id)] = day; });
  const dayIds = {};
  Object.keys(dayMap).forEach(function (id) {
    const day = dayMap[id];
    if (String(day.outlet_id) === String(outletId) && dateOnly_(day.business_date) >= fromDate && dateOnly_(day.business_date) <= toDate && day.status === "CLOSED") dayIds[id] = true;
  });
  const approvedSales = opReadCommitted_("DailySales").filter(function (row) { return dayIds[String(row.outlet_day_id)] && row.status === "APPROVED"; });
  const salesIds = {};
  approvedSales.forEach(function (row) { salesIds[String(row.daily_sales_id)] = true; });
  const revenue = approvedSales.reduce(function (sum, row) { return sum + Number(row.gross_sales_amount || 0); }, 0);
  const receipts = opReadCommitted_("StockReceipts").filter(function (row) { return dayIds[String(row.outlet_day_id)] && String(row.outlet_id) === String(outletId); });
  const buyPutusCost = receipts.filter(function (row) { return row.procurement_type_snapshot === "BUY_PUTUS"; }).reduce(function (sum, row) {
    return sum + Number(row.qty_received || 0) * Number(row.capital_unit_cost_snapshot || 0);
  }, 0);
  const receiptMap = {};
  receipts.forEach(function (row) { receiptMap[String(row.receipt_id)] = row; });
  const lines = opReadCommitted_("DailySalesLines").filter(function (row) { return salesIds[String(row.daily_sales_id)]; });
  const lineIds = {};
  lines.forEach(function (row) { lineIds[String(row.sales_line_id)] = true; });
  const allocations = opReadCommitted_("SalesSourceAllocations").filter(function (row) {
    return lineIds[String(row.sales_line_id)] && receiptMap[String(row.receipt_id)];
  });
  const supplierRights = allocations.filter(function (row) { return row.procurement_type_snapshot === "TITIP_JUAL"; }).reduce(function (sum, row) {
    return sum + Number(row.supplier_right_amount || 0);
  }, 0);
  const receiptIds = {};
  receipts.forEach(function (row) { receiptIds[String(row.receipt_id)] = row; });
  const movements = opReadCommitted_("StockMovements").filter(function (row) { return receiptIds[String(row.receipt_id)] && dayIds[String(row.outlet_day_id)]; });
  const buyPutusLeftoverLoss = movements.filter(function (row) { return row.movement_type === "EXPIRED_LOSS" && receiptIds[String(row.receipt_id)].procurement_type_snapshot === "BUY_PUTUS"; }).reduce(function (sum, row) {
    const receipt = receiptIds[String(row.receipt_id)];
    return sum + Math.abs(Number(row.qty_delta || 0)) * Number(receipt.capital_unit_cost_snapshot || 0);
  }, 0);
  const outletDamageUnits = movements.filter(function (row) { return row.movement_type === "DAMAGED" && row.responsible_party === "OUTLET"; }).reduce(function (sum, row) { return sum + Math.abs(Number(row.qty_delta || 0)); }, 0);
  const expenses = opReadCommitted_("Expenses").filter(function (row) { return dayIds[String(row.outlet_day_id)]; }).reduce(function (sum, row) { return sum + Number(row.amount || 0); }, 0);
  return {
    revenue: revenue, buyPutusCapitalCost: buyPutusCost,
    buyPutusLeftoverLossIncluded: buyPutusLeftoverLoss,
    supplierRights: supplierRights, operationalExpenses: expenses,
    outletDamageUnitsForAdminReview: outletDamageUnits,
    operatingProfit: revenue - buyPutusCost - supplierRights - expenses
  };
}
