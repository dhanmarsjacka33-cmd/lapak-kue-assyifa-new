/*
 * Master data service.
 * Safe edits are versioned where records are referenced by stock history.
 * Historical rows are retained; archive/disable never deletes records.
 */

function mdText_(value, label, maxLength, required) {
  const text = String(value === null || value === undefined ? "" : value).trim();
  if (required && !text) throw appError_("VALIDATION_ERROR", label + " wajib diisi.", false, { value: label + " wajib diisi." });
  if (text.length > maxLength) throw appError_("VALIDATION_ERROR", label + " terlalu panjang.");
  return text;
}

function mdMoney_(value, label, allowZero) {
  if (value === "" || value === null || value === undefined) {
    if (allowZero) return 0;
    throw appError_("VALIDATION_ERROR", label + " wajib diisi.");
  }
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < (allowZero ? 0 : 1)) {
    throw appError_("VALIDATION_ERROR", label + " harus berupa angka rupiah bulat yang valid.");
  }
  return number;
}

function mdDate_(value, label, fallback) {
  const date = String(value || fallback || Utilities.formatDate(serverNow_(), APP_CONFIG.TIMEZONE, "yyyy-MM-dd")).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || isNaN(new Date(date + "T00:00:00+07:00").getTime())) {
    throw appError_("VALIDATION_ERROR", label + " harus menggunakan format YYYY-MM-DD.");
  }
  return date;
}

function mdToday_() {
  return Utilities.formatDate(serverNow_(), APP_CONFIG.TIMEZONE, "yyyy-MM-dd");
}

function mdPreviousDate_(value) {
  const date = new Date(String(value).slice(0, 10) + "T00:00:00+07:00");
  date.setDate(date.getDate() - 1);
  return Utilities.formatDate(date, APP_CONFIG.TIMEZONE, "yyyy-MM-dd");
}

function mdNextCode_(tableName, columnName, prefix) {
  const rows = dbReadObjects_(tableName);
  let max = 0;
  rows.forEach(function (row) {
    const value = String(row[columnName] || "");
    const match = value.match(new RegExp("^" + prefix + "-(\\d+)$"));
    if (match) max = Math.max(max, Number(match[1]));
  });
  return prefix + "-" + String(max + 1).padStart(4, "0");
}

function mdFind_(tableName, key, value) {
  return dbFindOne_(tableName, function (row) { return String(row[key]) === String(value); });
}

function mdEnsureUnique_(tableName, column, value, keyColumn, exceptId) {
  const found = dbFindOne_(tableName, function (row) {
    return String(row[column] || "").toLowerCase() === String(value || "").toLowerCase() &&
      (!exceptId || String(row[keyColumn]) !== String(exceptId));
  });
  if (found) throw appError_("VALIDATION_ERROR", value + " sudah digunakan.");
}

function mdAudit_(user, action, table, id, beforeValue, afterValue, requestId) {
  auditLog_(user.user_id, action, table, id, beforeValue || null, afterValue || null, requestId);
}

function masterOutletsList_(context, payload) {
  const isAdmin = String(context.user.role) === "ADMIN";
  const includeInactive = isAdmin && isTrue_(payload.includeInactive);
  const allowedOutletIds = isAdmin ? null : employeeAccessibleOutletIds_(context.user);
  const balances = typeof opAccountBalances_ === "function" ? opAccountBalances_() : {};
  return dbReadObjects_("Outlets").filter(function (row) {
    if (!includeInactive && !isTrue_(row.is_active)) return false;
    return isAdmin || allowedOutletIds[String(row.outlet_id)] === true;
  }).map(function (row) {
    return {
      outletId: String(row.outlet_id), outletCode: String(row.outlet_code),
      outletName: String(row.outlet_name), address: String(row.address || ""),
      timezone: String(row.timezone || APP_CONFIG.TIMEZONE), active: isTrue_(row.is_active),
      walletBalance: row.wallet_account_id ? Number(balances[String(row.wallet_account_id)] || 0) : 0
    };
  });
}

