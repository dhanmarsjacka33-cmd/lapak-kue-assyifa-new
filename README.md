# Lapak Kue Assyifa New

Aplikasi manajemen lapak kue pagi berbasis **GitHub Pages + Google Apps Script + Google Sheets**.

> Status: **Foundation + Master Data / Stage 4.0**. Fondasi mencakup skema, bridge, login/sesi, pembatasan akses, dan operation journal. Master Data dan beberapa layanan operasional tersedia di kode; belum berarti siap digunakan sampai seluruh UI, integrasi GAS, dan skenario penerimaan lulus untuk lapak, karyawan, produk, supplier, serta kesepakatan produk–supplier. Modul transaksi operasional masih dalam tahap implementasi dan belum boleh dipakai untuk pencatatan produksi.

## Arsitektur

```text
GitHub Pages (frontend PWA)
       │ window.postMessage (top frame, source ancestry + origin tervalidasi)
       ▼
HtmlService Iframe Bridge
       │ google.script.run.bridgeDispatch(request)
       ▼
Google Apps Script
       │ batch read/write + LockService critical section
       ▼
Satu Google Spreadsheet pusat (32 tab)
```

## Status implementasi awal

| Bagian | Status |
|---|---|
| Database schema 32 tab / 300 kolom | Siap untuk inisialisasi |
| Bridge frame-bersarang dan correlation ID | Implementasi awal tersedia; wajib diuji pada URL deployment sebenarnya |
| Login, logout, sesi maksimal 30 hari | Implementasi fondasi tersedia; PBKDF2 harus di-benchmark pada GAS sebelum produksi |
| Role ADMIN / EMPLOYEE | Pemeriksaan server-side tersedia untuk auth dan daftar outlet |
| Operation journal PREPARED / COMMITTED | Helper fondasi tersedia; belum dipakai oleh semua action transaksi karena modul transaksi belum dibangun |
| Bootstrap dan daftar outlet | Implementasi tersedia |
| Master Data lapak + dompet fisik otomatis | Handler backend tersedia; perlu sinkronisasi ke proyek GAS dan pengujian |
| Master Data karyawan + akun login + penugasan + tarif | Handler backend tersedia; perlu sinkronisasi ke proyek GAS dan pengujian |
| Master Data produk dan supplier | Handler backend tersedia; perlu sinkronisasi ke proyek GAS dan pengujian |
| Kesepakatan Beli Putus / Titip Jual | Handler backend tersedia; perlu sinkronisasi ke proyek GAS dan pengujian |
| Modul stok, penjualan, alokasi, laporan, kas, supplier, payroll | Kontrak tersedia; handler operasional belum diimplementasikan |
| Pesanan pelanggan | Sengaja ditahan sebagai fase lanjutan sesuai kontrak |

## Direktori

- `frontend/` — aplikasi web/PWA statis untuk GitHub Pages.
- `gas/` — sumber Google Apps Script.
- `contracts/` — kontrak API 46 action dan schema 32 tabel.
- `docs/` — panduan setup, arsitektur, dan keputusan yang belum dikunci.
- `tests/` — pemeriksaan kontrak dan struktur.

## Quick start

1. Siapkan repository GitHub bernama `lapak-kue-assyifa-new`.
2. Buat proyek Google Apps Script baru, lalu salin isi `gas/` atau gunakan `clasp` mengikuti `docs/deployment.md`.
3. Set Script Properties sesuai panduan. Jangan memasukkan ID Spreadsheet, kredensial, atau token ke file frontend.
4. Jalankan fungsi setup manual dari Apps Script Editor.
5. Deploy GAS Web App dan masukkan URL `/exec` ke `frontend/js/config.js`.
6. Atur GitHub Pages → Source: **GitHub Actions**. Workflow akan menerbitkan folder `/frontend` secara otomatis.
7. Jalankan `npm install` dan `npm run check` secara lokal.

## Aturan yang tidak boleh dilanggar

- Produk hanya satu identitas walaupun pemasoknya banyak.
- Tidak ada FIFO. Jumlah terjual wajib dialokasikan secara eksplisit ke receipt sumber.
- Jenis BUY_PUTUS / TITIP_JUAL dan kebijakan sisa ditentukan Admin pada kesepakatan produk-supplier.
- BUY_PUTUS dibayar Owner dan tidak menciptakan utang supplier.
- Hak TITIP_JUAL diakru satu kali; pembayaran hanya mengurangi payable dan saldo uang.
- CASH dan QRIS/TF terpisah. QRIS/TF tidak menambah dompet fisik sampai settlement.
- Saldo wallet/kas bukan laba. Rumus Kas dan Laporan lama masih ditahan hingga definisinya direkonsiliasi.
- Koreksi transaksi final menggunakan reversal/adjustment, bukan menghapus riwayat.

## Catatan keamanan

Paket ini adalah baseline kode untuk diuji. Jangan memasukkan data produksi sebelum gate pengujian di `docs/release-checklist.md` lulus. Khususnya, uji handshake bridge pada Chrome Android normal dan PWA, PBKDF2 latency, penguncian/idempotency, dan akses outlet dengan akun dua role.
