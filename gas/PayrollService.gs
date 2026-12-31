/*
 * Employee earnings, cash advance requests and withdrawal requests.
 * Only Admin can decide and disburse. A disbursement reduces the employee
 * earnings balance through one negative ledger entry.
 */

function payrollEmployeeBalance_(employeeId) {
  return opReadCommitted_("EmployeeEarningsLedger").filter(function (row) {
    return String(row.employee_id) === String(employeeId);
  }).reduce(function (sum, row) { return sum + Number(row.amount_signed || 0); }, 0);
}

function payrollEmployeeOutlet_(employeeId) {
  const today = mdToday_();
  const assignments = dbReadObjects_("EmployeeOutletAccess").filter(function (row) {
    const from = dateOnly_(row.valid_from);
    const to = row.valid_to ? dateOnly_(row.valid_to) : "9999-12-31";
    return String(row.employee_id) === String(employeeId) && isTrue_(row.is_active) && from <= today && today <= to;
  }).sort(function (a, b) { return (isTrue_(b.is_primary) ? 1 : 0) - (isTrue_(a.is_primary) ? 1 : 0); });
  return assignments.length ? mdFind_("Outlets", "outlet_id", assignments[0].outlet_id) : null;
}

function payrollPayoutSource_(context, outletId, paidFrom, amount, businessDate) {
  const outlet = mdFind_("Outlets", "outlet_id", outletId);
  if (!outlet) throw appError_("NOT_FOUND", "Lapak karyawan tidak ditemukan.");
  let day = null;
  let account;
  if (paidFrom === "OUTLET_WALLET") {
    day = opEnsureOutletDay_(context, outletId, businessDate);
    account = mdFind_("MoneyAccounts", "money_account_id", outlet.wallet_account_id);
  } else if (paidFrom === "CENTRAL_CASH" || paidFrom === "BANK") {
    if (String(context.user.role) !== "ADMIN") throw appError_("FORBIDDEN", "Pencairan dari kas pusat atau bank hanya dapat dilakukan Admin.");
    account = opEnsureMoneyAccount_(paidFrom, "");
  } else throw appError_("VALIDATION_ERROR", "Sumber pencairan tidak valid.");
  if (!account) throw appError_("DATABASE_NOT_CONFIGURED", "Akun uang pencairan tidak ditemukan.");
  if (opAccountBalance_(account.money_account_id) < amount) throw appError_("BALANCE_EXCEEDED", "Saldo sumber pencairan tidak mencukupi.");
  return { outlet: outlet, day: day, account: account };
}

function payrollCashAdvanceRequest_(context, payload, request) {
  if (String(context.user.role) !== "EMPLOYEE" || !context.user.employee_id) throw appError_("FORBIDDEN", "Pengajuan kasbon hanya tersedia untuk akun karyawan.");
  return runIdempotentWrite_(request, context.user, function (requestId) {
    const amount = opPositiveInteger_(payload.amount, "Nominal kasbon");
    const needDate = mdDate_(payload.needDate, "Tanggal kebutuhan", mdToday_());
    const note = mdText_(payload.note, "Alasan kasbon", 500, true);
    const pending = dbFindOne_("CashAdvanceRequests", function (row) {
      return String(row.employee_id) === String(context.user.employee_id) && row.status === "PENDING";
    });
    if (pending) throw appError_("VALIDATION_ERROR", "Masih ada pengajuan kasbon yang menunggu keputusan Admin.");
    const employee = mdFind_("Employees", "employee_id", context.user.employee_id);
    if (!employee || employee.employment_status !== "ACTIVE") throw appError_("ACCOUNT_DISABLED", "Status karyawan tidak aktif.");
    const id = dbNewId_();
    dbAppendObjects_("CashAdvanceRequests", [{
      advance_request_id: id, employee_id: context.user.employee_id,
      amount_requested: amount, amount_approved: "",
      need_date: needDate, note: note, status: "PENDING",
      decided_by: "", decided_at: "", paid_from_account_id: "",
      money_entry_id: "", disbursed_at: "", created_at: serverTimeIso_(),
      request_id: requestId
    }]);
    auditLog_(context.user.user_id, "cashAdvance.requested", "CashAdvanceRequests", id, null, { amount: amount, needDate: needDate }, requestId);
    return { requestId: id, amountRequested: amount, needDate: needDate, status: "PENDING" };
  });
}