function masterOutletsSave_(context, payload, request) {
  requireRole_(context, ["ADMIN"]);
  return runIdempotentWrite_(request, context.user, function (requestId) {
    const outletId = mdText_(payload.outletId, "ID lapak", 80, false);
    const name = mdText_(payload.name || payload.outletName, "Nama lapak", 100, true);
    const code = mdText_(payload.code || payload.outletCode, "Kode lapak", 30, false) || (outletId ? "" : mdNextCode_("Outlets", "outlet_code", "LPK"));
    const address = mdText_(payload.address, "Alamat", 300, false);
    const openingWalletAmount = mdMoney_(payload.openingWalletAmount === undefined ? 0 : payload.openingWalletAmount, "Saldo awal dompet lapak", true);
    const existing = outletId ? mdFind_("Outlets", "outlet_id", outletId) : null;
    if (outletId && !existing) throw appError_("NOT_FOUND", "Lapak tidak ditemukan.");
    mdEnsureUnique_("Outlets", "outlet_name", name, "outlet_id", outletId);
    if (code) mdEnsureUnique_("Outlets", "outlet_code", code, "outlet_id", outletId);
    const now = serverTimeIso_();
    let saved;
    if (existing) {
      const nextCode = code || String(existing.outlet_code);
      const active = payload.active === undefined ? isTrue_(existing.is_active) : payload.active !== false;
      dbUpdateRequired_("Outlets", "outlet_id", outletId, { outlet_name: name, outlet_code: nextCode, address: address, is_active: active });
      saved = { outletId: outletId, outletCode: nextCode, outletName: name, address: address, active: active };
      const account = mdFind_("MoneyAccounts", "money_account_id", existing.wallet_account_id);
      if (account) dbUpdateRequired_("MoneyAccounts", "money_account_id", account.money_account_id, { account_name: "Dompet Lapak - " + name });
    } else {
      const id = dbNewId_();
      const accountId = dbNewId_();
      dbAppendObjects_("MoneyAccounts", [{
        money_account_id: accountId, account_name: "Dompet Lapak - " + name,
        account_type: "OUTLET_WALLET", outlet_id: id, is_active: true
      }]);
      dbAppendObjects_("Outlets", [{
        outlet_id: id, outlet_code: code, outlet_name: name, address: address,
        timezone: APP_CONFIG.TIMEZONE, wallet_account_id: accountId,
        is_active: true, created_at: now
      }]);
      if (openingWalletAmount > 0) {
        opAppendMoney_(accountId, "", "OPENING_BALANCE", "IN", openingWalletAmount, "CASH", "OUTLET_OPENING", id, context.user.user_id, requestId);
      }
      saved = { outletId: id, outletCode: code, outletName: name, address: address, active: true, openingWalletAmount: openingWalletAmount };
    }
    mdAudit_(context.user, existing ? "outlet.updated" : "outlet.created", "Outlets", saved.outletId, existing, saved, requestId);
    return saved;
  });
}

