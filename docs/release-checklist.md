# Release checklist — sebelum data produksi

## Infrastruktur
- [ ] Database dibuat dengan 32 tab dan header tepat 300 definisi kolom.
- [ ] Tidak ada sheet produksi aplikasi lama yang dipakai tanpa migrasi/backup resmi.
- [ ] Backup spreadsheet terjadwal dan prosedur restore diuji.
- [ ] Script Properties tidak terekspos ke frontend atau Git.

## Bridge
- [ ] Bridge READY diterima dari iframe yang tepat.
- [ ] Parent memvalidasi `event.source` dan origin iframe yang benar.
- [ ] Bridge memvalidasi `event.source`, `event.origin`, protocol, ukuran pesan, dan request shape.
- [ ] Target origin tidak pernah `*`.
- [ ] Chrome Android normal, incognito, dan PWA diuji.
- [ ] Timeout/bridge reload menandai request sebagai tidak pasti dan retry memakai requestId yang sama.

## Auth dan akses
- [ ] Password hashing PBKDF2 benchmarked di GAS; latency login terukur.
- [ ] Login gagal mengaktifkan rate limit.
- [ ] Token mentah tidak muncul di URL, log, atau sheet.
- [ ] Logout, perubahan password, dan akun nonaktif mencabut sesi.
- [ ] Karyawan tidak dapat mengubah role/userId/outlet scope dari payload palsu.
- [ ] Karyawan tidak dapat membaca earnings karyawan lain.

## Transaksi
- [ ] Duplicate request + payload sama menghasilkan satu transaksi.
- [ ] Request ID sama + payload berbeda ditolak.
- [ ] Kegagalan paksa di antara penulisan detail dan commit marker membuat operasi tetap tersembunyi.
- [ ] PREPARED yang tertinggal muncul pada laporan recovery Admin.
- [ ] Penjualan dialokasikan eksplisit per receipt; tidak ada FIFO tersembunyi.
- [ ] Saldo stok tidak negatif dan per supplier/receipt tere konsiliasi.
- [ ] CASH vs QRIS/TF dan wallet vs kas pusat tere konsiliasi.
- [ ] Hak supplier terakru sekali; pembayaran tidak mengurangi laba lagi.
- [ ] Rumus Kas/Laporan belum dipakai sebelum disepakati dan diuji contoh transaksi.

## Performa dan operasional
- [ ] 4 pengguna bersamaan: target p95 tercapai.
- [ ] 8 pengguna bersamaan: target p95 tercapai atau mitigasi tertulis.
- [ ] 12 pengguna stress: tidak ada duplikasi/korupsi; kegagalan ditangani dengan aman.
