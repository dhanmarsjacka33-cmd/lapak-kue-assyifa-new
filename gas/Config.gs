const APP_CONFIG = Object.freeze({
  PROTOCOL_VERSION: 1,
  APP_VERSION: "0.5.3",
  DEFAULT_SESSION_TTL_DAYS: 30,
  LOGIN_MAX_ATTEMPTS: 5,
  LOGIN_LOCK_SECONDS: 900,
  PASSWORD_HASH_ITERATIONS: 120000,
  MAX_REQUEST_CHARS: 100000,
  LOCK_WAIT_MS: 5000,
  TIMEZONE: "Asia/Jakarta"
});

function scriptProperties_() {
  return PropertiesService.getScriptProperties();
}

function getProperty_(key, fallback) {
  const value = scriptProperties_().getProperty(key);
  return value === null || value === "" ? fallback : value;
}

function appOrigins_() {
  const raw = getProperty_("APP_ORIGIN_ALLOWLIST", "");
  const values = raw.split(/[\s,]+/).map(function (v) { return v.trim(); }).filter(Boolean);
  if (!values.length) throw appError_("CONFIG_ERROR", "APP_ORIGIN_ALLOWLIST belum diatur. Isi origin GitHub Pages yang tepat sebelum membuka bridge.");
  const origins = [];
  values.forEach(function (value) {
    if (!/^https:\/\/[A-Za-z0-9.-]+(?::\d+)?$/.test(value)) {
      throw appError_("CONFIG_ERROR", "APP_ORIGIN_ALLOWLIST harus berisi origin HTTPS tanpa path.");
    }
    if (origins.indexOf(value) < 0) origins.push(value);
  });
  return origins;
}

function sessionTtlDays_() {
  const value = Number(getProperty_("SESSION_TTL_DAYS", APP_CONFIG.DEFAULT_SESSION_TTL_DAYS));
  return Math.max(1, Math.min(30, Number.isFinite(value) ? value : APP_CONFIG.DEFAULT_SESSION_TTL_DAYS));
}

function serverNow_() { return new Date(); }

function serverTimeIso_() {
  return Utilities.formatDate(serverNow_(), APP_CONFIG.TIMEZONE, "yyyy-MM-dd'T'HH:mm:ssXXX");
}