function masterEmployeesList_(context, payload) {
  requireRole_(context, ["ADMIN"]);
  const status = mdText_(payload.status, "Status", 20, false).toUpperCase();
  const users = dbReadObjects_("Users");
  const access = dbReadObjects_("EmployeeOutletAccess");
  const outlets = dbReadObjects_("Outlets");
  const rates = dbReadObjects_("EmployeeCompensationTerms");
  const today = mdToday_();
  const userByEmployee = Object.create(null);
  const outletById = Object.create(null);
  const accessByEmployee = Object.create(null);
  const ratesByEmployee = Object.create(null);

  users.forEach(function (item) {
    const id = String(item.employee_id || "");
    if (id && !userByEmployee[id]) userByEmployee[id] = item;
  });
  outlets.forEach(function (item) { outletById[String(item.outlet_id)] = item; });
  access.forEach(function (item) {
    if (!isTrue_(item.is_active) || (item.valid_to && dateOnly_(item.valid_to) < today)) return;
    const id = String(item.employee_id);
    if (!accessByEmployee[id]) accessByEmployee[id] = [];
    accessByEmployee[id].push(item);
  });
  rates.forEach(function (item) {
    if (item.valid_to) return;
    const id = String(item.employee_id);
    if (!ratesByEmployee[id]) ratesByEmployee[id] = [];
    ratesByEmployee[id].push(item);
  });

  return dbReadObjects_("Employees").filter(function (employee) {
    return !status || status === "ALL" || String(employee.employment_status) === status;
  }).map(function (employee) {
    const employeeId = String(employee.employee_id);
    const user = userByEmployee[employeeId] || null;
    const assigned = accessByEmployee[employeeId] || [];
    return {
      employeeId: employeeId, employeeCode: String(employee.employee_code),
      name: String(employee.full_name), phone: String(employee.phone || ""),
      status: String(employee.employment_status), startDate: dateOnly_(employee.start_date),
      endDate: dateOnly_(employee.end_date), notes: String(employee.notes || ""),
      loginIdentifier: user ? String(user.login_identifier) : "",
      userActive: user ? isTrue_(user.is_active) : false,
      outletIds: assigned.map(function (item) { return String(item.outlet_id); }),
      outletNames: assigned.map(function (item) {
        const outlet = outletById[String(item.outlet_id)];
        return outlet ? String(outlet.outlet_name) : "";
      }).filter(Boolean),
      payRates: (ratesByEmployee[employeeId] || []).map(function (item) {
        return { outletId: String(item.outlet_id), fullDayRate: Number(item.full_day_rate || 0), halfDayRate: Number(item.half_day_rate || 0), validFrom: dateOnly_(item.valid_from) };
      })
    };
  });
}

