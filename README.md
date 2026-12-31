# Lapak Kue Assyifa New

Aplikasi manajemen operasional Lapak Kue Assyifa dengan arsitektur **GitHub Pages PWA + Google Apps Script + satu Google Spreadsheet pusat**.

## Status proyek

Repo ini sudah memiliki fondasi teknis, kontrak API, layanan backend, antarmuka role Admin/Karyawan, dan pemeriksaan otomatis. Ini adalah **status kode di GitHub**, bukan pernyataan bahwa aplikasi sudah siap dipakai untuk transaksi nyata.

Go-live masih ditahan sampai kode disinkronkan ke proyek Apps Script yang benar, schema database diperiksa dan dimigrasikan sesuai kondisi database (backup wajib bila ada data penting; tidak menjadi prasyarat bila database benar-benar kosong), serta pengujian integrasi pada deployment nyata lulus.

Ringkasan teknis saat ini:

| Komponen | Kondisi di repo |
|---|---|
| Schema database | 1.2.5 — 38 tabel, 382 kolom |
| API contract | 61 action terdaftar |
| Backend | Auth, master data, operasi lapak, laporan, kas, supplier, payroll, dan sebagian alur pesanan tersedia |
| Transaksi | Journal PREPARED/COMMITTED, idempotency, filter committed-read, dan daftar recovery Admin |
| Migrasi | Preflight seluruh sheet, hanya menambah header yang hilang, menolak header yang tidak cocok |
| Frontend | PWA statis, role Admin/Karyawan, bridge HtmlService |
| Automated CI | Syntax check dan unit/contract tests |
| Integrasi GAS nyata | Belum divalidasi untuk rilis produksi |
| Uji beban | Belum dilakukan |

## Arsitektur

```text
GitHub Pages (frontend PWA)
       │ postMessage: frame ancestry + origin validation
       ▼
Google Apps Script HtmlService Bridge
       │ google.script.run.bridgeDispatch(request)
       ▼
Google Apps Script V8
       │ LockService + operation journal
       ▼
Satu Google Spreadsheet pusat
       └── 38 tabel / 382 kolom (schema 1.2.5)
```

Frontend hanya menyimpan konfigurasi publik dan token sesi pada perangkat. Token mentah tidak disimpan di Google Sheets; backend menyimpan hash token. Service worker memakai network-first untuk aset shell same-origin dan cache sebagai fallback offline; respons API/GAS tidak pernah disimpan.

## Direktori

- `frontend/` — PWA untuk GitHub Pages.
- `gas/` — sumber backend Google Apps Script.
- `contracts/` — kontrak API dan database sebagai sumber definisi.
- `docs/` — arsitektur, implementasi, deployment, dan release gate.
- `tests/` — pemeriksaan kontrak, rekonsiliasi, keamanan fondasi, migrasi, dan journal.

## Sinkronisasi Google Apps Script

Workflow **Package Google Apps Script source** membuat ZIP berisi seluruh source GAS setelah test lulus. Artifact tersedia pada GitHub Actions selama 30 hari. Lihat `docs/gas-sync-package.md` untuk langkah sinkronisasi dan migrasi database kosong.

GitHub Pages sudah diterbitkan dari commit yang lolos CI. Sinkronisasi source ke proyek Apps Script dan migrasi Google Sheets adalah tahap terpisah; keduanya tidak terjadi otomatis dari push GitHub.

## Pemeriksaan otomatis

Gunakan Node.js 20 atau lebih baru:

```bash
npm install
npm run check
```

Perintah tersebut menjalankan pemeriksaan syntax JavaScript/GAS dan seluruh test Node. GitHub Actions menjalankan check yang sama pada push ke `main` dan pull request.

Lolos CI tidak menggantikan pengujian Google Apps Script, Google Sheets, Chrome Android, PWA, atau uji beban.

## Aturan bisnis yang dikunci

- Satu identitas produk dapat memiliki banyak supplier dan banyak receipt sumber.
- Tidak menggunakan FIFO tersembunyi. Penjualan harus direkonsiliasi dengan stok per receipt/sumber.
- Jenis BUY_PUTUS/TITIP_JUAL dan aturan sisa ditetapkan Admin pada kesepakatan produk-supplier.
- BUY_PUTUS menjadi biaya modal usaha dan tidak menciptakan utang supplier eksternal.
- Hak supplier TITIP_JUAL diakru satu kali; pembayaran supplier mengurangi utang dan kas, bukan laba untuk kedua kalinya.
- CASH dan QRIS/transfer dipisahkan. Saldo QRIS/transfer belum menjadi uang fisik lapak sampai settlement.
- Dompet, kas pusat, dan rekening bank adalah saldo uang; bukan ukuran laba.
- Riwayat transaksi final tidak dihapus. Koreksi memerlukan alur reversal/adjustment yang tercatat.
- Pembayaran pesanan pelanggan (DP, pelunasan, refund, dan pengakuan pendapatan) belum diaktifkan karena aturan bisnisnya belum dikunci.

## Larangan sebelum release gate lulus

Jangan mencatat transaksi produksi, jangan menjalankan migrasi sebelum health check read-only dan preflight dipahami (buat backup bila ada data penting), dan jangan menganggap perubahan di GitHub otomatis memperbarui proyek Apps Script. Ikuti `docs/deployment.md` dan `docs/release-checklist.md` sebelum aktivasi.
