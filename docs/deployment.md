# Panduan deployment

## A. Siapkan repository GitHub

Buat repository baru bernama **`lapak-kue-assyifa-new`** pada akun GitHub pemilik. Untuk GitHub Pages gratis, pilih repository public. Jangan mengubah atau menimpa repository `lapak-kue-assyifa` yang lama.

Setelah repository kosong dibuat, unggah seluruh isi folder proyek ini ke branch `main`.

## B. Siapkan proyek Google Apps Script

1. Buka `https://script.google.com/home/projects/create` dengan akun Google pemilik database.
2. Beri nama proyek `Lapak Kue Assyifa New - Backend`.
3. Salin seluruh file `.gs`, `Bridge.html`, dan `appsscript.json` dari folder `gas/` ke proyek Apps Script (atau gunakan `clasp`).
4. Aktifkan tampilan file manifest `appsscript.json` bila belum terlihat.

### Opsi Clasp

```bash
npm install
npx clasp login
cp .clasp.json.example .clasp.json
# Ganti scriptId dalam .clasp.json dengan ID proyek GAS Anda
npx clasp push
```

`rootDir` pada `.clasp.json` harus mengarah ke `gas`. Jangan commit `.clasp.json` karena memuat ID proyek privat.

## C. Atur Script Properties

Di Apps Script → Project Settings → Script Properties, isi:

| Key | Nilai |
|---|---|
| `APP_ORIGIN_ALLOWLIST` | `https://dhanmarsjacka33-cmd.github.io` (tanpa path dan tanpa trailing slash) |
| `ENVIRONMENT` | `DEVELOPMENT` saat tes, ubah `PRODUCTION` sebelum go-live |
| `SESSION_TTL_DAYS` | `30` |
| `BOOTSTRAP_ADMIN_LOGIN` | email/username admin pertama |
| `BOOTSTRAP_ADMIN_NAME` | nama tampilan admin |
| `BOOTSTRAP_ADMIN_PASSWORD` | password awal sementara; hapus setelah setup |

Jangan mengisi `SPREADSHEET_ID` bila ingin fungsi setup membuat spreadsheet baru. Jika sudah punya database yang disiapkan khusus untuk aplikasi ini, masukkan ID-nya setelah backup. Jangan memakai sheet produksi aplikasi lama.

## D. Buat database dan akun Admin awal

Dari Apps Script Editor, jalankan `setupDatabaseManually_()` satu kali. Fungsi akan membuat spreadsheet `Lapak Kue Pagi - Database` bila `SPREADSHEET_ID` belum diisi, kemudian membuat 38 tab beserta header schema.

Setelah database siap dan Script Properties akun awal terisi, jalankan `setupFirstAdminManually_()` satu kali. Password di-hash; properti `BOOTSTRAP_ADMIN_PASSWORD` dihapus setelah sukses. Jangan membagikan file Spreadsheet ke karyawan.

Jika fungsi dengan akhiran underscore tidak terlihat pada pemilih fungsi di editor, panggil dari fungsi sementara `function runSetup(){ setupDatabaseManually_(); }`, jalankan `runSetup`, lalu hapus fungsi sementara. Jangan menambahkan wrapper ini ke deployment publik.

## E. Deploy GAS Web App

1. Deploy → New deployment → Web app.
2. Execute as: **Me** (pemilik proyek/database).
3. Who has access: **Anyone** (agar halaman GitHub Pages dan perangkat karyawan dapat memuat bridge tanpa login Google). Akses data tetap dikontrol oleh login aplikasi dan validasi server-side.
4. Deploy dan salin URL `/exec`.
5. Setelah mengubah kode, buat versi deployment baru atau edit deployment agar versi terbaru aktif.

## F. Hubungkan frontend

Edit `frontend/js/config.js`:

```js
window.APP_CONFIG = {
  GAS_WEB_APP_URL: "PASTE_URL_WEB_APP_EXEC_DI_SINI",
  BRIDGE_ALLOWED_ORIGINS: [
    "https://script.google.com",
    "https://script.googleusercontent.com"
  ],
  REQUEST_TIMEOUT_MS: 15000
};
```

Bridge meneruskan pesan ke `window.top` karena HTML Service dapat memakai frame bersarang. Frontend menerima pesan hanya bila `event.source` merupakan turunan dari iframe GAS yang dipasang, dan balasan hanya dikirim ke origin GitHub Pages yang disimpan dalam Script Properties. Origin bridge harus tetap HTTPS dan cocok dengan host Google Apps Script (`script.google.com`, `script.googleusercontent.com`, atau host bertanda `-script.googleusercontent.com`). Pada deploy pertama, periksa `event.origin` aktual di Chrome Android. Bila Google mengubah host, tambahkan origin aktual yang spesifik ke `BRIDGE_ALLOWED_ORIGINS`; jangan memperluasnya menjadi wildcard. `APP_ORIGIN_ALLOWLIST` pada GAS harus cocok tepat dengan origin GitHub Pages di atas.

## G. GitHub Pages

1. Push folder proyek ke branch `main`.
2. Repository → Settings → Pages → Build and deployment → Source: **GitHub Actions**.
3. Workflow `.github/workflows/pages.yml` akan mempublikasikan folder `frontend/` ke GitHub Pages.
4. Pastikan URL yang diterbitkan adalah `https://dhanmarsjacka33-cmd.github.io/lapak-kue-assyifa-new/` dan origin yang diizinkan di GAS adalah `https://dhanmarsjacka33-cmd.github.io`.
5. Service worker memakai scope relatif `./`, sehingga tetap mengikuti subpath repository.

## H. Verifikasi awal

- Buka URL GitHub Pages pada Chrome Android mode normal.
- Uji handshake bridge dan tombol login.
- Uji login Admin, logout, sesi kadaluarsa, dan akun nonaktif.
- Uji Karyawan hanya melihat outlet penugasannya.
- Uji pesan palsu dari origin lain tidak diproses.
- Uji service worker tidak menyimpan response API atau halaman berisi token.

Jangan gunakan data sungguhan sebelum `docs/release-checklist.md` lulus.
