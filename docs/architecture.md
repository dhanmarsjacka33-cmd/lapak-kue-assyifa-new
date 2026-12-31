# Arsitektur dan batas implementasi

## Pilihan teknologi

- Frontend: HTML/CSS/JavaScript statis; dipublikasikan via GitHub Pages.
- Transport: iframe HtmlService, `postMessage` dengan pemeriksaan `event.source` dan exact origin, lalu `google.script.run`.
- Backend: Google Apps Script V8.
- Database: satu Google Spreadsheet pusat; 32 tab yang dibuat dari schema contract.
- Session: bearer token opaque; yang disimpan di sheet hanya hash token.

## Kenapa bridge

Halaman GitHub Pages tidak menjalankan `google.script.run` secara langsung. Halaman itu mengirim pesan terstruktur ke iframe HtmlService yang berasal dari deployment GAS. Bridge memvalidasi origin dan sumber pesan sebelum meneruskan request ke fungsi publik tunggal `bridgeDispatch`.

`ALLOWALL` digunakan agar iframe dapat dimuat lintas domain. Ini memperluas permukaan clickjacking; karena itu origin allowlist, `event.source`, CSP frontend, dan iframe URL tetap harus dikendalikan. Jangan memakai `postMessage('*')`.

## Batas konsistensi Sheets

Google Sheets bukan database transaksional ACID lintas tab. Operation journal menyediakan commit marker logis:

1. validasi session/role/outlet/payload;
2. critical section singkat dengan `LockService`;
3. cek `request_id` + hash payload;
4. tulis status `PREPARED`;
5. tulis baris domain yang menyimpan `request_id` sama;
6. tulis `COMMITTED` sebagai langkah terakhir;
7. laporan hanya membaca baris dari operasi `COMMITTED`.

Jika proses berhenti sebelum langkah 6, baris parsial harus tetap tersembunyi dan ditangani recovery; tidak boleh dihapus diam-diam. Helper saat ini tersedia, tetapi belum semua modul transaksi yang menggunakannya.

## Pengukuran performa

Target p95 awal dari kontrak: bootstrap 2 detik, absensi 2 detik, stok/penjualan 3 detik, submit laporan 5 detik, dashboard 3 detik. Target ini belum teruji pada deployment. Uji 4, 8, dan 12 pengguna bersamaan.
