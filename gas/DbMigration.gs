/*
 * Non-destructive schema migration.
 *
 * Safety model:
 * - Inspect every target sheet before the first write.
 * - Never rename, delete, or clear a data-bearing sheet or existing row/column.
 * - Reuse the default blank "Sheet1" only when it contains no cells.
 * - Append only a missing suffix of the declared column list.
 * - Refuse header gaps, reordered columns, unknown columns, and unheaded data.
 */
function dbSchemaInspection_() {
  const ss = dbSpreadsheet_();
  const missingSheets = [];
  const missingColumns = [];
  const headerProblems = [];
  let matchingSheets = 0;
  const schemaVersionExpected = String(DB_SCHEMA.version || "1.0.0");
  const schemaVersionRecorded = String(getProperty_("DB_SCHEMA_VERSION", ""));
  const versionMismatch = schemaVersionRecorded !== schemaVersionExpected;

  DB_SCHEMA.tables.forEach(function (table) {
    const expected = table.columns.map(function (column) { return column.name; });
    const sheet = ss.getSheetByName(table.name);
    if (!sheet) {
      missingSheets.push(table.name);
      return;
    }

    const lastColumn = sheet.getLastColumn();
    const lastRow = sheet.getLastRow();
    const actual = lastColumn > 0 ?
      sheet.getRange(1, 1, 1, lastColumn).getValues()[0].map(function (value) { return String(value || "").trim(); }) : [];

    if (!actual.some(Boolean)) {
      if (lastRow > 1) {
        headerProblems.push({ table: table.name, reason: "DATA_WITHOUT_HEADER" });
      } else {
        missingColumns.push({ table: table.name, columns: expected.slice() });
      }
      return;
    }

    if (actual.some(function (name) { return !name; })) {
      headerProblems.push({ table: table.name, reason: "BLANK_HEADER_GAP", actual: actual });
      return;
    }
    if (actual.length > expected.length || actual.some(function (name, index) { return expected[index] !== name; })) {
      headerProblems.push({ table: table.name, reason: "HEADER_MISMATCH", expected: expected, actual: actual });
      return;
    }
    if (actual.length < expected.length) {
      missingColumns.push({ table: table.name, columns: expected.slice(actual.length) });
      return;
    }
    matchingSheets += 1;
  });

  return {
    ok: missingSheets.length === 0 && missingColumns.length === 0 && headerProblems.length === 0 && !versionMismatch,
    schemaVersionExpected: schemaVersionExpected,
    schemaVersionRecorded: schemaVersionRecorded,
    versionMismatch: versionMismatch,
    spreadsheetUrl: ss.getUrl(),
    expectedTables: DB_SCHEMA.tables.length,
    expectedColumns: DB_SCHEMA.tables.reduce(function (sum, table) { return sum + table.columns.length; }, 0),
    matchingSheets: matchingSheets,
    missingSheets: missingSheets,
    missingColumns: missingColumns,
    headerProblems: headerProblems
  };
}

