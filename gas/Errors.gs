function appError_(code, message, retryable, fieldErrors) {
  const error = new Error(message || "Permintaan tidak dapat diproses.");
  error.appCode = code || "SERVER_ERROR";
  error.retryable = Boolean(retryable);
  error.fieldErrors = fieldErrors || {};
  return error;
}

function safeError_(error) {
  if (error && error.appCode) {
    return {
      code: error.appCode,
      message: error.message || "Permintaan tidak dapat diproses.",
      retryable: Boolean(error.retryable),
      fieldErrors: error.fieldErrors || {}
    };
  }
  console.error("Unhandled backend error", error && error.stack ? error.stack : String(error));
  return { code: "SERVER_ERROR", message: "Terjadi gangguan pada server. Coba kembali.", retryable: true, fieldErrors: {} };
}

function successResponse_(requestId, data) {
  return { ok: true, requestId: requestId || null, data: data || {}, meta: { protocolVersion: APP_CONFIG.PROTOCOL_VERSION, serverTime: serverTimeIso_() } };
}

function failureResponse_(requestId, error) {
  return { ok: false, requestId: requestId || null, error: safeError_(error), meta: { protocolVersion: APP_CONFIG.PROTOCOL_VERSION, serverTime: serverTimeIso_() } };
}
