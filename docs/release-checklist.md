# Release checklist — sebelum transaksi produksi

Status setiap item harus dibuktikan pada lingkungan yang dituju. Test lokal/CI tidak membuktikan integrasi runtime Google Apps Script.

## 1. Source dan kontrak

- [ ] Branch `main` bersih dan GitHub Actions `Foundation CI` berstatus hijau pada commit yang akan dirilis.
- [ ] `npm run check` lulus pada Node.js 20+.
- [ ] Schema `contracts/db-schema-v1.json` = 1.2.5, 38 tabel, 382 kolom.
- [ ] API contract, `ApiActions.gs`, dan `ApiRouter.gs` sinkron (61 action saat dokumen ini dibuat).
- [ ] File GAS di proyek Apps Script sama dengan source commit yang diuji.
- [ ] URL Web App yang digunakan frontend menunjuk ke deployment GAS yang benar.

## 2. Database dan backup

- [ ] `SPREADSHEET_ID` diverifikasi karakter demi karakter.
- [ ] Kondisi isi database diverifikasi. Untuk database yang benar-benar kosong dari data operasional, backup bukan prasyarat migrasi; untuk database yang memuat data penting, backup wajib dibuat dan diuji.
- [ ] `healthCheckManually_()` dijalankan terlebih dahulu dan hasilnya disimpan.
- [ ] `dbMigrateSchemaManually_()` hanya dijalankan setelah hasil preflight dipahami.
- [ ] Health check sesudah migrasi menunjukkan 38 tabel/382 kolom dan schema version 1.2.5.
- [ ] Tidak ada header mismatch, header gap, atau data tanpa header.
- [ ] Sheet `Sheet1` berisi data tidak pernah ditimpa atau diganti nama.
- [ ] Backup berkala dan pemilik/prosedur restore ditetapkan.

## 3. Bridge dan PWA

- [ ] `APP_ORIGIN_ALLOWLIST` berisi origin Pages HTTPS tepat, tidak kosong, tanpa path, dan tanpa wildcard.
- [ ] Bridge READY berasal dari frame GAS yang benar.
- [ ] Parent memvalidasi sumber frame dan host bridge; bridge memvalidasi sumber pesan, origin, protocol, dan request shape.
- [ ] Target origin `postMessage` tidak pernah `*`.
- [ ] Chrome Android normal, incognito, dan PWA terpasang diuji.
- [ ] Refresh/update PWA tidak menggunakan cache frontend lama.
- [ ] Service worker tidak menyimpan respons API, token sesi, atau data transaksi.
- [ ] Timeout menampilkan status penyimpanan belum pasti; pengguna tidak mengirim transaksi baru tanpa pemeriksaan status request sebelumnya.

## 4. Autentikasi dan otorisasi

- [ ] PBKDF2 120.000 iterasi di-benchmark pada GAS target dan latency login dicatat.
- [ ] Login gagal mengaktifkan rate limit; pesan gagal tidak membocorkan apakah akun terdaftar.
- [ ] Token mentah tidak muncul di URL, log, atau sheet.
- [ ] Sheet hanya menyimpan hash token sesi.
- [ ] Logout, perubahan password, reset password Admin, dan akun nonaktif mencabut sesi sesuai kebijakan.
- [ ] Role dan outlet scope selalu diperiksa di backend, bukan hanya disembunyikan di UI.
- [ ] Karyawan tidak dapat membaca data karyawan lain atau mengirim `userId`/outlet palsu untuk melampaui akses.
- [ ] Action recovery hanya dapat diakses Admin.

## 5. Transaksi dan recovery

- [ ] Request ID + payload sama menghasilkan satu transaksi dan replay hasil yang sama.
- [ ] Request ID sama dengan user/action/payload berbeda ditolak.
- [ ] Fault injection sebelum/selama/sesudah domain write menguji status journal.
- [ ] Hanya operasi `COMMITTED` terbaca sebagai transaksi selesai.
- [ ] `FAILED_VALIDATION` dibedakan dari `FAILED_RECOVERY`.
- [ ] `PREPARED` dan `FAILED_RECOVERY` muncul pada daftar recovery Admin.
- [ ] Daftar recovery tidak mengubah data; tidak ada rollback/retry otomatis.
- [ ] Prosedur manual untuk memeriksa setiap partial write ditulis dan diuji.
- [ ] Koreksi transaksi final menggunakan reversal/adjustment, bukan penghapusan baris.

## 6. Validasi domain dan laporan

- [ ] Satu produk dengan banyak supplier tetap memiliki identitas produk yang sama.
- [ ] Rekonsiliasi penjualan berdasarkan receipt sumber; tidak ada FIFO implisit.
- [ ] Stok tidak negatif dan per sumber dapat direkonsiliasi.
- [ ] Kebijakan carry/return/expired sesuai agreement snapshot.
- [ ] BUY_PUTUS, TITIP_JUAL, modal, hak supplier, dan kerusakan tidak dihitung ganda.
- [ ] Tunai, QRIS/transfer, dompet lapak, kas pusat, dan bank terpisah.
- [ ] Hak supplier terakru satu kali dan alokasi pembayaran menutup kewajiban asal.
- [ ] Rumus laba/kas dan laporan diverifikasi dengan transaksi contoh yang disetujui Admin.
- [ ] Aturan DP/pelunasan/refund pesanan belum dianggap aktif sampai keputusan bisnis dan handler tersedia.

## 7. Performa dan operasi

Perkiraan awal penggunaan adalah 4–8 pengguna aktif bersamaan dan 10–20 akun karyawan. Ini adalah target pengujian, bukan kapasitas yang sudah dibuktikan.

- [ ] p95 bootstrap, absensi, stok/penjualan, submit laporan, dan dashboard dicatat.
- [ ] Uji 4 pengguna bersamaan tanpa duplikasi dan tanpa lock timeout yang tidak tertangani.
- [ ] Uji 8 pengguna bersamaan; antrean lock dan waktu response dicatat.
- [ ] Stress test dilakukan terkontrol dan tidak memakai transaksi produksi.
- [ ] Pertumbuhan baris pada ledger, sesi, jurnal, dan laporan diproyeksikan.
- [ ] Prosedur backup, restore, audit, recovery, dan dukungan pengguna ditetapkan.

**Go-live hanya boleh dilakukan setelah semua item wajib terpenuhi dan hasilnya ditinjau.**
