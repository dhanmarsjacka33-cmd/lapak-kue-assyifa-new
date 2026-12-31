# Panduan deployment

Panduan ini memisahkan publikasi GitHub Pages, sinkronisasi sumber GAS, dan migrasi database. Ketiganya adalah operasi berbeda. Jangan menganggap push ke GitHub otomatis memperbarui Apps Script.

## A. Repository GitHub

Repository yang digunakan: **`dhanmarsjacka33-cmd/lapak-kue-assyifa-new`**.

GitHub Pages harus memakai **GitHub Actions** sebagai source dan menerbitkan folder `frontend/`. Jangan mengubah repository aplikasi lama `lapak-kue-assyifa`.

## B. Sinkronisasi sumber Google Apps Script

1. Buka proyek Google Apps Script backend yang memang ditujukan untuk aplikasi baru.
2. Pastikan akun pemilik proyek juga memiliki akses ke spreadsheet database yang benar.
3. Salin semua file di folder `gas/`, termasuk `Bridge.html` dan manifest `appsscript.json`, atau gunakan Clasp.
4. Jangan mencampur file dari repository aplikasi lama dan baru.

### Opsi Clasp

```bash
npm install
npx clasp login
cp .clasp.json.example .clasp.json
# Ganti scriptId dalam .clasp.json dengan ID proyek GAS target.
npx clasp push
```

`.clasp.json` harus mengarah ke folder GAS dan tidak boleh di-commit karena berisi ID proyek privat. Periksa daftar file yang akan didorong sebelum menjalankan `clasp push`.

## C. Script Properties

Pada Apps Script → Project Settings → Script Properties, atur:

| Key | Nilai |
|---|---|
| `APP_ORIGIN_ALLOWLIST` | `https://dhanmarsjacka33-cmd.github.io` |
| `SESSION_TTL_DAYS` | `30` atau nilai lebih pendek sesuai kebijakan |
| `BOOTSTRAP_ADMIN_LOGIN` | Email/username Admin pertama |
| `BOOTSTRAP_ADMIN_NAME` | Nama tampilan Admin |
| `BOOTSTRAP_ADMIN_PASSWORD` | Password awal sementara |

`APP_ORIGIN_ALLOWLIST` wajib diisi dengan setidaknya satu origin HTTPS tepat, tanpa path dan tanpa wildcard. Jika kosong atau tidak valid, `doGet()` sengaja menolak konfigurasi bridge.

`SPREADSHEET_ID`:
- Biarkan kosong hanya saat ingin membuat database baru.
- Isi dengan ID database yang telah disiapkan khusus untuk aplikasi ini bila database itu memang targetnya.
- Jangan memasukkan ID spreadsheet produksi aplikasi lama.
- Jangan menebak atau menyalin ID dari file frontend.

## D. Membuat database dan Admin awal

1. Untuk database baru, pastikan `SPREADSHEET_ID` kosong.
2. Jalankan `setupDatabaseManually_()` dari Apps Script Editor. Fungsi membuat spreadsheet `Lapak Kue Pagi - Database` dan menyiapkan schema 1.2.5 (38 tabel/382 kolom).
3. Isi Script Properties Admin awal.
4. Jalankan `setupFirstAdminManually_()` hanya satu kali bila belum ada akun Admin. Bila Admin sudah ada, pertahankan akun tersebut dan jangan jalankan ulang.
5. Jangan membagikan spreadsheet database kepada akun karyawan. Akses data dilakukan melalui aplikasi.

Untuk database yang telah berisi data penting, buat backup/copy terlebih dahulu. Untuk database kosong seperti kondisi yang dikonfirmasi pada proyek ini, ikuti alur inspeksi dan migrasi tanpa menjadikan backup sebagai prasyarat. Jangan menghapus akun Admin yang sudah ada. Baca bagian migrasi di bawah sebelum menjalankan fungsi apa pun.

## E. Inspeksi dan migrasi database

