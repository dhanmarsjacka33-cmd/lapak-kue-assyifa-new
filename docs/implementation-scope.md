# Status implementasi dan urutan modul

## Sudah dikodekan pada foundation + master data 0.2.0

1. Schema Google Sheets 32 tabel dengan 300 kolom.
2. Setup database satu kali dan validasi header tanpa menimpa sheet yang tidak cocok.
3. Bridge HtmlService dengan allowlist origin, validasi `event.source`, request correlation, replay response, dan error handler.
4. Password hash PBKDF2-HMAC-SHA256 dengan salt unik; token sesi opaque dan hash token di database; masa sesi maksimal 30 hari; rate-limit login.
5. `auth.login`, `auth.logout`, `auth.me`, `auth.changePassword`, `app.bootstrap`, `outlets.list`.
6. Pemeriksaan role dan penugasan outlet di server.
7. Audit login/ubah password/keluar dan helper operation journal `PREPARED → COMMITTED`.
8. Frontend PWA shell, login, sesi di localStorage, service worker untuk aset statis saja.
9. CI sintaks dan tes konsistensi kontrak.

## Belum diimplementasikan

Semua action lain dari katalog 46 action masih mengembalikan `FEATURE_NOT_READY`. Action yang menunggu modul selanjutnya antara lain master karyawan, produk, supplier, agreement, absensi, stock receive/damage, sales draft/source allocation, disposisi sisa, laporan harian, pengeluaran, pembayaran supplier, cash movement, kasbon, pendapatan/withdrawal, dashboard, dan laporan.

## Urutan implementasi modul yang disarankan

1. Master outlet, money account, employee, employee outlet access.
2. Master product, supplier, dan ProductSupplierTerms.
3. OutletDays dan attendance.
4. StockReceipts, StockMovements, damage responsibility, leftover disposition.
5. DailySales, SalesSourceAllocations, DailyPaymentBreakdown.
6. DailyReports submit/review/approve/reject/lock.
7. MoneyLedger, expenses, supplier payable/payment, wallet reconciliation.
8. EmployeeEarningsLedger, cash advance, withdrawal, compensation terms.
9. Dashboard, report export, recovery tooling, load tests.
10. Customer orders hanya setelah aturan DP, payment timing, fulfillment, delivery, dan supplier confirmation disepakati.

## Catatan khusus

PBKDF2 saat ini memakai 120.000 iterasi. Jalankan `benchmarkPasswordHashManually_()` pada deployment GAS yang akan dipakai; jika latensi berlebihan, jangan menurunkan parameter secara sembarang. Tinjau trade-off keamanan/performa dan ukur lagi.


## Migrasi database
Schema 1.2 menambahkan tabel StockPlans, StockPlanLines, CustomerOrderPayments, serta kolom tambahan pada Products, OutletDays, StockReceipts, dan CustomerOrders. Jalankan `dbMigrateSchemaManually_()` dari Apps Script setelah file terbaru disalin. Migrasi mempertahankan seluruh data dan hanya menambah sheet/kolom yang hilang. Jangan menjalankan pada spreadsheet lain selain database aplikasi.
