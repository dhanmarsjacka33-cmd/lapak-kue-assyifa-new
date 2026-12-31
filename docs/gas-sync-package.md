# Paket sinkronisasi Google Apps Script

Paket ini dibuat oleh GitHub Actions dari source `main` setelah `npm run check` lulus. Isinya mencakup folder `gas/`, manifest Apps Script, bridge HTML, schema database, dan contoh konfigurasi Clasp.

Paket **tidak** memuat:
- ID spreadsheet atau Script ID yang privat.
- Token Clasp/OAuth atau password.
- Data pengguna dan data transaksi.

## Cara menggunakan paket

1. Buka repository → Actions → workflow **Package Google Apps Script source**.
2. Buka run terbaru yang berstatus success pada commit yang ingin disinkronkan.
3. Unduh artifact bernama `lapak-kue-assyifa-gas-source`, lalu ekstrak ZIP.
4. Pastikan proyek Apps Script yang akan diperbarui adalah proyek yang memiliki deployment URL yang digunakan di `frontend/js/config.js`.
5. Di Apps Script → Project Settings, salin **Script ID**. Jangan memakai Deployment ID dari URL `/exec`.
6. Pada folder hasil ekstrak, salin `.clasp.json.example` menjadi `.clasp.json`, kemudian ganti placeholder `scriptId` dengan Script ID yang benar.
7. Pada komputer yang memiliki Node.js 20+, jalankan:

```bash
npm install
npx clasp login
npx clasp status
npx clasp push
```

Periksa daftar file dan perubahan yang akan dikirim sebelum mengonfirmasi push. Jangan memakai opsi force yang menghapus file remote yang tidak dikenal. File lokal dikirim ke proyek Apps Script yang Script ID-nya telah dipilih.

Bila tidak memakai Clasp, source pada folder `gas/` dapat dipindahkan melalui Apps Script Editor. Pastikan seluruh file `.gs`, `Bridge.html`, dan `appsscript.json` ikut disinkronkan; jangan hanya memperbarui satu file.

## Setelah source tersinkron

1. Buka Script Properties dan pastikan `SPREADSHEET_ID` mengarah ke spreadsheet Lapak Kue Assyifa yang benar.
2. Pastikan `APP_ORIGIN_ALLOWLIST` bernilai `https://dhanmarsjacka33-cmd.github.io`.
3. Jalankan `healthCheckManually_()`. Fungsi ini hanya membaca struktur dan melaporkan kebutuhan migrasi.
4. Karena database dikonfirmasi masih kosong dari transaksi operasional, backup tidak menjadi prasyarat migrasi ini. Tetap pastikan spreadsheet target benar dan jangan mengubah database aplikasi lain.
5. Jika hasil inspeksi menunjukkan kekurangan schema tanpa `headerProblems`, jalankan `dbMigrateSchemaManually_()`.
6. Jalankan lagi `healthCheckManually_()`. Hasil yang diharapkan: schema `1.2.5`, 38 tabel, 382 kolom, dan status `OK`.
7. Pertahankan akun Admin yang sudah ada. Jangan jalankan `setupFirstAdminManually_()` lagi bila tabel Users masih memiliki satu Admin.
8. Deploy versi Web App baru melalui Deploy → Manage deployments → Edit → New version. Deployment ID tetap sama sehingga URL `/exec` yang digunakan frontend tetap dapat dipakai.
9. Uji bridge dan login sebelum mulai mengisi master data atau transaksi.

## Kondisi yang menghentikan proses

Jangan menjalankan migrasi bila `headerProblems` berisi header yang tidak cocok, kolom kosong di tengah, atau data tanpa header. Jangan mengubah `SPREADSHEET_ID` sekadar agar health check menjadi hijau. Selidiki target dan source project terlebih dahulu.


## Diagnostik pesan FEATURE_NOT_READY / backend route mismatch

Pesan lama "Fitur ini belum diaktifkan. Fondasi autentikasi dan database sedang diuji terlebih dahulu." berarti request sudah lolos pemeriksaan registry API, tetapi ApiRouter.gs pada deployment tidak memiliki cabang route untuk action tersebut. Ini bukan indikasi bahwa password atau spreadsheet harus di-reset.

Pada release v0.5.4:
- Frontend memeriksa appVersion yang dikembalikan oleh app.bootstrap sebelum membuka dashboard.
- Backend memakai kode BACKEND_ROUTE_MISSING dan menyertakan nama action saat ada route yang belum tersedia.
- Jika versi backend lebih rendah dari v0.5.4, frontend menghentikan akses operasional dan meminta sinkronisasi source GAS lengkap.

**Penting:** jangan hanya mengganti Config.gs atau ApiRouter.gs. Sinkronkan seluruh file pada folder gas/ dari paket release yang sama, termasuk ApiActions.gs, semua service handler, Bridge.html, dan appsscript.json. Setelah itu, edit deployment dengan opsi New version pada Web App yang Script ID-nya benar. URL /exec tetap sama ketika deployment yang sama diedit.