function masterEmployeesSave_(context, payload, request) {
  requireRole_(context, ["ADMIN"]);
  return runIdempotentWrite_(request, context.user, function (requestId) {
    const employeeId = mdText_(payload.employeeId, "ID karyawan", 80, false);
    const name = mdText_(payload.name, "Nama karyawan", 120, true);
    const phone = mdText_(payload.phone, "Nomor telepon", 40, false);
    const notes = mdText_(payload.notes, "Catatan", 1000, false);
    const active = payload.active !== false;
    const startDate = mdDate_(payload.startDate, "Tanggal mulai", mdToday_());
    const outletIds = Array.isArray(payload.outletIds) ? payload.outletIds.map(String).filter(Boolean) : [];
    if (new Set(outletIds).size !== outletIds.length) throw appError_("VALIDATION_ERROR", "Penugasan lapak tidak boleh berulang.");
    if (active && !outletIds.length) throw appError_("VALIDATION_ERROR", "Pilih minimal satu lapak aktif untuk karyawan.");
    outletIds.forEach(function (id) {
      const outlet = mdFind_("Outlets", "outlet_id", id);
      if (!outlet || !isTrue_(outlet.is_active)) throw appError_("VALIDATION_ERROR", "Salah satu lapak yang dipilih tidak aktif atau tidak ditemukan.");
    });

    const loginIdentifier = normalizeLogin_(payload.loginIdentifier || payload.username || "");
    const passwordInput = payload.initialPassword !== undefined ? payload.initialPassword : payload.password;
    if (passwordInput !== undefined && passwordInput !== null && typeof passwordInput !== "string") {
      throw appError_("VALIDATION_ERROR", "Password awal harus berupa teks.");
    }
    const initialPassword = passwordInput || "";
    const employees = dbReadObjects_("Employees");
    const existing = employeeId ? mdFind_("Employees", "employee_id", employeeId) : null;
    if (employeeId && !existing) throw appError_("NOT_FOUND", "Karyawan tidak ditemukan.");
    if (loginIdentifier) {
      const linkedUser = dbFindOne_("Users", function (row) {
        return normalizeLogin_(row.login_identifier) === loginIdentifier &&
          (!existing || String(row.employee_id) !== String(employeeId));
      });
      if (linkedUser) throw appError_("VALIDATION_ERROR", "Email/username sudah digunakan akun lain.");
    }
    let employeeUser = existing ? dbFindOne_("Users", function (row) { return String(row.employee_id) === String(employeeId); }) : null;
    if (!existing && (!loginIdentifier || !initialPassword)) {
      throw appError_("VALIDATION_ERROR", "Login dan password awal wajib diisi untuk akun karyawan baru.");
    }
    if (!existing && employeeUser) throw appError_("VALIDATION_ERROR", "Akun karyawan sudah ada.");
    if (initialPassword && (initialPassword.length < 10 || initialPassword.length > 256)) {
      throw appError_("VALIDATION_ERROR", "Password awal harus terdiri dari 10–256 karakter.");
    }

    const id = existing ? employeeId : dbNewId_();
    const employeeCode = existing ? String(existing.employee_code) : mdNextCode_("Employees", "employee_code", "KRY");
    const before = existing;
    const nextStatus = active ? "ACTIVE" : "INACTIVE";
    if (existing) {
      dbUpdateRequired_("Employees", "employee_id", id, {
        full_name: name, phone: phone, notes: notes, employment_status: nextStatus,
        start_date: startDate, end_date: active ? "" : mdToday_()
      });
    } else {
      dbAppendObjects_("Employees", [{
        employee_id: id, employee_code: employeeCode, full_name: name,
        phone: phone, employment_status: nextStatus, start_date: startDate,
        end_date: active ? "" : mdToday_(), notes: notes
      }]);
    }

    if (employeeUser) {
      const patch = { display_name: name, is_active: active };
      if (loginIdentifier) patch.login_identifier = loginIdentifier;
      if (initialPassword) {
        const newCredentials = createPasswordHash_(initialPassword);
        patch.password_hash = newCredentials.hash;
        patch.password_salt = newCredentials.salt;

        // Revoke old sessions before saving a new password so an interrupted reset
        // cannot leave sessions authenticated with the previous password.
        const now = serverTimeIso_();
        dbReadObjects_("UserSessions").filter(function (row) { return String(row.user_id) === String(employeeUser.user_id) && !row.revoked_at; }).forEach(function (row) {
          dbUpdateRequired_("UserSessions", "session_id", row.session_id, { revoked_at: now });
        });
      }
      dbUpdateRequired_("Users", "user_id", employeeUser.user_id, patch);
      if (!active && !initialPassword) {
        // Deactivation takes effect on the user row before session cleanup; activeSession_
        // also rejects the now-inactive account if cleanup is interrupted.
        const now = serverTimeIso_();
        dbReadObjects_("UserSessions").filter(function (row) { return String(row.user_id) === String(employeeUser.user_id) && !row.revoked_at; }).forEach(function (row) {
          dbUpdateRequired_("UserSessions", "session_id", row.session_id, { revoked_at: now });
        });
      }
    } else {
      const credentials = createPasswordHash_(String(initialPassword));
      const userId = dbNewId_();
      dbAppendObjects_("Users", [{
        user_id: userId, login_identifier: loginIdentifier, display_name: name,
        role: "EMPLOYEE", employee_id: id, auth_provider: "PASSWORD",
        password_hash: credentials.hash, password_salt: credentials.salt,
        is_active: active, last_login_at: "", created_at: serverTimeIso_()
      }]);
    }

    const currentAccess = dbReadObjects_("EmployeeOutletAccess").filter(function (row) {
      return String(row.employee_id) === String(id) && isTrue_(row.is_active) && (!row.valid_to || dateOnly_(row.valid_to) >= mdToday_());
    });
    currentAccess.forEach(function (row) {
      if (outletIds.indexOf(String(row.outlet_id)) < 0 || !active) {
        dbUpdateRequired_("EmployeeOutletAccess", "access_id", row.access_id, {
          is_active: false, valid_to: mdPreviousDate_(mdToday_())
        });
      }
    });
    if (active) {
      outletIds.forEach(function (outletId, index) {
        const already = currentAccess.some(function (row) { return String(row.outlet_id) === outletId; });
        if (!already) dbAppendObjects_("EmployeeOutletAccess", [{
          access_id: dbNewId_(), employee_id: id, outlet_id: outletId,
          valid_from: mdToday_(), valid_to: "", is_primary: index === 0, is_active: true
        }]);
      });
    }

    if (Array.isArray(payload.payRates)) {
      payload.payRates.forEach(function (rate) {
        const outletId = String(rate.outletId || "");
        if (outletIds.indexOf(outletId) < 0) throw appError_("VALIDATION_ERROR", "Tarif harus terkait lapak yang ditugaskan.");
        const fullDay = mdMoney_(rate.fullDayRate, "Tarif sehari penuh", false);
        const halfDay = mdMoney_(rate.halfDayRate, "Tarif setengah hari", false);
        const validFrom = mdDate_(rate.validFrom, "Tanggal berlaku tarif", mdToday_());
        const oldRate = dbFindOne_("EmployeeCompensationTerms", function (row) {
          return String(row.employee_id) === String(id) && String(row.outlet_id) === outletId && !row.valid_to;
        });
        if (!oldRate || Number(oldRate.full_day_rate) !== fullDay || Number(oldRate.half_day_rate) !== halfDay) {
          if (oldRate) {
            const to = mdPreviousDate_(validFrom);
            dbUpdateRequired_("EmployeeCompensationTerms", "compensation_id", oldRate.compensation_id, { valid_to: to });
          }
          dbAppendObjects_("EmployeeCompensationTerms", [{
            compensation_id: dbNewId_(), employee_id: id, outlet_id: outletId,
            full_day_rate: fullDay, half_day_rate: halfDay, valid_from: validFrom,
            valid_to: "", created_by: context.user.user_id
          }]);
        }
      });
    }

    const saved = { employeeId: id, employeeCode: employeeCode, name: name, status: nextStatus, loginIdentifier: loginIdentifier || (employeeUser ? employeeUser.login_identifier : "") };
    mdAudit_(context.user, existing ? "employee.updated" : "employee.created", "Employees", id, before, saved, requestId);
    return saved;
  });
}