function payrollCashAdvanceReview_(context, payload) {
  requireRole_(context, ["ADMIN"]);
  const id = mdText_(payload.requestId || payload.advanceRequestId, "ID pengajuan", 80, true);
  const row = mdFind_("CashAdvanceRequests", "advance_request_id", id);
  if (!row) throw appError_("NOT_FOUND", "Pengajuan kasbon tidak ditemukan.");
  const employee = mdFind_("Employees", "employee_id", row.employee_id);
  return {
    requestId: id, employeeId: String(row.employee_id),
    employeeName: employee ? String(employee.full_name) : "",
    employeeCode: employee ? String(employee.employee_code) : "",
    amountRequested: Number(row.amount_requested || 0),
    amountApproved: row.amount_approved === "" ? null : Number(row.amount_approved || 0),
    needDate: dateOnly_(row.need_date), note: String(row.note || ""),
    status: String(row.status), requestedAt: String(row.created_at || ""),
    currentEarningsBalance: payrollEmployeeBalance_(row.employee_id)
  };
}

function payrollCashAdvanceDecide_(context, payload, request) {
  requireRole_(context, ["ADMIN"]);
  return runIdempotentWrite_(request, context.user, function (requestId) {
    const id = mdText_(payload.requestId || payload.advanceRequestId, "ID pengajuan", 80, true);
    const decision = String(payload.decision || "").toUpperCase();
    const note = mdText_(payload.note, "Catatan keputusan", 500, true);
    const row = mdFind_("CashAdvanceRequests", "advance_request_id", id);
    if (!row || row.status !== "PENDING") throw appError_("NOT_FOUND", "Pengajuan kasbon tidak ditemukan atau sudah diputus.");
    if (["APPROVE", "REJECT"].indexOf(decision) < 0) throw appError_("VALIDATION_ERROR", "Keputusan harus Setujui atau Tolak.");
    if (decision === "APPROVE") {
      const amount = mdMoney_(payload.amountApproved === undefined || payload.amountApproved === "" ? row.amount_requested : payload.amountApproved, "Nominal yang disetujui", false);
      if (amount > Number(row.amount_requested)) throw appError_("VALIDATION_ERROR", "Nominal yang disetujui tidak boleh melebihi pengajuan.");
      dbUpdateRequired_("CashAdvanceRequests", "advance_request_id", id, {
        amount_approved: amount, status: "APPROVED",
        decided_by: context.user.user_id, decided_at: serverTimeIso_(),
        note: [row.note, "Keputusan Admin: " + note].filter(Boolean).join("\n")
      });
      auditLog_(context.user.user_id, "cashAdvance.approved", "CashAdvanceRequests", id, { status: row.status }, { amountApproved: amount, note: note }, requestId);
      return { requestId: id, status: "APPROVED", amountApproved: amount };
    }
    dbUpdateRequired_("CashAdvanceRequests", "advance_request_id", id, {
      status: "REJECTED", decided_by: context.user.user_id, decided_at: serverTimeIso_(),
      note: [row.note, "Ditolak Admin: " + note].filter(Boolean).join("\n")
    });
    auditLog_(context.user.user_id, "cashAdvance.rejected", "CashAdvanceRequests", id, { status: row.status }, { note: note }, requestId);
    return { requestId: id, status: "REJECTED" };
  });
}