function dbMigrateSchemaManually_() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) throw appError_("LOCK_TIMEOUT", "Database sedang digunakan. Ulangi migrasi.");
  try {
    const ss = dbSpreadsheet_();
    const plans = [];
    let emptyDefaultSheet = ss.getSheetByName("Sheet1");
    if (emptyDefaultSheet && (emptyDefaultSheet.getLastRow() > 0 || emptyDefaultSheet.getLastColumn() > 0)) {
      emptyDefaultSheet = null;
    }

    // Preflight all sheets first. A known mismatch must not cause a partial migration.
    DB_SCHEMA.tables.forEach(function (table) {
      const expected = table.columns.map(function (column) { return column.name; });
      let sheet = ss.getSheetByName(table.name);
      if (!sheet) {
        if (emptyDefaultSheet) {
          plans.push({ table: table, sheet: emptyDefaultSheet, action: "ADOPT_EMPTY_DEFAULT", expected: expected });
          emptyDefaultSheet = null;
        } else {
          plans.push({ table: table, sheet: null, action: "CREATE", expected: expected });
        }
        return;
      }

      const lastColumn = sheet.getLastColumn();
      const lastRow = sheet.getLastRow();
      const actual = lastColumn > 0 ?
        sheet.getRange(1, 1, 1, lastColumn).getValues()[0].map(function (value) { return String(value || "").trim(); }) : [];
      const hasHeader = actual.some(Boolean);

      if (!hasHeader) {
        if (lastRow > 1) {
          throw appError_("SCHEMA_HEADER_MISSING", "Sheet " + table.name + " memiliki data tetapi tidak memiliki header. Migrasi dihentikan tanpa mengubah sheet.");
        }
        plans.push({ table: table, sheet: sheet, action: "INITIALIZE", expected: expected });
        return;
      }
      if (actual.some(function (name) { return !name; })) {
        throw appError_("SCHEMA_MISMATCH", "Header sheet " + table.name + " memiliki kolom kosong di tengah. Migrasi dihentikan tanpa mengubah sheet.");
      }
      if (actual.length > expected.length || actual.some(function (name, index) { return expected[index] !== name; })) {
        throw appError_("SCHEMA_MISMATCH", "Header sheet " + table.name + " tidak cocok dengan urutan schema. Migrasi dihentikan tanpa mengubah sheet.");
      }
      plans.push({
        table: table, sheet: sheet,
        action: actual.length < expected.length ? "APPEND" : "UNCHANGED",
        actualCount: actual.length, expected: expected
      });
    });

    const createdSheets = [];
    const addedColumns = [];
    const unchangedSheets = [];

    plans.forEach(function (plan) {
      let sheet = plan.sheet;
      if (plan.action === "CREATE") {
        sheet = ss.insertSheet(plan.table.name);
        sheet.getRange(1, 1, 1, plan.expected.length).setValues([plan.expected]);
        sheet.setFrozenRows(1);
        sheet.getRange(1, 1, 1, plan.expected.length).setFontWeight("bold").setBackground("#6b3f2a").setFontColor("#ffffff");
        sheet.autoResizeColumns(1, Math.min(plan.expected.length, 20));
        createdSheets.push(plan.table.name);
        return;
      }

      if (plan.action === "ADOPT_EMPTY_DEFAULT") {
        sheet.setName(plan.table.name);
        sheet.getRange(1, 1, 1, plan.expected.length).setValues([plan.expected]);
        sheet.setFrozenRows(1);
        sheet.getRange(1, 1, 1, plan.expected.length).setFontWeight("bold").setBackground("#6b3f2a").setFontColor("#ffffff");
        sheet.autoResizeColumns(1, Math.min(plan.expected.length, 20));
        createdSheets.push(plan.table.name);
        return;
      }

      if (plan.action === "INITIALIZE") {
        sheet.getRange(1, 1, 1, plan.expected.length).setValues([plan.expected]);
        sheet.setFrozenRows(1);
        sheet.getRange(1, 1, 1, plan.expected.length).setFontWeight("bold").setBackground("#6b3f2a").setFontColor("#ffffff");
        sheet.autoResizeColumns(1, Math.min(plan.expected.length, 20));
        createdSheets.push(plan.table.name);
        return;
      }

      if (plan.action === "APPEND") {
        const missing = plan.expected.slice(plan.actualCount);
        sheet.getRange(1, plan.actualCount + 1, 1, missing.length).setValues([missing]);
        sheet.getRange(1, plan.actualCount + 1, 1, missing.length).setFontWeight("bold").setBackground("#6b3f2a").setFontColor("#ffffff");
        sheet.autoResizeColumns(plan.actualCount + 1, Math.min(missing.length, 20));
        addedColumns.push({ table: plan.table.name, columns: missing });
      } else {
        unchangedSheets.push(plan.table.name);
      }
      sheet.setFrozenRows(1);
    });

    // Clear per-execution read caches after structural changes, before seeding defaults.
    if (typeof DB_RUNTIME_CACHE_ !== "undefined") DB_RUNTIME_CACHE_ = { spreadsheet: ss, tables: {} };

    let expenseCategoriesAdded = 0;
    const defaultCategories = ["Operasional Lapak", "Bahan dan Kemasan", "Transportasi", "Konsumsi", "Perbaikan", "Lain-lain"];
    defaultCategories.forEach(function (name) {
      const exists = dbFindOne_("ExpenseCategories", function (row) {
        return String(row.category_name || "").toLowerCase() === name.toLowerCase();
      });
      if (!exists) {
        dbAppendObjects_("ExpenseCategories", [{ expense_category_id: dbNewId_(), category_name: name, is_active: true }]);
        expenseCategoriesAdded += 1;
      }
    });

    let moneyAccountsAdded = 0;
    const defaultAccounts = [
      { account_type: "CENTRAL_CASH", account_name: "Kas Pusat", outlet_id: "" },
      { account_type: "BANK", account_name: "Rekening Bank Pusat", outlet_id: "" }
    ];
    defaultAccounts.forEach(function (item) {
      const exists = dbFindOne_("MoneyAccounts", function (row) {
        return String(row.account_type) === item.account_type &&
          String(row.outlet_id || "") === item.outlet_id && isTrue_(row.is_active);
      });
      if (!exists) {
        dbAppendObjects_("MoneyAccounts", [{
          money_account_id: dbNewId_(), account_name: item.account_name,
          account_type: item.account_type, outlet_id: item.outlet_id, is_active: true
        }]);
        moneyAccountsAdded += 1;
      }
    });

    PropertiesService.getScriptProperties().setProperty("DB_SCHEMA_VERSION", String(DB_SCHEMA.version || "1.0.0"));
    if (typeof DB_RUNTIME_CACHE_ !== "undefined") DB_RUNTIME_CACHE_ = { spreadsheet: ss, tables: {} };

    const report = {
      status: "OK",
      schemaVersion: String(DB_SCHEMA.version || "1.0.0"),
      spreadsheetUrl: ss.getUrl(),
      tables: DB_SCHEMA.tables.length,
      columns: DB_SCHEMA.tables.reduce(function (sum, table) { return sum + table.columns.length; }, 0),
      sheetCount: ss.getSheets().length,
      createdSheets: createdSheets,
      addedColumns: addedColumns,
      unchangedSheets: unchangedSheets.length,
      expenseCategoriesAdded: expenseCategoriesAdded,
      moneyAccountsAdded: moneyAccountsAdded
    };
    Logger.log(JSON.stringify(report, null, 2));
    return report;
  } finally {
    lock.releaseLock();
  }
}
