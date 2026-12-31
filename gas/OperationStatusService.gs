
function operationStatusGet_(context, payload) {
  const requestId = mdText_(payload.requestId, "ID transaksi", 120, true);
  const row = mdFind_("RequestIdempotency", "request_id", requestId);
  if (!row) return { requestId: requestId, status: "NOT_FOUND", retrySafe: true };
  if (String(context.user.role) !== "ADMIN" && String(row.user_id) !== String(context.user.user_id)) {
    throw appError_("FORBIDDEN", "Anda tidak memiliki izin melihat status transaksi tersebut.");
  }
  let result = null;
  if (row.status === "COMMITTED") {
    try { result = JSON.parse(row.result_json || "{}"); } catch (error) {}
  }
  return {
    requestId: requestId, action: String(row.action), status: String(row.status),
    createdAt: String(row.created_at || ""), completedAt: String(row.completed_at || ""),
    retrySafe: row.status === "NOT_FOUND" || row.status === "FAILED_VALIDATION",
    result: result,
    needsAdminReview: row.status === "FAILED_RECOVERY" || row.status === "PREPARED"
  };
}
