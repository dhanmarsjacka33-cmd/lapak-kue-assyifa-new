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
    PropertiesService.getScriptProperties().setProperty("DB_SCHEMA_VERSION", String(DB_SCHEMA.version || "1.0.0"));
    const report = {
      status: "OK",
      schemaVersion: String(DB_SCHEMA.version || "1.0.0"),
      spreadsheetUrl: ss.getUrl(),
      tables: DB_SCHEMA.tables.length,
      columns: DB_SCHEMA.tables.reduce(function (sum, table) { return sum + table.columns.length; }, 0),
      createdSheets: createdSheets,
      addedColumns: addedColumns,
      unchangedSheets: unchangedSheets.length
    };
    Logger.log(JSON.stringify(report, null, 2));
    return report;
  } finally {
    lock.releaseLock();
  }
}
