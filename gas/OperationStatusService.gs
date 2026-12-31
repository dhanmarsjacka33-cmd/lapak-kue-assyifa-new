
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

function operationRecoveryList_(context, payload) {
  requireRole_(context, ["ADMIN"]);
  const requestedLimit = payload.limit === undefined || payload.limit === "" ? 50 : Number(payload.limit);
  const requestedOffset = payload.offset === undefined || payload.offset === "" ? 0 : Number(payload.offset);
  if (!Number.isSafeInteger(requestedLimit) || requestedLimit < 1) {
    throw appError_("VALIDATION_ERROR", "Batas daftar recovery harus berupa bilangan bulat positif.");
  }
  if (!Number.isSafeInteger(requestedOffset) || requestedOffset < 0) {
    throw appError_("VALIDATION_ERROR", "Posisi halaman recovery harus berupa bilangan bulat nol atau lebih.");
  }
  const limit = Math.min(100, requestedLimit);
  const unresolved = dbReadObjects_("RequestIdempotency").filter(function (row) {
    return row.status === "PREPARED" || row.status === "FAILED_RECOVERY";
  }).sort(function (a, b) {
    return String(b.created_at || "").localeCompare(String(a.created_at || ""));
  });
  const users = dbReadObjects_("Users");
  const now = serverNow_().getTime();
  const page = unresolved.slice(requestedOffset, requestedOffset + limit);
  const items = page.map(function (row) {
    const user = users.filter(function (item) { return String(item.user_id) === String(row.user_id); })[0] || null;
    const createdAt = String(row.created_at || "");
    const createdMs = new Date(createdAt).getTime();
    return {
      requestId: String(row.request_id),
      action: String(row.action),
      status: String(row.status),
      classification: row.status === "PREPARED" ? "IN_PROGRESS_OR_INTERRUPTED" : "PARTIAL_WRITE_UNCERTAIN",
      userId: String(row.user_id || ""),
      userName: user ? String(user.display_name || "") : "",
      loginIdentifier: user ? String(user.login_identifier || "") : "",
      createdAt: createdAt,
      completedAt: String(row.completed_at || ""),
      ageMinutes: Number.isFinite(createdMs) ? Math.max(0, Math.floor((now - createdMs) / 60000)) : null,
      needsManualReview: true
    };
  });
  const nextOffset = requestedOffset + items.length;
  return {
    items: items,
    totalCount: unresolved.length,
    limit: limit,
    offset: requestedOffset,
    nextOffset: nextOffset,
    hasMore: nextOffset < unresolved.length,
    automaticResolution: false
  };
}