function masterEmployeesDisable_(context, payload, request) {
  requireRole_(context, ["ADMIN"]);
  return runIdempotentWrite_(request, context.user, function (requestId) {
    const employeeId = mdText_(payload.employeeId, "ID karyawan", 80, true);
    const reason = mdText_(payload.reason, "Alasan penonaktifan", 500, true);
    const employee = mdFind_("Employees", "employee_id", employeeId);
    if (!employee) throw appError_("NOT_FOUND", "Karyawan tidak ditemukan.");
    const now = serverTimeIso_();
    dbUpdateRequired_("Employees", "employee_id", employeeId, { employment_status: "INACTIVE", end_date: mdToday_(), notes: [employee.notes, "Nonaktif: " + reason].filter(Boolean).join("\n") });
    const user = dbFindOne_("Users", function (row) { return String(row.employee_id) === employeeId; });
    if (user) {
      dbUpdateRequired_("Users", "user_id", user.user_id, { is_active: false });
      dbReadObjects_("UserSessions").filter(function (row) { return String(row.user_id) === String(user.user_id) && !row.revoked_at; }).forEach(function (row) {
        dbUpdateRequired_("UserSessions", "session_id", row.session_id, { revoked_at: now });
      });
    }
    dbReadObjects_("EmployeeOutletAccess").filter(function (row) { return String(row.employee_id) === employeeId && isTrue_(row.is_active); }).forEach(function (row) {
      dbUpdateRequired_("EmployeeOutletAccess", "access_id", row.access_id, { is_active: false, valid_to: mdToday_() });
    });
    mdAudit_(context.user, "employee.disabled", "Employees", employeeId, employee, { reason: reason }, requestId);
    return { employeeId: employeeId, status: "INACTIVE" };
  });
}

function masterProductsList_(context, payload) {
  const activeOnly = payload.activeOnly !== false;
  return dbReadObjects_("Products").filter(function (row) {
    return !activeOnly || isTrue_(row.is_active);
  }).map(function (row) {
    return { productId: String(row.product_id), code: String(row.product_code), name: String(row.product_name), unit: String(row.unit_label), defaultSellingPrice: Number(row.default_selling_price || 0), active: isTrue_(row.is_active), sortOrder: Number(row.sort_order || 0) };
  }).sort(function (a, b) { return a.sortOrder - b.sortOrder || a.name.localeCompare(b.name); });
}

