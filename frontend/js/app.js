(function () {
  "use strict";

  const $ = (selector) => document.querySelector(selector);
  const state = {
    bridge: null, api: null, user: null, sessionToken: null, outlets: [],
    view: "outlets",
    activeAppView: "",
    selectedOutletId: "",
    businessDate: "",
    pendingOperation: null,
    master: { outlets: [], employees: [], products: [], suppliers: [], agreements: [] }
  };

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
  }

  function showDashboard(data) {
    state.user = data.user;
    state.outlets = data.outlets || [];
    $("#connectionPanel").classList.add("hidden");
    $("#loginPanel").classList.add("hidden");
    $("#dashboardPanel").classList.remove("hidden");
    $("#heroSection").classList.add("hidden");
    $("#roleLabel").textContent = state.user.role === "ADMIN" ? "ADMINISTRATOR" : "KARYAWAN";
    $("#welcomeTitle").textContent = "Halo, " + state.user.displayName;
    $("#welcomeSubtitle").textContent = state.user.role === "ADMIN" ? "Kelola master data dan operasional seluruh lapak." : "Anda hanya dapat mengakses lapak yang ditugaskan.";
    renderOutlets(state.outlets);
    state.selectedOutletId = state.selectedOutletId || (state.outlets[0] ? state.outlets[0].outletId : "");
    state.businessDate = state.businessDate || todayJakarta();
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
  function money(value) {
    return new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(Number(value || 0));
  }
  async function apiCall(action, payload) {
    const response = await state.api.request(action, payload || {}, state.sessionToken);
    if (!response.ok) throw new Error(response.error && response.error.message ? response.error.message : "Permintaan tidak berhasil.");
    return response.data || {};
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
