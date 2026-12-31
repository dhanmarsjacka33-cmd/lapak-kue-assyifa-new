/* Public configuration only. Never put secrets or Spreadsheet IDs here. */
window.APP_CONFIG = Object.freeze({
  GAS_WEB_APP_URL: "PASTE_GAS_WEB_APP_EXEC_URL_HERE",
  BRIDGE_ALLOWED_ORIGINS: [
    "https://script.google.com",
    "https://script.googleusercontent.com"
  ],
  REQUEST_TIMEOUT_MS: 15000,
  PROTOCOL_VERSION: 1
});
