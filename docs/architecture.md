# Arsitektur aplikasi

## Komponen utama

- **Frontend:** HTML/CSS/JavaScript statis sebagai PWA; diterbitkan melalui GitHub Pages.
- **Transport:** iframe Google Apps Script HtmlService, `postMessage` dengan validasi origin dan ancestry frame, lalu `google.script.run`.
- **Backend:** Google Apps Script V8.
- **Database:** satu Google Spreadsheet pusat, schema 1.2.5 berisi 38 tabel dan 382 kolom.
- **API:** 61 action pada `contracts/api-contract-v1.json`, diregistrasikan dalam `gas/ApiActions.gs` dan diarahkan oleh `gas/ApiRouter.gs`.
- **Session:** bearer token opaque; hanya hash token disimpan pada sheet.
- **PWA:** service worker memakai network-first untuk aset shell statis same-origin, memperbarui cache saat online, dan memakai cache shell saat offline. Respons transaksi/API tidak disimpan di cache aplikasi.

## Alur request

1. Frontend membuat envelope berisi `protocolVersion`, `requestId`, action, payload, dan session token bila sudah login.
2. Frontend mengirim pesan ke frame GAS dan memvalidasi balasan berdasarkan sumber frame dan origin yang dikenali.
3. Bridge hanya menerima pesan dari `window.top` dan origin yang terdapat dalam `APP_ORIGIN_ALLOWLIST`.
4. Bridge meneruskan envelope ke fungsi publik tunggal `bridgeDispatch`.
5. Router memvalidasi request, memeriksa session, lalu menerapkan role yang ditetapkan pada registry API.
6. Service handler memvalidasi hak akses outlet dan aturan domain sebelum membaca atau menulis data.

Origin allowlist harus berisi minimal satu origin HTTPS yang tepat, tanpa path. Jangan menggunakan wildcard atau origin yang tidak dibutuhkan. `ALLOWALL` diperlukan agar iframe dapat dimuat lintas domain, sehingga validasi sumber pesan, origin, dan konfigurasi iframe wajib dipertahankan.

## Autentikasi dan sesi

- Password menggunakan PBKDF2-HMAC-SHA256 dengan salt unik dan 120.000 iterasi saat ini.
- Token sesi acak/opaque; yang disimpan di sheet adalah hash token.
- Masa sesi dibatasi maksimal 30 hari dan dapat dipendekkan melalui Script Property `SESSION_TTL_DAYS`.
- Login gagal dibatasi melalui Script Cache.
- Password berubah atau akun dinonaktifkan menyebabkan sesi terkait dicabut.
- Perubahan password menggunakan lock untuk menghindari dua perubahan akun yang saling menimpa.

PBKDF2 masih harus diukur pada runtime Apps Script yang akan dipakai. Jangan menurunkan jumlah iterasi hanya untuk mempercepat login tanpa evaluasi keamanan.

## Konsistensi transaksi di Google Sheets

Google Sheets tidak menyediakan transaksi ACID lintas sheet. Layanan transaksi menggunakan journal logis:

1. validasi sesi, role, outlet, dan payload;
2. memperoleh `LockService.getScriptLock()` untuk critical section;
3. memeriksa ID request dan hash action/payload;
4. mencatat status `PREPARED`;
5. menulis baris domain dengan `request_id` yang sama;
6. menulis status `COMMITTED` sebagai penanda akhir;
7. pembacaan transaksi menghormati commit marker.

Status journal:

| Status | Makna | Kebijakan |
|---|---|---|
| `PREPARED` | Request sudah dicatat, tetapi penyelesaian belum terlihat | Tidak dijalankan ulang otomatis; perlu pemeriksaan |
| `COMMITTED` | Penulisan selesai dan hasil tersimpan | Replay dengan request/payload sama mengembalikan hasil yang sama |
| `FAILED_VALIDATION` | Validasi gagal sebelum penulisan data dimulai | Form dapat diperbaiki dan dikirim dengan request ID baru |
| `FAILED_RECOVERY` | Penulisan sudah dimulai sebelum error | Tidak dianggap aman untuk retry; perlu pemeriksaan manual |

Action `operations.recovery.list` hanya untuk Admin dan hanya membaca daftar `PREPARED` serta `FAILED_RECOVERY`. Endpoint ini tidak melakukan rollback, replay, atau mengubah status. Jangan menghapus baris journal untuk menyelesaikan kasus tidak pasti.

**Batas penting:** journal ini adalah mekanisme idempotency dan penanda penyelesaian logis, bukan transaksi ACID Google Sheets. Baris baru yang membawa `request_id` dapat disaring melalui committed-read, tetapi pembaruan pada baris lama dilakukan langsung dan tidak memiliki rollback otomatis. Jika proses berhenti setelah sebagian update lama berhasil, status `FAILED_RECOVERY` berarti sebagian perubahan mungkin sudah terjadi. Daftar Recovery hanya menunjukkan kasus dan pemiliknya; Admin harus memeriksa data sumber, log audit, serta backup sebelum memutuskan koreksi. Jangan mengirim ulang transaksi atau menganggap status gagal berarti tidak ada perubahan.

## Migrasi dan inspeksi database

- `dbSchemaInspection_()` memeriksa sheet, header, dan metadata versi tanpa menulis.
- `healthCheckManually_()` bersifat read-only.
- `dbMigrateSchemaManually_()` memeriksa seluruh target sheet sebelum perubahan pertama.
- Migrasi hanya membuat sheet yang belum ada atau menambahkan suffix header yang hilang.
- Header kosong di tengah, urutan berbeda, kolom asing, atau data tanpa header menyebabkan migrasi berhenti.
- Sheet `Sheet1` bawaan hanya dapat dipakai ulang jika benar-benar kosong. Sheet yang berisi data tidak diganti namanya.

Migrasi bukan pengganti backup. Bila spreadsheet berisi data penting yang harus dipertahankan, buat dan verifikasi salinan terlebih dahulu. Bila database benar-benar kosong dari data operasional, backup bukan prasyarat migrasi. Dalam semua kondisi, verifikasi ID database dan jalankan health check read-only sebelum migrasi.

## Batas performa dan kapasitas

Setiap request backend berjalan dengan pembacaan sheet dan critical section yang diserialisasi oleh Script Lock untuk operasi tulis. Ini menjaga konsistensi logis tetapi berarti operasi tulis bersamaan akan antre. Pembacaan banyak tabel juga dapat melambat saat riwayat tumbuh.

Target awal yang perlu diukur pada deployment nyata:

| Alur | Target awal p95 |
|---|---:|
| Bootstrap | 2 detik |
| Absensi | 2 detik |
| Stok/penjualan | 3 detik |
| Pengajuan laporan | 5 detik |
| Dashboard | 3 detik |

Target tersebut belum dibuktikan. Uji bertahap pada 4 dan 8 pengguna bersamaan, lalu lakukan stress test terkontrol. Jika antrean lock, ukuran sheet, atau latensi melewati ambang, evaluasi pengarsipan data dan pemisahan data historis sebelum jumlah pengguna bertambah.
