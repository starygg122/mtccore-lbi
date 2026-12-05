---
description: Cek sekaligus Git Status, GitHub Sync, dan Vercel Live lewat perintah /cek online
---

Saat pengguna mengetik `/cek online`, langsung jalankan 3 pemeriksaan ini sekaligus di terminal secara berurutan tanpa bertanya:
1. `git status -s` (pastikan bersih / tidak ada file tertinggal)
2. `git rev-parse --short HEAD` dan `git ls-remote origin HEAD` (pastikan hash lokal & GitHub remote sama)
3. `npx vercel ls` (cek status deployment terbaru di Vercel)

Setelah selesai, balas HANYA dengan format 4 baris ringkas berikut (tanpa tambahan teks lain):
- **Git Status:** Bersih (tidak ada file tertinggal)
- **GitHub Sync:** Sudah sama (`<hash>`)
- **Vercel (`https://mtccore-lbi.vercel.app`):** Siap dibuka (atau tampilkan status aktualnya jika masih Building / Error)
- **Status Akhir:** Ketiganya sudah dicek dan selesai dilakukan.