function masterProductsSave_(context, payload, request) {
  requireRole_(context, ["ADMIN"]);
  return runIdempotentWrite_(request, context.user, function (requestId) {
    const productId = mdText_(payload.productId, "ID produk", 80, false);
    const name = mdText_(payload.name, "Nama produk", 120, true);
    const unit = mdText_(payload.unit, "Satuan", 30, true);
    const category = mdText_(payload.category, "Kategori produk", 80, false);
    const price = mdMoney_(payload.defaultSellingPrice, "Harga jual", true);
    const existing = productId ? mdFind_("Products", "product_id", productId) : null;
    if (productId && !existing) throw appError_("NOT_FOUND", "Produk tidak ditemukan.");
    mdEnsureUnique_("Products", "product_name", name, "product_id", productId);
    const id = existing ? productId : dbNewId_();
    const code = existing ? String(existing.product_code) : mdNextCode_("Products", "product_code", "PRD");
    const active = payload.active === undefined ? true : payload.active !== false;
    if (existing) {
      dbUpdateRequired_("Products", "product_id", id, { product_name: name, category: category, unit_label: unit, default_selling_price: price, is_active: active });
    } else {
      dbAppendObjects_("Products", [{
        product_id: id, product_code: code, product_name: name, category: category,
        default_selling_price: price, unit_label: unit, is_active: active,
        sort_order: dbReadObjects_("Products").length + 1
      }]);
    }
    const saved = { productId: id, code: code, name: name, category: category, unit: unit, defaultSellingPrice: price, active: active };
    mdAudit_(context.user, existing ? "product.updated" : "product.created", "Products", id, existing, saved, requestId);
    return saved;
  });
}

function masterProductsArchive_(context, payload, request) {
  requireRole_(context, ["ADMIN"]);
  return runIdempotentWrite_(request, context.user, function (requestId) {
    const id = mdText_(payload.productId, "ID produk", 80, true);
    const reason = mdText_(payload.reason, "Alasan arsip", 500, true);
    const product = mdFind_("Products", "product_id", id);
    if (!product) throw appError_("NOT_FOUND", "Produk tidak ditemukan.");
    dbUpdateRequired_("Products", "product_id", id, { is_active: false });
    mdAudit_(context.user, "product.archived", "Products", id, product, { reason: reason }, requestId);
    return { productId: id, active: false };
  });
}

function masterSuppliersList_(context, payload) {
  const activeOnly = payload.activeOnly !== false;
  return dbReadObjects_("Suppliers").filter(function (row) {
    return !activeOnly || isTrue_(row.is_active);
  }).map(function (row) {
    return { supplierId: String(row.supplier_id), name: String(row.supplier_name), phone: String(row.phone || ""), address: String(row.address || ""), supplierType: String(row.supplier_type), active: isTrue_(row.is_active) };
  }).sort(function (a, b) { return a.name.localeCompare(b.name); });
}

function masterSuppliersSave_(context, payload, request) {
  requireRole_(context, ["ADMIN"]);
  return runIdempotentWrite_(request, context.user, function (requestId) {
    const supplierId = mdText_(payload.supplierId, "ID supplier", 80, false);
    const name = mdText_(payload.name, "Nama supplier", 120, true);
    const phone = mdText_(payload.phone, "Nomor telepon", 40, false);
    const address = mdText_(payload.address, "Alamat", 300, false);
    const supplierType = payload.supplierType === "OWNER_REFERENCE" ? "OWNER_REFERENCE" : "EXTERNAL";
    const existing = supplierId ? mdFind_("Suppliers", "supplier_id", supplierId) : null;
    if (supplierId && !existing) throw appError_("NOT_FOUND", "Supplier tidak ditemukan.");
    mdEnsureUnique_("Suppliers", "supplier_name", name, "supplier_id", supplierId);
    const id = existing ? supplierId : dbNewId_();
    const active = payload.active === undefined ? true : payload.active !== false;
    if (existing) dbUpdateRequired_("Suppliers", "supplier_id", id, { supplier_name: name, phone: phone, address: address, supplier_type: supplierType, is_active: active });
    else dbAppendObjects_("Suppliers", [{ supplier_id: id, supplier_name: name, phone: phone, address: address, supplier_type: supplierType, is_active: active }]);
    const saved = { supplierId: id, name: name, phone: phone, address: address, supplierType: supplierType, active: active };
    mdAudit_(context.user, existing ? "supplier.updated" : "supplier.created", "Suppliers", id, existing, saved, requestId);
    return saved;
  });
}

