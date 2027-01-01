/* Public configuration only. Never put secrets or Spreadsheet IDs here. */
window.APP_CONFIG = Object.freeze({
  GAS_WEB_APP_URL: "https://script.google.com/macros/s/AKfycbzCQVfTNyedoyfW1oXgc4GJkvQSP29lWeZ-tJB1UarAFXXysRsD_DvdrH2zecMFcS48eQ/exec",
  BRIDGE_ALLOWED_ORIGINS: [
    "https://script.google.com",
    "https://script.googleusercontent.com"
  ],
  REQUEST_TIMEOUT_MS: 90000,
  READ_REQUEST_TIMEOUT_MS: 25000,
  DASHBOARD_REQUEST_TIMEOUT_MS: 12000,
  PROTOCOL_VERSION: 1,
  REQUIRED_BACKEND_VERSION: "0.5.4"
});
