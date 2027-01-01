/*
 * Customer orders. Payment handling remains intentionally separate because DP,
 * settlement, refunds and revenue recognition are unresolved in PRD v1.0.
 */
function orderEvent_(orderId, eventType, oldValue, newValue, note, user, requestId) {
  dbAppendObjects_("OrderEvents", [{
    order_event_id: dbNewId_(), order_id: orderId, event_type: eventType,
    old_value: oldValue || "", new_value: newValue || "",
    note: note || "", created_by: user.user_id,
    created_at: serverTimeIso_(), request_id: requestId
  }]);
}

function orderCanAccess_(context, order) {
  if (String(context.user.role) === "ADMIN") return true;
  return employeeCanAccessOutlet_(context.user, order.outlet_id);
}

function ordersCreate_(context, payload, request) {
  return runIdempotentWrite_(request, context.user, function (requestId) {
    const outletId = mdText_(payload.outletId, "Lapak", 80, true);
    const outlet = assertOutletAccess_(context, outletId);
    const customerName = mdText_(payload.customerName, "Nama pelanggan", 120, true);
    const customerPhone = mdText_(payload.customerPhone, "Nomor pelanggan", 40, true);
    const dueAt = mdText_(payload.dueAt, "Jadwal pemenuhan", 40, true);
    const fulfillmentMethod = String(payload.fulfillmentMethod || "PICKUP").toUpperCase();
    if (["PICKUP", "DELIVERY"].indexOf(fulfillmentMethod) < 0) throw appError_("VALIDATION_ERROR", "Metode pemenuhan harus ambil di lapak atau diantar.");
    const deliveryAddress = mdText_(payload.deliveryAddress, "Alamat pengantaran", 500, false);
    if (fulfillmentMethod === "DELIVERY" && !deliveryAddress) throw appError_("VALIDATION_ERROR", "Alamat pengantaran wajib diisi.");
    const lines = Array.isArray(payload.items) ? payload.items : [];
    if (!lines.length) throw appError_("VALIDATION_ERROR", "Pesanan harus memiliki minimal satu produk.");
    const day = opEnsureOutletDay_(context, outletId, mdToday_());
    const usedReceipts = {};
    let totalAmount = 0;
    let ownerLineCount = 0;
    let stockLineCount = 0;
    const prepared = [];
    lines.forEach(function (line) {
      const productId = mdText_(line.productId, "Produk pesanan", 80, true);
      const product = mdFind_("Products", "product_id", productId);
      if (!product || !isTrue_(product.is_active)) throw appError_("VALIDATION_ERROR", "Produk pesanan tidak aktif atau tidak ditemukan.");
      const quantity = opPositiveInteger_(line.quantity, "Jumlah pesanan");
      const price = line.unitPrice === undefined || line.unitPrice === "" ? Number(product.default_selling_price || 0) : mdMoney_(line.unitPrice, "Harga satuan", true);
      const source = String(line.fulfillmentSource || "OUTLET_STOCK").toUpperCase();
      if (["OUTLET_STOCK", "OWNER_SUPPLIED"].indexOf(source) < 0) throw appError_("VALIDATION_ERROR", "Sumber pemenuhan pesanan tidak valid.");
      let receipt = null;
      let supplier = null;
      let terms = null;
      if (source === "OUTLET_STOCK") {
        const receiptId = mdText_(line.stockReceiptId, "Sumber stok", 80, true);
        receipt = mdFind_("StockReceipts", "receipt_id", receiptId);
        if (!receipt || String(receipt.outlet_id) !== outletId || String(receipt.product_id) !== productId) throw appError_("VALIDATION_ERROR", "Sumber stok tidak cocok dengan produk dan lapak pesanan.");
        usedReceipts[receiptId] = (usedReceipts[receiptId] || 0) + quantity;
        if (usedReceipts[receiptId] > opStockBalance_(receiptId)) throw appError_("INSUFFICIENT_STOCK", "Stok tidak cukup untuk memenuhi pesanan.");
        stockLineCount += 1;
      } else {
        const supplierId = mdText_(line.supplierId, "Supplier penyedia", 80, false);
        const termsId = mdText_(line.termsId, "Kesepakatan", 80, false);
        if (supplierId) {
          supplier = mdFind_("Suppliers", "supplier_id", supplierId);
          if (!supplier || !isTrue_(supplier.is_active)) throw appError_("VALIDATION_ERROR", "Supplier untuk pesanan tidak aktif atau tidak ditemukan.");
        }
        if (termsId) {
          terms = mdFind_("ProductSupplierTerms", "terms_id", termsId);
          if (!terms || String(terms.product_id) !== productId || (supplierId && String(terms.supplier_id || "") !== supplierId)) {
            throw appError_("VALIDATION_ERROR", "Kesepakatan supplier tidak cocok dengan produk pesanan.");
          }
        }
        ownerLineCount += 1;
      }
      totalAmount += quantity * price;
      prepared.push({
        product: product, quantity: quantity, price: price, lineTotal: quantity * price,
        source: source, receipt: receipt, supplier: supplier, terms: terms
      });
    });
    const provisionSource = stockLineCount && ownerLineCount ? "MIXED" : (stockLineCount ? "OUTLET_STOCK" : "OWNER_SUPPLIED");
    const orderId = dbNewId_();
    const orderCode = mdNextCode_("CustomerOrders", "order_code", "ORD");
    const createdAt = serverTimeIso_();
    dbAppendObjects_("CustomerOrders", [{
      order_id: orderId, order_code: orderCode, customer_name: customerName,
      customer_phone: customerPhone, outlet_id: outletId, provision_source: provisionSource,
      fulfillment_method: fulfillmentMethod, delivery_address: deliveryAddress,
      requested_at: createdAt, due_at: dueAt, status: "NEW",
      payment_status: "UNSET", cancel_supplier_confirmation: "NOT_REQUIRED", outlet_day_id: day.outlet_day_id,
      created_by: context.user.user_id, request_id: requestId,
      supplier_production_status: "NOT_STARTED", cancellation_reason: "",
      cancelled_at: "", total_amount: totalAmount
    }]);
    prepared.forEach(function (item) {
      const lineId = dbNewId_();
      const receipt = item.receipt;
      dbAppendObjects_("CustomerOrderLines", [{
        order_line_id: lineId, order_id: orderId, product_id: item.product.product_id,
        qty: item.quantity, unit_price_snapshot: item.price, line_total: item.lineTotal,
        fulfillment_source: item.source,
        supplier_id: receipt ? receipt.supplier_id : (item.supplier ? item.supplier.supplier_id : (item.terms ? item.terms.supplier_id : "")),
        terms_id: receipt ? receipt.terms_id : (item.terms ? item.terms.terms_id : ""),
        request_id: requestId, stock_receipt_id: receipt ? receipt.receipt_id : "",
        qty_reserved: receipt ? item.quantity : 0
      }]);
      if (receipt) {
        dbAppendObjects_("StockMovements", [{
          stock_movement_id: dbNewId_(), receipt_id: receipt.receipt_id,
          outlet_day_id: day.outlet_day_id, movement_type: "ORDER_RESERVED",
          qty_delta: -item.quantity, reference_type: "CUSTOMER_ORDER",
          reference_id: orderId, reason: "Stok direservasi untuk pesanan " + orderCode,
          created_by: context.user.user_id, created_at: serverTimeIso_(),
          request_id: requestId, damage_stage: "", responsible_party: ""
        }]);
      }
    });
    orderEvent_(orderId, "CREATED", "", "NEW", "Pesanan dibuat.", context.user, requestId);
    auditLog_(context.user.user_id, "orders.created", "CustomerOrders", orderId, null, { orderCode: orderCode, totalAmount: totalAmount, provisionSource: provisionSource }, requestId);
    return { orderId: orderId, orderCode: orderCode, totalAmount: totalAmount, provisionSource: provisionSource, status: "NEW", paymentStatus: "UNSET" };
  });
}