function masterSuppliersArchive_(context, payload, request) {
  requireRole_(context, ["ADMIN"]);
  return runIdempotentWrite_(request, context.user, function (requestId) {
    const id = mdText_(payload.supplierId, "ID supplier", 80, true);
    const reason = mdText_(payload.reason, "Alasan arsip", 500, true);
    const supplier = mdFind_("Suppliers", "supplier_id", id);
    if (!supplier) throw appError_("NOT_FOUND", "Supplier tidak ditemukan.");
    dbUpdateRequired_("Suppliers", "supplier_id", id, { is_active: false });
    mdAudit_(context.user, "supplier.archived", "Suppliers", id, supplier, { reason: reason }, requestId);
    return { supplierId: id, active: false };
  });
}

function masterAgreementsList_(context, payload) {
  const products = dbReadObjects_("Products");
  const suppliers = dbReadObjects_("Suppliers");
  return dbReadObjects_("ProductSupplierTerms").filter(function (row) {
    if (!isTrue_(row.is_active)) return false;
    if (payload.productId && String(row.product_id) !== String(payload.productId)) return false;
    if (payload.supplierId && String(row.supplier_id) !== String(payload.supplierId)) return false;
    return true;
  }).map(function (row) {
    const product = products.filter(function (item) { return String(item.product_id) === String(row.product_id); })[0];
    const supplier = suppliers.filter(function (item) { return String(item.supplier_id) === String(row.supplier_id); })[0];
    return {
      agreementId: String(row.terms_id), productId: String(row.product_id),
      productName: product ? String(product.product_name) : "(produk tidak ditemukan)",
      supplierId: String(row.supplier_id || ""), supplierName: supplier ? String(supplier.supplier_name) : "Tanpa supplier eksternal",
      procurementType: String(row.procurement_type),
      purchaseCost: row.capital_unit_cost === "" ? null : Number(row.capital_unit_cost || 0),
      supplierEntitlement: row.supplier_entitlement_per_unit === "" ? null : Number(row.supplier_entitlement_per_unit || 0),
      paymentResponsible: String(row.payment_responsible),
      leftoverPolicy: String(row.leftover_policy), effectiveFrom: dateOnly_(row.valid_from), effectiveTo: dateOnly_(row.valid_to)
    };
  });
}