function payrollCashAdvanceDisburse_(context, payload, request) {
  requireRole_(context, ["ADMIN"]);
  return runIdempotentWrite_(request, context.user, function (requestId) {
    const id = mdText_(payload.requestId || payload.advanceRequestId, "ID pengajuan", 80, true);
    const row = mdFind_("CashAdvanceRequests", "advance_request_id", id);
    if (!row || row.status !== "APPROVED") throw appError_("VALIDATION_ERROR", "Kasbon belum disetujui atau sudah dicairkan.");
    const amount = Number(row.amount_approved || 0);
    const paidFrom = String(payload.paidFrom || "").toUpperCase();
    const method = String(payload.method || "").toUpperCase();
    if (["CASH", "TRANSFER"].indexOf(method) < 0) throw appError_("VALIDATION_ERROR", "Metode pencairan tidak valid.");
    const paidAt = String(payload.paidAt || serverTimeIso_());
    const date = mdDate_(paidAt.slice(0, 10), "Tanggal pencairan", mdToday_());
    const outlet = payrollEmployeeOutlet_(row.employee_id);
    if (!outlet) throw appError_("VALIDATION_ERROR", "Karyawan belum memiliki penugasan lapak aktif.");
    const source = payrollPayoutSource_(context, outlet.outlet_id, paidFrom, amount, date);
    const moneyId = opAppendMoney_(source.account.money_account_id, (source.day ? source.day.outlet_day_id : ""), "CASH_ADVANCE_DISBURSEMENT", "OUT", amount, method, "CASH_ADVANCE", id, context.user.user_id, requestId);
    const earningId = dbNewId_();
    dbAppendObjects_("EmployeeEarningsLedger", [{
      earning_entry_id: earningId, employee_id: row.employee_id,
      outlet_id: outlet.outlet_id, outlet_day_id: source.day ? (source.day ? source.day.outlet_day_id : "") : "",
      entry_type: "CASH_ADVANCE", amount_signed: -amount,
      description: "Kasbon dicairkan; menjadi pengurang saldo penghasilan",
      reference_id: id, created_by: context.user.user_id,
      created_at: serverTimeIso_(), request_id: requestId
    }]);
    const payoutId = dbNewId_();
    dbAppendObjects_("EmployeePayouts", [{
      payout_id: payoutId, employee_id: row.employee_id, outlet_id: outlet.outlet_id,
      outlet_day_id: source.day ? (source.day ? source.day.outlet_day_id : "") : "", payout_type: "CASH_ADVANCE",
      amount: amount, paid_from_account_id: source.account.money_account_id,
      money_entry_id: moneyId, earning_entry_id: earningId,
      paid_by: context.user.user_id, paid_at: paidAt,
      note: "Pencairan kasbon " + id, request_id: requestId
    }]);
    dbUpdateRequired_("CashAdvanceRequests", "advance_request_id", id, {
      status: "DISBURSED", paid_from_account_id: source.account.money_account_id,
      money_entry_id: moneyId, disbursed_at: serverTimeIso_()
    });
    auditLog_(context.user.user_id, "cashAdvance.disbursed", "CashAdvanceRequests", id, { status: row.status }, { payoutId: payoutId, amount: amount }, requestId);
    return { requestId: id, payoutId: payoutId, amount: amount, status: "DISBURSED", moneyEntryId: moneyId };
  });
}

function payrollEarningsMine_(context, payload) {
  if (String(context.user.role) !== "EMPLOYEE" || !context.user.employee_id) throw appError_("FORBIDDEN", "Ringkasan penghasilan hanya tersedia untuk akun karyawan.");
  const fromDate = payload.fromDate ? mdDate_(payload.fromDate, "Tanggal awal", "2000-01-01") : "2000-01-01";
  const toDate = payload.toDate ? mdDate_(payload.toDate, "Tanggal akhir", mdToday_()) : "9999-12-31";
  const rows = opReadCommitted_("EmployeeEarningsLedger").filter(function (row) {
    const date = String(row.created_at || "").slice(0, 10);
    return String(row.employee_id) === String(context.user.employee_id) && date >= fromDate && date <= toDate;
  }).sort(function (a, b) { return String(b.created_at).localeCompare(String(a.created_at)); });
  const total = function (type, positiveOnly) {
    return rows.filter(function (row) { return row.entry_type === type; }).reduce(function (sum, row) {
      const amount = Number(row.amount_signed || 0);
      return sum + (positiveOnly ? Math.max(0, amount) : amount);
    }, 0);
  };
  return {
    balance: payrollEmployeeBalance_(context.user.employee_id),
    salary: total("SALARY", false), allowance: total("ALLOWANCE", false),
    bonus: total("BONUS", false), correction: total("CORRECTION", false),
    cashAdvanceDeduction: Math.abs(Math.min(0, total("CASH_ADVANCE", false))),
    withdrawals: Math.abs(Math.min(0, total("WITHDRAWAL", false))),
    entries: rows.map(function (row) {
      const outlet = mdFind_("Outlets", "outlet_id", row.outlet_id);
      return { entryId: String(row.earning_entry_id), date: String(row.created_at || "").slice(0, 10), outletName: outlet ? String(outlet.outlet_name) : "", type: String(row.entry_type), amount: Number(row.amount_signed || 0), description: String(row.description || "") };
    })
  };
}

