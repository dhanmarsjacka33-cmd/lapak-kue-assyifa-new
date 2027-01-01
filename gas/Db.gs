var DB_RUNTIME_CACHE_ = {
  spreadsheet: null,
  tables: {},
  committedRequestMap: null,
  committedTables: {},
  accountBalances: null
};
var CURRENT_OPERATION_WRITE_TRACKER_ = null;

function dbInvalidateDerivedCaches_(tableName) {
  if (typeof DB_RUNTIME_CACHE_ === "undefined" || !DB_RUNTIME_CACHE_) return;
  if (tableName === "RequestIdempotency") {
    DB_RUNTIME_CACHE_.committedRequestMap = null;
    DB_RUNTIME_CACHE_.committedTables = {};
    DB_RUNTIME_CACHE_.accountBalances = null;
    return;
  }
  if (DB_RUNTIME_CACHE_.committedTables) delete DB_RUNTIME_CACHE_.committedTables[tableName];
  if (tableName === "MoneyLedger") DB_RUNTIME_CACHE_.accountBalances = null;
}

function dbSpreadsheet_() {
  if (DB_RUNTIME_CACHE_.spreadsheet) return DB_RUNTIME_CACHE_.spreadsheet;
  const id = getProperty_("SPREADSHEET_ID", "");
  if (!id) throw appError_("DATABASE_NOT_CONFIGURED", "Database belum dibuat. Jalankan setup database dari Apps Script Editor.");
  try {
    DB_RUNTIME_CACHE_.spreadsheet = SpreadsheetApp.openById(id);
    return DB_RUNTIME_CACHE_.spreadsheet;
  } catch (error) {
    throw appError_("DATABASE_UNAVAILABLE", "Database tidak dapat dibuka. Periksa Script Property SPREADSHEET_ID.");
  }
}

function dbSchemaTable_(tableName) {
  const table = DB_SCHEMA.tables.find(function (item) { return item.name === tableName; });
  if (!table) throw appError_("SCHEMA_TABLE_UNKNOWN", "Tabel tidak terdaftar: " + tableName);
  return table;
}

function dbEnsureSchema_() {
  return dbMigrateSchemaManually_();
}

function dbReadObjects_(tableName) {
  if (DB_RUNTIME_CACHE_.tables[tableName]) {
    return DB_RUNTIME_CACHE_.tables[tableName].map(function (row) { return Object.assign({}, row); });
  }
  const table = dbSchemaTable_(tableName);
  const sheet = dbSpreadsheet_().getSheetByName(tableName);
  if (!sheet) throw appError_("SCHEMA_MISSING", "Sheet tidak ditemukan: " + tableName);
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) {
    DB_RUNTIME_CACHE_.tables[tableName] = [];
    return [];
  }
  const headers = table.columns.map(function (column) { return column.name; });
  const values = sheet.getRange(2, 1, lastRow - 1, headers.length).getValues();
  const rows = values.filter(function (row) { return row.some(function (cell) { return cell !== "" && cell !== null; }); }).map(function (row) {
    const record = {};
    headers.forEach(function (header, index) { record[header] = row[index]; });
    return record;
  });
  DB_RUNTIME_CACHE_.tables[tableName] = rows;
  return rows.map(function (row) { return Object.assign({}, row); });
}

function dbAppendObjects_(tableName, records) {
  if (!records || !records.length) return 0;
  const table = dbSchemaTable_(tableName);
  const sheet = dbSpreadsheet_().getSheetByName(tableName);
  if (!sheet) throw appError_("SCHEMA_MISSING", "Sheet tidak ditemukan: " + tableName);
  const headers = table.columns.map(function (column) { return column.name; });
  const rows = records.map(function (record) {
    return headers.map(function (header) {
      const value = Object.prototype.hasOwnProperty.call(record, header) ? record[header] : "";
      return value === undefined || value === null ? "" : value;
    });
  });
  if (CURRENT_OPERATION_WRITE_TRACKER_) CURRENT_OPERATION_WRITE_TRACKER_.writeStarted = true;
  sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, headers.length).setValues(rows);
  if (Object.prototype.hasOwnProperty.call(DB_RUNTIME_CACHE_.tables, tableName)) {
    records.forEach(function (record) {
      const normalized = {};
      headers.forEach(function (header) { normalized[header] = record[header] === undefined || record[header] === null ? "" : record[header]; });
      DB_RUNTIME_CACHE_.tables[tableName].push(normalized);
    });
  }
  dbInvalidateDerivedCaches_(tableName);
  return rows.length;
}

