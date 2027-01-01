(function () {
  "use strict";

  const $ = (selector) => document.querySelector(selector);
  let generatedFieldId = 0;

  function bindFieldLabels(scope) {
    if (!scope || !scope.querySelectorAll) return;
    scope.querySelectorAll(".field > label, .module-form > label").forEach((label) => {
      if (label.htmlFor || label.querySelector("input, select, textarea")) return;
      const field = label.parentElement;
      if (!field) return;
      const control = field.querySelector('input:not([type="hidden"]), select, textarea');
      if (!control) return;
      if (!control.id) {
        do {
          generatedFieldId += 1;
          control.id = "lapak-field-" + generatedFieldId;
        } while (document.getElementById(control.id));
      }
      label.htmlFor = control.id;
    });
  }

  const state = {
    bridge: null, api: null, user: null, sessionToken: null, outlets: [],
    view: "outlets",
    activeAppView: "", viewRequestId: 0, masterViewRequestId: 0, masterVisibleCount: 40,
    masterSearchTerm: "",
    masterStatusFilter: "ALL",
    mutationInFlight: null,
    selectedOutletId: "",
    businessDate: "",
    pendingOperation: null,
    closingWizardStep: 1,
    stockTab: "prep",
    masterLoadedAt: {}, master: { outlets: [], employees: [], products: [], suppliers: [], agreements: [] }
  };

  const MUTATING_ACTIONS = new Set(["auth.login","auth.logout","auth.changePassword","outlets.save","employees.save","employees.disable","products.save","products.archive","suppliers.save","suppliers.archive","agreements.save","agreements.deactivate","attendance.clockIn","attendance.clockOut","stock.plan.save","stock.receive","stock.damage.record","sales.draft.save","dailyReport.stockDisposition.save","dailyReport.submit","dailyReport.approve","dailyReport.reject","expenseCategories.save","expenses.create","supplierPayments.create","cash.movement.create","cashAdvance.request","cashAdvance.decide","cashAdvance.disburse","earnings.adjust","earnings.withdrawal.request","earnings.withdrawal.pay","earnings.withdrawal.reject","orders.create","orders.status.update","orders.cancel"]);
  const PENDING_OPERATION_KEY_PREFIX = "lapak.pendingOperation.";
  const TRANSACTION_ACTIONS = new Set(["outlets.save","employees.save","employees.disable","products.save","products.archive","suppliers.save","suppliers.archive","agreements.save","agreements.deactivate","attendance.clockIn","attendance.clockOut","stock.plan.save","stock.receive","stock.damage.record","sales.draft.save","dailyReport.stockDisposition.save","dailyReport.submit","dailyReport.approve","dailyReport.reject","expenseCategories.save","expenses.create","supplierPayments.create","cash.movement.create","cashAdvance.request","cashAdvance.decide","cashAdvance.disburse","earnings.adjust","earnings.withdrawal.request","earnings.withdrawal.pay","earnings.withdrawal.reject","orders.create","orders.status.update","orders.cancel"]);

  function pendingOperationStorageKey(userId) {
    return PENDING_OPERATION_KEY_PREFIX + encodeURIComponent(String(userId || "unknown"));
  }

  function persistPendingOperation(pending) {
    state.pendingOperation = pending;
    if (!pending || !pending.userId) return;
    try {
      // Persist only a non-sensitive lookup marker, never payload/customer/financial data.
      localStorage.setItem(pendingOperationStorageKey(pending.userId), JSON.stringify({
        requestId: pending.requestId,
        action: pending.action,
        userId: pending.userId,
        createdAt: pending.createdAt || new Date().toISOString()
      }));
    } catch (error) {
      console.warn("Pending transaction marker could not be persisted", error);
    }
  }

  function clearPendingOperation() {
    const pending = state.pendingOperation;
    if (pending && pending.userId) {
      try { localStorage.removeItem(pendingOperationStorageKey(pending.userId)); }
      catch (error) { console.warn("Pending transaction marker could not be cleared", error); }
    }
    state.pendingOperation = null;
  }

  function restorePendingOperation(userId) {
    try {
      const raw = localStorage.getItem(pendingOperationStorageKey(userId));
      if (!raw) return null;
      const marker = JSON.parse(raw);
      if (!marker || marker.userId !== String(userId) ||
          typeof marker.requestId !== "string" || !/^[A-Za-z0-9-]{12,100}$/.test(marker.requestId) ||
          typeof marker.action !== "string" || !MUTATING_ACTIONS.has(marker.action)) {
        localStorage.removeItem(pendingOperationStorageKey(userId));
        return null;
      }
      return {
        requestId: marker.requestId,
        action: marker.action,
        userId: String(userId),
        createdAt: String(marker.createdAt || ""),
        payload: null,
        restored: true
      };
    } catch (error) {
      console.warn("Pending transaction marker could not be restored", error);
      return null;
    }
  }

  const VIEW_META = {
    outlets: { title: "Daftar Lapak", description: "Atur lokasi lapak dan dompet kas fisik masing-masing.", add: "Tambah Lapak", action: "outlets.list", key: "outlets" },
    employees: { title: "Daftar Karyawan", description: "Kelola profil, akun login, penugasan lapak, dan tarif harian.", add: "Tambah Karyawan", action: "employees.list", key: "employees" },
    products: { title: "Katalog Produk", description: "Satu identitas produk meskipun produk dipasok oleh beberapa supplier.", add: "Tambah Produk", action: "products.list", key: "products" },
    suppliers: { title: "Daftar Supplier", description: "Simpan kontak supplier eksternal atau referensi produk milik pemilik.", add: "Tambah Supplier", action: "suppliers.list", key: "suppliers" },
    agreements: { title: "Kesepakatan Produk–Supplier", description: "Tetapkan Beli Putus atau Titip Jual sebelum stok diterima.", add: "Tambah Kesepakatan", action: "agreements.list", key: "agreements" }
  };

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
    $("#heroSection").classList.remove("hidden");
    $("#profileSummary").classList.add("hidden");
    $("#logoutButton").classList.add("hidden");
    $("#mobileMorePanel").classList.add("hidden");
  }

  function compareVersionParts_(left, right) {
    const parse = (value) => String(value || "").split(".").map((part) => {
      const number = Number.parseInt(part, 10);
      return Number.isFinite(number) ? number : 0;
    });
    const a = parse(left);
    const b = parse(right);
    const length = Math.max(a.length, b.length);
    for (let index = 0; index < length; index += 1) {
      const difference = (a[index] || 0) - (b[index] || 0);
      if (difference !== 0) return difference > 0 ? 1 : -1;
    }
    return 0;
  }

  function assertBackendCompatibility(bootstrapData) {
    const required = String(window.APP_CONFIG.REQUIRED_BACKEND_VERSION || "0.5.4");
    const actual = String(bootstrapData && bootstrapData.appVersion || "");
    if (!actual || compareVersionParts_(actual, required) < 0) {
      const actualLabel = actual || "tidak melaporkan versi";
      const error = new Error(
        "Frontend memerlukan backend GAS v" + required + ", tetapi server saat ini " + actualLabel +
        ". Sinkronkan seluruh file dalam folder gas/ dari paket rilis v" + required +
        " ke proyek Apps Script yang benar, lalu pilih Deploy → Manage deployments → Edit → New version. " +
        "Jangan mulai mencatat transaksi sebelum versi backend cocok."
      );
      error.appCode = "BACKEND_VERSION_MISMATCH";
      error.expectedVersion = required;
      error.actualVersion = actual;
      throw error;
    }
    return true;
  }

  function isSessionAuthErrorCode(code) {
    return code === "UNAUTHENTICATED" || code === "SESSION_EXPIRED";
  }

  function handleSessionAuthError(error) {
    if (!state.sessionToken || !error || !isSessionAuthErrorCode(error.appCode)) return false;
    try { localStorage.removeItem("lapak.sessionToken"); }
    catch (storageError) { console.warn("Expired session token could not be removed", storageError); }
    state.sessionToken = null;
    state.user = null;
    // Do not clear a pending operation marker: the user must check its server
    // status after logging in again before creating a new transaction.
    $("#dashboardPanel").classList.add("hidden");
    showLogin();
    showError($("#loginError"), "Sesi berakhir atau telah dicabut. Silakan masuk kembali. Transaksi yang belum pasti tetap perlu diperiksa setelah login.");
    return true;
  }

  function showDashboard(data) {
    state.user = data.user;
    state.pendingOperation = restorePendingOperation(state.user.userId);
    state.outlets = data.outlets || [];
    $("#connectionPanel").classList.add("hidden");
    $("#loginPanel").classList.add("hidden");
    $("#dashboardPanel").classList.remove("hidden");
    $("#heroSection").classList.add("hidden");
    $("#profileSummary").classList.remove("hidden");
    $("#logoutButton").classList.remove("hidden");
    $("#roleLabel").textContent = state.user.role === "ADMIN" ? "PUSAT KONTROL · ADMIN" : "AREA KARYAWAN";
    $("#welcomeTitle").textContent = state.user.role === "ADMIN" ? "Ringkasan seluruh lapak" : "Aktivitas hari ini";
    $("#welcomeSubtitle").textContent = state.user.role === "ADMIN"
      ? "Pantau operasional, laporan, kas, dan hal yang membutuhkan tindak lanjut."
      : "Lanjutkan pekerjaan lapak Anda melalui alur operasional harian.";
    $("#profileName").textContent = state.user.displayName || state.user.name || "Pengguna";
    $("#profileRole").textContent = state.user.role === "ADMIN" ? "Admin · Semua lapak" : "Karyawan · Lapak tugas";
    $("#avatarText").textContent = String(state.user.displayName || state.user.name || "KA").trim().split(/\\s+/).map((part) => part[0]).join("").slice(0,2).toUpperCase();
    $("#roleChip").textContent = state.user.role === "ADMIN" ? "ADMIN" : "KARYAWAN";
    renderOutlets(state.outlets);
    state.selectedOutletId = state.selectedOutletId || (state.outlets[0] ? state.outlets[0].outletId : "");
    state.businessDate = state.businessDate || todayJakarta();
    $("#todayDateLabel").textContent = formatDate(state.businessDate);
    const selectedOutlet = state.outlets.find((outlet) => outlet.outletId === state.selectedOutletId);
    $("#sideContextLabel").textContent = state.user.role === "ADMIN" ? "RUANG KERJA ADMIN" : "LAPAK TUGAS";
    $("#sideContextName").textContent = state.user.role === "ADMIN" ? "Semua lapak" : (selectedOutlet ? selectedOutlet.outletName : "Belum ada lapak");
    $("#sideContextSub").textContent = state.user.role === "ADMIN" ? state.outlets.length + " lapak terdaftar" : "Tanggal " + formatDate(state.businessDate);
    $("#adminBottomNav").classList.toggle("hidden", state.user.role !== "ADMIN");
    $("#employeeBottomNav").classList.toggle("hidden", state.user.role === "ADMIN");
    $("#adminMoreLinks").classList.toggle("hidden", state.user.role !== "ADMIN");
    $("#employeeMoreLinks").classList.toggle("hidden", state.user.role === "ADMIN");
    $("#mobileMorePanel").classList.add("hidden");
    if (state.user.role === "ADMIN") {
      $("#adminNav").classList.remove("hidden");
      $("#employeeNav").classList.add("hidden");
      $("#adminWorkspace").classList.add("hidden");
      $("#employeeWorkspace").classList.add("hidden");
      $("#adminOperationalPanel").classList.add("hidden");
      showAppView("admin-dashboard");
    } else {
      $("#adminNav").classList.add("hidden");
      $("#employeeNav").classList.remove("hidden");
      $("#adminWorkspace").classList.add("hidden");
      $("#adminOperationalPanel").classList.add("hidden");
      $("#employeeWorkspace").classList.remove("hidden");
      showAppView("employee-home");
    }
  }

  function renderOutlets(outlets) {
    const list = $("#outletList");
    list.replaceChildren();
    if (!outlets.length) {
      const p = document.createElement("p");
      p.className = "muted";
      p.textContent = "Belum ada lapak aktif. Admin dapat membuat lapak melalui Master Data.";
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
  function escapeHtml(value) {
    return String(value === null || value === undefined ? "" : value).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[ch]));
  }
  function reconciliationFindingText(item) {
    const product = String(item && item.productName || "Produk");
    const supplier = String(item && item.supplierName || "");
    const source = supplier ? product + " — " + supplier : product;
    const number = (value) => Number.isFinite(Number(value)) ? Number(value) : 0;
    switch (String(item && item.code || "")) {
      case "SOURCE_NOT_COUNTED":
        return "Belum dihitung: " + source + ".";
      case "INVALID_REMAINING":
        return "Jumlah sisa fisik tidak valid: " + source + ".";
      case "INVALID_RETURN":
        return "Jumlah retur tidak valid atau melebihi sisa fisik: " + source + ".";
      case "RETURN_SHORTAGE":
        return "Retur belum lengkap: " + number(item.quantity) + " unit dari " + source + " belum diterima supplier.";
      case "SALES_STOCK_MISMATCH":
        return "Jumlah terjual " + product + " tidak cocok: catatan penjualan " +
          number(item.quantitySoldOnSales) + " unit, hasil hitung sumber " +
          number(item.quantityDerivedFromSources) + " unit.";
      default:
        return "Perlu pemeriksaan manual: " + String(item && item.code || "kendala tidak teridentifikasi") + ".";
    }
  }
  function money(value) {
    return new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(Number(value || 0));
  }
  function createRequestId() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") return window.crypto.randomUUID();
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (ch) => {
      const r = Math.random() * 16 | 0;
      return (ch === "x" ? r : (r & 3 | 8)).toString(16);
    });
  }

  const transientReadCache = new Map();
  let transientReadCacheEpoch = 0;
  const TRANSIENT_READ_CACHE_TTL_MS = 15000;
  const MASTER_TAB_CACHE_TTL_MS = 15000;

  function apiCallCached(action, payload, ttlMs) {
    const key = action + ":" + JSON.stringify(payload || {});
    const cached = transientReadCache.get(key);
    if (cached && cached.data !== undefined && cached.expiresAt > Date.now()) return Promise.resolve(cached.data);
    if (cached && cached.promise) return cached.promise;

    const cacheEpoch = transientReadCacheEpoch;
    const promise = apiCall(action, payload).then((data) => {
      if (cacheEpoch === transientReadCacheEpoch) {
        transientReadCache.set(key, { data: data, expiresAt: Date.now() + Math.max(1000, Number(ttlMs) || TRANSIENT_READ_CACHE_TTL_MS) });
      }
      return data;
    }).finally(() => {
      const current = transientReadCache.get(key);
      if (current && current.promise === promise) transientReadCache.delete(key);
    });
    transientReadCache.set(key, { promise: promise, expiresAt: 0 });
    return promise;
  }
  async function apiCall(action, payload, suppliedRequestId) {
    const requestId = suppliedRequestId || createRequestId();
    const pending = state.pendingOperation;
    const isSamePendingRetry = pending && action === pending.action && requestId === pending.requestId;
    if (pending && MUTATING_ACTIONS.has(action) && action !== "auth.login" &&
        action !== "auth.logout" && action !== "operations.status.get" && !isSamePendingRetry) {
      const blocked = new Error("Transaksi sebelumnya belum jelas statusnya. Periksa status terlebih dahulu sebelum mencatat transaksi baru.");
      blocked.appCode = "PENDING_OPERATION_UNRESOLVED";
      throw blocked;
    }
    // Block rapid double-taps: each accidental tap would otherwise receive a
    // fresh request ID and could be interpreted as a separate transaction.
    const isTransactionAction = TRANSACTION_ACTIONS.has(action);
    const requestingUserId = state.user ? String(state.user.userId) : "";
    const logoutButton = isTransactionAction ? $("#logoutButton") : null;
    if (isTransactionAction && state.mutationInFlight) {
      const blocked = new Error("Transaksi lain sedang disimpan. Tunggu sampai prosesnya selesai sebelum menekan Simpan lagi.");
      blocked.appCode = "MUTATION_IN_PROGRESS";
      throw blocked;
    }
    if (isTransactionAction) {
      state.mutationInFlight = requestId;
      if (logoutButton) logoutButton.disabled = true;
    }
    try {
      const isMutation = MUTATING_ACTIONS.has(action);
      const appConfig = typeof window !== "undefined" && window.APP_CONFIG ? window.APP_CONFIG : {};
      const isTransaction = TRANSACTION_ACTIONS.has(action);
      const isEmployeeHomeRead = action === "dashboard.summary.get" || action === "attendance.mine";
      const requestOptions = isMutation
        ? {
            timeoutMs: appConfig.REQUEST_TIMEOUT_MS || 90000,
            timeoutMessage: isTransaction
              ? "Server belum memastikan hasil transaksi. Jangan kirim ulang sebelum status diperiksa."
              : "Permintaan server belum selesai. Silakan coba kembali.",
            uncertain: isTransaction
          }
        : {
            timeoutMs: isEmployeeHomeRead
              ? (appConfig.DASHBOARD_REQUEST_TIMEOUT_MS || 12000)
              : (appConfig.READ_REQUEST_TIMEOUT_MS || 25000),
            timeoutMessage: isEmployeeHomeRead
              ? "Ringkasan beranda belum berhasil dimuat. Data transaksi tidak berubah; tekan Coba muat ulang."
              : "Menu belum berhasil dimuat karena server tidak merespons. Periksa koneksi lalu pilih menu kembali.",
            uncertain: false
          };
      const response = await state.api.request(action, payload || {}, state.sessionToken, requestId, requestOptions);
      if (!response.ok) {
        const error = new Error(response.error && response.error.message ? response.error.message : "Permintaan tidak berhasil.");
        error.appCode = response.error && response.error.code;
        error.apiAction = action;
        if (error.appCode === "FEATURE_NOT_READY" || error.appCode === "BACKEND_ROUTE_MISSING") {
          error.message = "Backend GAS tidak memiliki route aktif untuk action '" + action + "'. Sinkronkan seluruh source folder gas/ ke rilis v" +
            String(window.APP_CONFIG.REQUIRED_BACKEND_VERSION || "0.5.4") +
            ", lalu deploy New version. Pesan ini bukan masalah password atau data login.";
        }
        error.requestId = response.requestId || requestId;
        error.fieldErrors = response.error && response.error.fieldErrors || {};
        error.retryable = Boolean(response.error && response.error.retryable);
        error.uncertain = error.retryable || error.appCode === "RECOVERY_REQUIRED";
        throw error;
      }
      if (MUTATING_ACTIONS.has(action)) {
        transientReadCacheEpoch += 1;
        transientReadCache.clear();
        state.masterLoadedAt = {};
      }
      if (state.pendingOperation &&
          state.pendingOperation.action === action &&
          state.pendingOperation.requestId === requestId) {
        clearPendingOperation();
      }
      return response.data || {};
    } catch (error) {
      handleSessionAuthError(error);
      if (error.uncertain && TRANSACTION_ACTIONS.has(action)) {
        persistPendingOperation({
          requestId: requestId, action: action, payload: payload || {},
          userId: requestingUserId,
          createdAt: new Date().toISOString()
        });
      }
      throw error;
    } finally {
      if (isTransactionAction && state.mutationInFlight === requestId) {
        state.mutationInFlight = null;
      }
      if (logoutButton) logoutButton.disabled = false;
    }
  }

  async function selectView(view) {
    if (!VIEW_META[view] || state.user.role !== "ADMIN") return;
    const requestId = ++state.masterViewRequestId;
    state.masterVisibleCount = 40;
    state.view = view;
    const meta = VIEW_META[view];
    document.querySelectorAll(".tab-button").forEach((button) => button.classList.toggle("active", button.dataset.view === view));
    $("#viewTitle").textContent = meta.title;
    $("#viewDescription").textContent = meta.description;
    $("#addEntityButton").textContent = "+ " + meta.add;
    $("#workspaceError").textContent = "";
    closeEditor();
    const cachedAt = Number(state.masterLoadedAt[view] || 0);
    if (cachedAt && Date.now() - cachedAt < MASTER_TAB_CACHE_TTL_MS) {
      renderEntityRows();
      bindFieldLabels($("#adminWorkspace"));
      return;
    }
    const hasCachedRows = cachedAt > 0;
    if (!hasCachedRows) $("#entityRows").innerHTML = '<p class="muted">Memuat data…</p>';
    try {
      const payload = view === "outlets" ? { includeInactive: true } : view === "employees" ? { status: "ALL" } : { activeOnly: false };
      const data = await apiCall(meta.action, payload);
      if (requestId !== state.masterViewRequestId || state.activeAppView !== "master-data" || state.view !== view) return;
      state.master[view] = data[meta.key] || [];
      state.masterLoadedAt[view] = Date.now();
      state.masterVisibleCount = 40;
      if (view === "outlets") {
        state.outlets = state.master.outlets.filter((item) => item.active);
        renderOutlets(state.outlets);
      }
      renderEntityRows();
      bindFieldLabels($("#adminWorkspace"));
    } catch (error) {
      if (requestId !== state.masterViewRequestId || state.activeAppView !== "master-data" || state.view !== view) return;
      $("#entityRows").replaceChildren();
      showError($("#workspaceError"), error.message);
    }
  }

  function makeAction(label, action, danger) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "small-button" + (danger ? " danger" : "");
    button.textContent = label;
    button.dataset.action = action;
    return button;
  }

  const masterSearchIndex = new WeakMap();
  const MASTER_ROWS_PER_PAGE = 40;

  function getMasterSearchText(row) {
    if (masterSearchIndex.has(row)) return masterSearchIndex.get(row);
    const value = Object.keys(row).map((key) => {
      const item = row[key];
      return item && typeof item === "object" ? JSON.stringify(item) : String(item === null || item === undefined ? "" : item);
    }).join(" ").toLocaleLowerCase("id");
    masterSearchIndex.set(row, value);
    return value;
  }

  function renderEntityRows(resetVisible) {
    if (resetVisible) state.masterVisibleCount = MASTER_ROWS_PER_PAGE;
    const host = $("#entityRows");
    const loadMore = $("#masterLoadMoreButton");
    host.replaceChildren();
    const allRows = state.master[state.view] || [];
    const query = String($("#masterSearch") && $("#masterSearch").value || "").trim().toLocaleLowerCase("id");
    const statusFilter = String($("#masterStatusFilter") && $("#masterStatusFilter").value || "ALL");
    const rows = allRows.filter((row) => {
      const isInactive = row.active === false || row.status === "INACTIVE";
      if (statusFilter === "ACTIVE" && isInactive) return false;
      if (statusFilter === "INACTIVE" && !isInactive) return false;
      return !query || getMasterSearchText(row).includes(query);
    });
    const count = $("#masterResultCount");
    if (count) count.textContent = rows.length + " dari " + allRows.length + " data";
    if (!rows.length) {
      const p = document.createElement("p");
      p.className = "empty-state";
      p.textContent = allRows.length ? "Tidak ada data yang cocok. Ubah kata kunci atau filter status." :
        "Belum ada data. Gunakan tombol tambah untuk membuat data pertama.";
      host.appendChild(p);
      if (loadMore) loadMore.hidden = true;
      return;
    }
    const visibleRows = rows.slice(0, state.masterVisibleCount);
    visibleRows.forEach((row) => {
      const card = document.createElement("article");
      card.className = "entity-row";
      const main = document.createElement("div");
      main.className = "entity-main";
      const title = document.createElement("strong");
      const meta = document.createElement("small");
      const status = document.createElement("span");
      status.className = "state-label" + (row.active === false || row.status === "INACTIVE" ? " inactive" : "");
      status.textContent = row.active === false || row.status === "INACTIVE" ? "Tidak aktif" : "Aktif";
      if (state.view === "outlets") {
        title.textContent = row.outletName;
        meta.textContent = row.outletCode + (row.address ? " · " + row.address : "") + " · Dompet lapak otomatis tersedia";
      } else if (state.view === "employees") {
        title.textContent = row.name + " · " + row.employeeCode;
        meta.textContent = (row.loginIdentifier || "Belum ada akun") + " · " + (row.outletNames || []).join(", ");
      } else if (state.view === "products") {
        title.textContent = row.name;
        meta.textContent = row.code + (row.category ? " · " + row.category : "") + " · " + row.unit + " · Harga jual " + money(row.defaultSellingPrice);
      } else if (state.view === "suppliers") {
        title.textContent = row.name;
        meta.textContent = row.phone || "Nomor telepon belum diisi";
        if (row.address) meta.textContent += " · " + row.address;
      } else {
        title.textContent = row.productName + " — " + row.supplierName;
        meta.textContent = (row.procurementType === "BUY_PUTUS" ? "Beli Putus" : "Titip Jual") +
          (row.procurementType === "BUY_PUTUS" ? " · Modal " + money(row.purchaseCost) : " · Hak supplier " + money(row.supplierEntitlement)) +
          " · Berlaku " + (row.effectiveFrom || "-");
        status.textContent = "Aktif";
      }
      main.append(title, meta, status);
      const actions = document.createElement("div");
      actions.className = "entity-actions";
      if (state.view === "outlets") {
        actions.append(makeAction("Edit", "edit"));
        actions.append(makeAction(row.active ? "Nonaktifkan" : "Aktifkan", "toggle", !row.active));
      } else if (state.view === "employees") {
        actions.append(makeAction("Edit", "edit"));
        if (row.status === "ACTIVE") actions.append(makeAction("Nonaktifkan", "disable", true));
      } else if (state.view === "products") {
        actions.append(makeAction("Edit", "edit"));
        if (row.active) actions.append(makeAction("Arsipkan", "archive", true));
      } else if (state.view === "suppliers") {
        actions.append(makeAction("Edit", "edit"));
        if (row.active) actions.append(makeAction("Arsipkan", "archive", true));
      } else if (row.agreementId) {
        actions.append(makeAction("Akhiri", "deactivate", true));
      }
      card.append(main, actions);
      card.addEventListener("click", (event) => {
        const button = event.target.closest("button[data-action]");
        if (button) handleRowAction(button.dataset.action, row);
      });
      host.appendChild(card);
    });
    if (loadMore) {
      const remaining = rows.length - visibleRows.length;
      loadMore.hidden = remaining <= 0;
      loadMore.textContent = remaining > 0
        ? "Muat " + Math.min(MASTER_ROWS_PER_PAGE, remaining) + " data berikutnya (" + remaining + " tersisa)"
        : "";
    }
  }

  function closeEditor() {
    $("#editorPanel").classList.add("hidden");
    $("#editorFields").replaceChildren();
    $("#editorError").textContent = "";
    $("#editorForm").dataset.entityId = "";
  }

  function openEditor(view, item) {
    const editing = Boolean(item);
    $("#editorPanel").classList.remove("hidden");
    $("#editorTitle").textContent = (editing ? "Ubah " : "Tambah ") + (VIEW_META[view].title.replace("Daftar ", "").replace("Katalog ", ""));
    $("#editorError").textContent = "";
    $("#editorForm").dataset.entityId = item ? (item.outletId || item.employeeId || item.productId || item.supplierId || item.agreementId || "") : "";
    $("#saveEntityButton").disabled = false;
    if (view === "outlets") renderOutletEditor(item);
    if (view === "employees") renderEmployeeEditor(item);
    if (view === "products") renderProductEditor(item);
    if (view === "suppliers") renderSupplierEditor(item);
    if (view === "agreements") renderAgreementEditor(item);
    bindFieldLabels($("#editorPanel"));
    $("#editorPanel").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function field(label, name, value, type, required, full, hint) {
    return '<div class="field' + (full ? ' full' : '') + '"><label for="field-' + name + '">' + escapeHtml(label) + (required ? ' *' : '') + '</label><input id="field-' + name + '" name="' + name + '" type="' + (type || "text") + '" value="' + escapeHtml(value || "") + '"' + (required ? " required" : "") + '>' + (hint ? '<p class="form-hint">' + escapeHtml(hint) + '</p>' : '') + '</div>';
  }

  function selectField(label, name, options, selected, required, full) {
    return '<div class="field' + (full ? ' full' : '') + '"><label for="field-' + name + '">' + escapeHtml(label) + (required ? ' *' : '') + '</label><select id="field-' + name + '" name="' + name + '"' + (required ? " required" : "") + '>' +
      options.map((option) => '<option value="' + escapeHtml(option.value) + '"' + (String(option.value) === String(selected) ? " selected" : "") + '>' + escapeHtml(option.label) + '</option>').join("") +
      '</select></div>';
  }

  function checkboxField(label, name, checked, full) {
    return '<div class="field' + (full ? ' full' : '') + '"><label class="check-option"><input type="checkbox" name="' + name + '"' + (checked ? " checked" : "") + '> ' + escapeHtml(label) + '</label></div>';
  }

  function renderOutletEditor(item) {
    const d = item || {};
    $("#editorFields").innerHTML =
      field("Nama lapak", "name", d.outletName, "text", true, true) +
      field("Kode lapak", "code", d.outletCode, "text", false, false, "Boleh dikosongkan; kode dibuat otomatis.") +
      field("Alamat / lokasi", "address", d.address, "text", false, true) +
      (item ? "" : field("Saldo awal dompet fisik (Rupiah)", "openingWalletAmount", "0", "number", true, true, "Uang tunai awal yang benar-benar tersedia di lapak.")) +
      checkboxField("Lapak aktif", "active", d.active !== false);
  }

  function renderEmployeeEditor(item) {
    const d = item || {};
    const outlets = state.master.outlets.filter((outlet) => outlet.active);
    const selected = d.outletIds || [];
    const boxes = outlets.map((outlet) =>
      '<label class="check-option"><input type="checkbox" name="outletIds" value="' + escapeHtml(outlet.outletId) + '"' + (selected.includes(outlet.outletId) ? " checked" : "") + '> ' + escapeHtml(outlet.outletName) + '</label>'
    ).join("");
    const rates = outlets.map((outlet) => {
      const rate = (d.payRates || []).find((r) => r.outletId === outlet.outletId) || {};
      return '<div class="rate-row" data-rate-row="' + escapeHtml(outlet.outletId) + '"><strong>' + escapeHtml(outlet.outletName) + '</strong><input type="number" min="0" step="1" name="fullRate-' + escapeHtml(outlet.outletId) + '" placeholder="Gaji penuh" value="' + escapeHtml(rate.fullDayRate || "") + '" aria-label="Gaji penuh ' + escapeHtml(outlet.outletName) + '"><input type="number" min="0" step="1" name="halfRate-' + escapeHtml(outlet.outletId) + '" placeholder="Setengah hari" value="' + escapeHtml(rate.halfDayRate || "") + '" aria-label="Gaji setengah hari ' + escapeHtml(outlet.outletName) + '"></div>';
    }).join("");
    $("#editorFields").innerHTML =
      field("Nama lengkap", "name", d.name, "text", true, true) +
      field("Email / username login", "loginIdentifier", d.loginIdentifier, "text", true, false) +
      field(editingPasswordLabel(item), "initialPassword", "", "password", !item, false, item ? "Kosongkan bila tidak ingin mengganti password." : "Minimal 10 karakter.") +
      field("Nomor telepon / WhatsApp", "phone", d.phone, "tel", false, false) +
      field("Tanggal mulai", "startDate", d.startDate || new Date().toISOString().slice(0, 10), "date", true, false) +
      '<div class="field full"><span class="field-label">Penugasan lapak *</span><div class="check-grid">' + (boxes || '<p class="form-hint">Buat lapak terlebih dahulu.</p>') + '</div></div>' +
      '<div class="field full"><span class="field-label">Tarif per lapak (Rupiah)</span><div class="rate-grid">' + (rates || '<p class="form-hint">Tidak ada lapak aktif.</p>') + '</div><p class="form-hint">Isi tarif sehari penuh dan setengah hari untuk setiap lapak yang ditugaskan.</p></div>' +
      '<div class="field full"><label for="field-notes">Catatan</label><textarea id="field-notes" name="notes">' + escapeHtml(d.notes || "") + '</textarea></div>' +
      checkboxField("Akun dan karyawan aktif", "active", d.status !== "INACTIVE", true);
  }

  function editingPasswordLabel(item) { return item ? "Password baru (opsional)" : "Password awal"; }

  function renderProductEditor(item) {
    const d = item || {};
    $("#editorFields").innerHTML =
      field("Nama produk", "name", d.name, "text", true, true) +
      field("Kategori", "category", d.category, "text", false, false) +
      field("Satuan", "unit", d.unit || "pcs", "text", true, false) +
      field("Harga jual default (Rupiah)", "defaultSellingPrice", d.defaultSellingPrice, "number", true, false) +
      checkboxField("Produk aktif", "active", d.active !== false, true);
  }

  function renderSupplierEditor(item) {
    const d = item || {};
    $("#editorFields").innerHTML =
      field("Nama supplier / pemilik", "name", d.name, "text", true, true) +
      field("Nomor telepon / WhatsApp", "phone", d.phone, "tel", false, false) +
      field("Alamat / catatan lokasi", "address", d.address, "text", false, true) +
      selectField("Jenis kontak", "supplierType", [{ value: "EXTERNAL", label: "Supplier eksternal" }, { value: "OWNER_REFERENCE", label: "Referensi produk pemilik" }], d.supplierType || "EXTERNAL", true, false) +
      checkboxField("Supplier aktif", "active", d.active !== false, true);
  }

  function renderAgreementEditor(item) {
    const products = state.master.products.filter((product) => product.active);
    const suppliers = state.master.suppliers.filter((supplier) => supplier.active);
    const d = item || {};
    $("#editorFields").innerHTML =
      selectField("Produk", "productId", [{ value: "", label: "Pilih produk" }].concat(products.map((p) => ({ value: p.productId, label: p.name }))), d.productId || "", true, false) +
      selectField("Supplier", "supplierId", [{ value: "", label: "Tanpa supplier (khusus Beli Putus)" }].concat(suppliers.map((s) => ({ value: s.supplierId, label: s.name }))), d.supplierId || "", false, false) +
      selectField("Jenis pengadaan", "procurementType", [{ value: "BUY_PUTUS", label: "Beli Putus" }, { value: "TITIP_JUAL", label: "Titip Jual" }], d.procurementType || "BUY_PUTUS", true, false) +
      selectField("Penanggung jawab pembayaran supplier", "paymentResponsible", [{ value: "OWNER", label: "Pemilik / pusat" }, { value: "OUTLET", label: "Lapak / karyawan" }], d.paymentResponsible || (d.procurementType === "BUY_PUTUS" ? "OWNER" : "OUTLET"), true, false) +
      field("Modal beli per unit (Rupiah)", "purchaseCost", d.purchaseCost, "number", false, false) +
      field("Hak supplier per unit terjual (Rupiah)", "supplierEntitlement", d.supplierEntitlement, "number", false, false) +
      selectField("Kebijakan default sisa", "leftoverPolicy", [{ value: "CARRY_ALLOWED", label: "Boleh dibawa; kebijakan Admin" }, { value: "EXPIRE_AT_CLOSE", label: "Wajib dikembalikan saat tutup" }], d.leftoverPolicy || (d.procurementType === "BUY_PUTUS" ? "EXPIRE_AT_CLOSE" : "CARRY_ALLOWED"), true, true) +
      field("Mulai berlaku", "effectiveFrom", d.effectiveFrom || new Date().toISOString().slice(0, 10), "date", true, false) +
      '<p class="form-hint full">Beli Putus dibayar pemilik dan tidak membuat utang supplier. Titip Jual mencatat hak supplier per unit terjual. Stok sisa dan kerusakan akan dicatat per sumber stok.</p>';
  }

  async function handleRowAction(action, item) {
    try {
      if (action === "edit") { openEditor(state.view, item); return; }
      if (action === "toggle") {
        await apiCall("outlets.save", { outletId: item.outletId, name: item.outletName, code: item.outletCode, address: item.address, active: !item.active });
      } else if (action === "disable") {
        const reason = window.prompt("Alasan menonaktifkan karyawan:", "Tidak lagi bertugas");
        if (!reason) return;
        await apiCall("employees.disable", { employeeId: item.employeeId, reason: reason });
      } else if (action === "archive") {
        if (!window.confirm("Arsipkan data ini? Riwayat lama tetap disimpan.")) return;
        const payload = state.view === "products" ? { productId: item.productId, reason: "Diarsipkan oleh Admin" } : { supplierId: item.supplierId, reason: "Diarsipkan oleh Admin" };
        await apiCall(state.view === "products" ? "products.archive" : "suppliers.archive", payload);
      } else if (action === "deactivate") {
        const reason = window.prompt("Alasan mengakhiri kesepakatan:", "Kesepakatan diperbarui");
        if (!reason) return;
        await apiCall("agreements.deactivate", { agreementId: item.agreementId, effectiveDate: new Date().toISOString().slice(0, 10), reason: reason });
      }
      await refreshCurrentView();
    } catch (error) {
      showError($("#workspaceError"), error.message);
    }
  }

  async function refreshCurrentView() {
    await selectView(state.view);
    if (state.view === "outlets") {
      try {
        const data = await apiCall("outlets.list", {});
        state.outlets = data.outlets || [];
        renderOutlets(state.outlets);
      } catch (error) { /* Keep the last verified access list. */ }
    }
  }



  function todayJakarta() {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit"
    }).formatToParts(new Date());
    const map = {};
    parts.forEach((part) => { map[part.type] = part.value; });
    return map.year + "-" + map.month + "-" + map.day;
  }

  function formatDate(value) {
    if (!value) return "-";
    const parts = String(value).slice(0, 10).split("-");
    return parts.length === 3 ? parts[2] + "/" + parts[1] + "/" + parts[0] : String(value);
  }

  function outletSelectHtml(selected) {
    return '<select name="outletId" id="moduleOutletSelect" required>' +
      state.outlets.map((outlet) => '<option value="' + escapeHtml(outlet.outletId) + '"' +
        (String(outlet.outletId) === String(selected || state.selectedOutletId) ? " selected" : "") + '>' +
        escapeHtml(outlet.outletName) + '</option>').join("") + '</select>';
  }

  function moduleHeader(title, description) {
    return '<div class="module-title"><div><p class="eyebrow">OPERASIONAL LAPAK</p><h3>' + escapeHtml(title) +
      '</h3><p class="muted">' + escapeHtml(description) + '</p></div></div>';
  }

  function moduleDateOutletFields(includeDate) {
    return '<div class="inline-fields"><div class="field"><label>Lapak</label>' + outletSelectHtml(state.selectedOutletId) +
      '</div>' + (includeDate ? '<div class="field"><label>Tanggal operasional</label><input type="date" name="businessDate" value="' + escapeHtml(state.businessDate) + '" required></div>' : '') + '</div>';
  }

  function applyClosingFormContext(form) {
    if (!form) throw new Error("Form rekap akhir hari tidak ditemukan.");
    state.selectedOutletId = form.querySelector('[name="outletId"]').value;
    state.businessDate = form.querySelector('[name="businessDate"]').value;
    return { outletId: state.selectedOutletId, businessDate: state.businessDate };
  }

  function syncClosingSourceRow(row) {
    if (!row) return;
    const remainingInput = row.querySelector('[name^="remaining-"]');
    const returnedInput = row.querySelector('[name^="returned-"]');
    const soldInput = row.querySelector('[name^="sold-"]');
    const dispositionInput = row.querySelector('[name^="disposition-"]');
    if (!remainingInput || !returnedInput || !soldInput) return;

    const hasRemaining = String(remainingInput.value || "").trim() !== "";
    const remaining = hasRemaining ? Number(remainingInput.value) : 0;
    const available = Number(remainingInput.max || 0);
    const disposition = dispositionInput ? String(dispositionInput.value || "").toUpperCase() : "";
    const disableReturn = row.dataset.procurementType === "BUY_PUTUS" ||
      !hasRemaining || remaining <= 0 || disposition === "CARRY_NEXT_DAY";

    returnedInput.max = String(Math.max(0, remaining));
    if (disableReturn) {
      returnedInput.value = "0";
    } else if (Number(returnedInput.value || 0) > remaining) {
      returnedInput.value = String(remaining);
    }
    returnedInput.disabled = disableReturn;
    soldInput.value = String(Math.max(0, available - (hasRemaining ? remaining : 0)));
  }

  function setModuleStatus(message, type) {
    const nodes = document.querySelectorAll(".operation-status");
    nodes.forEach((node) => {
      node.textContent = message || "";
      node.className = "operation-status" + (type ? " " + type : "");
    });
  }

  function pendingOperationHtml() {
    if (!state.pendingOperation) return "";
    return '<div class="callout">Respons server terlambat. Status transaksi belum pasti. <button class="small-button" type="button" data-action="check-pending">Periksa status penyimpanan</button>' +
      (state.pendingOperation.payload ? '<button class="small-button" type="button" data-action="retry-pending">Ulangi transaksi yang sama</button>' : '') +
      '</div>';
  }

  async function checkPendingOperation() {
    if (!state.pendingOperation) return null;
    const pending = state.pendingOperation;
    const status = await apiCall("operations.status.get", { requestId: pending.requestId });
    if (status.status === "COMMITTED") {
      clearPendingOperation();
      return { committed: true, result: status.result };
    }
    if (status.status === "NOT_FOUND") {
      return { committed: false, safeToRetry: true };
    }
    if (status.status === "PREPARED") {
      return { committed: false, pending: true };
    }
    if (status.status === "FAILED_VALIDATION") {
      clearPendingOperation();
      return { committed: false, validationFailed: true };
    }
    return { committed: false, needsAdminReview: true, status: status.status };
  }

  async function retryPendingOperation() {
    if (!state.pendingOperation) return;
    const pending = state.pendingOperation;
    const status = await checkPendingOperation();
    if (status && status.committed) {
      renderSuccess("Transaksi sudah tersimpan. ID: " + pending.requestId);
      state.pendingOperation = null;
      await showAppView(state.activeAppView);
      return;
    }
    if (status && status.safeToRetry && !pending.payload) {
      clearPendingOperation();
      renderError("Server memastikan transaksi belum tercatat. Isi kembali formulir lalu simpan sebagai transaksi baru.");
      return;
    }
    if (status && status.safeToRetry) {
      const result = await apiCall(pending.action, pending.payload, pending.requestId);
      state.pendingOperation = null;
      renderSuccess("Transaksi berhasil diproses.");
      await showAppView(state.activeAppView);
      return result;
    }
    if (status && status.pending) {
      renderError("Server masih mencatat transaksi ini. Jangan kirim ulang; periksa status kembali beberapa saat lagi.");
      return;
    }
    if (status && status.validationFailed) {
      state.pendingOperation = null;
      renderError("Server memastikan transaksi belum tersimpan karena validasi. Perbaiki isian, lalu kirim ulang dari formulir.");
      return;
    }
    renderError("Transaksi memerlukan pemeriksaan Admin. Jangan ulangi dengan ID baru sebelum data diperiksa.");
  }

  function renderSuccess(message) {
    const host = $("#moduleMessage");
    if (host) { host.textContent = message; host.className = "operation-status success"; }
    const legacy = $("#workspaceError");
    if (legacy) legacy.textContent = "";
  }

  function renderError(message) {
    const host = $("#moduleMessage");
    if (host) { host.textContent = message; host.className = "operation-status error"; }
    const legacy = $("#workspaceError");
    if (legacy && !host) legacy.textContent = message;
  }

  function moduleMessageHtml() {
    return '<p id="moduleMessage" class="operation-status" role="status"></p>' + pendingOperationHtml();
  }

  function isCurrentAppView(view, requestId) {
    return state.activeAppView === view && state.viewRequestId === requestId;
  }

  function showAppView(view) {
    const requestId = ++state.viewRequestId;
    state.activeAppView = view;
    const isAdmin = state.user && state.user.role === "ADMIN";
    const dashboardView = view === "admin-dashboard" || view === "employee-home";
    const overflowViews = isAdmin
      ? ["orders", "staff", "recovery"]
      : ["orders", "attendance", "earnings", "advance"];
    const isOverflowView = overflowViews.indexOf(view) >= 0;

    document.querySelectorAll("[data-app-view]").forEach((button) => {
      const isActive = button.dataset.appView === view;
      button.classList.toggle("active", isActive);
      if (isActive) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });
    document.querySelectorAll("[data-mobile-more-toggle]").forEach((button) => {
      button.classList.toggle("active", isOverflowView);
      button.setAttribute("aria-expanded", "false");
    });
    $("#pageWelcome").classList.toggle("hidden", !dashboardView);
    $("#mobileMorePanel").classList.add("hidden");

    if (isAdmin) {
      $("#adminWorkspace").classList.toggle("hidden", view !== "master-data");
      $("#adminOperationalPanel").classList.toggle("hidden", view === "master-data");
      $("#employeeWorkspace").classList.add("hidden");
      if (view === "master-data") {
        $("#adminOperationalPanel").classList.add("hidden");
        selectView("outlets");
        return;
      }
      renderAdminView(view);
    } else {
      $("#adminWorkspace").classList.add("hidden");
      $("#adminOperationalPanel").classList.add("hidden");
      $("#employeeWorkspace").classList.remove("hidden");
      renderEmployeeView(view);
    }
  }

  async function renderAdminView(view) {
    const requestId = state.viewRequestId;
    if (!isCurrentAppView(view, requestId)) return;
    const root = $("#adminModuleRoot");
    if (!root) return;
    root.setAttribute("aria-busy", "true");
    root.innerHTML = '<div class="empty-state" role="status">Memuat menu…</div>';
    try {
      if (view === "admin-dashboard") await renderAdminDashboard(root);
      else if (view === "reports") await renderAdminReports(root);
      else if (view === "finance") await renderAdminFinance(root);
      else if (view === "staff") await renderAdminStaff(root);
      else if (view === "orders") await renderOrdersPlaceholder(root);
      else if (view === "recovery") await renderAdminRecovery(root);
      else root.innerHTML = '<div class="empty-state">Menu belum tersedia.</div>';
    } catch (error) {
      if (isCurrentAppView(view, requestId)) root.innerHTML = moduleHeader("Terjadi kendala", "Permintaan belum berhasil.") +
        '<div class="callout">' + escapeHtml(error.message) + '</div>' + moduleMessageHtml();
    } finally {
      if (isCurrentAppView(view, requestId)) {
        root.setAttribute("aria-busy", "false");
        bindFieldLabels(root);
      }
    }
  }

  async function renderEmployeeView(view) {
    const requestId = state.viewRequestId;
    if (!isCurrentAppView(view, requestId)) return;
    const root = $("#employeeModuleRoot");
    if (!root) return;
    root.setAttribute("aria-busy", "true");
    root.innerHTML = '<div class="empty-state" role="status">Memuat menu…</div>';
    try {
      if (view === "employee-home") await renderEmployeeHome(root);
      else if (view === "attendance") await renderEmployeeAttendance(root);
      else if (view === "stock") await renderEmployeeStock(root);
      else if (view === "sales") await renderEmployeeSales(root);
      else if (view === "closing") await renderEmployeeClosing(root);
      else if (view === "advance") renderEmployeeAdvance(root);
      else if (view === "earnings") await renderEmployeeEarnings(root);
      else if (view === "orders") await renderOrdersPlaceholder(root);
      else root.innerHTML = '<div class="empty-state">Menu belum tersedia.</div>';
    } catch (error) {
      if (isCurrentAppView(view, requestId)) root.innerHTML = moduleHeader("Terjadi kendala", "Permintaan belum berhasil.") +
        '<div class="callout">' + escapeHtml(error.message) + '</div>' + moduleMessageHtml();
    } finally {
      if (isCurrentAppView(view, requestId)) {
        root.setAttribute("aria-busy", "false");
        bindFieldLabels(root);
      }
    }
  }

  async function renderAdminRecovery(root) {
    const renderRequestId = state.viewRequestId;
    if (!isCurrentAppView("recovery", renderRequestId)) return;
    const limit = 50;
    let offset = 0;
    let items = [];
    let hasMore = false;

    if (!isCurrentAppView("recovery", renderRequestId)) return;
    root.innerHTML = moduleHeader("Recovery transaksi", "Daftar transaksi yang belum memiliki status akhir. Halaman ini hanya untuk pemeriksaan; tidak melakukan retry atau rollback otomatis.") +
      '<div class="module-card recovery-card">' +
      '<div class="list-actions"><button class="small-button" id="recoveryRefresh" type="button">Muat ulang</button></div>' +
      '<p class="muted" id="recoverySummary">Memuat antrean recovery…</p>' +
      '<div class="data-list" id="recoveryRows"><div class="empty-state">Memuat transaksi…</div></div>' +
      '<div class="list-actions"><button class="small-button" id="recoveryMore" type="button" hidden>Muat 50 berikutnya</button></div>' +
      '<p class="form-hint">Jangan mengulangi transaksi dengan ID baru sebelum Admin memeriksa status dan data asalnya.</p>' +
      '</div>' + moduleMessageHtml();

    const rowsHost = root.querySelector("#recoveryRows");
    const summary = root.querySelector("#recoverySummary");
    const moreButton = root.querySelector("#recoveryMore");
    const refreshButton = root.querySelector("#recoveryRefresh");

    function renderRows() {
      if (!items.length) {
        rowsHost.innerHTML = '<div class="empty-state">Tidak ada transaksi yang memerlukan pemeriksaan Admin.</div>';
        return;
      }
      rowsHost.innerHTML = items.map((item) => {
        const statusLabel = item.status === "PREPARED" ? "Belum selesai" : "Penulisan tidak pasti";
        const hasAge = item.ageMinutes !== null && item.ageMinutes !== undefined && Number.isFinite(Number(item.ageMinutes));
        const ageLabel = hasAge ? Number(item.ageMinutes) + " menit lalu" : "Waktu tidak diketahui";
        return '<div class="data-row recovery-row">' +
          '<div class="data-row-main"><strong>' + escapeHtml(item.action) + '</strong>' +
          '<small>' + escapeHtml(item.userName || item.loginIdentifier || item.userId || "Pengguna tidak diketahui") +
          ' · ' + escapeHtml(ageLabel) + '</small>' +
          '<small>Request ID: <code>' + escapeHtml(item.requestId) + '</code></small></div>' +
          '<div><strong>' + escapeHtml(statusLabel) + '</strong><small>' + escapeHtml(item.status) + '</small></div>' +
          '</div>';
      }).join("");
    }

    async function loadPage(reset) {
      if (reset) {
        offset = 0;
        items = [];
        hasMore = false;
        rowsHost.innerHTML = '<div class="empty-state">Memuat transaksi…</div>';
      }
      const page = await apiCall("operations.recovery.list", { limit: limit, offset: offset });
      if (!isCurrentAppView("recovery", renderRequestId)) return;
      items = items.concat(page.items || []);
      offset = Number(page.nextOffset || 0);
      hasMore = Boolean(page.hasMore);
      summary.textContent = Number(page.totalCount || 0) +
        " transaksi memerlukan pemeriksaan Admin · menampilkan " + items.length;
      renderRows();
      moreButton.hidden = !hasMore;
      moreButton.disabled = false;
    }

    refreshButton.addEventListener("click", async () => {
      refreshButton.disabled = true;
      try { await loadPage(true); }
      catch (error) { renderError(error.message); }
      finally { refreshButton.disabled = false; }
    });
    moreButton.addEventListener("click", async () => {
      moreButton.disabled = true;
      try { await loadPage(false); }
      catch (error) { renderError(error.message); moreButton.disabled = false; }
    });

    await loadPage(true);
  }

  async function renderAdminDashboard(root) {
    const renderRequestId = state.viewRequestId;
    if (!isCurrentAppView("admin-dashboard", renderRequestId)) return;
    const firstOfMonth = state.businessDate.slice(0, 7) + "-01";
    const [data, queue] = await Promise.all([
      apiCall("dashboard.summary.get", { businessDate: state.businessDate }),
      apiCall("reports.daily.list", {
        fromDate: firstOfMonth, toDate: state.businessDate, outletId: "", status: "SUBMITTED"
      }).catch(() => ({ reports: [] }))
    ]);
    const outlets = data.outlets || [];
    const pending = (queue.reports || []).filter((row) => row.status === "SUBMITTED");
    const grossSales = Number(data.totals && data.totals.grossSales || outlets.reduce((sum, item) => sum + Number(item.grossSales || 0), 0));
    const operatingProfit = Number(data.totals && data.totals.operatingProfit || 0);
    const cashConsolidated = Number(data.totals && data.totals.cashConsolidated || 0);
    const pendingCount = Number(data.pendingReports !== undefined ? data.pendingReports : pending.length);
    const openOutlets = outlets.filter((item) => String(item.dayStatus) === "OPEN").length;
    const closedOutlets = outlets.filter((item) => String(item.dayStatus) === "CLOSED").length;
    const notStartedOutlets = outlets.filter((item) => !item.dayStatus || String(item.dayStatus) === "NOT_OPEN").length;
    if (!isCurrentAppView("admin-dashboard", renderRequestId)) return;
    root.innerHTML =
      '<section class="outlet-status-overview" aria-label="Status operasional lapak hari ini">' +
        '<div class="outlet-status-overview-heading"><strong>Status lapak hari ini</strong><small>' + outlets.length + ' lapak aktif</small></div>' +
        '<div class="outlet-status-overview-items">' +
          '<div class="outlet-status-item is-open"><span class="status-indicator"></span><strong>' + openOutlets + '</strong><small>Beroperasi</small></div>' +
          '<div class="outlet-status-item is-closed"><span class="status-indicator"></span><strong>' + closedOutlets + '</strong><small>Sudah tutup</small></div>' +
          '<div class="outlet-status-item is-pending"><span class="status-indicator"></span><strong>' + notStartedOutlets + '</strong><small>Belum dibuka</small></div>' +
        '</div>' +
      '</section>' +
      '<section class="attention-section">' +
        '<div class="section-heading"><div><h2>Perlu perhatian</h2><p>Antrean yang membutuhkan pemeriksaan Admin.</p></div>' +
        '<button class="text-link" type="button" data-app-view="reports">Lihat semua laporan</button></div>' +
        (pending.length ? '<div class="attention-list">' + pending.slice(0,5).map((row) =>
          '<article class="attention-row"><div class="attention-indicator"></div><div class="data-row-main"><strong>' +
          escapeHtml(row.outletName) + ' · ' + escapeHtml(formatDate(row.businessDate)) +
          '</strong><small>Menunggu pemeriksaan · Penjualan ' + money(row.grossSalesAmount) +
          ' · Revisi ' + Number(row.revision || 1) + '</small></div><button class="small-button" type="button" data-app-view="reports">Periksa</button></article>'
        ).join("") + '</div>' :
        '<div class="empty-state compact-empty"><strong>Tidak ada laporan yang menunggu.</strong><p>' +
        (pendingCount ? pendingCount + ' laporan terindikasi menunggu. Buka daftar laporan untuk memeriksa antrean.' : 'Antrean pemeriksaan sudah bersih untuk periode ini.') +
        '</p><button class="small-button" type="button" data-app-view="reports">Buka laporan lapak</button></div>') +
      '</section>' +
      '<div class="section-heading"><div><h2>Ringkasan usaha</h2><p>Angka konsolidasi pada ' + escapeHtml(formatDate(state.businessDate)) + '.</p></div></div>' +
      '<div class="module-grid admin-kpis">' +
        '<div class="metric"><small>Total penjualan</small><strong>' + money(grossSales) + '</strong><span class="metric-foot">Seluruh lapak</span></div>' +
        '<div class="metric"><small>Estimasi laba operasional</small><strong>' + money(operatingProfit) + '</strong><span class="metric-foot">Belum final sebelum laporan disetujui</span></div>' +
        '<div class="metric"><small>Kas gabungan tersedia</small><strong>' + money(cashConsolidated) + '</strong><span class="metric-foot">Saldo uang usaha</span></div>' +
        '<div class="metric"><small>Laporan menunggu</small><strong>' + pendingCount + '</strong><span class="metric-foot">Perlu pemeriksaan Admin</span></div>' +
      '</div>' +
      '<div class="section-heading"><div><h2>Monitoring lapak</h2><p>Bandingkan penjualan, laba sementara, dompet, dan status operasional.</p></div></div>' +
      (outlets.length ? '<div class="outlet-grid">' + outlets.map((item) => {
        const rawStatus = String(item.dayStatus || "NOT_OPEN");
        const statusLabels = { NOT_OPEN: "Belum dibuka", OPEN: "Sedang beroperasi", CLOSED: "Sudah ditutup", SUBMITTED: "Menunggu pemeriksaan", APPROVED: "Disetujui" };
        const status = statusLabels[rawStatus] || rawStatus.replace(/_/g, " ").toLocaleLowerCase("id");
        const badge = rawStatus === "CLOSED" || rawStatus === "APPROVED" ? "good" : (rawStatus === "OPEN" || rawStatus === "SUBMITTED" ? "warn" : "");
        return '<article class="outlet-card"><div class="outlet-top"><div><strong class="outlet-name">' + escapeHtml(item.outletName) +
          '</strong><small class="outlet-address">' + Number(item.stockUnits || 0) + ' unit stok tersedia · ' + Number(item.productsInStock || 0) + ' produk</small></div><span class="status-chip ' + badge + '">' + escapeHtml(status) + '</span></div>' +
          '<div class="outlet-stats"><div><small class="outlet-stat-label">Penjualan</small><strong class="outlet-stat-value">' + money(item.grossSales) + '</strong></div>' +
          '<div><small class="outlet-stat-label">Laba sementara</small><strong class="outlet-stat-value">' + money(item.profit && item.profit.operatingProfit || 0) + '</strong></div>' +
          '<div><small class="outlet-stat-label">Dompet fisik</small><strong class="outlet-stat-value">' + money(item.physicalWallet) + '</strong></div></div>' +
          '<div class="outlet-card-actions"><button class="small-button" type="button" data-app-view="reports">Lihat laporan</button></div></article>';
      }).join("") + '</div>' : '<div class="empty-state"><strong>Belum ada lapak aktif.</strong><p>Tambahkan lapak di Master Data untuk memulai pengaturan usaha.</p><button class="button button-primary" type="button" data-app-view="master-data">Tambah lapak</button></div>') +
      '<div class="section-heading supporting-heading"><div><h2>Rincian saldo dan biaya</h2><p>Komponen pembentuk kas dan laba, bukan tambahan aset baru.</p></div></div>' +
      '<div class="module-grid supporting-metrics">' +
        '<div class="metric"><small>QRIS/Transfer belum settle</small><strong>' + money(data.totals && data.totals.qrisTransferAwaitingSettlement || 0) + '</strong></div>' +
        '<div class="metric"><small>Modal Beli Putus</small><strong>' + money(data.totals && data.totals.buyPutusCapitalCost || 0) + '</strong></div>' +
        '<div class="metric"><small>Hak supplier</small><strong>' + money(data.totals && data.totals.supplierRights || 0) + '</strong></div>' +
        '<div class="metric"><small>Pengeluaran operasional</small><strong>' + money(data.totals && data.totals.operationalExpenses || 0) + '</strong></div>' +
      '</div>' + moduleMessageHtml();
  }

  async function renderEmployeeHome(root) {
    const renderRequestId = state.viewRequestId;
    if (!isCurrentAppView("employee-home", renderRequestId)) return;

    const quick = [
      { view: "stock", icon: "▦", title: "Persiapan & stok", copy: "Rencanakan dan terima kue" },
      { view: "sales", icon: "＋", title: "Catat penjualan", copy: "Input jumlah produk terjual" },
      { view: "orders", icon: "▣", title: "Pesanan pelanggan", copy: "Lihat dan perbarui pesanan" },
      { view: "closing", icon: "✓", title: "Rekap & kirim", copy: "Tutup lapak dan kirim laporan" }
    ];
    const quickHtml = '<div class="section-heading"><div><h2>Akses cepat</h2><p>Pilih aktivitas yang ingin dilanjutkan.</p></div></div>' +
      '<div class="quick-grid employee-quick-grid">' + quick.map((row) =>
        '<button class="quick-card" type="button" data-app-view="' + row.view + '"><span class="quick-icon">' + row.icon +
        '</span><span><strong>' + row.title + '</strong><small>' + row.copy +
        '</small></span><span class="quick-arrow">›</span></button>'
      ).join("") + '</div>';

    // Render a usable shell immediately. A slow API must never leave the employee
    // staring at an empty workspace or block access to operational menus.
    root.innerHTML =
      '<form id="employeeContextForm" class="module-form context-card">' + moduleDateOutletFields(true) +
        '<button class="button button-quiet" type="submit">Terapkan lapak & tanggal</button></form>' +
      '<div class="employee-home-status empty-state" role="status">Memuat ringkasan lapak dan absensi…</div>' +
      quickHtml +
      '<div class="callout">Anda tetap dapat membuka menu stok, penjualan, dan rekap meskipun ringkasan sedang dimuat.</div>' +
      moduleMessageHtml();

    const contextForm = $("#employeeContextForm");
    if (contextForm) contextForm.addEventListener("submit", (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      state.selectedOutletId = form.querySelector('[name="outletId"]').value;
      state.businessDate = form.querySelector('[name="businessDate"]').value;
      state.closingWizardStep = 1;
      showAppView("employee-home");
    });

    const requestResults = await Promise.allSettled([
      apiCall("dashboard.summary.get", { outletId: state.selectedOutletId, businessDate: state.businessDate }),
      apiCall("attendance.mine", { fromDate: state.businessDate, toDate: state.businessDate })
    ]);
    if (!isCurrentAppView("employee-home", renderRequestId)) return;

    const summaryAvailable = requestResults[0].status === "fulfilled";
    const attendanceAvailable = requestResults[1].status === "fulfilled";
    const data = summaryAvailable ? (requestResults[0].value || {}) : {};
    const attendance = attendanceAvailable ? (requestResults[1].value || {}) : {};
    const item = (data.outlets || [])[0] || {};
    const todayAttendance = attendanceAvailable
      ? (attendance.attendances || []).filter((row) => row.outletId === state.selectedOutletId)[0] || null
      : null;
    const isClockedIn = Boolean(todayAttendance && todayAttendance.status === "OPEN");
    const stockReady = Number(item.stockUnits || 0) > 0;
    const salesReady = Number(item.grossSales || 0) > 0;
    const dayStatusCode = String(item.dayStatus || "NOT_OPEN");
    const dayStatusLabels = { NOT_OPEN: "Belum dibuka", OPEN: "Sedang beroperasi", CLOSED: "Sudah ditutup" };
    const dayStatusText = summaryAvailable
      ? (dayStatusLabels[dayStatusCode] || dayStatusCode.replace(/_/g, " ").toLocaleLowerCase("id"))
      : "Belum dapat dimuat";
    const attendanceText = attendanceAvailable
      ? (todayAttendance ? (isClockedIn ? "Sudah masuk · belum absen pulang" : "Absensi hari ini lengkap") : "Belum absen masuk")
      : "Status absensi belum dapat dimuat";
    const progress = [
      { label: "Absensi", detail: attendanceText, done: Boolean(todayAttendance && !isClockedIn) },
      { label: "Stok lapak", detail: summaryAvailable ? (stockReady ? Number(item.stockUnits) + " unit stok tersedia" : "Belum ada stok diterima") : "Ringkasan stok belum dimuat", done: summaryAvailable && stockReady },
      { label: "Penjualan", detail: summaryAvailable ? (salesReady ? money(item.grossSales) + " tercatat" : "Belum ada penjualan") : "Ringkasan penjualan belum dimuat", done: summaryAvailable && salesReady },
      { label: "Rekap harian", detail: "Periksa sisa stok dan kas, lalu kirim laporan kepada Admin", done: false }
    ];
    const completed = progress.filter((row) => row.done).length;
    if (!isCurrentAppView("employee-home", renderRequestId)) return;

    const dashboardErrors = [];
    if (!summaryAvailable) dashboardErrors.push("Ringkasan lapak: " + (requestResults[0].reason && requestResults[0].reason.message || "belum berhasil dimuat."));
    if (!attendanceAvailable) dashboardErrors.push("Absensi: " + (requestResults[1].reason && requestResults[1].reason.message || "belum berhasil dimuat."));
    const noOutletAssigned = summaryAvailable && !(data.outlets || []).length;
    const statusHtml = dashboardErrors.length || noOutletAssigned
      ? '<div class="callout">' +
          (noOutletAssigned ? 'Akun ini belum memiliki penugasan lapak aktif. Hubungi Admin untuk memperbarui penugasan.' : escapeHtml(dashboardErrors.join(" "))) +
          (dashboardErrors.length ? ' <button class="small-button" type="button" data-app-view="employee-home">Coba muat ulang</button>' : '') +
        '</div>'
      : '';

    root.innerHTML =
      '<form id="employeeContextForm" class="module-form context-card">' + moduleDateOutletFields(true) +
        '<button class="button button-quiet" type="submit">Terapkan lapak & tanggal</button></form>' +
      '<div class="employee-hero-card"><div class="employee-hero-copy"><p class="eyebrow">PENGHASILAN SAYA</p><span class="employee-earnings-value">' +
        (summaryAvailable ? money(data.myEarningsBalance || 0) : 'Belum dimuat') +
        '</span><small>Saldo belum ditarik</small></div><div class="employee-hero-side"><span class="hero-side-label">STATUS LAPAK</span><strong>' +
        escapeHtml(dayStatusText) + '</strong><small>Dompet fisik ' +
        (summaryAvailable ? money(item.physicalWallet || 0) : 'Belum dimuat') + '</small></div></div>' +
      '<div class="section-heading"><div><h2>Tugas hari ini</h2><p>' + completed + ' dari 4 langkah sudah tercatat.</p></div><span class="progress-percent">' +
        Math.round(completed / progress.length * 100) + '%</span></div>' +
      '<div class="progress-overview"><div class="progress-track"><span style="width:' + (completed / progress.length * 100) +
        '%"></span></div><div class="progress-list">' +
        progress.map((row) => '<div class="progress-item"><span class="progress-icon ' + (row.done ? "" : "pending") +
          '">' + (row.done ? "✓" : "•") + '</span><div><strong class="progress-title">' + escapeHtml(row.label) +
          '</strong><small class="progress-copy">' + escapeHtml(row.detail) + '</small></div><span class="status-chip ' +
          (row.done ? "good" : "warn") + '">' + (row.done ? "Tercatat" : "Belum") + '</span></div>').join("") +
      '</div></div>' +
      quickHtml +
      '<section class="module-card home-attendance-card"><div class="card-header"><div><h4>Absensi hari ini</h4><p class="card-sub">' +
        escapeHtml(attendanceText) + '</p></div><span class="status-chip ' +
        (!attendanceAvailable || !todayAttendance || isClockedIn ? "warn" : "good") + '">' +
        (!attendanceAvailable ? "Perlu dimuat ulang" : todayAttendance ? (isClockedIn ? "Sedang bekerja" : "Lengkap") : "Belum masuk") +
        '</span></div>' +
      (!attendanceAvailable
        ? '<button class="button button-quiet" type="button" data-app-view="employee-home">Muat ulang status absensi</button>'
        : noOutletAssigned
          ? '<p class="muted">Absensi dapat digunakan setelah Admin menetapkan lapak tugas.</p>'
          : todayAttendance && !isClockedIn
            ? '<div class="notice success">Absensi hari ini sudah lengkap. Terima kasih sudah menyelesaikan tugas.</div>'
            : '<form id="homeAttendanceForm" class="module-form">' +
                (!todayAttendance ? '<div class="field"><label>Jenis hari kerja</label><select name="shiftType"><option value="FULL">Sehari penuh</option><option value="HALF">Setengah hari</option></select></div>' : '') +
                '<button class="button button-primary" type="submit" name="mode" value="' + (isClockedIn ? "clockOut" : "clockIn") + '">' +
                  (isClockedIn ? "Absen pulang" : "Absen masuk & buka lapak") + '</button></form>') +
      '</section>' +
      statusHtml +
      '<div class="callout">Urutan kerja yang disarankan: absen masuk → siapkan dan terima stok → catat penjualan → rekap sisa dan kas → kirim laporan.</div>' +
      moduleMessageHtml();

    const attendanceCard = root.querySelector(".home-attendance-card");
    const employeeHero = root.querySelector(".employee-hero-card");
    if (attendanceCard && employeeHero) employeeHero.before(attendanceCard);
    const homeProgress = root.querySelector(".progress-track");
    if (homeProgress) homeProgress.setAttribute("aria-label", completed + " dari 4 langkah kerja tercatat");

    const renderedContextForm = $("#employeeContextForm");
    if (renderedContextForm) renderedContextForm.addEventListener("submit", (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      state.selectedOutletId = form.querySelector('[name="outletId"]').value;
      state.businessDate = form.querySelector('[name="businessDate"]').value;
      state.closingWizardStep = 1;
      showAppView("employee-home");
    });

    const homeAttendanceForm = $("#homeAttendanceForm");
    if (homeAttendanceForm) homeAttendanceForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const mode = event.submitter ? event.submitter.value : "clockIn";
      const submitButton = event.submitter || form.querySelector('button[type="submit"]');
      if (submitButton) submitButton.disabled = true;
      try {
        if (mode === "clockOut") {
          if (!todayAttendance) throw new Error("Data absensi tidak ditemukan.");
          await apiCall("attendance.clockOut", { attendanceId: todayAttendance.attendanceId, note: "" });
          renderSuccess("Absen pulang berhasil disimpan.");
        } else {
          await apiCall("attendance.clockIn", {
            outletId: state.selectedOutletId, businessDate: state.businessDate,
            shiftType: form.querySelector('[name="shiftType"]').value
          });
          renderSuccess("Absen masuk berhasil. Lapak hari ini sudah dibuka.");
        }
        await renderEmployeeHome(root);
        bindFieldLabels(root);
      } catch (error) {
        if (submitButton) submitButton.disabled = false;
        renderError(error.message);
      }
    });
    bindFieldLabels(root);
  }
  async function renderEmployeeAttendance(root) {
    const renderRequestId = state.viewRequestId;
    if (!isCurrentAppView("attendance", renderRequestId)) return;
    const result = await apiCall("attendance.mine", { fromDate: state.businessDate, toDate: state.businessDate });
    const records = result.attendances || [];
    const current = records.filter((row) => row.outletId === state.selectedOutletId)[0] || null;
    if (!isCurrentAppView("attendance", renderRequestId)) return;
    root.innerHTML = moduleHeader("Absensi", "Pilih lapak dan jenis hari kerja.") +
      '<form id="attendanceForm" class="module-form module-card">' + moduleDateOutletFields(true) +
      '<div class="field"><label>Jenis hari kerja</label><select name="shiftType"><option value="FULL">Sehari penuh</option><option value="HALF">Setengah hari</option></select></div>' +
      '<div class="callout">' + (current ? (current.status === "OPEN" ? "Absen masuk tercatat. Anda perlu melakukan absen keluar setelah selesai bekerja." : "Absensi hari ini sudah lengkap.") : "Belum ada absensi pada lapak dan tanggal yang dipilih.") + '</div>' +
      '<div class="form-actions">' +
      (current ? (current.status === "OPEN" ? '<button class="button button-primary" type="submit" name="mode" value="clockOut">Absen keluar</button>' : '') :
        '<button class="button button-primary" type="submit" name="mode" value="clockIn">Absen masuk dan buka lapak</button>') +
      '</div></form>' + moduleMessageHtml();
    $("#attendanceForm").addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const mode = event.submitter ? event.submitter.value : "clockIn";
      state.selectedOutletId = form.querySelector('[name="outletId"]').value;
      state.businessDate = form.querySelector('[name="businessDate"]').value;
      try {
        if (mode === "clockOut") {
          if (!current) throw new Error("Data absensi tidak ditemukan.");
          await apiCall("attendance.clockOut", { attendanceId: current.attendanceId, note: "" });
          renderSuccess("Absen keluar berhasil disimpan.");
        } else {
          await apiCall("attendance.clockIn", {
            outletId: state.selectedOutletId, businessDate: state.businessDate,
            shiftType: form.querySelector('[name="shiftType"]').value
          });
          renderSuccess("Absen masuk berhasil. Lapak hari ini sudah dibuka.");
        }
        await renderEmployeeAttendance(root);
        bindFieldLabels(root);
      } catch (error) { renderError(error.message); }
    });
  }

  function appendPlanRow(root, products, agreements, line) {
    const id = line ? line.planLineId : createRequestId();
    const host = root.querySelector("#stockPlanRows");
    const row = document.createElement("div");
    row.className = "data-row";
    row.dataset.planRow = id;
    row.innerHTML = '<div class="module-form" style="width:100%"><div class="inline-fields">' +
      '<div class="field"><label>Produk</label><select name="productId" required>' +
      '<option value="">Pilih produk</option>' + products.map((p) => '<option value="' + escapeHtml(p.productId) + '"' +
        (line && line.productId === p.productId ? " selected" : "") + '>' + escapeHtml(p.name) + '</option>').join("") +
      '</select></div><div class="field"><label>Sumber / kesepakatan</label><select name="agreementId" required>' +
      '<option value="">Pilih sumber</option>' + agreements.map((a) => '<option value="' + escapeHtml(a.agreementId) + '"' +
        (line && line.agreementId === a.agreementId ? " selected" : "") + '>' + escapeHtml(a.supplierName + " · " + (a.procurementType === "BUY_PUTUS" ? "Beli Putus" : "Titip Jual")) + '</option>').join("") +
      '</select></div></div><div class="inline-fields">' +
      '<div class="field"><label>Jumlah rencana</label><input name="quantityPlanned" type="number" min="1" step="1" value="' + (line ? Number(line.quantityPlanned) : "") + '" required></div>' +
      '<div class="field"><label>Catatan</label><input name="notes" type="text" value="' + escapeHtml(line ? line.notes : "") + '" placeholder="Opsional"></div></div>' +
      (line && line.quantityReceived ? '<small class="input-help">Sudah diterima: ' + line.quantityReceived + '</small>' : '') +
      '<button class="small-button danger" type="button" data-remove-plan="' + escapeHtml(id) + '">Hapus baris</button></div>';
    host.appendChild(row);
  }

  async function renderEmployeeStock(root) {
    const renderRequestId = state.viewRequestId;
    if (!isCurrentAppView("stock", renderRequestId)) return;
    const [plan, stock] = await Promise.all([
      apiCall("stock.plan.get", { outletId: state.selectedOutletId, businessDate: state.businessDate }),
      apiCall("stock.available", { outletId: state.selectedOutletId, businessDate: state.businessDate })
    ]);
    const plannedOutstanding = (plan.items || []).reduce((sum, row) => sum + Number(row.quantityOutstanding || 0), 0);
    const availableUnits = (stock.items || []).reduce((sum, row) => sum + Number(row.quantityAvailable || 0), 0);
    if (!isCurrentAppView("stock", renderRequestId)) return;
    root.innerHTML = moduleHeader("Persiapan dan penerimaan stok", "Siapkan kebutuhan, catat barang yang datang, lalu periksa stok tersisa per sumber supplier.") +
      '<form id="stockContextForm" class="module-form context-card">' + moduleDateOutletFields(true) +
        '<button class="button button-quiet" type="submit">Terapkan lapak & tanggal</button></form>' +
      '<div class="module-grid stock-overview">' +
        '<div class="metric"><small>Sisa rencana diterima</small><strong>' + plannedOutstanding + ' unit</strong></div>' +
        '<div class="metric"><small>Stok tersedia</small><strong>' + availableUnits + ' unit</strong></div>' +
      '</div>' +
      '<nav class="stock-tabs" aria-label="Tahapan stok">' +
        '<button class="stock-tab active" type="button" data-stock-tab="prep" aria-controls="stockPanelPrep" aria-pressed="true">1. Persiapan</button>' +
        '<button class="stock-tab" type="button" data-stock-tab="receive" aria-controls="stockPanelReceive" aria-pressed="false">2. Penerimaan</button>' +
        '<button class="stock-tab" type="button" data-stock-tab="leftover" aria-controls="stockPanelLeftover" aria-pressed="false">3. Sisa & kerusakan</button>' +
      '</nav>' +
      '<section class="stock-tab-panel" id="stockPanelPrep" data-stock-panel="prep" aria-label="Persiapan stok">' +
        '<div class="module-card"><div class="card-header"><div><h4>Rencana kebutuhan stok</h4><p class="card-sub">Satu produk dapat berasal dari beberapa sumber. Pilih supplier/kesepakatan saat menyiapkan stok.</p></div></div>' +
        '<form id="stockPlanForm" class="module-form">' +
          '<div id="stockPlanRows" class="data-list"></div>' +
          '<div class="form-actions"><button id="addPlanRow" class="button button-quiet" type="button">+ Tambah kebutuhan</button><button class="button button-primary" type="submit">Simpan persiapan</button></div>' +
        '</form></div>' +
        '<div class="wizard-actions"><span></span><button class="button button-primary" type="button" data-stock-go="receive">Lanjut ke penerimaan →</button></div>' +
      '</section>' +
      '<section class="stock-tab-panel hidden" id="stockPanelReceive" data-stock-panel="receive" aria-label="Penerimaan stok">' +
        '<div class="module-card"><h4>Konfirmasi barang yang datang</h4><p class="card-sub">Pilih baris rencana yang sesuai. Modal atau hak supplier mengikuti kesepakatan Admin.</p>' +
        '<form id="stockReceiveForm" class="module-form">' +
          '<div class="field"><label>Baris persiapan</label><select name="stockPlanLineId" id="receivePlanLine" required><option value="">Pilih sumber stok</option>' +
            (plan.items || []).map((row) => '<option value="' + escapeHtml(row.planLineId) + '" data-product="' + escapeHtml(row.productId) + '" data-agreement="' + escapeHtml(row.agreementId) + '" data-remaining="' + row.quantityOutstanding + '" data-planned="' + row.quantityPlanned + '"' +
              (row.quantityOutstanding <= 0 ? ' disabled' : '') + '>' + escapeHtml(row.productName + " — " + row.supplierName + " · sisa rencana " + row.quantityOutstanding) + '</option>').join("") +
          '</select></div>' +
          '<div class="inline-fields">' +
            '<div class="field"><label>Jumlah diterima</label><input name="quantity" type="number" min="1" step="1" required></div>' +
            '<div class="field"><label>Rusak sebelum diterima</label><input name="damagedBeforeAcceptance" type="number" min="0" step="1" value="0" required></div>' +
          '</div>' +
          '<div class="inline-fields">' +
            '<div class="field"><label>Jumlah ditolak</label><input name="rejectedQuantity" type="number" min="0" step="1" value="0" required></div>' +
            '<div class="field"><label>Alasan selisih (bila ada)</label><input name="discrepancyReason" type="text"></div>' +
          '</div>' +
          '<label class="check-option"><input type="checkbox" name="deliveryComplete" checked> Penerimaan untuk sumber ini sudah lengkap hari ini</label>' +
          '<div class="field"><label>Catatan</label><input name="note" type="text" placeholder="Opsional"></div>' +
          '<button class="button button-primary" type="submit">Simpan penerimaan stok</button>' +
        '</form></div>' +
        '<div class="wizard-actions"><button class="button button-quiet" type="button" data-stock-go="prep">← Kembali</button><button class="button button-primary" type="button" data-stock-go="leftover">Lanjut ke sisa stok →</button></div>' +
      '</section>' +
      '<section class="stock-tab-panel hidden" id="stockPanelLeftover" data-stock-panel="leftover" aria-label="Sisa dan kerusakan stok">' +
        '<div class="module-card"><div class="card-header"><div><h4>Stok tersedia per sumber</h4><p class="card-sub">Sumber tetap dipisahkan untuk rekonsiliasi. Produk tetap satu identitas pada halaman penjualan.</p></div></div>' +
          '<div class="data-list">' +
            ((stock.items || []).length ? stock.items.map((item) => '<div class="data-row"><div class="data-row-main"><strong>' + escapeHtml(item.productName) +
              '</strong><small>' + escapeHtml(item.supplierName) + ' · ' + escapeHtml(item.procurementType === "BUY_PUTUS" ? "Beli Putus · Owner" : "Titip Jual") + '</small></div><strong>' + item.quantityAvailable + ' unit</strong></div>').join("") :
              '<div class="empty-state">Belum ada stok diterima. Selesaikan penerimaan stok terlebih dahulu.</div>') +
          '</div></div>' +
        '<div class="module-card"><h4>Kerusakan saat berada di lapak</h4><p class="card-sub">Catat barang yang rusak setelah diterima, bukan kerusakan sebelum penerimaan.</p>' +
          '<form id="stockDamageForm" class="module-form">' +
            '<div class="field"><label>Sumber stok</label><select name="stockReceiptId" required>' + (stock.items || []).map((item) => '<option value="' + escapeHtml(item.stockReceiptId) + '">' + escapeHtml(item.productName + " · " + item.supplierName + " · tersedia " + item.quantityAvailable) + '</option>').join("") + '</select></div>' +
            '<div class="inline-fields"><div class="field"><label>Jumlah rusak</label><input name="quantity" type="number" min="1" step="1" required></div><div class="field"><label>Alasan kerusakan</label><input name="note" required></div></div>' +
            '<button class="button button-primary" type="submit">Catat kerusakan</button>' +
            '<p class="input-help">Kerusakan Beli Putus menjadi kerugian usaha. Kerusakan Titip Jual saat berada di lapak menjadi tanggung jawab lapak.</p>' +
          '</form></div>' +
        '<div class="wizard-actions"><button class="button button-quiet" type="button" data-stock-go="receive">← Kembali</button></div>' +
      '</section>' + moduleMessageHtml();

    const stockTabs = Array.from(root.querySelectorAll("[data-stock-tab]"));
    const stockPanels = Array.from(root.querySelectorAll("[data-stock-panel]"));
    function activateStockTab(name) {
      state.stockTab = name;
      stockTabs.forEach((button) => {
        const selected = button.dataset.stockTab === name;
        button.classList.toggle("active", selected);
        button.setAttribute("aria-pressed", String(selected));
      });
      stockPanels.forEach((panel) => panel.classList.toggle("hidden", panel.dataset.stockPanel !== name));
    }
    stockTabs.forEach((button) => button.addEventListener("click", () => activateStockTab(button.dataset.stockTab)));
    activateStockTab(state.stockTab || "prep");
    root.querySelectorAll("[data-stock-go]").forEach((button) => button.addEventListener("click", () => activateStockTab(button.dataset.stockGo)));
    $("#stockContextForm").addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      state.selectedOutletId = form.querySelector('[name="outletId"]').value;
      state.businessDate = form.querySelector('[name="businessDate"]').value;
      await renderEmployeeStock(root);
        bindFieldLabels(root);
      renderSuccess("Lapak dan tanggal stok diperbarui.");
    });

    const rows = root.querySelector("#stockPlanRows");
    (plan.items || []).forEach((line) => appendPlanRow(root, plan.products || [], plan.agreements || [], line));
    if (!rows.children.length) appendPlanRow(root, plan.products || [], plan.agreements || [], null);
    $("#addPlanRow").addEventListener("click", () => appendPlanRow(root, plan.products || [], plan.agreements || [], null));
    $("#stockPlanRows").addEventListener("click", (event) => {
      const button = event.target.closest("[data-remove-plan]");
      if (button) button.closest("[data-plan-row]").remove();
    });
    $("#stockPlanRows").addEventListener("change", (event) => {
      if (event.target.name === "productId") {
        const row = event.target.closest("[data-plan-row]");
        const agree = row.querySelector('[name="agreementId"]');
        const choices = (plan.agreements || []).filter((item) => item.productId === event.target.value);
        agree.innerHTML = '<option value="">Pilih sumber</option>' + choices.map((a) => '<option value="' + escapeHtml(a.agreementId) + '">' +
          escapeHtml(a.supplierName + " · " + (a.procurementType === "BUY_PUTUS" ? "Beli Putus" : "Titip Jual")) + '</option>').join("");
      }
    });
    $("#stockPlanForm").addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      try {
        const items = Array.from($("#stockPlanRows").querySelectorAll("[data-plan-row]")).map((row) => ({
          productId: row.querySelector('[name="productId"]').value,
          agreementId: row.querySelector('[name="agreementId"]').value,
          quantityPlanned: row.querySelector('[name="quantityPlanned"]').value,
          notes: row.querySelector('[name="notes"]').value
        })).filter((item) => item.productId && item.agreementId && item.quantityPlanned);
        if (!items.length) throw new Error("Masukkan minimal satu kebutuhan stok.");
        await apiCall("stock.plan.save", { outletId: state.selectedOutletId, businessDate: state.businessDate, items: items });
        await renderEmployeeStock(root);
        bindFieldLabels(root);
        renderSuccess("Persiapan stok tersimpan.");
      } catch (error) { renderError(error.message); }
    });
    if ($("#stockDamageForm")) $("#stockDamageForm").addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      try {
        await apiCall("stock.damage.record", {
          outletId: state.selectedOutletId, businessDate: state.businessDate,
          stockReceiptId: form.querySelector('[name="stockReceiptId"]').value,
          quantity: form.querySelector('[name="quantity"]').value,
          damageStage: "AT_OUTLET", note: form.querySelector('[name="note"]').value
        });
        state.stockTab = "leftover";
        await renderEmployeeStock(root);
        bindFieldLabels(root);
        renderSuccess("Kerusakan stok berhasil dicatat.");
      } catch (error) { renderError(error.message); }
    });
    $("#stockReceiveForm").addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const option = form.querySelector('[name="stockPlanLineId"] option:checked');
      try {
        if (!option || !option.value) throw new Error("Pilih baris persiapan stok.");
        const quantity = Number(form.querySelector('[name="quantity"]').value);
        const damaged = Number(form.querySelector('[name="damagedBeforeAcceptance"]').value || 0);
        const rejected = Number(form.querySelector('[name="rejectedQuantity"]').value || 0);
        const planned = Number(option.dataset.planned || 0);
        const alreadyOutstanding = Number(option.dataset.remaining || 0);
        const reason = form.querySelector('[name="discrepancyReason"]').value;
        const deliveryComplete = form.querySelector('[name="deliveryComplete"]').checked;
        if (deliveryComplete && quantity + damaged + rejected < alreadyOutstanding && !reason.trim()) throw new Error("Alasan selisih wajib diisi bila penerimaan sudah lengkap tetapi jumlah kurang dari rencana.");
        await apiCall("stock.receive", {
          outletId: state.selectedOutletId, businessDate: state.businessDate,
          stockPlanLineId: option.value, productId: option.dataset.product,
          agreementId: option.dataset.agreement, quantity: quantity,
          plannedQuantity: planned, damagedBeforeAcceptance: damaged,
          rejectedQuantity: rejected, discrepancyReason: reason, deliveryComplete: deliveryComplete,
          note: form.querySelector('[name="note"]').value
        });
        state.stockTab = "receive";
        await renderEmployeeStock(root);
        bindFieldLabels(root);
        renderSuccess("Penerimaan stok berhasil disimpan.");
      } catch (error) { renderError(error.message); }
    });
  }

  async function renderEmployeeSales(root) {
    const renderRequestId = state.viewRequestId;
    if (!isCurrentAppView("sales", renderRequestId)) return;
    const [productsData, draft] = await Promise.all([
      apiCallCached("products.list", { activeOnly: true }),
      apiCall("sales.draft.get", { outletId: state.selectedOutletId, businessDate: state.businessDate })
    ]);
    const lines = {};
    (draft.productLines || []).forEach((line) => { lines[line.productId] = line; });
    const products = productsData.products || [];
    const qtyTotal = products.reduce((sum, product) => sum + Number(lines[product.productId] && lines[product.productId].quantitySold || 0), 0);
    if (!isCurrentAppView("sales", renderRequestId)) return;
    root.innerHTML = moduleHeader("Penjualan", "Catat jumlah terjual satu kali per produk. Pilih lapak dan tanggal terlebih dahulu agar draft yang dimuat sesuai konteks.") +
      '<form id="salesContextForm" class="module-form context-card">' + moduleDateOutletFields(true) +
        '<button class="button button-quiet" type="submit">Terapkan lapak & tanggal</button></form>' +
      '<form id="salesForm" class="module-form">' +
      '<div class="module-card"><div class="card-header"><div><h4>Jumlah terjual per produk</h4><p class="card-sub">Gunakan tombol − dan + agar input cepat dengan satu tangan.</p></div><div class="field search-field"><input id="salesProductSearch" type="search" placeholder="Cari produk…" aria-label="Cari produk"></div></div>' +
      '<div class="sale-product-list" id="saleProductList">' +
      (products.length ? products.map((product) => {
        const line = lines[product.productId] || {};
        const qty = Number(line.quantitySold || 0);
        return '<div class="product-sale-row" data-product-row data-product-name="' + escapeHtml(product.name.toLowerCase()) + '">' +
          '<div><strong>' + escapeHtml(product.name) + '</strong><small>' + escapeHtml(product.category || product.unit) + ' · ' + money(product.defaultSellingPrice) + ' / ' + escapeHtml(product.unit) + '</small></div>' +
          '<div class="sale-row-actions"><button class="qty-btn" type="button" data-quantity-step="-1" data-product-id="' + escapeHtml(product.productId) + '" aria-label="Kurangi ' + escapeHtml(product.name) + '">−</button>' +
          '<input id="saleQty-' + escapeHtml(product.productId) + '" name="qty-' + escapeHtml(product.productId) + '" type="number" min="0" step="1" value="' + qty + '" aria-label="Jumlah terjual ' + escapeHtml(product.name) + '">' +
          '<button class="qty-btn" type="button" data-quantity-step="1" data-product-id="' + escapeHtml(product.productId) + '" aria-label="Tambah ' + escapeHtml(product.name) + '">+</button></div></div>';
      }).join("") : '<div class="empty-state">Belum ada produk aktif. Hubungi Admin untuk menyiapkan katalog produk.</div>') +
      '</div><div class="sales-total-strip"><span>Jumlah produk terjual</span><strong id="salesQtyTotal" aria-live="polite">' + qtyTotal + ' unit</strong></div></div>' +
      '<div class="module-card"><h4>Penerimaan uang</h4><p class="card-sub">Masukkan jumlah yang benar-benar diterima. Tunai dan QRIS/Transfer dicatat terpisah.</p><div class="inline-fields">' +
      '<div class="field"><label>Uang tunai (Rupiah)</label><input name="cash" type="number" min="0" step="1" value="' + Number(draft.paymentTotals && draft.paymentTotals.CASH || 0) + '" required></div>' +
      '<div class="field"><label>QRIS / Transfer (Rupiah)</label><input name="qris" type="number" min="0" step="1" value="' + Number(draft.paymentTotals && draft.paymentTotals.QRIS_TF || 0) + '" required></div></div>' +
      '<div class="callout">Total Tunai + QRIS/Transfer harus sama dengan nilai penjualan seluruh produk. QRIS/Transfer tidak menambah uang tunai fisik.</div></div>' +
      '<button class="button button-primary button-full" type="submit">Simpan rekap penjualan</button></form>' + moduleMessageHtml();
    $("#salesContextForm").addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const nextOutletId = form.querySelector('[name="outletId"]').value;
      const nextBusinessDate = form.querySelector('[name="businessDate"]').value;
      const salesForm = root.querySelector("#salesForm");
      const hasUnsavedQuantities = products.some((product) => {
        const input = salesForm.querySelector('[name="qty-' + product.productId + '"]');
        const initial = Number(lines[product.productId] && lines[product.productId].quantitySold || 0);
        return input && Number(input.value || 0) !== initial;
      });
      const hasUnsavedPayments =
        Number(salesForm.querySelector('[name="cash"]').value || 0) !== Number(draft.paymentTotals && draft.paymentTotals.CASH || 0) ||
        Number(salesForm.querySelector('[name="qris"]').value || 0) !== Number(draft.paymentTotals && draft.paymentTotals.QRIS_TF || 0);
      const contextChanged = nextOutletId !== state.selectedOutletId || nextBusinessDate !== state.businessDate;
      if (contextChanged && (hasUnsavedQuantities || hasUnsavedPayments) &&
          !window.confirm("Ada perubahan penjualan yang belum disimpan. Ganti lapak/tanggal dan buang perubahan tersebut?")) return;
      state.selectedOutletId = nextOutletId;
      state.businessDate = nextBusinessDate;
      await renderEmployeeSales(root);
        bindFieldLabels(root);
      renderSuccess("Draft penjualan untuk lapak dan tanggal yang dipilih sudah dimuat.");
    });
    const list = $("#saleProductList");
    if (list) list.addEventListener("click", (event) => {
      const button = event.target.closest("[data-quantity-step]");
      if (!button) return;
      const input = $("#saleQty-" + CSS.escape(button.dataset.productId));
      if (!input) return;
      input.value = String(Math.max(0, Number(input.value || 0) + Number(button.dataset.quantityStep)));
      updateQuantityTotal();
    });
    if (list) list.addEventListener("input", (event) => {
      if (event.target.matches('input[name^="qty-"]')) updateQuantityTotal();
    });
    const search = $("#salesProductSearch");
    if (search) search.addEventListener("input", () => {
      const query = search.value.trim().toLocaleLowerCase("id");
      list.querySelectorAll("[data-product-row]").forEach((row) => row.classList.toggle("hidden", query && !row.dataset.productName.includes(query)));
    });
    function updateQuantityTotal() {
      const total = Array.from(list.querySelectorAll('input[name^="qty-"]')).reduce((sum, input) => sum + Math.max(0, Number(input.value || 0)), 0);
      $("#salesQtyTotal").textContent = total + " unit";
    }
    $("#salesForm").addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      try {
        const productLines = products.map((product) => ({
          productId: product.productId,
          quantitySold: Math.max(0, Number(form.querySelector('[name="qty-' + product.productId + '"]').value || 0)),
          unitSellingPrice: Number(product.defaultSellingPrice || 0)
        })).filter((line) => line.quantitySold > 0);
        const cash = Number(form.querySelector('[name="cash"]').value || 0);
        const qris = Number(form.querySelector('[name="qris"]').value || 0);
        const gross = productLines.reduce((sum, line) => sum + line.quantitySold * line.unitSellingPrice, 0);
        if (cash + qris !== gross) throw new Error("Total pembayaran " + money(cash + qris) + " belum sama dengan total penjualan " + money(gross) + ".");
        await apiCall("sales.draft.save", {
          outletId: state.selectedOutletId, businessDate: state.businessDate,
          paymentTotals: { CASH: cash, QRIS_TF: qris }, productLines: productLines
        });
        renderSuccess("Rekap penjualan berhasil disimpan. Sumber stok akan direkonsiliasi saat tutup lapak.");
        await renderEmployeeSales(root);
        bindFieldLabels(root);
      } catch (error) { renderError(error.message); }
    });
  }

  async function renderEmployeeClosing(root) {
    const renderRequestId = state.viewRequestId;
    if (!isCurrentAppView("closing", renderRequestId)) return;
    const [draft, categories, payableData] = await Promise.all([
      apiCall("sales.draft.get", { outletId: state.selectedOutletId, businessDate: state.businessDate }),
      apiCall("expenseCategories.list", { activeOnly: true }),
      apiCall("supplierPayables.list", { outletId: state.selectedOutletId })
    ]);
    const stock = draft.stock || [];
    const suppliersDue = payableData.suppliers || [];
    const currentStep = Math.max(1, Math.min(4, Number(state.closingWizardStep || 1)));
    const productLines = draft.productLines || [];
    const totalQty = productLines.reduce((sum, row) => sum + Number(row.quantitySold || 0), 0);
    const totalSales = productLines.reduce((sum, row) => sum + Number(row.gross || (Number(row.quantitySold || 0) * Number(row.unitSellingPrice || 0))), 0);
    const payment = draft.paymentTotals || {};
    if (!isCurrentAppView("closing", renderRequestId)) return;
    root.innerHTML = moduleHeader("Rekap akhir hari", "Selesaikan empat tahap penutupan lapak. Data yang sudah dicatat tetap digunakan, tidak perlu dimasukkan ulang.") +
      '<form id="closingContextForm" class="module-form context-card">' + moduleDateOutletFields(true) +
        '<button class="button button-quiet" type="submit">Terapkan lapak & tanggal</button></form>' +
      '<nav class="stepper closing-stepper" aria-label="Tahapan rekap">' +
        '<button class="step" type="button" data-closing-goto="1"><span class="step-num">1</span><span>Penjualan</span></button><span class="step-line"></span>' +
        '<button class="step" type="button" data-closing-goto="2"><span class="step-num">2</span><span>Sisa stok</span></button><span class="step-line"></span>' +
        '<button class="step" type="button" data-closing-goto="3"><span class="step-num">3</span><span>Kas & biaya</span></button><span class="step-line"></span>' +
        '<button class="step" type="button" data-closing-goto="4"><span class="step-num">4</span><span>Kirim laporan</span></button>' +
      '</nav>' +

      '<section class="closing-step" data-closing-step="1">' +
        '<div class="module-card"><div class="card-header"><div><h4>Ringkasan penjualan hari ini</h4><p class="card-sub">Angka dari input penjualan, otomatis ditampilkan sebagai bahan pemeriksaan.</p></div><span class="status-chip good">Data penjualan</span></div>' +
          '<div class="summary-strip">' +
            '<div class="summary-cell"><div class="summary-label">Jumlah terjual</div><div class="summary-value">' + totalQty + ' unit</div></div>' +
            '<div class="summary-cell"><div class="summary-label">Nilai penjualan</div><div class="summary-value">' + money(totalSales) + '</div></div>' +
            '<div class="summary-cell"><div class="summary-label">Tunai</div><div class="summary-value">' + money(payment.CASH || 0) + '</div></div>' +
            '<div class="summary-cell"><div class="summary-label">QRIS / Transfer</div><div class="summary-value">' + money(payment.QRIS_TF || 0) + '</div></div>' +
          '</div>' +
          (productLines.length ? '<div class="data-list recap-sales-list">' + productLines.map((line) =>
            '<div class="data-row"><div class="data-row-main"><strong>' + escapeHtml(line.productName || line.name || "Produk") + '</strong><small>' +
            Number(line.quantitySold || 0) + ' unit × ' + money(line.unitSellingPrice || line.unitPrice || 0) + '</small></div><strong>' +
            money(line.gross || Number(line.quantitySold || 0) * Number(line.unitSellingPrice || line.unitPrice || 0)) + '</strong></div>'
          ).join("") + '</div>' : '<div class="empty-state">Belum ada penjualan tersimpan untuk tanggal ini. Periksa halaman Penjualan sebelum melanjutkan.</div>') +
          '<div class="callout">Pastikan penerimaan Tunai + QRIS/Transfer sesuai dengan nilai penjualan produk. QRIS/Transfer tidak menambah uang tunai fisik.</div>' +
        '</div>' +
        '<div class="wizard-actions"><span></span><button class="button button-primary" type="button" data-closing-goto="2">Lanjut ke sisa stok →</button></div>' +
      '</section>' +

      '<section class="closing-step hidden" data-closing-step="2">' +
        '<div class="module-card"><div class="card-header"><div><h4>Hitung sisa stok per sumber</h4><p class="card-sub">Isi setiap sumber penerimaan. Sistem menghitung jumlah terjual dari stok tersedia dan sisa fisik.</p></div></div>' +
          '<div class="data-list" id="closingSources">' +
          (stock.length ? stock.map((item) => {
            const id = escapeHtml(item.stockReceiptId);
            const policy = item.leftoverPolicy;
            const disposition = item.procurementType === "BUY_PUTUS"
              ? '<div class="callout">Sisa Beli Putus menjadi kerugian usaha pada perhitungan periode; tidak ada retur supplier dari dompet lapak.</div>'
              : (policy === "EXPIRE_AT_CLOSE"
                ? '<input type="hidden" name="disposition-' + id + '" value="RETURN_TO_SUPPLIER"><div class="callout warn">Sisa wajib dikembalikan kepada supplier sesuai kesepakatan Admin.</div>'
                : '<div class="field"><label>Keputusan sisa</label><select name="disposition-' + id + '"><option value="CARRY_NEXT_DAY">Bawa ke hari berikutnya</option><option value="RETURN_TO_SUPPLIER">Kembalikan ke supplier</option></select></div>');
            return '<div class="source-card" data-source-id="' + id + '" data-procurement-type="' + escapeHtml(item.procurementType) + '">' +
              '<div class="source-head"><div><strong>' + escapeHtml(item.productName) + '</strong><small>' + escapeHtml(item.supplierName) + ' · ' + escapeHtml(item.procurementType === "BUY_PUTUS" ? "Beli Putus · Owner" : "Titip Jual") + '</small></div><span class="status-chip">Tersedia ' + item.quantityAvailable + '</span></div>' +
              '<div class="source-inputs"><div class="field"><label>Sisa fisik</label><input class="quantity-input" name="remaining-' + id + '" type="number" min="0" max="' + item.quantityAvailable + '" step="1" required></div>' +
              '<div class="field"><label>Retur aktual</label><input class="quantity-input" name="returned-' + id + '" type="number" min="0" max="' + item.quantityAvailable + '" step="1" value="0" ' + (item.procurementType === "BUY_PUTUS" ? "disabled" : "") + '></div>' +
              '<div class="field"><label>Terjual hitung</label><input class="quantity-input" name="sold-' + id + '" type="number" value="' + item.quantityAvailable + '" readonly></div></div>' +
              disposition + '</div>';
          }).join("") : '<div class="empty-state">Belum ada stok tersedia untuk direkonsiliasi.</div>') +
          '</div>' +
        '</div>' +
        '<div class="wizard-actions"><button class="button button-quiet" type="button" data-closing-goto="1">← Kembali</button><button class="button button-primary" type="button" data-closing-goto="3">Lanjut ke kas & biaya →</button></div>' +
      '</section>' +

      '<section class="closing-step hidden" data-closing-step="3">' +
        '<div class="module-card"><h4>Pengeluaran operasional</h4><p class="card-sub">Catat pengeluaran lapak yang benar-benar dibayar dari uang tunai lapak.</p><form id="employeeExpenseForm" class="module-form">' +
          '<div class="field"><label>Kategori pengeluaran</label><select name="categoryId" required>' + (categories.categories || []).map((item) => '<option value="' + escapeHtml(item.categoryId) + '">' + escapeHtml(item.name) + '</option>').join("") + '</select></div>' +
          '<div class="inline-fields"><div class="field"><label>Nominal (Rupiah)</label><input name="amount" type="number" min="1" step="1" required></div><div class="field"><label>Sumber uang</label><input type="text" value="Dompet fisik lapak" disabled></div></div>' +
          '<div class="field"><label>Keterangan</label><input name="note" required></div><button class="button button-primary" type="submit">Catat pengeluaran</button></form></div>' +
        '<div class="module-card"><h4>Pembayaran supplier Titip Jual</h4>' +
          (suppliersDue.length ? '<form id="employeeSupplierPaymentForm" class="module-form"><div class="field"><label>Supplier yang masih memiliki tagihan</label><select name="supplierId" required>' +
            suppliersDue.map((item) => '<option value="' + escapeHtml(item.supplierId) + '" data-outstanding="' + Number(item.outstandingAmount) + '">' + escapeHtml(item.supplierName + " · sisa " + money(item.outstandingAmount)) + '</option>').join("") +
            '</select></div><div class="inline-fields"><div class="field"><label>Nominal dibayar (Rupiah)</label><input name="amount" type="number" min="1" step="1" required></div><div class="field"><label>Sumber pembayaran</label><input type="text" value="Dompet fisik lapak · Tunai" disabled></div></div>' +
            '<div class="field"><label>Catatan</label><input name="note" type="text" placeholder="Opsional"></div><p class="input-help">Pembayaran mengurangi dompet lapak dan kewajiban supplier. Hak supplier pada laba tidak dikurangi lagi.</p><button class="button button-primary" type="submit">Simpan pembayaran supplier</button></form>' :
            '<div class="empty-state">Belum ada kewajiban supplier Titip Jual yang menunggu pembayaran.</div>') +
        '</div>' +
        '<div class="module-card"><h4>Setor uang tunai ke pusat</h4><form id="employeeRemitForm" class="module-form"><div class="field"><label>Nominal setoran (Rupiah)</label><input name="amount" type="number" min="1" step="1" required></div>' +
          '<div class="field"><label>Catatan setoran</label><input name="note" required></div><button class="button button-primary" type="submit">Catat setoran ke pusat</button></form></div>' +
        '<div class="wizard-actions"><button class="button button-quiet" type="button" data-closing-goto="2">← Kembali</button><button class="button button-primary" type="button" data-closing-goto="4">Lanjut ke pemeriksaan →</button></div>' +
      '</section>' +

      '<section class="closing-step hidden" data-closing-step="4">' +
        '<div class="module-card"><h4>Hitung uang tunai fisik</h4><p class="card-sub">Bandingkan uang yang benar-benar ada di dompet dengan saldo yang seharusnya.</p>' +
          '<form id="closingForm" class="module-form">' +
            '<input type="hidden" name="outletId" value="' + escapeHtml(state.selectedOutletId) + '">' +
            '<input type="hidden" name="businessDate" value="' + escapeHtml(state.businessDate) + '">' +
            '<div class="field"><label>Uang tunai aktual di dompet (Rupiah)</label><input type="number" name="cashActualAmount" min="0" step="1" required></div>' +
            '<div class="field"><label>Keterangan jika ada selisih</label><textarea name="cashDifferenceNote" placeholder="Jelaskan bila uang aktual berbeda dari saldo yang seharusnya."></textarea></div>' +
            '<div class="callout">Pastikan pengeluaran, pembayaran supplier, dan setoran tunai sudah dicatat sebelum menghitung dompet.</div>' +
            '<button class="button button-primary" type="submit">Simpan hitung sisa & kas</button>' +
            '<button class="button button-success" type="button" id="submitDailyReportButton">Kirim laporan ke Admin</button>' +
          '</form>' +
        '</div>' +
        '<div class="wizard-actions"><button class="button button-quiet" type="button" data-closing-goto="3">← Kembali</button><span class="form-hint">Setelah dikirim, laporan menunggu pemeriksaan Admin.</span></div>' +
      '</section>' + moduleMessageHtml();

    function activateClosingStep(step) {
      state.closingWizardStep = Math.max(1, Math.min(4, Number(step) || 1));
      root.querySelectorAll("[data-closing-step]").forEach((panel) => {
        panel.classList.toggle("hidden", Number(panel.dataset.closingStep) !== state.closingWizardStep);
      });
      root.querySelectorAll("[data-closing-goto]").forEach((button) => {
        const target = Number(button.dataset.closingGoto);
        button.classList.toggle("active", target === state.closingWizardStep);
      });
      root.querySelectorAll(".stepper .step").forEach((button) => {
        const target = Number(button.dataset.closingGoto);
        const current = target === state.closingWizardStep;
        button.classList.toggle("active", current);
        button.classList.toggle("done", target < state.closingWizardStep);
        if (current) button.setAttribute("aria-current", "step");
        else button.removeAttribute("aria-current");
        button.setAttribute("aria-pressed", String(current));
      });
    }
    root.querySelectorAll("[data-closing-goto]").forEach((button) => button.addEventListener("click", () => activateClosingStep(button.dataset.closingGoto)));
    activateClosingStep(currentStep);

    $("#closingContextForm").addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      state.selectedOutletId = form.querySelector('[name="outletId"]').value;
      state.businessDate = form.querySelector('[name="businessDate"]').value;
      state.closingWizardStep = 1;
      await renderEmployeeClosing(root);
          bindFieldLabels(root);
    });

    $("#employeeExpenseForm").addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      try {
        await apiCall("expenses.create", {
          outletId: state.selectedOutletId, businessDate: state.businessDate,
          categoryId: form.querySelector('[name="categoryId"]').value,
          amount: form.querySelector('[name="amount"]').value, paidFrom: "OUTLET_WALLET",
          note: form.querySelector('[name="note"]').value
        });
        await renderEmployeeClosing(root);
          bindFieldLabels(root);
        activateClosingStep(3);
        renderSuccess("Pengeluaran berhasil dicatat dari dompet lapak.");
      } catch (error) { renderError(error.message); }
    });

    if ($("#employeeSupplierPaymentForm")) {
      $("#employeeSupplierPaymentForm").addEventListener("submit", async (event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const supplier = form.querySelector('[name="supplierId"] option:checked');
        const amount = Number(form.querySelector('[name="amount"]').value || 0);
        const outstanding = Number(supplier && supplier.dataset.outstanding || 0);
        if (amount <= 0) { renderError("Nominal pembayaran harus lebih dari nol."); return; }
        if (amount > outstanding && !window.confirm("Nominal melebihi tagihan yang saat ini tercatat. Selisih akan menjadi uang muka supplier untuk tagihan berikutnya. Lanjutkan?")) return;
        try {
          await apiCall("supplierPayments.create", {
            outletId: state.selectedOutletId, supplierId: form.querySelector('[name="supplierId"]').value,
            amount: amount, paidFrom: "OUTLET_WALLET", method: "CASH",
            paidAt: new Date().toISOString(), note: form.querySelector('[name="note"]').value
          });
          await renderEmployeeClosing(root);
          bindFieldLabels(root);
          activateClosingStep(3);
          renderSuccess("Pembayaran supplier tercatat. Saldo dompet dan tagihan supplier sudah diperbarui.");
        } catch (error) { renderError(error.message); }
      });
    }

    $("#employeeRemitForm").addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      try {
        await apiCall("cash.movement.create", {
          outletId: state.selectedOutletId, businessDate: state.businessDate,
          movementType: "CASH_REMIT_TO_CENTRAL", amount: form.querySelector('[name="amount"]').value,
          note: form.querySelector('[name="note"]').value
        });
        await renderEmployeeClosing(root);
          bindFieldLabels(root);
        activateClosingStep(3);
        renderSuccess("Setoran ke kas pusat berhasil dicatat sebagai transfer internal.");
      } catch (error) { renderError(error.message); }
    });

    const closingSources = $("#closingSources");
    closingSources.querySelectorAll("[data-source-id]").forEach(syncClosingSourceRow);
    closingSources.addEventListener("input", (event) => {
      const row = event.target.closest("[data-source-id]");
      if (!row) return;
      if (event.target.name && (event.target.name.startsWith("remaining-") || event.target.name.startsWith("returned-"))) syncClosingSourceRow(row);
    });
    closingSources.addEventListener("change", (event) => {
      const row = event.target.closest("[data-source-id]");
      if (row && event.target.name && event.target.name.startsWith("disposition-")) syncClosingSourceRow(row);
    });
    $("#closingForm").addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      try {
        applyClosingFormContext(form);
        const items = Array.from($("#closingSources").querySelectorAll("[data-source-id]")).map((row) => {
          const id = row.dataset.sourceId;
          const remainingInput = row.querySelector('[name="remaining-' + id + '"]');
          if (!remainingInput.value.trim()) throw new Error("Isi sisa fisik untuk semua sumber stok.");
          const returnedInput = row.querySelector('[name="returned-' + id + '"]');
          const dispositionInput = row.querySelector('[name="disposition-' + id + '"]');
          return {
            stockReceiptId: id,
            quantityRemaining: Number(remainingInput.value),
            quantityReturned: returnedInput.disabled ? 0 : Number(returnedInput.value || 0),
            disposition: dispositionInput ? dispositionInput.value : "WRITE_OFF"
          };
        });
        await apiCall("dailyReport.stockDisposition.save", {
          outletId: state.selectedOutletId, businessDate: state.businessDate,
          items: items, cashActualAmount: form.querySelector('[name="cashActualAmount"]').value,
          cashDifferenceNote: form.querySelector('[name="cashDifferenceNote"]').value
        });
        renderSuccess("Sisa stok dan uang tunai tersimpan. Periksa kembali sebelum mengirim laporan.");
      } catch (error) { renderError(error.message); }
    });
    $("#submitDailyReportButton").addEventListener("click", async () => {
      try {
        if (!window.confirm("Kirim laporan harian ini kepada Admin untuk diperiksa?")) return;
        const closingContext = applyClosingFormContext($("#closingForm"));
        await apiCall("dailyReport.submit", closingContext);
        state.closingWizardStep = 1;
        await renderEmployeeClosing(root);
          bindFieldLabels(root);
        renderSuccess("Laporan berhasil dikirim dan menunggu pemeriksaan Admin.");
      } catch (error) { renderError(error.message); }
    });
  }

  function renderEmployeeAdvance(root) {
    root.innerHTML = moduleHeader("Pengajuan kasbon", "Pengajuan menunggu keputusan Admin. Saldo baru berkurang setelah dicairkan.") +
      '<form id="advanceForm" class="module-form module-card"><div class="field"><label>Nominal kasbon (Rupiah)</label><input name="amount" type="number" min="1" step="1" required></div>' +
      '<div class="field"><label>Tanggal kebutuhan</label><input name="needDate" type="date" value="' + escapeHtml(state.businessDate) + '" required></div>' +
      '<div class="field"><label>Keperluan</label><textarea name="note" required></textarea></div>' +
      '<button class="button button-primary" type="submit">Ajukan kasbon</button></form>' + moduleMessageHtml();
    $("#advanceForm").addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      try {
        const result = await apiCall("cashAdvance.request", { amount: form.querySelector('[name="amount"]').value, needDate: form.querySelector('[name="needDate"]').value, note: form.querySelector('[name="note"]').value });
        renderSuccess("Pengajuan kasbon " + money(result.amountRequested) + " terkirim. Status: menunggu Admin.");
        form.reset();
      } catch (error) { renderError(error.message); }
    });
  }

  async function renderEmployeeEarnings(root) {
    const renderRequestId = state.viewRequestId;
    if (!isCurrentAppView("earnings", renderRequestId)) return;
    const data = await apiCall("earnings.mine", { fromDate: "2000-01-01", toDate: state.businessDate });
    if (!isCurrentAppView("earnings", renderRequestId)) return;
    root.innerHTML = moduleHeader("Penghasilan saya", "Saldo hanya menampilkan penghasilan milik akun Anda.") +
      '<div class="module-grid"><div class="metric"><small>Saldo belum ditarik</small><strong>' + money(data.balance) + '</strong></div>' +
      '<div class="metric"><small>Gaji</small><strong>' + money(data.salary) + '</strong></div>' +
      '<div class="metric"><small>Tunjangan</small><strong>' + money(data.allowance) + '</strong></div>' +
      '<div class="metric"><small>Bonus</small><strong>' + money(data.bonus) + '</strong></div></div>' +
      '<div class="module-card"><h4>Riwayat saldo</h4><div class="data-list">' +
      ((data.entries || []).length ? data.entries.map((item) => '<div class="data-row"><div class="data-row-main"><strong>' + escapeHtml(item.type) + ' · ' + escapeHtml(formatDate(item.date)) +
        '</strong><small>' + escapeHtml(item.description || item.outletName) + '</small></div><strong>' + (item.amount < 0 ? "−" : "+") + money(Math.abs(item.amount)) + '</strong></div>').join("") :
        '<div class="empty-state">Belum ada riwayat penghasilan.</div>') + '</div></div>' +
      '<form id="withdrawForm" class="module-form module-card"><h4>Ajukan penarikan</h4><div class="field"><label>Nominal (Rupiah)</label><input name="amount" type="number" min="1" max="' + Number(data.balance || 0) + '" step="1" required></div>' +
      '<div class="field"><label>Catatan</label><input name="note" type="text" placeholder="Opsional"></div><button class="button button-primary" type="submit">Ajukan penarikan saldo</button></form>' + moduleMessageHtml();
    $("#withdrawForm").addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      try {
        const result = await apiCall("earnings.withdrawal.request", { amount: form.querySelector('[name="amount"]').value, note: form.querySelector('[name="note"]').value });
        renderSuccess("Permintaan penarikan " + money(result.amountRequested) + " menunggu Admin.");
      } catch (error) { renderError(error.message); }
    });
  }

  async function renderAdminReports(root) {
    const renderRequestId = state.viewRequestId;
    if (!isCurrentAppView("reports", renderRequestId)) return;
    const suppliersData = await apiCall("suppliers.list", { activeOnly: false });
    const externalSuppliers = (suppliersData.suppliers || []).filter((item) => item.supplierType === "EXTERNAL");
    const firstOfMonth = state.businessDate.slice(0, 7) + "-01";
    let filter = { fromDate: firstOfMonth, toDate: state.businessDate, outletId: "", status: "" };
    async function renderList() {
      const result = await apiCall("reports.daily.list", filter);
      if (!isCurrentAppView("reports", renderRequestId)) return;
      const reports = result.reports || [];
      const root = $("#adminModuleRoot");
      const statusCounts = {
        submitted: reports.filter((row) => row.status === "SUBMITTED").length,
        rejected: reports.filter((row) => row.status === "REJECTED").length,
        approved: reports.filter((row) => row.status === "APPROVED").length
      };
      root.querySelector("#dailyReportSummary").innerHTML =
        '<div class="report-summary-item is-waiting"><strong>' + statusCounts.submitted + '</strong><span>Menunggu</span></div>' +
        '<div class="report-summary-item is-revision"><strong>' + statusCounts.rejected + '</strong><span>Perlu koreksi</span></div>' +
        '<div class="report-summary-item is-approved"><strong>' + statusCounts.approved + '</strong><span>Disetujui</span></div>';
      root.querySelector("#dailyReportRows").innerHTML = reports.length ? reports.map((row) => {
        const statusMeta = {
          SUBMITTED: { label: "Menunggu pemeriksaan", tone: "warn" },
          REJECTED: { label: "Perlu koreksi", tone: "danger" },
          APPROVED: { label: "Disetujui", tone: "good" }
        }[row.status] || { label: String(row.status || "Status tidak diketahui").replace(/_/g, " "), tone: "" };
        return '<article class="report-list-row"><div class="report-list-main"><div class="report-list-heading"><strong>' + escapeHtml(row.outletName) +
          '</strong><span class="status-chip ' + statusMeta.tone + '">' + escapeHtml(statusMeta.label) + '</span></div>' +
          '<small>' + escapeHtml(formatDate(row.businessDate)) + ' · Revisi ' + Number(row.revision || 1) + ' · Penjualan ' + money(row.grossSalesAmount) + '</small></div>' +
          '<button class="small-button" type="button" data-review-report="' + escapeHtml(row.reportId) + '" data-outlet="' + escapeHtml(row.outletId) + '" data-date="' + escapeHtml(row.businessDate) + '">Tinjau laporan</button></article>';
      }).join("") : '<div class="empty-state">Tidak ada laporan pada filter ini.</div>';
      root.querySelectorAll("[data-review-report]").forEach((button) => button.addEventListener("click", async () => {
        try {
          const detail = await apiCall("dailyReport.review", { outletId: button.dataset.outlet, businessDate: button.dataset.date });
          if (!isCurrentAppView("reports", renderRequestId)) return;
          const snap = detail.snapshot || {};
          const panel = $("#reportReviewPanel");
          panel.classList.remove("hidden");
          const sources = snap.stockReconciliation && snap.stockReconciliation.sources || [];
          const issues = snap.stockReconciliation && snap.stockReconciliation.issues || [];
          const warnings = snap.stockReconciliation && snap.stockReconciliation.warnings || [];
          const cash = snap.cashReconciliation || {};
          const payment = snap.paymentTotals || {};
          const lines = snap.lines || [];
          panel.innerHTML = '<div class="report-review-heading"><div><p class="eyebrow">TINJAUAN LAPORAN</p><h4>' + escapeHtml(button.dataset.date) + ' · ' + escapeHtml(detail.status) + '</h4></div><button class="small-button" type="button" id="closeReportReview">Tutup rincian</button></div>' +
            '<div class="module-grid"><div class="metric"><small>Penjualan</small><strong>' + money(snap.grossSalesAmount) + '</strong></div>' +
            '<div class="metric"><small>Jumlah terjual</small><strong>' + Number(snap.totalQtySold || 0) + '</strong></div>' +
            '<div class="metric"><small>Tunai</small><strong>' + money(payment.CASH) + '</strong></div>' +
            '<div class="metric"><small>QRIS/TF</small><strong>' + money(payment.QRIS_TF) + '</strong></div>' +
            '<div class="metric"><small>Kas seharusnya</small><strong>' + money(cash.expected) + '</strong></div>' +
            '<div class="metric"><small>Kas aktual</small><strong>' + money(cash.actual) + '</strong></div>' +
            '<div class="metric"><small>Selisih kas</small><strong>' + money(cash.difference) + '</strong></div></div>' +
            '<div class="report-detail-filter"><div class="section-heading"><div><h4>Telusuri rincian laporan</h4><p>Filter produk, supplier, dan jenis pengadaan tanpa kehilangan rincian sumber.</p></div></div>' +
            '<div class="filters">' +
              '<div class="field"><label>Produk</label><select id="reportProductFilter"><option value="">Semua produk</option>' +
                Array.from(new Set(lines.map((line) => String(line.productName || "Produk")))).sort().map((name) => '<option value="' + escapeHtml(name) + '">' + escapeHtml(name) + '</option>').join("") +
              '</select></div>' +
              '<div class="field"><label>Supplier / sumber</label><select id="reportSupplierFilter"><option value="">Semua supplier</option>' +
                Array.from(new Set(sources.map((item) => String(item.supplierName || "Tanpa nama")))).sort().map((name) => '<option value="' + escapeHtml(name) + '">' + escapeHtml(name) + '</option>').join("") +
              '</select></div>' +
              '<div class="field"><label>Jenis pengadaan</label><select id="reportProcurementFilter"><option value="">Semua jenis</option>' +
                Array.from(new Set(sources.map((item) => String(item.procurementType || "")))).filter(Boolean).sort().map((type) => '<option value="' + escapeHtml(type) + '">' + escapeHtml(type === "BUY_PUTUS" ? "Beli Putus" : "Titip Jual") + '</option>').join("") +
              '</select></div>' +
            '</div></div>' +
            '<h4>Rincian penjualan per produk</h4><div class="data-list" id="reportProductRows">' +
            (lines.length ? lines.map((line) => '<div class="data-row report-product-row" data-product-name="' + escapeHtml(String(line.productName || "Produk").toLocaleLowerCase("id")) + '"><div class="data-row-main"><strong>' + escapeHtml(line.productName || "Produk") + '</strong><small>' + Number(line.quantity || 0) + ' unit × ' + money(line.unitPrice) + '</small></div><strong>' + money(line.gross) + '</strong></div>').join("") : '<div class="empty-state">Tidak ada baris penjualan.</div>') +
            '</div><h4>Rekonsiliasi stok per sumber</h4><div class="data-list" id="reportSourceRows">' +
            sources.map((item) => '<div class="data-row report-source-row" data-product-name="' + escapeHtml(String(item.productName || "").toLocaleLowerCase("id")) + '" data-supplier-name="' + escapeHtml(String(item.supplierName || "").toLocaleLowerCase("id")) + '" data-procurement-type="' + escapeHtml(String(item.procurementType || "")) + '"><div class="data-row-main"><strong>' + escapeHtml(item.productName) + '</strong><small>' + escapeHtml(item.supplierName) + ' · ' + (item.procurementType === "BUY_PUTUS" ? "Beli Putus" : "Titip Jual") + ' · Awal ' + item.quantityBeforeClose + ' · Terjual ' + item.quantitySold + ' · Sisa ' + item.quantityRemaining + ' · Retur ' + item.quantityReturned + '</small></div><span class="status-chip">' + escapeHtml(item.disposition) + '</span></div>').join("") +
            '</div><div class="callout">' + (issues.length ? "Ada " + issues.length + " kendala rekonsiliasi yang harus diperbaiki." : "Tidak ada kendala rekonsiliasi yang menghalangi pemeriksaan.") +
            (warnings.length ? " Terdapat " + warnings.length + " peringatan yang perlu ditinjau Admin." : "") +
            (cash.note ? " Keterangan selisih kas: " + escapeHtml(cash.note) : "") + '</div>' +
            (issues.length || warnings.length ? '<div class="data-list reconciliation-findings">' +
              issues.map((item) => '<div class="data-row"><div class="data-row-main"><strong>Kendala</strong><small>' + escapeHtml(reconciliationFindingText(item)) + '</small></div></div>').join("") +
              warnings.map((item) => '<div class="data-row"><div class="data-row-main"><strong>Peringatan</strong><small>' + escapeHtml(reconciliationFindingText(item)) + '</small></div></div>').join("") +
              '</div>' : '') +
            '<div class="field"><label>Catatan Admin</label><textarea id="adminReportNote" placeholder="Wajib bila ada selisih retur."></textarea></div>' +
            (detail.status === "SUBMITTED" ? '<div class="form-actions"><button class="button button-primary" type="button" id="approveReportButton">Setujui laporan</button><button class="button button-quiet" type="button" id="rejectReportButton">Minta koreksi</button></div>' : '<div class="callout">Laporan tidak lagi menunggu persetujuan.</div>');
            bindFieldLabels(panel);
            const closeReview = panel.querySelector("#closeReportReview");
            if (closeReview) closeReview.addEventListener("click", () => panel.classList.add("hidden"));
            const productFilter = panel.querySelector("#reportProductFilter");
            const supplierFilter = panel.querySelector("#reportSupplierFilter");
            const procurementFilter = panel.querySelector("#reportProcurementFilter");
            function applyReportDetailFilters() {
              const product = String(productFilter && productFilter.value || "").toLocaleLowerCase("id");
              const supplier = String(supplierFilter && supplierFilter.value || "").toLocaleLowerCase("id");
              const procurement = String(procurementFilter && procurementFilter.value || "");
              panel.querySelectorAll(".report-product-row").forEach((row) => {
                row.classList.toggle("hidden", Boolean(product && row.dataset.productName !== product));
              });
              panel.querySelectorAll(".report-source-row").forEach((row) => {
                const matchesProduct = !product || row.dataset.productName === product;
                const matchesSupplier = !supplier || row.dataset.supplierName === supplier;
                const matchesProcurement = !procurement || row.dataset.procurementType === procurement;
                row.classList.toggle("hidden", !(matchesProduct && matchesSupplier && matchesProcurement));
              });
            }
            [productFilter, supplierFilter, procurementFilter].filter(Boolean).forEach((control) => control.addEventListener("change", applyReportDetailFilters));
          if ($("#approveReportButton")) $("#approveReportButton").addEventListener("click", async () => {
            try {
              await apiCall("dailyReport.approve", { reportId: detail.reportId, note: $("#adminReportNote").value });
              renderSuccess("Laporan disetujui. Snapshot telah dikunci.");
              await renderList();
            } catch (error) { renderError(error.message); }
          });
          if ($("#rejectReportButton")) $("#rejectReportButton").addEventListener("click", async () => {
            const reason = $("#adminReportNote").value.trim();
            if (!reason) { renderError("Alasan permintaan koreksi wajib diisi."); return; }
            try {
              await apiCall("dailyReport.reject", { reportId: detail.reportId, reason: reason });
              renderSuccess("Laporan dikembalikan untuk koreksi.");
              await renderList();
            } catch (error) { renderError(error.message); }
          });
        } catch (error) { renderError(error.message); }
      }));
    }

    if (!isCurrentAppView("reports", renderRequestId)) return;
    root.innerHTML = moduleHeader("Laporan dan analisis", "Laporan harian per lapak dan laporan kewajiban supplier ditampilkan terpisah.") +
      '<div class="module-card"><h4>Filter laporan harian</h4><form id="dailyReportFilterForm" class="module-form">' +
      '<div class="inline-fields"><div class="field"><label>Dari tanggal</label><input name="fromDate" type="date" value="' + escapeHtml(filter.fromDate) + '" required></div><div class="field"><label>Sampai tanggal</label><input name="toDate" type="date" value="' + escapeHtml(filter.toDate) + '" required></div></div>' +
      '<div class="inline-fields"><div class="field"><label>Lapak</label><select name="outletId"><option value="">Semua lapak</option>' + state.outlets.map((outlet) => '<option value="' + escapeHtml(outlet.outletId) + '">' + escapeHtml(outlet.outletName) + '</option>').join("") + '</select></div>' +
      '<div class="field"><label>Status</label><select name="status"><option value="">Semua status</option><option value="SUBMITTED">Menunggu pemeriksaan</option><option value="REJECTED">Perlu koreksi</option><option value="APPROVED">Disetujui</option></select></div></div>' +
      '<button class="button button-primary" type="submit">Terapkan filter</button></form>' +
      '<div class="report-summary-strip" id="dailyReportSummary" aria-live="polite"></div>' +
      '<div id="dailyReportRows" class="report-list"><div class="empty-state">Memuat laporan…</div></div></div>' +
      '<div id="reportReviewPanel" class="module-card hidden"></div>' +
      '<div class="module-card"><h4>Laporan supplier Titip Jual</h4><form id="supplierReportForm" class="module-form">' +
      '<div class="field"><label>Supplier</label><select name="supplierId" required>' + externalSuppliers.map((item) => '<option value="' + escapeHtml(item.supplierId) + '">' + escapeHtml(item.name) + '</option>').join("") + '</select></div>' +
      '<div class="inline-fields"><div class="field"><label>Dari tanggal</label><input name="fromDate" type="date" value="' + escapeHtml(filter.fromDate) + '" required></div><div class="field"><label>Sampai tanggal</label><input name="toDate" type="date" value="' + escapeHtml(filter.toDate) + '" required></div></div>' +
      '<div class="field"><label>Lapak (opsional)</label><select name="outletId"><option value="">Semua lapak</option>' + state.outlets.map((outlet) => '<option value="' + escapeHtml(outlet.outletId) + '">' + escapeHtml(outlet.outletName) + '</option>').join("") + '</select></div>' +
      '<button class="button button-primary" type="submit">Lihat laporan supplier</button></form><div id="supplierReportResult"></div></div>' +
      moduleMessageHtml();
    $("#dailyReportFilterForm").addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      filter = {
        fromDate: form.querySelector('[name="fromDate"]').value,
        toDate: form.querySelector('[name="toDate"]').value,
        outletId: form.querySelector('[name="outletId"]').value,
        status: form.querySelector('[name="status"]').value
      };
      try { await renderList(); } catch (error) { renderError(error.message); }
    });
    $("#supplierReportForm").addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      try {
        const result = await apiCall("reports.supplier.get", {
          supplierId: form.querySelector('[name="supplierId"]').value,
          fromDate: form.querySelector('[name="fromDate"]').value,
          toDate: form.querySelector('[name="toDate"]').value,
          outletId: form.querySelector('[name="outletId"]').value
        });
        if (!isCurrentAppView("reports", renderRequestId)) return;
        const host = $("#supplierReportResult");
        host.innerHTML = '<div class="module-grid"><div class="metric"><small>Stok diterima</small><strong>' + Number(result.received || 0) + '</strong></div>' +
          '<div class="metric"><small>Terjual berdasar alokasi</small><strong>' + Number(result.soldAllocated || 0) + '</strong></div>' +
          '<div class="metric"><small>Sisa</small><strong>' + Number(result.remaining || 0) + '</strong></div>' +
          '<div class="metric"><small>Rusak sebelum diterima</small><strong>' + Number(result.damagedBeforeAcceptance || 0) + '</strong></div>' +
          '<div class="metric"><small>Hak supplier terakru</small><strong>' + money(result.supplierRightsAccrued) + '</strong></div>' +
          '<div class="metric"><small>Pembayaran periode</small><strong>' + money(result.payments) + '</strong></div>' +
          '<div class="metric"><small>Perubahan kewajiban</small><strong>' + money(result.periodPayableMovement) + '</strong></div></div>' +
          '<div class="callout">Supplier: ' + escapeHtml(result.supplier.name) + ' · ' + escapeHtml(result.period.fromDate) + ' s.d. ' + escapeHtml(result.period.toDate) + '</div>';
      } catch (error) { renderError(error.message); }
    });
    try { await renderList(); } catch (error) { renderError(error.message); }
  }

  async function renderAdminFinance(root) {
    const renderRequestId = state.viewRequestId;
    if (!isCurrentAppView("finance", renderRequestId)) return;
    const outlets = state.outlets;
    const outletId = state.selectedOutletId || (outlets[0] && outlets[0].outletId);
    const [summary, categories, payables] = await Promise.all([
      outletId ? apiCall("cash.summary.get", { outletId: outletId, fromDate: "2000-01-01", toDate: state.businessDate }) : Promise.resolve({}),
      apiCall("expenseCategories.list", { activeOnly: true }),
      outletId ? apiCall("supplierPayables.list", { outletId: outletId }) : Promise.resolve({ suppliers: [] })
    ]);
    const suppliersDue = payables.suppliers || [];
    if (!isCurrentAppView("finance", renderRequestId)) return;
    root.innerHTML = moduleHeader("Keuangan dan kas", "Dompet fisik, QRIS/transfer, kas pusat, dan rekening ditampilkan terpisah.") +
      '<form id="financeContextForm" class="module-card module-form">' + moduleDateOutletFields(false) + '<button class="button button-quiet" type="submit">Muat saldo lapak</button></form>' +
      '<div class="module-grid finance-balance-grid"><div class="metric"><small>Dompet fisik lapak</small><strong>' + money(summary.physicalWallet && summary.physicalWallet.balance) + '</strong></div>' +
      '<div class="metric"><small>QRIS/Transfer belum settle</small><strong>' + money(summary.qrisTransfer && summary.qrisTransfer.balanceAwaitingSettlement) + '</strong></div>' +
      '<div class="metric"><small>Kas pusat</small><strong>' + money(summary.centralCashBalance) + '</strong></div><div class="metric"><small>Rekening bank</small><strong>' + money(summary.bankBalance) + '</strong></div></div>' +
      '<div class="section-heading"><div><h2>Pencatatan keuangan</h2><p>Pilih tindakan yang sesuai. Setiap transaksi tetap memiliki sumber uang yang jelas.</p></div></div>' +
      '<div class="finance-action-grid">' +
      '<div class="module-card"><h4>Mutasi kas</h4><p class="card-sub">Catat perpindahan uang antar akun atau settlement QRIS/transfer.</p><form id="cashMovementForm" class="module-form">' +
      '<div class="field"><label>Jenis mutasi</label><select name="movementType"><option value="FLOAT_IN">Kas masuk / tambah uang kecil</option><option value="CASH_REMIT_TO_CENTRAL">Setor tunai ke pusat</option><option value="CENTRAL_TRANSFER_TO_OUTLET">Transfer kas pusat ke lapak</option><option value="QRIS_TF_SETTLEMENT">QRIS/TF sudah masuk rekening</option><option value="ADMIN_ADJUSTMENT">Koreksi kas Admin</option></select></div>' +
      '<div class="inline-fields"><div class="field"><label>Nominal</label><input name="amount" type="number" min="1" step="1" required></div><div class="field"><label>Arah koreksi (khusus Admin)</label><select name="direction"><option value="IN">Uang masuk</option><option value="OUT">Uang keluar</option></select></div></div>' +
      '<div class="field"><label>Keterangan</label><input name="note" required></div><button class="button button-primary" type="submit">Simpan mutasi</button></form></div>' +
      '<div class="module-card"><h4>Pembayaran supplier Titip Jual</h4>' +
      (suppliersDue.length ? '<form id="adminSupplierPaymentForm" class="module-form"><div class="field"><label>Supplier Titip Jual</label><select name="supplierId" required>' +
        suppliersDue.map((item) => '<option value="' + escapeHtml(item.supplierId) + '" data-outstanding="' + Number(item.outstandingAmount) + '" data-credit="' + Number(item.creditAmount || 0) + '">' + escapeHtml(item.supplierName + " · tagihan " + money(item.outstandingAmount) + (Number(item.creditAmount || 0) ? " · uang muka " + money(item.creditAmount) : "")) + '</option>').join("") + '</select></div>' +
        '<div class="inline-fields"><div class="field"><label>Nominal dibayar</label><input name="amount" type="number" min="1" step="1" required></div>' +
        '<div class="field"><label>Sumber pembayaran</label><select name="paidFrom"><option value="CENTRAL_CASH">Kas pusat (tunai)</option><option value="BANK">Rekening bank (transfer)</option><option value="OUTLET_WALLET">Dompet lapak (tunai)</option></select></div></div>' +
        '<div class="field"><label>Catatan</label><input name="note" placeholder="Opsional"></div><p class="input-help">Pembayaran mengurangi kas dan sisa tagihan, bukan laba untuk kedua kalinya. Kelebihan atau pembayaran sebelum laporan disetujui menjadi uang muka supplier.</p>' +
        '<button class="button button-primary" type="submit">Simpan pembayaran supplier</button></form>' :
        '<div class="empty-state">Tidak ada sisa tagihan supplier untuk lapak ini.</div>') +
      '</div>' +
      '<div class="module-card"><h4>Pengeluaran operasional</h4><form id="expenseForm" class="module-form">' +
      '<div class="field"><label>Kategori</label><select name="categoryId" required>' + (categories.categories || []).map((item) => '<option value="' + escapeHtml(item.categoryId) + '">' + escapeHtml(item.name) + '</option>').join("") + '</select></div>' +
      '<div class="inline-fields"><div class="field"><label>Nominal</label><input name="amount" type="number" min="1" step="1" required></div><div class="field"><label>Dibayar dari</label><select name="paidFrom"><option value="OUTLET_WALLET">Dompet lapak</option><option value="CENTRAL_CASH">Kas pusat</option><option value="BANK">Rekening bank (transfer)</option></select></div></div>' +
      '<div class="field"><label>Keterangan</label><input name="note" required></div><button class="button button-primary" type="submit">Simpan pengeluaran</button></form></div></div>' + moduleMessageHtml();
    $("#financeContextForm").addEventListener("submit", (event) => {
      event.preventDefault(); state.selectedOutletId = event.currentTarget.querySelector('[name="outletId"]').value; renderAdminFinance(root);
    });
    $("#cashMovementForm").addEventListener("submit", async (event) => {
      event.preventDefault(); const form = event.currentTarget;
      try {
        const payload = { outletId: state.selectedOutletId, businessDate: state.businessDate, movementType: form.querySelector('[name="movementType"]').value, amount: form.querySelector('[name="amount"]').value, direction: form.querySelector('[name="direction"]').value, note: form.querySelector('[name="note"]').value };
        await apiCall("cash.movement.create", payload);
        renderSuccess("Mutasi kas berhasil dicatat."); await renderAdminFinance(root);
        bindFieldLabels(root);
      } catch (error) { renderError(error.message); }
    });
    if ($("#adminSupplierPaymentForm")) $("#adminSupplierPaymentForm").addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const supplierOption = form.querySelector('[name="supplierId"] option:checked');
      const amount = Number(form.querySelector('[name="amount"]').value || 0);
      const outstanding = Number(supplierOption && supplierOption.dataset.outstanding || 0);
      const paidFrom = form.querySelector('[name="paidFrom"]').value;
      if (amount <= 0) { renderError("Nominal pembayaran harus lebih dari nol."); return; }
      if (amount > outstanding && !window.confirm("Nominal melebihi tagihan yang saat ini tercatat. Selisih akan menjadi uang muka supplier untuk tagihan berikutnya. Lanjutkan?")) return;
      try {
        await apiCall("supplierPayments.create", {
          outletId: state.selectedOutletId,
          supplierId: form.querySelector('[name="supplierId"]').value,
          amount: amount, paidFrom: paidFrom,
          method: paidFrom === "BANK" ? "TRANSFER" : "CASH",
          paidAt: new Date().toISOString(),
          note: form.querySelector('[name="note"]').value
        });
        renderSuccess("Pembayaran supplier berhasil dicatat dan dialokasikan ke tagihan asal.");
        await renderAdminFinance(root);
        bindFieldLabels(root);
      } catch (error) { renderError(error.message); }
    });
    $("#expenseForm").addEventListener("submit", async (event) => {
      event.preventDefault(); const form = event.currentTarget;
      try {
        await apiCall("expenses.create", { outletId: state.selectedOutletId, businessDate: state.businessDate, categoryId: form.querySelector('[name="categoryId"]').value, amount: form.querySelector('[name="amount"]').value, paidFrom: form.querySelector('[name="paidFrom"]').value, note: form.querySelector('[name="note"]').value });
        renderSuccess("Pengeluaran berhasil dicatat."); await renderAdminFinance(root);
        bindFieldLabels(root);
      } catch (error) { renderError(error.message); }
    });
  }

  async function renderAdminStaff(root) {
    const renderRequestId = state.viewRequestId;
    if (!isCurrentAppView("staff", renderRequestId)) return;
    const dateParts = state.businessDate.split("-").map(Number);
    const attendanceFromDate = new Date(Date.UTC(dateParts[0], dateParts[1] - 1, dateParts[2] - 29)).toISOString().slice(0, 10);
    const [employeesData, requestData, attendanceData] = await Promise.all([
      apiCall("employees.list", { status: "ALL" }),
      apiCall("payroll.requests.list", { status: "ALL" }),
      apiCall("attendance.list", { fromDate: attendanceFromDate, toDate: state.businessDate })
    ]);
    const employees = employeesData;
    const requests = requestData.requests || [];
    const attendances = attendanceData.attendances || [];
    const activeEmployees = (employees.employees || []).filter((item) => item.status === "ACTIVE").length;
    const pendingRequests = requests.filter((item) => item.status === "PENDING").length;
    const openAttendances = attendances.filter((item) => item.status === "OPEN").length;
    if (!isCurrentAppView("staff", renderRequestId)) return;
    root.innerHTML = moduleHeader("Administrasi karyawan", "Kelola orang, kehadiran, dan permintaan pembayaran dari satu tempat.") +
      '<div class="module-grid staff-overview">' +
        '<div class="metric"><small>Karyawan aktif</small><strong>' + activeEmployees + '</strong><span class="metric-foot">Dari ' + (employees.employees || []).length + ' akun</span></div>' +
        '<div class="metric"><small>Permintaan menunggu</small><strong>' + pendingRequests + '</strong><span class="metric-foot">Kasbon dan penarikan</span></div>' +
        '<div class="metric"><small>Belum absen pulang</small><strong>' + openAttendances + '</strong><span class="metric-foot">30 hari terakhir</span></div>' +
      '</div>' +
      '<div class="module-card"><h4>Daftar karyawan</h4><div class="data-list">' +
      (employees.employees || []).map((item) => '<div class="data-row"><div class="data-row-main"><strong>' + escapeHtml(item.name) + '</strong><small>' + escapeHtml(item.loginIdentifier || "Belum memiliki akun") +
        ' · ' + escapeHtml((item.outletNames || []).join(", ")) + ' · ' + escapeHtml(item.status === "ACTIVE" ? "Aktif" : "Tidak aktif") + '</small></div></div>').join("") +
      '</div><button class="button button-quiet" type="button" data-app-view="master-data">Kelola akun dan tarif di Master Data</button></div>' +
      '<div class="module-card"><div class="card-header"><div><h4>Absensi dan kehadiran</h4><p class="card-sub">Catatan 30 hari terakhir · ' + escapeHtml(formatDate(attendanceFromDate)) + ' sampai ' + escapeHtml(formatDate(state.businessDate)) + '</p></div><span class="status-chip">' + attendances.length + ' catatan</span></div><div class="data-list">' +
      (attendances.length ? attendances.slice(0, 80).map((item) => '<div class="data-row"><div class="data-row-main"><strong>' + escapeHtml(item.employeeName) + ' · ' + escapeHtml(item.outletName) + '</strong><small>' +
        escapeHtml(formatDate(item.businessDate)) + ' · ' + escapeHtml(item.shiftType === "HALF" ? "Setengah hari" : "Sehari penuh") + ' · Masuk ' + escapeHtml(item.clockInAt) + ' · Keluar ' + escapeHtml(item.clockOutAt || "Belum") + '</small></div><span class="status-chip ' + (item.status === "COMPLETED" ? "good" : "warn") + '">' + escapeHtml(item.status === "COMPLETED" ? "Selesai" : "Belum absen pulang") + '</span></div>').join("") :
        '<div class="empty-state">Belum ada absensi tercatat pada periode ini.</div>') +
      '</div></div>' +
      '<div class="module-card"><h4>Kasbon dan penarikan penghasilan</h4><div class="data-list">' +
      (requests.length ? requests.map((row) => '<div class="data-row"><div class="data-row-main"><strong>' + escapeHtml(row.employeeName) + ' · ' + escapeHtml(row.type === "CASH_ADVANCE" ? "Kasbon" : "Penarikan") +
        '</strong><small>' + money(row.amountRequested) + ' · ' + escapeHtml(row.status === "PENDING" ? "Menunggu" : row.status === "APPROVED" ? "Disetujui" : row.status === "REJECTED" ? "Ditolak" : String(row.status || "").replace(/_/g, " ")) + ' · ' + escapeHtml(row.note || "") + '</small></div>' +
        '<div class="list-actions">' +
        (row.type === "CASH_ADVANCE" && row.status === "PENDING" ? '<button class="small-button" type="button" data-payroll-action="approve-advance" data-id="' + escapeHtml(row.requestId) + '">Setujui</button>' +
          '<button class="small-button danger" type="button" data-payroll-action="reject-advance" data-id="' + escapeHtml(row.requestId) + '">Tolak</button>' : '') +
        (row.type === "CASH_ADVANCE" && row.status === "APPROVED" ? '<button class="small-button" type="button" data-payroll-action="disburse-advance" data-id="' + escapeHtml(row.requestId) + '">Cairkan</button>' : '') +
        (row.type === "WITHDRAWAL" && row.status === "PENDING" ? '<button class="small-button" type="button" data-payroll-action="pay-withdrawal" data-id="' + escapeHtml(row.requestId) + '">Bayar</button>' +
          '<button class="small-button danger" type="button" data-payroll-action="reject-withdrawal" data-id="' + escapeHtml(row.requestId) + '">Tolak</button>' : '') +
        '</div></div>').join("") : '<div class="empty-state">Belum ada permintaan kasbon atau penarikan.</div>') +
      '</div></div>' +
      '<div class="module-card"><h4>Tambahan / koreksi penghasilan</h4><form id="earningAdjustForm" class="module-form">' +
      '<div class="field"><label>Karyawan</label><select name="employeeId" required>' + (employees.employees || []).filter((item) => item.status === "ACTIVE").map((item) => '<option value="' + escapeHtml(item.employeeId) + '">' + escapeHtml(item.name) + '</option>').join("") + '</select></div>' +
      '<div class="inline-fields"><div class="field"><label>Lapak</label>' + outletSelectHtml(state.selectedOutletId) + '</div><div class="field"><label>Tanggal</label><input name="businessDate" type="date" value="' + escapeHtml(state.businessDate) + '" required></div></div>' +
      '<div class="inline-fields"><div class="field"><label>Jenis</label><select name="entryType"><option value="ALLOWANCE">Tunjangan</option><option value="BONUS">Bonus</option><option value="CORRECTION">Koreksi</option></select></div><div class="field"><label>Nominal (+ / − Rupiah)</label><input name="amount" type="number" step="1" required></div></div>' +
      '<div class="field"><label>Alasan</label><input name="reason" required></div><button class="button button-primary" type="submit">Simpan penyesuaian</button></form></div>' + moduleMessageHtml();
    $("#earningAdjustForm").addEventListener("submit", async (event) => {
      event.preventDefault(); const form = event.currentTarget;
      try {
        await apiCall("earnings.adjust", { employeeId: form.querySelector('[name="employeeId"]').value, outletId: form.querySelector('[name="outletId"]').value, businessDate: form.querySelector('[name="businessDate"]').value, entryType: form.querySelector('[name="entryType"]').value, amount: form.querySelector('[name="amount"]').value, reason: form.querySelector('[name="reason"]').value });
        renderSuccess("Penyesuaian penghasilan tersimpan."); await renderAdminStaff(root);
        bindFieldLabels(root);
      } catch (error) { renderError(error.message); }
    });
    root.querySelectorAll("[data-payroll-action]").forEach((button) => button.addEventListener("click", async () => {
      const id = button.dataset.id;
      const action = button.dataset.payrollAction;
      try {
        if (action === "approve-advance") {
          const request = requests.filter((row) => row.requestId === id)[0];
          await apiCall("cashAdvance.decide", { requestId: id, decision: "APPROVE", amountApproved: request.amountRequested, note: "Disetujui Admin" });
          renderSuccess("Kasbon disetujui. Lanjutkan pencairan bila dana siap.");
        } else if (action === "reject-advance") {
          const reason = window.prompt("Alasan penolakan kasbon:", "Tidak dapat disetujui saat ini");
          if (!reason) return;
          await apiCall("cashAdvance.decide", { requestId: id, decision: "REJECT", note: reason });
          renderSuccess("Pengajuan kasbon ditolak.");
        } else if (action === "disburse-advance" || action === "pay-withdrawal") {
          const paidFrom = window.prompt("Sumber dana: ketik OUTLET_WALLET, CENTRAL_CASH, atau BANK.", "CENTRAL_CASH");
          if (!paidFrom) return;
          const source = paidFrom.toUpperCase();
          const method = source === "BANK" ? "TRANSFER" : "CASH";
          if (action === "disburse-advance") {
            await apiCall("cashAdvance.disburse", { requestId: id, paidFrom: source, method: method, paidAt: new Date().toISOString() });
          } else {
            await apiCall("earnings.withdrawal.pay", { withdrawalRequestId: id, paidFrom: source, method: method, paidAt: new Date().toISOString() });
          }
          renderSuccess("Pembayaran karyawan berhasil dicatat.");
        } else if (action === "reject-withdrawal") {
          const reason = window.prompt("Alasan penolakan penarikan:", "Tidak dapat dibayarkan saat ini");
          if (!reason) return;
          await apiCall("earnings.withdrawal.reject", { withdrawalRequestId: id, reason: reason });
          renderSuccess("Permintaan penarikan ditolak.");
        }
        await renderAdminStaff(root);
        bindFieldLabels(root);
      } catch (error) { renderError(error.message); }
    }));
  }

  async function renderOrdersPlaceholder(root) {
    const renderRequestId = state.viewRequestId;
    if (!isCurrentAppView("orders", renderRequestId)) return;
    const outletFilter = state.selectedOutletId;
    const pageLimit = 50;
    let pageOffset = 0;
    let hasMoreOrders = false;
    const [productsData, supplierData, stockData, ordersData] = await Promise.all([
      apiCall("products.list", { activeOnly: true }),
      apiCallCached("suppliers.list", { activeOnly: true }),
      apiCall("stock.available", { outletId: outletFilter, businessDate: state.businessDate }),
      apiCall("orders.list", { outletId: outletFilter, fromDate: "2000-01-01", toDate: "9999-12-31", limit: pageLimit, offset: 0 })
    ]);
    const products = productsData.products || [];
    const suppliers = supplierData.suppliers || [];
    const stock = stockData.items || [];
    const orders = ordersData.orders || [];
    const page = ordersData.page || { limit: pageLimit, offset: 0, total: orders.length, hasMore: false };
    pageOffset = Number(page.offset || 0) + orders.length;
    hasMoreOrders = Boolean(page.hasMore);
    if (!isCurrentAppView("orders", renderRequestId)) return;

    function orderCardHtml(order) {
      const canCancel = ["COMPLETED", "CANCELLED", "SUPPLIER_MADE"].indexOf(order.status) < 0 && order.supplierProductionStatus !== "MADE";
      const next = order.status === "NEW" ? ["WAITING_CONFIRMATION", "CONFIRMED"] :
        order.status === "WAITING_CONFIRMATION" ? ["CONFIRMED"] :
        order.status === "CONFIRMED" ? ["PREPARING"] :
        order.status === "PREPARING" ? (order.provisionSource === "OUTLET_STOCK" ? ["READY_PICKUP", "READY_DELIVERY"] : ["SUPPLIER_MADE", "READY_PICKUP", "READY_DELIVERY"]) :
        order.status === "SUPPLIER_MADE" ? ["READY_PICKUP", "READY_DELIVERY"] :
        (["READY_PICKUP", "READY_DELIVERY"].indexOf(order.status) >= 0 ? ["COMPLETED"] : []);
      return '<div class="data-row"><div class="data-row-main"><strong>' + escapeHtml(order.orderCode) + ' · ' + escapeHtml(order.customerName) + '</strong><small>' +
        escapeHtml(order.customerPhone) + ' · ' + escapeHtml(formatDate(order.dueAt)) + ' · ' + escapeHtml(order.fulfillmentMethod) + '</small><small>' +
        order.lines.map((line) => escapeHtml(line.productName + " × " + line.quantity)).join(", ") + '</small><span class="status-chip">' +
        escapeHtml(order.status) + ' · Pembayaran ' + escapeHtml(order.paymentStatus) + '</span></div><div class="list-actions">' +
        (next.length ? '<select data-next-order-status="' + escapeHtml(order.orderId) + '">' + next.map((status) => '<option value="' + status + '">' + status.replace(/_/g, " ") + '</option>').join("") + '</select><button class="small-button" type="button" data-order-update="' + escapeHtml(order.orderId) + '">Ubah status</button>' : '') +
        (canCancel ? '<button class="small-button danger" type="button" data-order-cancel="' + escapeHtml(order.orderId) + '" data-needs-supplier="' + (order.provisionSource !== "OUTLET_STOCK" && order.lines.some((line) => line.supplierId) ? "yes" : "no") + '">Batalkan</button>' : '') +
        '</div></div>';
    }

    root.innerHTML = moduleHeader("Pesanan pelanggan", "Catat pesanan dari stok lapak atau disediakan Owner. Status produksi supplier mengendalikan pembatalan.") +
      '<div class="module-card"><form id="orderCreateForm" class="module-form">' +
      '<div class="inline-fields"><div class="field"><label>Lapak</label>' + outletSelectHtml(outletFilter) + '</div><div class="field"><label>Jadwal pemenuhan</label><input name="dueAt" type="datetime-local" required></div></div>' +
      '<div class="inline-fields"><div class="field"><label>Nama pelanggan</label><input name="customerName" required></div><div class="field"><label>Nomor WhatsApp</label><input name="customerPhone" type="tel" required></div></div>' +
      '<div class="field"><label>Metode pemenuhan</label><select name="fulfillmentMethod"><option value="PICKUP">Diambil di lapak</option><option value="DELIVERY">Diantar</option></select></div>' +
      '<div class="field"><label>Alamat pengantaran (wajib bila diantar)</label><input name="deliveryAddress" type="text"></div>' +
      '<h4>Produk pesanan</h4><div id="orderLines" class="data-list"></div>' +
      '<div class="form-actions"><button id="addOrderLine" type="button" class="button button-quiet">+ Tambah produk</button><button type="submit" class="button button-primary">Simpan pesanan</button></div>' +
      '<div class="callout">Pembayaran pesanan (DP, pelunasan, refund) belum diaktifkan karena aturan pengakuannya masih perlu diputuskan. Pesanan tersimpan dengan status pembayaran “Belum diatur”; tidak ada uang yang otomatis masuk ke kas.</div>' +
      '</form></div>' +
      '<div class="module-card"><div class="card-header"><div><h4>Daftar pesanan</h4><p class="card-sub">' + Number(page.total || orders.length) + ' pesanan · menampilkan ' + Math.min(pageOffset, Number(page.total || orders.length)) + ' per halaman</p></div></div><div id="orderList" class="data-list">' +
      (orders.length ? orders.map(orderCardHtml).join("") : '<div class="empty-state">Belum ada pesanan pada daftar ini.</div>') +
      '</div><div id="orderLoadMoreWrap" class="form-actions"' + (hasMoreOrders ? '' : ' hidden') + '><button id="orderLoadMoreButton" type="button" class="button button-quiet">Muat pesanan lainnya</button></div></div>' + moduleMessageHtml();

    const lineHost = $("#orderLines");
    function addLine() {
      const row = document.createElement("div");
      row.className = "source-card";
      row.dataset.orderLine = "1";
      row.innerHTML = '<div class="field"><label>Produk</label><select name="productId" required><option value="">Pilih produk</option>' +
        products.map((product) => '<option value="' + escapeHtml(product.productId) + '" data-price="' + Number(product.defaultSellingPrice || 0) + '">' + escapeHtml(product.name) + '</option>').join("") +
        '</select></div><div class="inline-fields"><div class="field"><label>Sumber pemenuhan</label><select name="fulfillmentSource"><option value="OUTLET_STOCK">Stok lapak</option><option value="OWNER_SUPPLIED">Disediakan Owner</option></select></div><div class="field"><label>Jumlah</label><input name="quantity" type="number" min="1" step="1" required></div></div>' +
        '<div class="field"><label>Sumber stok (untuk stok lapak)</label><select name="stockReceiptId"><option value="">Pilih sumber stok</option></select></div>' +
        '<div class="field"><label>Supplier penyedia (untuk Owner-supplied)</label><select name="supplierId"><option value="">Tidak ditentukan</option>' +
        suppliers.map((supplier) => '<option value="' + escapeHtml(supplier.supplierId) + '">' + escapeHtml(supplier.name) + '</option>').join("") + '</select></div>' +
        '<button type="button" class="small-button danger" data-remove-order-line="1">Hapus baris</button>';
      const productSelect = row.querySelector('[name="productId"]');
      const sourceSelect = row.querySelector('[name="fulfillmentSource"]');
      function refreshSources() {
        const productId = productSelect.value;
        const available = stock.filter((item) => item.productId === productId);
        row.querySelector('[name="stockReceiptId"]').innerHTML = '<option value="">Pilih sumber stok</option>' +
          available.map((item) => '<option value="' + escapeHtml(item.stockReceiptId) + '">' + escapeHtml(item.supplierName + " · tersedia " + item.quantityAvailable) + '</option>').join("");
      }
      productSelect.addEventListener("change", refreshSources);
      sourceSelect.addEventListener("change", () => {
        const stockSource = sourceSelect.value === "OUTLET_STOCK";
        row.querySelector('[name="stockReceiptId"]').closest(".field").classList.toggle("hidden", !stockSource);
        row.querySelector('[name="supplierId"]').closest(".field").classList.toggle("hidden", stockSource);
      });
      sourceSelect.dispatchEvent(new Event("change"));
      row.querySelector("[data-remove-order-line]").addEventListener("click", () => row.remove());
      lineHost.appendChild(row);
    }
    addLine();
    $("#addOrderLine").addEventListener("click", addLine);
    $("#orderCreateForm").addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const submitButton = event.submitter || form.querySelector('button[type="submit"]');
      if (submitButton) submitButton.disabled = true;
      try {
        state.selectedOutletId = form.querySelector('[name="outletId"]').value;
        const items = Array.from(lineHost.querySelectorAll("[data-order-line]")).map((row) => {
          const selectedProduct = row.querySelector('[name="productId"] option:checked');
          const fulfillmentSource = row.querySelector('[name="fulfillmentSource"]').value;
          return {
            productId: row.querySelector('[name="productId"]').value,
            quantity: row.querySelector('[name="quantity"]').value,
            unitPrice: selectedProduct ? selectedProduct.dataset.price : "",
            fulfillmentSource: fulfillmentSource,
            stockReceiptId: row.querySelector('[name="stockReceiptId"]').value,
            supplierId: row.querySelector('[name="supplierId"]').value
          };
        });
        if (!items.length || items.some((item) => !item.productId || !item.quantity || (item.fulfillmentSource === "OUTLET_STOCK" && !item.stockReceiptId))) {
          throw new Error("Lengkapi produk, jumlah, dan sumber stok untuk setiap baris.");
        }
        const dueLocal = form.querySelector('[name="dueAt"]').value;
        await apiCall("orders.create", {
          outletId: state.selectedOutletId, customerName: form.querySelector('[name="customerName"]').value,
          customerPhone: form.querySelector('[name="customerPhone"]').value,
          dueAt: dueLocal, fulfillmentMethod: form.querySelector('[name="fulfillmentMethod"]').value,
          deliveryAddress: form.querySelector('[name="deliveryAddress"]').value, items: items
        });
        renderSuccess("Pesanan berhasil disimpan. Pembayaran belum dicatat.");
        await renderOrdersPlaceholder(root);
      } catch (error) {
        if (submitButton) submitButton.disabled = false;
        renderError(error.message);
      }
    });

    const orderList = $("#orderList");
    if (orderList) orderList.addEventListener("click", async (event) => {
      const updateButton = event.target.closest("[data-order-update]");
      const cancelButton = event.target.closest("[data-order-cancel]");
      if (updateButton) {
        const select = root.querySelector('[data-next-order-status="' + updateButton.dataset.orderUpdate + '"]');
        if (!select) return;
        updateButton.disabled = true;
        try {
          await apiCall("orders.status.update", { orderId: updateButton.dataset.orderUpdate, status: select.value, note: "" });
          renderSuccess("Status pesanan diperbarui.");
          await renderOrdersPlaceholder(root);
        } catch (error) {
          updateButton.disabled = false;
          renderError(error.message);
        }
      }
      if (cancelButton) {
        const reason = window.prompt("Alasan pembatalan pesanan:", "Dibatalkan atas permintaan pelanggan");
        if (!reason) return;
        let supplierConfirmation = "";
        if (cancelButton.dataset.needsSupplier === "yes") {
          const confirmed = window.prompt("Sudah menghubungi supplier dan mendapat persetujuan pembatalan? Ketik KONFIRMASI untuk melanjutkan.");
          if (String(confirmed || "").trim().toUpperCase() !== "KONFIRMASI") return;
          supplierConfirmation = "CONFIRMED";
        }
        cancelButton.disabled = true;
        try {
          await apiCall("orders.cancel", { orderId: cancelButton.dataset.orderCancel, reason: reason, supplierConfirmation: supplierConfirmation });
          renderSuccess("Pesanan dibatalkan dan reservasi stok dikembalikan.");
          await renderOrdersPlaceholder(root);
        } catch (error) {
          cancelButton.disabled = false;
          renderError(error.message);
        }
      }
    });

    const loadMoreButton = $("#orderLoadMoreButton");
    if (loadMoreButton) loadMoreButton.addEventListener("click", async () => {
      loadMoreButton.disabled = true;
      const originalLabel = loadMoreButton.textContent;
      loadMoreButton.textContent = "Memuat…";
      try {
        const nextPage = await apiCall("orders.list", {
          outletId: outletFilter, fromDate: "2000-01-01", toDate: "9999-12-31",
          limit: pageLimit, offset: pageOffset
        });
        if (!isCurrentAppView("orders", renderRequestId)) return;
        const nextOrders = nextPage.orders || [];
        if (nextOrders.length) orderList.insertAdjacentHTML("beforeend", nextOrders.map(orderCardHtml).join(""));
        const nextMeta = nextPage.page || { offset: pageOffset, hasMore: false, total: pageOffset + nextOrders.length };
        pageOffset = Number(nextMeta.offset || pageOffset) + nextOrders.length;
        hasMoreOrders = Boolean(nextMeta.hasMore);
        $("#orderLoadMoreWrap").hidden = !hasMoreOrders;
        const heading = root.querySelector(".module-card .card-sub");
        if (heading) heading.textContent = Number(nextMeta.total || 0) + " pesanan · menampilkan " + pageOffset;
      } catch (error) {
        renderError(error.message);
      } finally {
        if (loadMoreButton.isConnected) {
          loadMoreButton.disabled = false;
          loadMoreButton.textContent = originalLabel;
        }
      }
    });
    bindFieldLabels(root);
  }
  function reportConnectionError(error) {
    showError($("#connectionMessage"), error.message);
    if (error.appCode === "BACKEND_VERSION_MISMATCH") setConnection("online", "Server terhubung · backend perlu disinkronkan");
    else setConnection("offline", error.message);
  }

  $("#connectButton").addEventListener("click", async () => {
    try { await connect(); }
    catch (error) { reportConnectionError(error); }
  });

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
      state.sessionToken = savedToken;
      // app.bootstrap already validates the session through activeSession_.
      // Avoid a second sequential GAS round-trip just to fetch the same user.
      const boot = await state.api.request("app.bootstrap", {}, savedToken);
      if (boot.ok) { assertBackendCompatibility(boot.data); showDashboard(boot.data); return; }
      const bootError = { appCode: boot.error && boot.error.code };
      if (handleSessionAuthError(bootError)) return;
      throw new Error(boot.error && boot.error.message || "Sesi tidak dapat dipulihkan.");
    }
    showLogin();
  }

  $("#loginForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    $("#loginError").textContent = "";
    const loginButton = $("#loginButton");
    const originalLabel = loginButton.textContent;
    loginButton.disabled = true;
    loginButton.setAttribute("aria-busy", "true");
    loginButton.textContent = "Sedang masuk…";
    try {
      const loginIdentifier = $("#loginIdentifier").value.trim();
      const password = $("#loginPassword").value;
      const response = await state.api.request("auth.login", { loginIdentifier, password });
      if (!response.ok) throw new Error(response.error && response.error.message);
      let bootstrapData = response.data;

      // Updated GAS returns the session, profile and outlet context in the login response.
      // Fall back to app.bootstrap while an older GAS deployment is still active.
      if (!bootstrapData || !bootstrapData.appVersion || !Array.isArray(bootstrapData.outlets)) {
        const boot = await state.api.request("app.bootstrap", {}, response.data.sessionToken);
        if (!boot.ok) throw new Error(boot.error && boot.error.message);
        bootstrapData = boot.data;
      }

      assertBackendCompatibility(bootstrapData);
      state.sessionToken = response.data.sessionToken;
      localStorage.setItem("lapak.sessionToken", state.sessionToken);
      $("#loginPassword").value = "";
      showDashboard(bootstrapData);
    } catch (error) {
      showError($("#loginError"), error.message);
    } finally {
      loginButton.disabled = false;
      loginButton.removeAttribute("aria-busy");
      loginButton.textContent = originalLabel;
    }
  });

  document.querySelectorAll(".tab-button").forEach((button) => {
    button.addEventListener("click", () => selectView(button.dataset.view));
  });
  let masterSearchTimer = null;
  $("#masterSearch").addEventListener("input", () => {
    if (masterSearchTimer) clearTimeout(masterSearchTimer);
    masterSearchTimer = setTimeout(() => renderEntityRows(true), 160);
  });
  $("#masterStatusFilter").addEventListener("change", () => {
    state.masterStatusFilter = $("#masterStatusFilter").value;
    renderEntityRows(true);
  });
  $("#masterLoadMoreButton").addEventListener("click", () => {
    state.masterVisibleCount += MASTER_ROWS_PER_PAGE;
    renderEntityRows();
  });
  $("#addEntityButton").addEventListener("click", async () => {
    if (state.view === "employees" && !state.master.outlets.some((outlet) => outlet.active)) {
      showError($("#workspaceError"), "Buat minimal satu lapak aktif terlebih dahulu.");
      return;
    }
    if (state.view === "agreements") {
      await selectView("products");
      if (!state.master.products.some((product) => product.active)) {
        showError($("#workspaceError"), "Buat minimal satu produk aktif terlebih dahulu.");
        return;
      }
      await selectView("suppliers");
      await selectView("agreements");
    }
    openEditor(state.view, null);
  });
  $("#closeEditorButton").addEventListener("click", closeEditor);
  $("#cancelEditorButton").addEventListener("click", closeEditor);

  $("#editorForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    $("#editorError").textContent = "";
    $("#saveEntityButton").disabled = true;
    try {
      const form = event.currentTarget;
      const formData = new FormData(form);
      const get = (name) => String(formData.get(name) || "").trim();
      const checked = (name) => form.querySelector('[name="' + name + '"]')?.checked === true;
      const entityId = form.dataset.entityId || "";
      let action, payload;
      if (state.view === "outlets") {
        action = "outlets.save";
        payload = { outletId: entityId || undefined, name: get("name"), code: get("code"), address: get("address"), openingWalletAmount: get("openingWalletAmount") || "0", active: checked("active") };
      } else if (state.view === "employees") {
        action = "employees.save";
        const outletIds = formData.getAll("outletIds").map(String);
        const payRates = outletIds.map((outletId) => ({
          outletId: outletId,
          fullDayRate: get("fullRate-" + outletId),
          halfDayRate: get("halfRate-" + outletId)
        }));
        payload = {
          employeeId: entityId || undefined, name: get("name"), loginIdentifier: get("loginIdentifier"),
          initialPassword: get("initialPassword") || undefined, phone: get("phone"),
          startDate: get("startDate"), notes: get("notes"), active: checked("active"),
          outletIds: outletIds, payRates: payRates
        };
      } else if (state.view === "products") {
        action = "products.save";
        payload = { productId: entityId || undefined, name: get("name"), category: get("category"), unit: get("unit"), defaultSellingPrice: get("defaultSellingPrice"), active: checked("active") };
      } else if (state.view === "suppliers") {
        action = "suppliers.save";
        payload = { supplierId: entityId || undefined, name: get("name"), phone: get("phone"), address: get("address"), supplierType: get("supplierType"), active: checked("active") };
      } else {
        action = "agreements.save";
        payload = { productId: get("productId"), supplierId: get("supplierId"), procurementType: get("procurementType"), paymentResponsible: get("paymentResponsible"), purchaseCost: get("purchaseCost"), supplierEntitlement: get("supplierEntitlement"), leftoverPolicy: get("leftoverPolicy"), effectiveFrom: get("effectiveFrom") };
      }
      await apiCall(action, payload);
      closeEditor();
      await refreshCurrentView();
    } catch (error) {
      showError($("#editorError"), error.message);
    } finally {
      $("#saveEntityButton").disabled = false;
    }
  });

  $("#logoutButton").addEventListener("click", async () => {
    try { await state.api.request("auth.logout", {}, state.sessionToken); }
    finally {
      localStorage.removeItem("lapak.sessionToken");
      state.sessionToken = null;
      state.user = null;
      $("#dashboardPanel").classList.add("hidden");
      showLogin();
    }
  });

  // Warm up the GAS bridge while the login screen is being read.
  // The visible retry button remains available when the device is offline.
  const startAutoConnect = () => connect().catch(reportConnectionError);
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", startAutoConnect, { once: true });
  } else {
    startAutoConnect();
  }
  if ("serviceWorker" in navigator && location.protocol === "https:") {
    window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch(() => {}));
  }
})();
