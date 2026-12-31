# Upload ke GitHub

1. Buat repository kosong `lapak-kue-assyifa-new` pada akun GitHub `dhanmarsjacka33-cmd`. Pilih **Public** bila ingin GitHub Pages gratis. Jangan centang Add README, .gitignore, atau license karena file tersebut sudah tersedia di paket ini.
2. Ekstrak ZIP ini di komputer atau lingkungan yang memiliki Git.
3. Buka terminal dari folder `lapak-kue-assyifa-new` dan jalankan:

```bash
./scripts/push-to-github.sh
```

4. Setelah push, buka Settings → Pages dan pilih Source **GitHub Actions**.
5. Workflow `pages.yml` akan menerbitkan folder `frontend/`.

Jika memakai GitHub web upload, unggah seluruh isi folder termasuk folder tersembunyi `.github/` dan file dotfiles. Metode Git disarankan agar struktur dan workflow tersembunyi tidak terlewat.