function ordersList_(context, payload) {
  const outletId = mdText_(payload.outletId, "Lapak", 80, false);
  const fromDate = mdDate_(payload.fromDate, "Tanggal awal", "2000-01-01");
  const toDate = mdDate_(payload.toDate, "Tanggal akhir", "9999-12-31");
  if (fromDate > toDate) throw appError_("VALIDATION_ERROR", "Tanggal awal tidak boleh melebihi tanggal akhir.");

  const requestedLimit = payload.limit === undefined || payload.limit === "" ? 50 : Number(payload.limit);
  const requestedOffset = payload.offset === undefined || payload.offset === "" ? 0 : Number(payload.offset);
  if (!Number.isSafeInteger(requestedLimit) || requestedLimit < 1) throw appError_("VALIDATION_ERROR", "Batas pesanan tidak valid.");
  if (!Number.isSafeInteger(requestedOffset) || requestedOffset < 0) throw appError_("VALIDATION_ERROR", "Posisi halaman pesanan tidak valid.");
  const limit = Math.min(requestedLimit, 100);
  const offset = requestedOffset;

  const isAdmin = String(context.user.role) === "ADMIN";
  const allowedOutletIds = isAdmin ? null : employeeAccessibleOutletIds_(context.user);
  const filteredOrders = opReadCommitted_("CustomerOrders").filter(function (order) {
    if (!isAdmin && allowedOutletIds[String(order.outlet_id)] !== true) return false;
    if (outletId && String(order.outlet_id) !== outletId) return false;
    const date = String(order.requested_at || "").slice(0, 10);
    if (date < fromDate || date > toDate) return false;
    if (payload.status && String(order.status) !== String(payload.status)) return false;
    return true;
  }).sort(function (a, b) { return String(a.due_at).localeCompare(String(b.due_at)); });

  const total = filteredOrders.length;
  const pageOrders = filteredOrders.slice(offset, offset + limit);
  const pageOrderIds = Object.create(null);
  pageOrders.forEach(function (row) { pageOrderIds[String(row.order_id)] = true; });

  const outletById = Object.create(null);
  const productById = Object.create(null);
  const linesByOrder = Object.create(null);
  dbReadObjects_("Outlets").forEach(function (row) { outletById[String(row.outlet_id)] = row; });
  dbReadObjects_("Products").forEach(function (row) { productById[String(row.product_id)] = row; });
  if (pageOrders.length) {
    opReadCommitted_("CustomerOrderLines").forEach(function (row) {
      const orderId = String(row.order_id);
      if (!pageOrderIds[orderId]) return;
      if (!linesByOrder[orderId]) linesByOrder[orderId] = [];
      linesByOrder[orderId].push(row);
    });
  }

  const orders = pageOrders.map(function (order) {
    const outlet = outletById[String(order.outlet_id)];
    const orderLines = (linesByOrder[String(order.order_id)] || []).map(function (line) {
      const product = productById[String(line.product_id)];
      return {
        orderLineId: String(line.order_line_id), productId: String(line.product_id),
        productName: product ? String(product.product_name) : "",
        quantity: Number(line.qty || 0), unitPrice: Number(line.unit_price_snapshot || 0),
        lineTotal: Number(line.line_total || 0), fulfillmentSource: String(line.fulfillment_source),
        supplierId: String(line.supplier_id || ""), termsId: String(line.terms_id || ""),
        stockReceiptId: String(line.stock_receipt_id || ""), quantityReserved: Number(line.qty_reserved || 0)
      };
    });
    return {
      orderId: String(order.order_id), orderCode: String(order.order_code),
      customerName: String(order.customer_name), customerPhone: String(order.customer_phone),
      outletId: String(order.outlet_id), outletName: outlet ? String(outlet.outlet_name) : "",
      provisionSource: String(order.provision_source), fulfillmentMethod: String(order.fulfillment_method),
      deliveryAddress: String(order.delivery_address || ""), requestedAt: String(order.requested_at),
      dueAt: String(order.due_at), status: String(order.status), paymentStatus: String(order.payment_status),
      supplierProductionStatus: String(order.supplier_production_status || "NOT_STARTED"),
      cancelSupplierConfirmation: String(order.cancel_supplier_confirmation || ""),
      totalAmount: Number(order.total_amount || 0), cancellationReason: String(order.cancellation_reason || ""),
      lines: orderLines
    };
  });

  return {
    orders: orders,
    page: { limit: limit, offset: offset, total: total, hasMore: offset + orders.length < total }
  };
}
function ordersUpdateStatus_(context, payload, request) {
  return runIdempotentWrite_(request, context.user, function (requestId) {
    const orderId = mdText_(payload.orderId, "ID pesanan", 80, true);
    const nextStatus = String(payload.status || "").toUpperCase();
    const note = mdText_(payload.note, "Catatan status", 500, false);
    const order = mdFind_("CustomerOrders", "order_id", orderId);
    if (!order || !orderCanAccess_(context, order)) throw appError_("NOT_FOUND", "Pesanan tidak ditemukan atau tidak dapat diakses.");
    const transitions = {
      NEW: ["WAITING_CONFIRMATION", "CONFIRMED", "PREPARING"],
      WAITING_CONFIRMATION: ["CONFIRMED"],
      CONFIRMED: ["PREPARING"],
      PREPARING: ["SUPPLIER_MADE", "READY_PICKUP", "READY_DELIVERY"],
      SUPPLIER_MADE: ["READY_PICKUP", "READY_DELIVERY"],
      READY_PICKUP: ["COMPLETED"],
      READY_DELIVERY: ["COMPLETED"]
    };
    if (!transitions[String(order.status)] || transitions[String(order.status)].indexOf(nextStatus) < 0) {
      throw appError_("INVALID_TRANSITION", "Perubahan status pesanan tidak diizinkan.");
    }
    if (nextStatus === "SUPPLIER_MADE" && String(order.provision_source) === "OUTLET_STOCK") {
      throw appError_("VALIDATION_ERROR", "Pesanan dari stok lapak tidak menggunakan status produksi supplier.");
    }
    if (nextStatus === "READY_PICKUP" && order.fulfillment_method !== "PICKUP") throw appError_("VALIDATION_ERROR", "Pesanan ini dijadwalkan untuk pengantaran, bukan pengambilan.");
    if (nextStatus === "READY_DELIVERY" && order.fulfillment_method !== "DELIVERY") throw appError_("VALIDATION_ERROR", "Pesanan ini dijadwalkan untuk pengambilan, bukan pengantaran.");
    // Financial recognition for customer orders remains intentionally inactive:
    // PRD v1.0 leaves DP, settlement, refunds and revenue recognition unresolved.
    const production = nextStatus === "SUPPLIER_MADE" ? "MADE" : String(order.supplier_production_status || "NOT_STARTED");
    dbUpdateByKey_("CustomerOrders", "order_id", orderId, {
      status: nextStatus, supplier_production_status: production
    });
    orderEvent_(orderId, "STATUS_CHANGED", String(order.status), nextStatus, note, context.user, requestId);
    auditLog_(context.user.user_id, "orders.status.changed", "CustomerOrders", orderId, { status: order.status }, { status: nextStatus }, requestId);
    return { orderId: orderId, orderCode: String(order.order_code), status: nextStatus, supplierProductionStatus: production };
  });
}

