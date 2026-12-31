
function opAttendanceList_(context, payload) {
  requireRole_(context, ["ADMIN"]);
  const fromDate = mdDate_(payload.fromDate, "Tanggal awal", "2000-01-01");
  const toDate = mdDate_(payload.toDate, "Tanggal akhir", mdToday_());
  if (fromDate > toDate) throw appError_("VALIDATION_ERROR", "Tanggal awal tidak boleh melebihi tanggal akhir.");
  const outletId = mdText_(payload.outletId, "Lapak", 80, false);
  const employeeId = mdText_(payload.employeeId, "Karyawan", 80, false);
  const employees = dbReadObjects_("Employees");
  const outlets = dbReadObjects_("Outlets");
  const employeeMap = {};
  const outletMap = {};
  employees.forEach(function (row) { employeeMap[String(row.employee_id)] = row; });
  outlets.forEach(function (row) { outletMap[String(row.outlet_id)] = row; });
  return opReadCommitted_("Attendances").filter(function (row) {
    const date = dateOnly_(row.business_date);
    if (date < fromDate || date > toDate) return false;
    if (outletId && String(row.outlet_id) !== outletId) return false;
    if (employeeId && String(row.employee_id) !== employeeId) return false;
    if (payload.status && String(row.status) !== String(payload.status)) return false;
    return true;
  }).map(function (row) {
    const employee = employeeMap[String(row.employee_id)] || {};
    const outlet = outletMap[String(row.outlet_id)] || {};
    return {
      attendanceId: String(row.attendance_id),
      employeeId: String(row.employee_id), employeeCode: String(employee.employee_code || ""),
      employeeName: String(employee.full_name || ""),
      outletId: String(row.outlet_id), outletName: String(outlet.outlet_name || ""),
      businessDate: dateOnly_(row.business_date), shiftType: String(row.shift_type),
      clockInAt: String(row.clock_in_at || ""), clockOutAt: String(row.clock_out_at || ""),
      status: String(row.status), note: String(row.note || "")
    };
  }).sort(function (a, b) { return b.businessDate.localeCompare(a.businessDate) || a.employeeName.localeCompare(b.employeeName); });
}