function masterAgreementsSave_(context, payload, request) {
  requireRole_(context, ["ADMIN"]);
  return runIdempotentWrite_(request, context.user, function (requestId) {
    const productId = mdText_(payload.productId, "Produk", 80, true);
    const product = mdFind_("Products", "product_id", productId);
    if (!product || !isTrue_(product.is_active)) throw appError_("VALIDATION_ERROR", "Pilih produk yang aktif.");
    let procurementType = String(payload.procurementType || "").toUpperCase();
    if (procurementType === "CONSIGNMENT") procurementType = "TITIP_JUAL";
    if (["BUY_PUTUS", "TITIP_JUAL"].indexOf(procurementType) < 0) throw appError_("VALIDATION_ERROR", "Jenis pengadaan tidak valid.");
    const supplierId = mdText_(payload.supplierId, "Supplier", 80, false);
    const supplier = supplierId ? mdFind_("Suppliers", "supplier_id", supplierId) : null;
    if (supplierId && (!supplier || !isTrue_(supplier.is_active))) throw appError_("VALIDATION_ERROR", "Supplier tidak ditemukan atau tidak aktif.");
    if (procurementType === "TITIP_JUAL" && !supplier) throw appError_("VALIDATION_ERROR", "Titip Jual wajib memiliki supplier.");
    const purchaseCost = procurementType === "BUY_PUTUS" ? mdMoney_(payload.purchaseCost !== undefined ? payload.purchaseCost : payload.capitalUnitCost, "Modal beli per unit", true) : "";
    const supplierEntitlement = procurementType === "TITIP_JUAL" ? mdMoney_(payload.supplierEntitlement !== undefined ? payload.supplierEntitlement : payload.supplierEntitlementPerUnit, "Hak supplier per unit", true) : "";
    let leftoverPolicy = String(payload.leftoverPolicy || (procurementType === "BUY_PUTUS" ? "EXPIRE_AT_CLOSE" : "CARRY_ALLOWED")).toUpperCase();
    if (procurementType === "BUY_PUTUS") leftoverPolicy = "EXPIRE_AT_CLOSE";
    if (["CARRY_ALLOWED", "EXPIRE_AT_CLOSE"].indexOf(leftoverPolicy) < 0) throw appError_("VALIDATION_ERROR", "Kebijakan sisa tidak valid.");
    const validFrom = mdDate_(payload.effectiveFrom || payload.validFrom, "Tanggal mulai kesepakatan", mdToday_());
    const agreementId = mdText_(payload.agreementId, "ID kesepakatan", 80, false);
    const existing = agreementId ? mdFind_("ProductSupplierTerms", "terms_id", agreementId) : null;
    if (agreementId && !existing) throw appError_("NOT_FOUND", "Kesepakatan tidak ditemukan.");

    const otherActive = dbReadObjects_("ProductSupplierTerms").filter(function (row) {
      return isTrue_(row.is_active) && String(row.product_id) === productId &&
        String(row.supplier_id || "") === supplierId &&
        (!existing || String(row.terms_id) !== String(existing.terms_id));
    });
    otherActive.forEach(function (row) {
      dbUpdateRequired_("ProductSupplierTerms", "terms_id", row.terms_id, { is_active: false, valid_to: mdPreviousDate_(validFrom) });
    });
    if (existing && isTrue_(existing.is_active)) {
      dbUpdateRequired_("ProductSupplierTerms", "terms_id", existing.terms_id, { is_active: false, valid_to: mdPreviousDate_(validFrom) });
    }

    const id = dbNewId_();
    const savedRow = {
      terms_id: id, product_id: productId, supplier_id: supplierId,
      procurement_type: procurementType,
      capital_unit_cost: purchaseCost,
      supplier_entitlement_per_unit: supplierEntitlement,
      payment_responsible: procurementType === "BUY_PUTUS" ? "OWNER" : (String(payload.paymentResponsible || "OUTLET").toUpperCase() === "OWNER" ? "OWNER" : "OUTLET"),
      leftover_policy: leftoverPolicy,
      damage_at_outlet_responsible: procurementType === "BUY_PUTUS" ? "BUSINESS" : "OUTLET",
      damage_before_acceptance_responsible: procurementType === "BUY_PUTUS" ? "BUSINESS" : "SUPPLIER",
      valid_from: validFrom, valid_to: "", is_active: true
    };
    dbAppendObjects_("ProductSupplierTerms", [savedRow]);
    const saved = {
      agreementId: id, productId: productId, supplierId: supplierId,
      procurementType: procurementType, purchaseCost: purchaseCost === "" ? null : Number(purchaseCost),
      supplierEntitlement: supplierEntitlement === "" ? null : Number(supplierEntitlement),
      leftoverPolicy: leftoverPolicy, effectiveFrom: validFrom
    };
    mdAudit_(context.user, "agreement.created", "ProductSupplierTerms", id, existing, saved, requestId);
    return saved;
  });
}

function masterAgreementsDeactivate_(context, payload, request) {
  requireRole_(context, ["ADMIN"]);
  return runIdempotentWrite_(request, context.user, function (requestId) {
    const id = mdText_(payload.agreementId, "ID kesepakatan", 80, true);
    const effectiveDate = mdDate_(payload.effectiveDate, "Tanggal akhir", mdToday_());
    const reason = mdText_(payload.reason, "Alasan", 500, true);
    const row = mdFind_("ProductSupplierTerms", "terms_id", id);
    if (!row) throw appError_("NOT_FOUND", "Kesepakatan tidak ditemukan.");
    dbUpdateRequired_("ProductSupplierTerms", "terms_id", id, { is_active: false, valid_to: effectiveDate });
    mdAudit_(context.user, "agreement.deactivated", "ProductSupplierTerms", id, row, { effectiveDate: effectiveDate, reason: reason }, requestId);
    return { agreementId: id, active: false, effectiveTo: effectiveDate };
  });
}
