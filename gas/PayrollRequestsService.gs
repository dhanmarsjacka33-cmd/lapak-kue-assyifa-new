
function payrollRequestsList_(context, payload) {
  requireRole_(context, ["ADMIN"]);
  const status = String(payload.status || "PENDING").toUpperCase();
  const employees = dbReadObjects_("Employees");
  const employeeMap = {};
  employees.forEach(function (row) { employeeMap[String(row.employee_id)] = row; });
  const advances = opReadCommitted_("CashAdvanceRequests").filter(function (row) {
    return status === "ALL" || String(row.status) === status;
  }).map(function (row) {
    const employee = employeeMap[String(row.employee_id)] || {};
    return {
      requestId: String(row.advance_request_id), type: "CASH_ADVANCE",
      employeeId: String(row.employee_id), employeeName: String(employee.full_name || ""),
      amountRequested: Number(row.amount_requested || 0), amountApproved: row.amount_approved === "" ? null : Number(row.amount_approved || 0),
      needDate: dateOnly_(row.need_date), status: String(row.status), note: String(row.note || ""),
      requestedAt: String(row.created_at || "")
    };
  });
  const withdrawals = opReadCommitted_("EmployeePayoutRequests").filter(function (row) {
    return status === "ALL" || String(row.status) === status;
  }).map(function (row) {
    const employee = employeeMap[String(row.employee_id)] || {};
    return {
      requestId: String(row.payout_request_id), type: "WITHDRAWAL",
      employeeId: String(row.employee_id), employeeName: String(employee.full_name || ""),
      amountRequested: Number(row.amount_requested || 0), amountApproved: Number(row.amount_requested || 0),
      needDate: "", status: String(row.status), note: String(row.note || ""),
      requestedAt: String(row.requested_at || row.created_at || "")
    };
  });
  return { requests: advances.concat(withdrawals).sort(function (a, b) { return String(b.requestedAt).localeCompare(String(a.requestedAt)); }) };
}

function payrollWithdrawalReject_(context, payload, request) {
  requireRole_(context, ["ADMIN"]);
  return runIdempotentWrite_(request, context.user, function (requestId) {
    const id = mdText_(payload.withdrawalRequestId, "ID permintaan penarikan", 80, true);
    const reason = mdText_(payload.reason, "Alasan penolakan", 500, true);
    const row = mdFind_("EmployeePayoutRequests", "payout_request_id", id);
    if (!row || row.status !== "PENDING") throw appError_("NOT_FOUND", "Permintaan penarikan tidak ditemukan atau sudah diproses.");
    dbUpdateRequired_("EmployeePayoutRequests", "payout_request_id", id, {
      status: "REJECTED", decided_by: context.user.user_id,
      decided_at: serverTimeIso_(), note: [row.note, "Ditolak Admin: " + reason].filter(Boolean).join("\n")
    });
    auditLog_(context.user.user_id, "earnings.withdrawal.rejected", "EmployeePayoutRequests", id, { status: row.status }, { reason: reason }, requestId);
    return { withdrawalRequestId: id, status: "REJECTED", reason: reason };
  });
}