Urutan yang benar:

1. Verifikasi `SPREADSHEET_ID` pada Script Properties mengarah ke database yang benar.
2. Jalankan `healthCheckManually_()`. Fungsi ini **read-only**: tidak membuat sheet, tidak menambah header, dan tidak mengisi default.
3. Periksa `missingSheets`, `missingColumns`, `headerProblems`, serta versi schema.
4. Untuk database yang masih kosong dan tidak memiliki transaksi/data penting, backup tidak menjadi prasyarat migrasi. Jika ada data yang harus dipertahankan, buat backup sebelum migrasi.
5. Bila tidak ada `headerProblems`, jalankan `dbMigrateSchemaManually_()`.
6. Jalankan `healthCheckManually_()` lagi dan pastikan status `OK`.

Migrasi melakukan preflight seluruh sheet sebelum penulisan. Migrasi hanya membuat sheet yang belum ada atau menambah kolom pada ujung schema yang cocok. Header kosong di tengah, kolom dengan urutan berbeda, kolom asing, atau data tanpa header akan menghentikan migrasi. Tidak ada prosedur otomatis yang menghapus atau menggeser data.

Sheet bawaan bernama `Sheet1` hanya digunakan ulang jika benar-benar kosong. Bila berisi data, sheet tersebut dibiarkan apa adanya.

## F. Deploy Web App GAS

1. Deploy → New deployment → Web app.
2. Execute as: **Me** / pemilik deployment.
3. Who has access: **Anyone** agar bridge dapat dimuat dari GitHub Pages pada perangkat karyawan.
4. Deploy dan salin URL `/exec`.
5. Setelah perubahan backend, buat atau perbarui versi deployment. Push GitHub saja tidak memperbarui versi Web App yang aktif.

Akses publik ke bridge tidak berarti akses publik ke data. Semua permintaan data tetap harus memiliki sesi aplikasi yang valid dan melewati pemeriksaan role/outlet pada server.

## G. Hubungkan frontend

Periksa `frontend/js/config.js`. Ubah hanya `GAS_WEB_APP_URL` bila URL deployment GAS target berbeda. Jangan mengganti seluruh file dengan contoh lama; konfigurasi saat ini juga memuat versi protokol dan timeout request.

Frontend mengizinkan host bridge Google yang diperlukan. Backend membalas hanya ke origin GitHub Pages yang tercantum di `APP_ORIGIN_ALLOWLIST`. Jangan memperluas allowlist ke origin yang tidak dibutuhkan dan jangan memakai target origin `*`.

## H. GitHub Pages dan PWA

1. Repository → Settings → Pages → Build and deployment → Source: **GitHub Actions**.
2. Pastikan workflow `.github/workflows/pages.yml` menerbitkan folder `frontend/`.
3. URL Pages yang diharapkan: `https://dhanmarsjacka33-cmd.github.io/lapak-kue-assyifa-new/`.
4. Origin pada Script Property harus `https://dhanmarsjacka33-cmd.github.io` (tanpa subpath repository).
5. Service worker memakai scope relatif agar mengikuti subpath repository. Untuk aset shell, strategi network-first memperbarui aplikasi saat online dan memakai cache shell terakhir saat offline.

## I. Verifikasi setelah deployment uji

- Buka Pages di Chrome Android normal, bukan hanya incognito.
- Pastikan bridge READY diterima dari frame GAS yang benar.
- Uji login, logout, sesi kedaluwarsa, perubahan password, dan akun nonaktif.
- Uji role Admin/Karyawan dan pemisahan akses antar-outlet.
- Uji bahwa pesan dari origin luar ditolak.
- Uji bahwa service worker tidak menyimpan respons API atau token.
- Jalankan fault test transaksi di database salinan; pastikan status tidak pasti tidak diulang otomatis.

Jangan gunakan database produksi untuk transaksi sampai semua bagian `docs/release-checklist.md` yang wajib go-live telah lulus.
