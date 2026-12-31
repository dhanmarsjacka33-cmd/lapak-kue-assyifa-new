/*
 * Non-destructive schema migration.
 * Existing sheets/rows are never deleted or reordered. New fields are appended only
 * when all existing headers match the expected schema prefix.
 */
function dbMigrateSchemaManually_() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) throw appError_("LOCK_TIMEOUT", "Database sedang digunakan. Ulangi migrasi.");
  try {
    const ss = dbSpreadsheet_();
    const createdSheets = [];
    const addedColumns = [];
    const unchangedSheets = [];
    DB_SCHEMA.tables.forEach(function (table) {
      let sheet = ss.getSheetByName(table.name);
      const expected = table.columns.map(function (column) { return column.name; });
      if (!sheet) {
        sheet = ss.insertSheet(table.name);
        sheet.getRange(1, 1, 1, expected.length).setValues([expected]);
        sheet.setFrozenRows(1);
        sheet.getRange(1, 1, 1, expected.length).setFontWeight("bold").setBackground("#6b3f2a").setFontColor("#ffffff");
        sheet.autoResizeColumns(1, Math.min(expected.length, 20));
        createdSheets.push(table.name);
        return;
      }
      const lastColumn = sheet.getLastColumn();
      const actual = lastColumn > 0 ? sheet.getRange(1, 1, 1, lastColumn).getValues()[0].map(function (value) { return String(value || "").trim(); }).filter(Boolean) : [];
      if (!actual.length) {
        sheet.getRange(1, 1, 1, expected.length).setValues([expected]);
        sheet.setFrozenRows(1);
        sheet.getRange(1, 1, 1, expected.length).setFontWeight("bold").setBackground("#6b3f2a").setFontColor("#ffffff");
        sheet.autoResizeColumns(1, Math.min(expected.length, 20));
        createdSheets.push(table.name);
        return;
      }
      if (actual.length > expected.length || actual.some(function (name, index) { return expected[index] !== name; })) {
        throw appError_("SCHEMA_MISMATCH", "Header sheet " + table.name + " tidak cocok. Migrasi dihentikan tanpa menghapus atau mengubah baris data.");
      }
      const missing = expected.slice(actual.length);
      if (missing.length) {
        sheet.getRange(1, actual.length + 1, 1, missing.length).setValues([missing]);
        sheet.getRange(1, actual.length + 1, 1, missing.length).setFontWeight("bold").setBackground("#6b3f2a").setFontColor("#ffffff");
        sheet.autoResizeColumns(actual.length + 1, Math.min(missing.length, 20));
        addedColumns.push({ table: table.name, columns: missing });
      } else {
        unchangedSheets.push(table.name);
      }
      sheet.setFrozenRows(1);
    });
    const defaultCategories = ["Operasional Lapak", "Bahan dan Kemasan", "Transportasi", "Konsumsi", "Perbaikan", "Lain-lain"];
    const categoryRows = dbReadObjects_("ExpenseCategories");
    defaultCategories.forEach(function (name) {
      if (!categoryRows.some(function (row) { return String(row.category_name).toLowerCase() === name.toLowerCase(); })) {
        dbAppendObjects_("ExpenseCategories", [{ expense_category_id: dbNewId_(), category_name: name, is_active: true }]);
      }
    });
    const defaultAccounts = [
      { account_type: "CENTRAL_CASH", account_name: "Kas Pusat", outlet_id: "" },
      { account_type: "BANK", account_name: "Rekening Bank Pusat", outlet_id: "" }
    ];
    defaultAccounts.forEach(function (item) {
      const exists = dbFindOne_("MoneyAccounts", function (row) {
        return String(row.account_type) === item.account_type && String(row.outlet_id || "") === item.outlet_id && isTrue_(row.is_active);
      });
      if (!exists) dbAppendObjects_("MoneyAccounts", [{
        money_account_id: dbNewId_(), account_name: item.account_name,
        account_type: item.account_type, outlet_id: item.outlet_id, is_active: true
      }]);
    });
    PropertiesService.getScriptProperties().setProperty("DB_SCHEMA_VERSION", String(DB_SCHEMA.version || "1.0.0"));
    const report = {
      status: "OK",
      schemaVersion: String(DB_SCHEMA.version || "1.0.0"),
      spreadsheetUrl: ss.getUrl(),
      tables: DB_SCHEMA.tables.length,
      columns: DB_SCHEMA.tables.reduce(function (sum, table) { return sum + table.columns.length; }, 0),
      createdSheets: createdSheets,
      addedColumns: addedColumns,
      unchangedSheets: unchangedSheets.length,
      seededExpenseCategories: defaultCategories.length,
      centralCashAndBankAccountsReady: true
    };
    Logger.log(JSON.stringify(report, null, 2));
    return report;
  } finally {
    lock.releaseLock();
  }
}
