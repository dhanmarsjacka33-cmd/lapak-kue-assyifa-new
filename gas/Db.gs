function dbSpreadsheet_() {
  const id = getProperty_("SPREADSHEET_ID", "");
  if (!id) throw appError_("DATABASE_NOT_CONFIGURED", "Database belum dibuat. Jalankan setup database dari Apps Script Editor.");
  try { return SpreadsheetApp.openById(id); }
  catch (error) { throw appError_("DATABASE_UNAVAILABLE", "Database tidak dapat dibuka. Periksa Script Property SPREADSHEET_ID."); }
}

function dbSchemaTable_(tableName) {
  const table = DB_SCHEMA.tables.find(function (item) { return item.name === tableName; });
  if (!table) throw appError_("SCHEMA_TABLE_UNKNOWN", "Tabel tidak terdaftar: " + tableName);
  return table;
}

function dbEnsureSchema_() {
  const ss = dbSpreadsheet_();
  DB_SCHEMA.tables.forEach(function (table) {
    let sheet = ss.getSheetByName(table.name);
    if (!sheet) sheet = ss.insertSheet(table.name);
    const expected = table.columns.map(function (column) { return column.name; });
    const lastRow = sheet.getLastRow();
    const lastColumn = sheet.getLastColumn();
    if (lastRow === 0 || lastColumn === 0) {
      sheet.getRange(1, 1, 1, expected.length).setValues([expected]);
      sheet.setFrozenRows(1);
      sheet.getRange(1, 1, 1, expected.length).setFontWeight("bold").setBackground("#6b3f2a").setFontColor("#ffffff");
      sheet.autoResizeColumns(1, Math.min(expected.length, 20));
      return;
    }
    const actual = sheet.getRange(1, 1, 1, Math.max(lastColumn, 1)).getValues()[0].map(String);
    if (actual.length !== expected.length || expected.some(function (name, index) { return actual[index] !== name; })) {
      throw appError_("SCHEMA_MISMATCH", "Header sheet " + table.name + " tidak sama dengan schema. Tidak ada perubahan otomatis yang dilakukan.");
    }
  });
  const defaultSheet = ss.getSheetByName("Sheet1");
  if (defaultSheet && defaultSheet.getLastRow() === 0 && DB_SCHEMA.tables.every(function (table) { return table.name !== "Sheet1"; })) {
    ss.deleteSheet(defaultSheet);
  }
  return { spreadsheetId: ss.getId(), spreadsheetUrl: ss.getUrl(), sheetCount: DB_SCHEMA.tables.length };
}

function dbReadObjects_(tableName) {
  const table = dbSchemaTable_(tableName);
  const sheet = dbSpreadsheet_().getSheetByName(tableName);
  if (!sheet) throw appError_("SCHEMA_MISSING", "Sheet tidak ditemukan: " + tableName);
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  const headers = table.columns.map(function (column) { return column.name; });
  const values = sheet.getRange(2, 1, lastRow - 1, headers.length).getValues();
  return values.filter(function (row) { return row.some(function (cell) { return cell !== "" && cell !== null; }); }).map(function (row) {
    const record = {};
    headers.forEach(function (header, index) { record[header] = row[index]; });
    return record;
  });
}

function dbAppendObjects_(tableName, records) {
  if (!records || !records.length) return 0;
  const table = dbSchemaTable_(tableName);
  const sheet = dbSpreadsheet_().getSheetByName(tableName);
  const headers = table.columns.map(function (column) { return column.name; });
  const rows = records.map(function (record) {
    return headers.map(function (header) {
      const value = Object.prototype.hasOwnProperty.call(record, header) ? record[header] : "";
      return value === undefined || value === null ? "" : value;
    });
  });
  sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, headers.length).setValues(rows);
  return rows.length;
}

function dbUpdateByKey_(tableName, keyColumn, keyValue, patch) {
  const table = dbSchemaTable_(tableName);
  const sheet = dbSpreadsheet_().getSheetByName(tableName);
  if (!sheet || sheet.getLastRow() < 2) return false;
  const headers = table.columns.map(function (column) { return column.name; });
  const keyIndex = headers.indexOf(keyColumn);
  if (keyIndex < 0) throw appError_("SCHEMA_COLUMN_UNKNOWN", "Kolom kunci tidak ditemukan.");
  const values = sheet.getRange(2, 1, sheet.getLastRow() - 1, headers.length).getValues();
  for (let i = 0; i < values.length; i += 1) {
    if (String(values[i][keyIndex]) === String(keyValue)) {
      Object.keys(patch).forEach(function (key) {
        const col = headers.indexOf(key);
        if (col >= 0) values[i][col] = patch[key];
      });
      sheet.getRange(i + 2, 1, 1, headers.length).setValues([values[i]]);
      return true;
    }
  }
  return false;
}

function dbFindOne_(tableName, predicate) {
  const rows = dbReadObjects_(tableName);
  for (let i = 0; i < rows.length; i += 1) if (predicate(rows[i])) return rows[i];
  return null;
}

function dbNowIso_() { return serverTimeIso_(); }

function dbNewId_() { return Utilities.getUuid(); }
