---
description: Otomatis verifikasi build, commit, dan push ke GitHub/Vercel setelah selesai mengedit kode
globs: "**/*"
alwaysApply: true
---

# Aturan Auto-Commit & Push ke Vercel (`mtccore-lbi`)

Setiap kali selesai membuat, mengubah, atau menghapus file kode pada proyek ini (kecuali jika pengguna secara eksplisit meminta untuk menahan push), wajib jalankan langkah berikut secara berurutan di terminal:

1. **Verifikasi Build Lokal:**
   Jalankan `npm run build` untuk memastikan tidak ada error TypeScript, syntax, atau import yang rusak sebelum masuk ke server produksi Vercel.
   - Jika build gagal, **JANGAN** lakukan commit atau push. Perbaiki error terlebih dahulu sampai `npm run build` berhasil.

2. **Staging & Commit:**
   - Cek `git status` dan pastikan file sensitif (`.env`, `.env.local`) tidak ikut ter-stage.
   - Jalankan `git add .`
   - Buat commit dengan pesan singkat dan deskriptif sesuai perubahan (contoh: `git commit -m "feat: update modul monitoring mtccore"`).

3. **Push ke GitHub (Trigger Vercel):**
   - Jalankan `git push origin main`
   - Konfirmasikan di akhir respons bahwa perubahan sudah berhasil di-push ke GitHub dan sedang di-build otomatis oleh Vercel.