function ordersCancel_(context, payload, request) {
  return runIdempotentWrite_(request, context.user, function (requestId) {
    const orderId = mdText_(payload.orderId, "ID pesanan", 80, true);
    const reason = mdText_(payload.reason, "Alasan pembatalan", 500, true);
    const confirmation = String(payload.supplierConfirmation || "").toUpperCase();
    const order = mdFind_("CustomerOrders", "order_id", orderId);
    if (!order || !orderCanAccess_(context, order)) throw appError_("NOT_FOUND", "Pesanan tidak ditemukan atau tidak dapat diakses.");
    if (["COMPLETED", "CANCELLED"].indexOf(String(order.status)) >= 0) throw appError_("INVALID_TRANSITION", "Pesanan sudah selesai atau sudah dibatalkan.");
    if (String(order.supplier_production_status) === "MADE" || String(order.status) === "SUPPLIER_MADE") {
      throw appError_("ORDER_CANNOT_CANCEL", "Pesanan tidak dapat dibatalkan karena supplier sudah membuat barang.");
    }
    const lines = opReadCommitted_("CustomerOrderLines").filter(function (row) { return String(row.order_id) === orderId; });
    const needsSupplierConfirmation = lines.some(function (row) { return String(row.fulfillment_source) === "OWNER_SUPPLIED" && String(row.supplier_id || ""); });
    if (needsSupplierConfirmation && confirmation !== "CONFIRMED") {
      throw appError_("SUPPLIER_CONFIRMATION_REQUIRED", "Pembatalan pesanan Owner-supplied harus menunggu konfirmasi supplier. Catat konfirmasi sebelum membatalkan.");
    }
    lines.forEach(function (line) {
      if (!line.stock_receipt_id || Number(line.qty_reserved || 0) <= 0) return;
      const day = order.outlet_day_id ? mdFind_("OutletDays", "outlet_day_id", order.outlet_day_id) : opFindOutletDay_(order.outlet_id, mdToday_());
      dbAppendObjects_("StockMovements", [{
        stock_movement_id: dbNewId_(), receipt_id: line.stock_receipt_id,
        outlet_day_id: day ? day.outlet_day_id : "",
        movement_type: "ORDER_RESERVATION_RELEASE", qty_delta: Number(line.qty_reserved || 0),
        reference_type: "CUSTOMER_ORDER", reference_id: orderId,
        reason: "Reservasi stok dilepas karena pesanan dibatalkan",
        created_by: context.user.user_id, created_at: serverTimeIso_(),
        request_id: requestId, damage_stage: "", responsible_party: ""
      }]);
    });
    dbUpdateByKey_("CustomerOrders", "order_id", orderId, {
      status: "CANCELLED",
      cancel_supplier_confirmation: needsSupplierConfirmation ? "CONFIRMED" : "NOT_REQUIRED",
      cancellation_reason: reason, cancelled_at: serverTimeIso_()
    });
    orderEvent_(orderId, "CANCELLED", String(order.status), "CANCELLED", reason + (needsSupplierConfirmation ? " | Konfirmasi supplier: " + confirmation : ""), context.user, requestId);
    auditLog_(context.user.user_id, "orders.cancelled", "CustomerOrders", orderId, { status: order.status }, { status: "CANCELLED", reason: reason }, requestId);
    return { orderId: orderId, orderCode: String(order.order_code), status: "CANCELLED", releasedStockLines: lines.filter(function (row) { return row.stock_receipt_id; }).length };
  });
}