function payrollEarningsAdjust_(context, payload, request) {
  requireRole_(context, ["ADMIN"]);
  return runIdempotentWrite_(request, context.user, function (requestId) {
    const employeeId = mdText_(payload.employeeId, "Karyawan", 80, true);
    const outletId = mdText_(payload.outletId, "Lapak", 80, true);
    const date = mdDate_(payload.businessDate, "Tanggal", mdToday_());
    const type = String(payload.entryType || "").toUpperCase();
    if (["ALLOWANCE", "BONUS", "CORRECTION"].indexOf(type) < 0) throw appError_("VALIDATION_ERROR", "Jenis penyesuaian penghasilan tidak valid.");
    const amount = Number(payload.amount);
    if (!Number.isSafeInteger(amount) || amount === 0) throw appError_("VALIDATION_ERROR", "Nominal penyesuaian harus berupa bilangan bulat rupiah dan tidak boleh nol.");
    const reason = mdText_(payload.reason, "Alasan penyesuaian", 500, true);
    const employee = mdFind_("Employees", "employee_id", employeeId);
    if (!employee || employee.employment_status !== "ACTIVE") throw appError_("NOT_FOUND", "Karyawan tidak aktif atau tidak ditemukan.");
    const day = opEnsureOutletDay_(context, outletId, date);
    const hasAccess = dbReadObjects_("EmployeeOutletAccess").some(function (row) {
      return String(row.employee_id) === employeeId && String(row.outlet_id) === outletId && isTrue_(row.is_active);
    });
    if (!hasAccess) throw appError_("VALIDATION_ERROR", "Karyawan tidak memiliki penugasan ke lapak ini.");
    const id = dbNewId_();
    dbAppendObjects_("EmployeeEarningsLedger", [{
      earning_entry_id: id, employee_id: employeeId, outlet_id: outletId,
      outlet_day_id: day.outlet_day_id, entry_type: type, amount_signed: amount,
      description: reason, reference_id: "", created_by: context.user.user_id,
      created_at: serverTimeIso_(), request_id: requestId
    }]);
    auditLog_(context.user.user_id, "earnings.adjusted", "EmployeeEarningsLedger", id, null, { employeeId: employeeId, amount: amount, type: type, reason: reason }, requestId);
    return { earningEntryId: id, employeeId: employeeId, amount: amount, entryType: type };
  });
}

function payrollWithdrawalRequest_(context, payload, request) {
  if (String(context.user.role) !== "EMPLOYEE" || !context.user.employee_id) throw appError_("FORBIDDEN", "Permintaan penarikan hanya tersedia untuk akun karyawan.");
  return runIdempotentWrite_(request, context.user, function (requestId) {
    const amount = opPositiveInteger_(payload.amount, "Nominal penarikan");
    const note = mdText_(payload.note, "Catatan", 500, false);
    const balance = payrollEmployeeBalance_(context.user.employee_id);
    if (amount > balance) throw appError_("BALANCE_EXCEEDED", "Nominal penarikan melebihi saldo penghasilan tersedia.");
    const pending = dbFindOne_("EmployeePayoutRequests", function (row) {
      return String(row.employee_id) === String(context.user.employee_id) && row.status === "PENDING";
    });
    if (pending) throw appError_("VALIDATION_ERROR", "Masih ada permintaan penarikan yang menunggu Admin.");
    const id = dbNewId_();
    dbAppendObjects_("EmployeePayoutRequests", [{
      payout_request_id: id, employee_id: context.user.employee_id,
      amount_requested: amount, note: note, status: "PENDING",
      requested_at: serverTimeIso_(), decided_by: "", decided_at: "",
      payout_id: "", created_at: serverTimeIso_(), request_id: requestId
    }]);
    auditLog_(context.user.user_id, "earnings.withdrawal.requested", "EmployeePayoutRequests", id, null, { amount: amount }, requestId);
    return { withdrawalRequestId: id, amountRequested: amount, status: "PENDING", balanceAfterRequest: balance };
  });
}

