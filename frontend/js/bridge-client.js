(function () {
  "use strict";

  class GasBridgeClient {
    constructor(options) {
      this.url = options.url;
      this.allowedOrigins = new Set(options.allowedOrigins || []);
      this.timeoutMs = options.timeoutMs || 15000;
      this.iframe = options.iframe;
      this.bridgeOrigin = null;
      this.bridgeWindow = null;
      this.pending = new Map();
      this.ready = false;
      this.readyPromise = null;
      this.onStatus = options.onStatus || function () {};
      this._handleMessage = this._handleMessage.bind(this);
      window.addEventListener("message", this._handleMessage);
    }

    connect() {
      if (!this.url || this.url.indexOf("PASTE_GAS_WEB_APP_EXEC_URL_HERE") >= 0) {
        return Promise.reject(new Error("URL Web App GAS belum diatur di frontend/js/config.js."));
      }
      if (this.ready) return Promise.resolve();
      if (this.readyPromise) return this.readyPromise;

      this.onStatus("connecting", "Menghubungkan bridge ke server…");
      this.readyPromise = new Promise((resolve, reject) => {
        const timeout = window.setTimeout(() => {
          this.readyPromise = null;
          this.onStatus("offline", "Bridge belum merespons. Periksa URL deployment GAS dan coba lagi.");
          reject(new Error("Handshake bridge timeout."));
        }, this.timeoutMs);

        this._readyResolve = () => {
          window.clearTimeout(timeout);
          this.ready = true;
          this.readyPromise = null;
          this.onStatus("online", "Server terhubung.");
          resolve();
        };
        this._readyReject = (error) => {
          window.clearTimeout(timeout);
          this.readyPromise = null;
          reject(error);
        };

        this.iframe.src = this.url;
      });
      return this.readyPromise;
    }

    _handleMessage(event) {
      if (!this.iframe || !this._isFrameDescendant(event.source)) return;
      if (!this._isAllowedBridgeOrigin(event.origin)) return;
      const message = event.data;
      if (!message || message.protocol !== 1 || typeof message.type !== "string") return;

      if (message.type === "BRIDGE_READY") {
        if (this.bridgeWindow && this.bridgeWindow !== event.source) return;
        this.bridgeOrigin = event.origin;
        this.bridgeWindow = event.source;
        if (typeof this._readyResolve === "function") this._readyResolve();
        return;
      }

      if (event.source !== this.bridgeWindow) return;
      if (message.type !== "API_RESPONSE" || typeof message.bridgeRequestId !== "string") return;
      const pending = this.pending.get(message.bridgeRequestId);
      if (!pending) return;
      window.clearTimeout(pending.timer);
      this.pending.delete(message.bridgeRequestId);
      pending.resolve(message.response);
    }

    request(request, options) {
      options = options || {};
      if (!this.ready || !this.bridgeOrigin) return Promise.reject(new Error("Bridge belum siap."));
      if (!request || request.protocolVersion !== 1 || !request.action || !request.requestId) {
        return Promise.reject(new Error("Format request tidak valid."));
      }
      const bridgeRequestId = crypto.randomUUID ? crypto.randomUUID() : this._uuidFallback();
      return new Promise((resolve, reject) => {
        const timeoutMs = Math.max(1000, Number(options.timeoutMs) || this.timeoutMs);
        const timer = window.setTimeout(() => {
          this.pending.delete(bridgeRequestId);
          const error = new Error(options.timeoutMessage || "Waktu tunggu server habis. Silakan coba kembali.");
          error.requestId = request.requestId;
          error.appCode = "REQUEST_TIMEOUT";
          error.uncertain = options.uncertain === true;
          reject(error);
        }, timeoutMs);
        this.pending.set(bridgeRequestId, { resolve, reject, timer });
        this.bridgeWindow.postMessage({
          protocol: 1,
          type: "API_REQUEST",
          bridgeRequestId,
          request
        }, this.bridgeOrigin);
      });
    }

    _isFrameDescendant(source) {
      if (!source || !this.iframe) return false;
      let current = source;
      for (let depth = 0; current && depth < 8; depth += 1) {
        if (current === this.iframe.contentWindow) return true;
        try {
          const parentWindow = current.parent;
          if (!parentWindow || parentWindow === current) return false;
          current = parentWindow;
        } catch (error) {
          return false;
        }
      }
      return false;
    }

    _isAllowedBridgeOrigin(origin) {
      if (this.allowedOrigins.has(origin)) return true;
      try {
        const parsed = new URL(origin);
        const host = parsed.hostname.toLowerCase();
        return parsed.protocol === "https:" && (
          host === "script.google.com" ||
          host === "script.googleusercontent.com" ||
          /^[a-z0-9-]+-script\.googleusercontent\.com$/.test(host)
        );
      } catch (error) { return false; }
    }

    _uuidFallback() {
      return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function (c) {
        const r = Math.random() * 16 | 0;
        return (c === "x" ? r : (r & 3 | 8)).toString(16);
      });
    }

    destroy() {
      window.removeEventListener("message", this._handleMessage);
      this.pending.forEach((item) => window.clearTimeout(item.timer));
      this.pending.clear();
      this.bridgeWindow = null;
      this.bridgeOrigin = null;
      this.ready = false;
    }
  }

  window.GasBridgeClient = GasBridgeClient;
})();
