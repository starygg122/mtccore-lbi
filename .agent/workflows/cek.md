---
description: Cek status sinkronisasi GitHub dan kesiapan deployment Vercel mtccore-lbi
---

Saat pengguna mengetik `/cek`, `cek deploy`, atau `udah live?`, langsung jalankan pengecekan berikut di terminal secara berurutan tanpa bertanya lagi:
1. Jalankan `git status -s` untuk memastikan tidak ada perubahan lokal yang tertinggal.
2. Bandingkan hash commit lokal (`git rev-parse --short HEAD`) dengan hash remote GitHub (`git ls-remote origin HEAD`).
3. Cek status deployment Vercel via `npx vercel ls` (jika tersedia/login).
4. Balas HANYA dengan format super singkat 3 baris ini (tanpa penjelasan panjang):
   - **Git Status:** Bersih / Masih ada file belum di-push
   - **GitHub Sync:** Sudah sama (`<hash>`) / Belum sinkron
   - **Vercel (`[https://mtccore-lbi.vercel.app](https://mtccore-lbi.vercel.app)`):** Siap dibuka / Sedang build / Error
