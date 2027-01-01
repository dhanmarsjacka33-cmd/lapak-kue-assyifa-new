(function () {
  "use strict";

  class ApiClient {
    constructor(bridge) { this.bridge = bridge; }

    request(action, payload, sessionToken, requestId, options) {
      const envelope = {
        protocolVersion: window.APP_CONFIG.PROTOCOL_VERSION,
        requestId: requestId || (crypto.randomUUID ? crypto.randomUUID() : this._uuidFallback()),
        action,
        payload: payload || {}
      };
      if (sessionToken) envelope.sessionToken = sessionToken;
      return this.bridge.request(envelope, options || {});
    }

    _uuidFallback() {
      return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function (c) {
        const r = Math.random() * 16 | 0;
        return (c === "x" ? r : (r & 3 | 8)).toString(16);
      });
    }
  }

  window.ApiClient = ApiClient;
})();