function dbUpdateByKey_(tableName, keyColumn, keyValue, patch) {
  const table = dbSchemaTable_(tableName);
  const sheet = dbSpreadsheet_().getSheetByName(tableName);
  const lastRow = sheet ? sheet.getLastRow() : 0;
  if (!sheet || lastRow < 2) return false;

  const headers = table.columns.map(function (column) { return column.name; });
  const keyIndex = headers.indexOf(keyColumn);
  if (keyIndex < 0) throw appError_("SCHEMA_COLUMN_UNKNOWN", "Kolom kunci tidak ditemukan.");

  // Let Sheets locate the exact key without transferring every table row to GAS.
  const keyRange = sheet.getRange(2, keyIndex + 1, lastRow - 1, 1);
  const match = keyRange.createTextFinder(String(keyValue)).matchCase(true).matchEntireCell(true).findNext();
  if (!match) return false;

  // Preserve untouched columns while reading and writing only the matched row.
  const rowRange = sheet.getRange(match.getRow(), 1, 1, headers.length);
  const row = rowRange.getValues()[0];
  Object.keys(patch).forEach(function (key) {
    const col = headers.indexOf(key);
    if (col >= 0) row[col] = patch[key] === undefined || patch[key] === null ? "" : patch[key];
  });

  if (CURRENT_OPERATION_WRITE_TRACKER_) CURRENT_OPERATION_WRITE_TRACKER_.writeStarted = true;
  rowRange.setValues([row]);

  if (Object.prototype.hasOwnProperty.call(DB_RUNTIME_CACHE_.tables, tableName)) {
    const cached = DB_RUNTIME_CACHE_.tables[tableName].filter(function (item) {
      return String(item[keyColumn]) === String(keyValue);
    })[0];
    if (cached) Object.keys(patch).forEach(function (key) {
      if (headers.indexOf(key) >= 0) cached[key] = patch[key] === undefined || patch[key] === null ? "" : patch[key];
    });
  }
  dbInvalidateDerivedCaches_(tableName);
  return true;
}
function dbReadFreshObjects_(tableName) {
  if (Object.prototype.hasOwnProperty.call(DB_RUNTIME_CACHE_.tables, tableName)) {
    delete DB_RUNTIME_CACHE_.tables[tableName];
  }
  dbInvalidateDerivedCaches_(tableName);
  return dbReadObjects_(tableName);
}

function dbFindFreshOne_(tableName, predicate) {
  const rows = dbReadFreshObjects_(tableName);
  for (let i = 0; i < rows.length; i += 1) if (predicate(rows[i])) return rows[i];
  return null;
}

function dbUpdateRequired_(tableName, keyColumn, keyValue, patch) {
  const updated = dbUpdateByKey_(tableName, keyColumn, keyValue, patch);
  if (!updated) {
    throw appError_("DATABASE_UPDATE_TARGET_MISSING", "Data yang akan diperbarui tidak ditemukan. Muat ulang data dan periksa status transaksi sebelum mencoba kembali.");
  }
  return true;
}

function dbFindOne_(tableName, predicate) {
  const rows = dbReadObjects_(tableName);
  for (let i = 0; i < rows.length; i += 1) if (predicate(rows[i])) return rows[i];
  return null;
}

function dbNowIso_() { return serverTimeIso_(); }
function dbNewId_() { return Utilities.getUuid(); }
