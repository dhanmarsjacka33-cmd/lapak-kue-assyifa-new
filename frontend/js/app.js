(function () {
  "use strict";

  const $ = (selector) => document.querySelector(selector);
  const state = {
    bridge: null, api: null, user: null, sessionToken: null, outlets: [],
    view: "outlets",
    activeAppView: "",
    mutationInFlight: null,
    selectedOutletId: "",
    businessDate: "",
    pendingOperation: null,
    closingWizardStep: 1,
    master: { outlets: [], employees: [], products: [], suppliers: [], agreements: [] }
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
      const response = await state.api.request(action, payload || {}, state.sessionToken, requestId);
      if (!response.ok) {
        const error = new Error(response.error && response.error.message ? response.error.message : "Permintaan tidak berhasil.");
        error.appCode = response.error && response.error.code;
        error.requestId = response.requestId || requestId;
        error.fieldErrors = response.error && response.error.fieldErrors || {};
        error.retryable = Boolean(response.error && response.error.retryable);
        error.uncertain = error.retryable || error.appCode === "RECOVERY_REQUIRED";
        throw error;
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
    state.view = view;
    const meta = VIEW_META[view];
    document.querySelectorAll(".tab-button").forEach((button) => button.classList.toggle("active", button.dataset.view === view));
    $("#viewTitle").textContent = meta.title;
    $("#viewDescription").textContent = meta.description;
    $("#addEntityButton").textContent = "+ " + meta.add;
    $("#workspaceError").textContent = "";
    closeEditor();
    $("#entityRows").innerHTML = '<p class="muted">Memuat data…</p>';
    try {
      const payload = view === "outlets" ? { includeInactive: true } : view === "employees" ? { status: "ALL" } : { activeOnly: false };
      const data = await apiCall(meta.action, payload);
      state.master[view] = data[meta.key] || [];
      if (view === "outlets") {
        state.outlets = state.master.outlets.filter((item) => item.active);
        renderOutlets(state.outlets);
      }
      renderEntityRows();
    } catch (error) {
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

  function renderEntityRows() {
    const host = $("#entityRows");
    host.replaceChildren();
    const rows = state.master[state.view] || [];
    if (!rows.length) {
      const p = document.createElement("p");
      p.className = "muted";
      p.textContent = "Belum ada data. Gunakan tombol tambah untuk membuat data pertama.";
      host.appendChild(p);
      return;
    }
    rows.forEach((row) => {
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

  function showAppView(view) {
    state.activeAppView = view;
    const isAdmin = state.user && state.user.role === "ADMIN";
    document.addEventListener("click", (event) => {
    const moreToggle = event.target.closest("[data-mobile-more-toggle]");
    if (moreToggle) {
      const panel = $("#mobileMorePanel");
      panel.classList.toggle("hidden");
      moreToggle.setAttribute("aria-expanded", panel.classList.contains("hidden") ? "false" : "true");
      return;
    }
    const navButton = event.target.closest("[data-app-view]");
    if (!navButton) return;
    const view = navButton.dataset.appView;
    if (!view) return;
    event.preventDefault();
    showAppView(view);
  });

  document.addEventListener("click", async (event) => {
    const check = event.target.closest('[data-action="check-pending"]');
    const retry = event.target.closest('[data-action="retry-pending"]');
    if (check) {
      try {
        const status = await checkPendingOperation();
        if (status && status.committed) renderSuccess("Transaksi sudah tersimpan di server.");
        else if (status && status.safeToRetry && state.pendingOperation && !state.pendingOperation.payload) {
          clearPendingOperation();
          renderError("Server memastikan transaksi belum tercatat. Isi kembali formulir lalu simpan sebagai transaksi baru.");
        }
        else if (status && status.safeToRetry) renderError("Transaksi belum ditemukan. Anda dapat mengulangi tindakan yang sama dengan ID yang aman.");
        else if (status && status.pending) renderError("Transaksi masih diproses. Jangan kirim ulang.");
        else if (status && status.validationFailed) renderError("Transaksi ditolak sebelum data ditulis. Perbaiki isian lalu simpan kembali.");
        else renderError("Transaksi memerlukan pemeriksaan Admin.");
      } catch (error) { renderError(error.message); }
    }
    if (retry) {
      try { await retryPendingOperation(); } catch (error) { renderError(error.message); }
    }
  });

  $("#connectButton").addEventListener("click", async () => {
    try { await connect(); }
    catch (error) { showError($("#connectionMessage"), error.message); setConnection("offline", error.message); }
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
      const me = await state.api.request("auth.me", {}, savedToken);
      if (me.ok) {
        const boot = await state.api.request("app.bootstrap", {}, savedToken);
        if (boot.ok) { showDashboard(boot.data); return; }
        const bootError = { appCode: boot.error && boot.error.code };
        if (handleSessionAuthError(bootError)) return;
        throw new Error(boot.error && boot.error.message || "Sesi tidak dapat dipulihkan.");
      }
      const authError = { appCode: me.error && me.error.code };
      if (handleSessionAuthError(authError)) return;
      throw new Error(me.error && me.error.message || "Sesi tidak dapat dipulihkan.");
    }
    showLogin();
  }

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

  document.querySelectorAll(".tab-button").forEach((button) => {
    button.addEventListener("click", () => selectView(button.dataset.view));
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

  if ("serviceWorker" in navigator && location.protocol === "https:") {
    window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch(() => {}));
  }
})();
