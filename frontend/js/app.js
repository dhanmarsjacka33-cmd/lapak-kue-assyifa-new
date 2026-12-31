(function () {
  "use strict";

  const $ = (selector) => document.querySelector(selector);
  const state = { bridge: null, api: null, user: null, sessionToken: null, outlets: [] };

  function setConnection(status, message) {
    $("#connectionStatus").textContent = status === "online" ? "Terhubung" : status === "connecting" ? "Menghubungkan…" : "Belum terhubung";
    $("#connectionMessage").textContent = message;
    $("#connectionDot").classList.toggle("online", status === "online");
    $("#connectButton").disabled = status === "connecting";
    if (status === "online") {
      $("#connectButton").textContent = "Server terhubung";
      $("#connectButton").disabled = true;
    } else {
      $("#connectButton").textContent = status === "connecting" ? "Menghubungkan…" : "Hubungkan aplikasi";
    }
  }

  function showLogin() {
    $("#connectionPanel").classList.add("hidden");
    $("#loginPanel").classList.remove("hidden");
    $("#dashboardPanel").classList.add("hidden");
  }

  function showDashboard(data) {
    state.user = data.user;
    state.outlets = data.outlets || [];
    $("#connectionPanel").classList.add("hidden");
    $("#loginPanel").classList.add("hidden");
    $("#dashboardPanel").classList.remove("hidden");
    $("#roleLabel").textContent = state.user.role === "ADMIN" ? "ADMINISTRATOR" : "KARYAWAN";
    $("#welcomeTitle").textContent = "Halo, " + state.user.displayName;
    $("#welcomeSubtitle").textContent = state.user.role === "ADMIN" ? "Anda memiliki akses ke seluruh lapak." : "Anda hanya dapat mengakses lapak yang ditugaskan.";
    renderOutlets(state.outlets);
  }

  function renderOutlets(outlets) {
    const list = $("#outletList");
    list.replaceChildren();
    if (!outlets.length) {
      const p = document.createElement("p");
      p.className = "muted";
      p.textContent = "Belum ada lapak aktif. Admin dapat menambahkan lapak pada modul master data yang akan dibangun berikutnya.";
      list.appendChild(p);
      return;
    }
    outlets.forEach((outlet) => {
      const item = document.createElement("div");
      item.className = "outlet-item";
      const icon = document.createElement("span");
      icon.className = "outlet-icon";
      icon.textContent = (outlet.outletCode || "LP").slice(0, 2);
      const content = document.createElement("div");
      const title = document.createElement("strong");
      title.textContent = outlet.outletName;
      const sub = document.createElement("small");
      sub.textContent = outlet.outletCode + (outlet.address ? " · " + outlet.address : "");
      content.append(title, sub);
      item.append(icon, content);
      list.appendChild(item);
    });
  }

  function showError(element, message) { element.textContent = message || "Terjadi kesalahan. Silakan coba lagi."; }

  async function connect() {
    if (!state.bridge) {
      state.bridge = new window.GasBridgeClient({
        url: window.APP_CONFIG.GAS_WEB_APP_URL,
        allowedOrigins: window.APP_CONFIG.BRIDGE_ALLOWED_ORIGINS,
        timeoutMs: window.APP_CONFIG.REQUEST_TIMEOUT_MS,
        iframe: $("#gasBridgeFrame"),
        onStatus: setConnection
      });
      state.api = new window.ApiClient(state.bridge);
    }
    await state.bridge.connect();
    const savedToken = localStorage.getItem("lapak.sessionToken");
    if (savedToken) {
      const me = await state.api.request("auth.me", {}, savedToken);
      if (me.ok) {
        state.sessionToken = savedToken;
        const boot = await state.api.request("app.bootstrap", {}, savedToken);
        if (boot.ok) { showDashboard(boot.data); return; }
      }
      localStorage.removeItem("lapak.sessionToken");
    }
    showLogin();
  }

  $("#connectButton").addEventListener("click", async () => {
    try { await connect(); }
    catch (error) { showError($("#connectionMessage"), error.message); setConnection("offline", error.message); }
  });

  $("#loginForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    $("#loginError").textContent = "";
    $("#loginButton").disabled = true;
    try {
      const loginIdentifier = $("#loginIdentifier").value.trim();
      const password = $("#loginPassword").value;
      const response = await state.api.request("auth.login", { loginIdentifier, password });
      if (!response.ok) throw new Error(response.error && response.error.message);
      state.sessionToken = response.data.sessionToken;
      localStorage.setItem("lapak.sessionToken", state.sessionToken);
      $("#loginPassword").value = "";
      const boot = await state.api.request("app.bootstrap", {}, state.sessionToken);
      if (!boot.ok) throw new Error(boot.error && boot.error.message);
      showDashboard(boot.data);
    } catch (error) {
      showError($("#loginError"), error.message);
    } finally {
      $("#loginButton").disabled = false;
    }
  });

  $("#logoutButton").addEventListener("click", async () => {
    try { await state.api.request("auth.logout", {}, state.sessionToken); }
    finally {
      localStorage.removeItem("lapak.sessionToken");
      state.sessionToken = null;
      $("#dashboardPanel").classList.add("hidden");
      $("#loginPanel").classList.remove("hidden");
    }
  });

  if ("serviceWorker" in navigator && location.protocol === "https:") {
    window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch(() => {}));
  }
})();
