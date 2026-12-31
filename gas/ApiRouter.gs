
function bridgeDispatch(request) {
  let requestId = request && typeof request.requestId === "string" ? request.requestId : null;
  try {
    validateRequest_(request);
    const data = routeRequest_(request);
    return successResponse_(request.requestId, data);
  } catch (error) {
    return failureResponse_(requestId, error);
  }
}

function validateRequest_(request) {
  if (!request || typeof request !== "object" || Array.isArray(request)) throw appError_("INVALID_REQUEST", "Format request tidak valid.");
  if (request.protocolVersion !== APP_CONFIG.PROTOCOL_VERSION) throw appError_("INVALID_REQUEST", "Versi protokol tidak didukung.");
  if (typeof request.requestId !== "string" || !/^[A-Za-z0-9-]{12,100}$/.test(request.requestId)) throw appError_("INVALID_REQUEST", "Request ID tidak valid.");
  if (typeof request.action !== "string" || request.action.length > 100) throw appError_("INVALID_REQUEST", "Nama action tidak valid.");
  let serialized;
  try { serialized = JSON.stringify(request); }
  catch (error) { throw appError_("INVALID_REQUEST", "Request tidak dapat dibaca sebagai JSON."); }
  if (serialized.length > APP_CONFIG.MAX_REQUEST_CHARS) throw appError_("INVALID_REQUEST", "Ukuran request terlalu besar.");
  if (request.payload !== undefined && (request.payload === null || typeof request.payload !== "object" || Array.isArray(request.payload))) throw appError_("INVALID_REQUEST", "Payload harus berupa object.");
  if (!Object.prototype.hasOwnProperty.call(API_ACTIONS, request.action)) throw appError_("INVALID_REQUEST", "Action tidak dikenal.");
}

