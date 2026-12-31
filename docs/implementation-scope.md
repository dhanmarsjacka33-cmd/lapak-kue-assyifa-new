# Status implementasi

Dokumen ini mencatat keberadaan kode di repository. Status "ada di kode" tidak berarti alur sudah lolos pengujian penerimaan pada Apps Script dan Spreadsheet yang akan dipakai.

## Fondasi platform

| Area | Implementasi di repository | Validasi yang masih diperlukan |
|---|---|---|
| Schema | Schema 1.2.5, 38 tabel, 382 kolom | Bandingkan dengan spreadsheet target melalui health check; backup wajib bila ada data penting |
| Migrasi | Preflight seluruh sheet, append-only header, inspeksi read-only | Uji pada target kosong atau salinan database yang berisi data penting |
| Bridge | HtmlService, origin allowlist, validasi ancestry frame, correlation ID | Uji Chrome Android normal, incognito, dan PWA |
| Auth | PBKDF2, token sesi opaque/hash, rate limit login, role/outlet server-side | Benchmark PBKDF2 dan tes lintas akun |
| Transaction journal | Idempotency, PREPARED/COMMITTED/FAILED_VALIDATION/FAILED_RECOVERY | Uji fault injection pada GAS nyata |
| Recovery visibility | Daftar read-only PREPARED/FAILED_RECOVERY untuk Admin | Uji tampilan, volume journal, dan prosedur manual |
| PWA | Shell statis, manifest, service worker | Uji instalasi, update cache, offline shell, dan Android |
| CI | Syntax, schema/API contract, journal, migrasi, rekonsiliasi | Tetap lengkapi integrasi dan acceptance test |

## Layanan yang sudah ada di kode

### Master dan akses
- Lapak/outlet dan akun dompet fisik.
- Karyawan, akun login, penugasan outlet, dan tarif kompensasi.
- Katalog produk, supplier/kontak, dan kesepakatan produk-supplier.
- Pemeriksaan akses role dan outlet pada backend.

### Operasional
- Absensi masuk/keluar dan daftar absensi Admin.
- Persiapan stok, penerimaan stok, kerusakan, draft penjualan, dan rekonsiliasi per sumber.
- Disposisi sisa, pengajuan laporan, review, approval, rejection, serta daftar laporan.
- Pesanan pelanggan dan reservasi sumber stok dalam cakupan yang tersedia.

### Keuangan dan SDM
- Kategori dan pencatatan pengeluaran.
- Dompet lapak, kas pusat, rekening bank, serta pemisahan saldo QRIS/transfer.
- Utang supplier, alokasi pembayaran ke kewajiban asal, dan saldo prepayment.
- Pendapatan karyawan, kasbon, permintaan pencairan, dan adjustment oleh Admin.
- Ringkasan dashboard dan laporan supplier/harian.

### Batas yang sengaja belum diaktifkan
- Pengakuan pembayaran pesanan pelanggan: DP, pelunasan, pembatalan berbayar, refund, dan hubungan pembayaran dengan pendapatan. Jangan menganggap uang muka pesanan sebagai kas atau penjualan sebelum aturan tersebut disepakati dan handler diaktifkan.
- Prosedur otomatis untuk menyelesaikan transaksi `FAILED_RECOVERY`. Sistem hanya menampilkan kasus untuk pemeriksaan manusia; tidak boleh menebak apakah harus retry atau rollback.
- Rilis produksi dan migrasi database target belum dilakukan melalui pekerjaan ini.

## Keputusan domain yang harus dipertahankan

1. Identitas produk tunggal; supplier/source melekat pada receipt stok.
2. Tidak menggunakan FIFO otomatis.
3. Jenis procurement dan kebijakan sisa ditetapkan Admin pada kesepakatan produk-supplier.
4. BUY_PUTUS adalah modal bisnis, bukan utang supplier eksternal.
5. Hak supplier TITIP_JUAL diakru satu kali berdasarkan unit yang terjual.
6. Pembayaran supplier mengurangi utang dan saldo uang, bukan mengurangi laba sekali lagi.
7. CASH dan QRIS/transfer dipisah; QRIS/transfer belum masuk dompet fisik sebelum settlement.
8. Riwayat transaksi tidak dihapus untuk koreksi.

## Urutan penyelesaian fondasi

1. Menjaga API contract, registry, router, dan handler selalu sinkron.
2. Menyelesaikan migrasi, health check, backup/restore procedure, dan version check.
3. Menguji auth, role, outlet isolation, session revocation, dan bridge.
4. Menguji idempotency, commit marker, recovery visibility, dan fault scenarios.
5. Memvalidasi frontend/backend contract dan seluruh alur utama pada deployment GAS uji.
6. Mengukur performa dan lock contention untuk 4–8 pengguna bersamaan.
7. Baru membuka evaluasi penerimaan per fitur dan menyiapkan release gate.

## Catatan autentikasi

PBKDF2 saat ini menggunakan 120.000 iterasi. Jalankan `benchmarkPasswordHashManually_()` di proyek GAS target. Catat durasi aktual di Chrome Android dan jangan mengubah parameter hashing tanpa keputusan keamanan yang terdokumentasi.