function payrollWithdrawalPay_(context, payload, request) {
  requireRole_(context, ["ADMIN"]);
  return runIdempotentWrite_(request, context.user, function (requestId) {
    const id = mdText_(payload.withdrawalRequestId, "ID permintaan penarikan", 80, true);
    const row = mdFind_("EmployeePayoutRequests", "payout_request_id", id);
    if (!row || row.status !== "PENDING") throw appError_("NOT_FOUND", "Permintaan penarikan tidak ditemukan atau sudah diproses.");
    const amount = Number(row.amount_requested || 0);
    const balance = payrollEmployeeBalance_(row.employee_id);
    if (amount > balance) throw appError_("BALANCE_EXCEEDED", "Saldo penghasilan saat ini tidak cukup; permintaan tidak dapat dibayar.");
    const employee = mdFind_("Employees", "employee_id", row.employee_id);
    if (!employee) throw appError_("NOT_FOUND", "Data karyawan tidak ditemukan.");
    const outlet = payrollEmployeeOutlet_(row.employee_id);
    if (!outlet) throw appError_("VALIDATION_ERROR", "Karyawan belum memiliki penugasan lapak aktif.");
    const paidFrom = String(payload.paidFrom || "").toUpperCase();
    const method = String(payload.method || "").toUpperCase();
    if (["CASH", "TRANSFER"].indexOf(method) < 0) throw appError_("VALIDATION_ERROR", "Metode pembayaran tidak valid.");
    const paidAt = String(payload.paidAt || serverTimeIso_());
    const date = mdDate_(paidAt.slice(0, 10), "Tanggal pembayaran", mdToday_());
    const source = payrollPayoutSource_(context, outlet.outlet_id, paidFrom, amount, date);
    const moneyId = opAppendMoney_(source.account.money_account_id, (source.day ? source.day.outlet_day_id : ""), "EMPLOYEE_WITHDRAWAL", "OUT", amount, method, "EMPLOYEE_PAYOUT_REQUEST", id, context.user.user_id, requestId);
    const earningId = dbNewId_();
    dbAppendObjects_("EmployeeEarningsLedger", [{
      earning_entry_id: earningId, employee_id: row.employee_id,
      outlet_id: outlet.outlet_id, outlet_day_id: (source.day ? source.day.outlet_day_id : ""),
      entry_type: "WITHDRAWAL", amount_signed: -amount,
      description: "Penarikan saldo penghasilan", reference_id: id,
      created_by: context.user.user_id, created_at: serverTimeIso_(), request_id: requestId
    }]);
    const payoutId = dbNewId_();
    dbAppendObjects_("EmployeePayouts", [{
      payout_id: payoutId, employee_id: row.employee_id, outlet_id: outlet.outlet_id,
      outlet_day_id: source.day ? (source.day ? source.day.outlet_day_id : "") : "", payout_type: "WITHDRAWAL",
      amount: amount, paid_from_account_id: source.account.money_account_id,
      money_entry_id: moneyId, earning_entry_id: earningId,
      paid_by: context.user.user_id, paid_at: paidAt,
      note: String(row.note || ""), request_id: requestId
    }]);
    dbUpdateRequired_("EmployeePayoutRequests", "payout_request_id", id, {
      status: "PAID", decided_by: context.user.user_id,
      decided_at: serverTimeIso_(), payout_id: payoutId
    });
    auditLog_(context.user.user_id, "earnings.withdrawal.paid", "EmployeePayoutRequests", id, { status: row.status }, { payoutId: payoutId, amount: amount }, requestId);
    return { withdrawalRequestId: id, payoutId: payoutId, amount: amount, status: "PAID", balanceAfterPayment: balance - amount };
  });
}