function routeRequest_(request) {
  const action = request.action;
  if (action === "auth.login") return authLogin_(request.payload || {}, request.requestId);

  const context = activeSession_(request.sessionToken);
  // Internal metadata is attached only after session validation. It is excluded from payload hashing.
  request._authSessionId = String(context.session.session_id);
  request._authUserId = String(context.user.user_id);
  const definition = API_ACTIONS[action];
  if (definition.roles.indexOf(String(context.user.role)) < 0) throw appError_("FORBIDDEN", "Anda tidak memiliki izin untuk tindakan ini.");

  if (action === "auth.logout") return authLogout_(context, request.requestId);
  if (action === "auth.me") return authMe_(context);
  if (action === "auth.changePassword") return authChangePassword_(context, request.payload || {}, request.requestId);
  if (action === "operations.status.get") return operationStatusGet_(context, request.payload || {});
  if (action === "operations.recovery.list") return operationRecoveryList_(context, request.payload || {});
  if (action === "app.bootstrap") return appBootstrap_(context);
  if (action === "outlets.list") return { outlets: masterOutletsList_(context, request.payload || {}) };
  if (action === "outlets.save") return masterOutletsSave_(context, request.payload || {}, request);
  if (action === "employees.list") return { employees: masterEmployeesList_(context, request.payload || {}) };
  if (action === "employees.save") return masterEmployeesSave_(context, request.payload || {}, request);
  if (action === "employees.disable") return masterEmployeesDisable_(context, request.payload || {}, request);
  if (action === "products.list") return { products: masterProductsList_(context, request.payload || {}) };
  if (action === "products.save") return masterProductsSave_(context, request.payload || {}, request);
  if (action === "products.archive") return masterProductsArchive_(context, request.payload || {}, request);
  if (action === "suppliers.list") return { suppliers: masterSuppliersList_(context, request.payload || {}) };
  if (action === "suppliers.save") return masterSuppliersSave_(context, request.payload || {}, request);
  if (action === "suppliers.archive") return masterSuppliersArchive_(context, request.payload || {}, request);
  if (action === "agreements.list") return { agreements: masterAgreementsList_(context, request.payload || {}) };
  if (action === "agreements.save") return masterAgreementsSave_(context, request.payload || {}, request);
  if (action === "agreements.deactivate") return masterAgreementsDeactivate_(context, request.payload || {}, request);

  if (action === "attendance.clockIn") return opAttendanceClockIn_(context, request.payload || {}, request);
  if (action === "attendance.clockOut") return opAttendanceClockOut_(context, request.payload || {}, request);
  if (action === "attendance.mine") return { attendances: opAttendanceMine_(context, request.payload || {}) };
  if (action === "attendance.list") return { attendances: opAttendanceList_(context, request.payload || {}) };
  if (action === "stock.plan.get") return opStockPlanGet_(context, request.payload || {});
  if (action === "stock.plan.save") return opStockPlanSave_(context, request.payload || {}, request);
  if (action === "stock.receive") return opStockReceive_(context, request.payload || {}, request);
  if (action === "stock.available") return opStockAvailable_(context, request.payload || {});
  if (action === "stock.damage.record") return opStockDamage_(context, request.payload || {}, request);
  if (action === "sales.draft.get") return opSalesDraftGet_(context, request.payload || {});
  if (action === "sales.draft.save") return opSalesDraftSave_(context, request.payload || {}, request);
  if (action === "dailyReport.stockDisposition.save") return opStockDispositionSave_(context, request.payload || {}, request);
  if (action === "dailyReport.submit") return opDailyReportSubmit_(context, request.payload || {}, request);
  if (action === "dailyReport.review") return opDailyReportReview_(context, request.payload || {});
  if (action === "dailyReport.approve") return opDailyReportApprove_(context, request.payload || {}, request);
  if (action === "dailyReport.reject") return opDailyReportReject_(context, request.payload || {}, request);
  if (action === "reports.daily.list") return { reports: opReportsDailyList_(context, request.payload || {}) };
  if (action === "reports.supplier.get") return opReportsSupplierGet_(context, request.payload || {});

  if (action === "expenseCategories.list") return { categories: financeExpenseCategoriesList_(context) };
  if (action === "expenseCategories.save") return financeExpenseCategoriesSave_(context, request.payload || {}, request);
  if (action === "expenses.create") return financeExpensesCreate_(context, request.payload || {}, request);
  if (action === "supplierPayables.list") return { suppliers: financeSupplierPayablesList_(context, request.payload || {}) };
  if (action === "supplierPayments.create") return financeSupplierPaymentsCreate_(context, request.payload || {}, request);
  if (action === "cash.movement.create") return financeCashMovementCreate_(context, request.payload || {}, request);
  if (action === "cash.summary.get") return financeCashSummaryGet_(context, request.payload || {});
  if (action === "payroll.requests.list") return payrollRequestsList_(context, request.payload || {});
  if (action === "cashAdvance.request") return payrollCashAdvanceRequest_(context, request.payload || {}, request);
  if (action === "cashAdvance.review") return payrollCashAdvanceReview_(context, request.payload || {});
  if (action === "cashAdvance.decide") return payrollCashAdvanceDecide_(context, request.payload || {}, request);
  if (action === "cashAdvance.disburse") return payrollCashAdvanceDisburse_(context, request.payload || {}, request);
  if (action === "earnings.mine") return payrollEarningsMine_(context, request.payload || {});
  if (action === "earnings.adjust") return payrollEarningsAdjust_(context, request.payload || {}, request);
  if (action === "earnings.withdrawal.request") return payrollWithdrawalRequest_(context, request.payload || {}, request);
  if (action === "earnings.withdrawal.pay") return payrollWithdrawalPay_(context, request.payload || {}, request);
  if (action === "earnings.withdrawal.reject") return payrollWithdrawalReject_(context, request.payload || {}, request);
  if (action === "orders.create") return ordersCreate_(context, request.payload || {}, request);
  if (action === "orders.list") return { orders: ordersList_(context, request.payload || {}) };
  if (action === "orders.status.update") return ordersUpdateStatus_(context, request.payload || {}, request);
  if (action === "orders.cancel") return ordersCancel_(context, request.payload || {}, request);
  if (action === "dashboard.summary.get") return financeDashboardSummary_(context, request.payload || {});

  throw appError_("BACKEND_ROUTE_MISSING", "Backend GAS " + APP_CONFIG.APP_VERSION + " mengenali action \"" + action + "\" tetapi belum memiliki route. Sinkronkan seluruh file source folder gas dari rilis yang sama, lalu deploy New version.", false, { action: action, appVersion: APP_CONFIG.APP_VERSION });
}
