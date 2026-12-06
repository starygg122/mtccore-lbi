---
name: mtccore-module-builder
description: Standar pengembangan bertahap untuk modul baru di proyek mtccore-lbi (React, Vite, Tailwind, Zustand, TanStack Query, Supabase PostgreSQL). Gunakan saat membangun atau memigrasikan modul dari cetak biru GAS/Excel ke mtccore-lbi agar skema SQL, RLS, RPC atomik, Keep-Alive tab, RBAC, dan validasi build tetap konsisten.
---

# Standar Pengembangan Modul `mtccore-lbi`

Gunakan skill ini setiap kali membangun atau memperluas modul di `mtccore-lbi`, termasuk saat menerima perintah **`"Kerjakan Fase X"`** (mengacu pada [roadmap-eksekusi-mtccore.md](../../docs/roadmap-eksekusi-mtccore.md), [blueprint-migrasi-gas.md](../../docs/blueprint-migrasi-gas.md), skill [mtccore-ui-ux](../mtccore-ui-ux/SKILL.md), dan aturan permanen di `.agent/rules/mtccore-lbi-memory.md`).

## Protokol Eksekusi Perintah `"Kerjakan Fase X"`
Setiap kali user memberi perintah `"Kerjakan Fase X"` (dari **Fase 0A / Fase 0B** sampai **Fase 7**) di sesi percakapan mana pun:
1. Baca bagian **Fase X** di `docs/roadmap-eksekusi-mtccore.md` (Menu Induk/Submenu/Fitur, Tabel Supabase + RPC + RLS, Efek UI/UX & Motion, dan *Definition of Done*).
2. Baca juga `.agent/skills/mtccore-ui-ux/SKILL.md` agar kepatuhan ***Dark Luxury Navigation* (*Obsidian & Champagne Gold*)**, *Mieruka High-Contrast Safety*, `@media print` White-Paper Override, `TabScrollContainer` (Lenis per tab), `SecondarySidebar`, `SlideOverLayer`, `VirtualTable` (`@tanstack/react-virtual`), `LiveCameraCapture`, `SignatureCanvas`, dan `FlaticonIcon` terjaga.
3. Eksekusi langkah 1 sampai langkah 4 di bawah ini secara berurutan tanpa melompati validasi RLS, RPC atomik, atau `build`. Jika ada poin skema atau aturan bisnis yang ambigu/kurang pas, ajukan konfirmasi terlebih dahulu dan jangan mengambil keputusan sendiri.
4. Setelah seluruh *Definition of Done* Fase X terpenuhi dan terverifikasi (`npx tsc --noEmit`, `npm run lint`, `npm run build`), perbarui status progres fase di `.agent/rules/mtccore-lbi-memory.md` dan `docs/roadmap-eksekusi-mtccore.md`, langsung sinkronkan SQL/database ke Supabase live (`npm run db:apply <file.sql>` / `npm run migrate:push`), lalu `git add`, `git commit`, dan `git push origin main` agar Vercel otomatis deploy.

## Alur Pengerjaan Bertahap (Wajib Berurutan)

### Langkah 1: Desain & Migrasi SQL Supabase (`supabase/migrations/`)
1. Cek kesesuaian nama tabel dan kolom `snake_case` terhadap sheet/kolom sumber di `docs/blueprint-migrasi-gas.md` agar migrasi data Excel/JSON lama tetap mulus.
2. Buat file migrasi baru berurutan tanggal di `supabase/migrations/YYYYMMDD_<nama_modul>.sql` yang idempoten (`CREATE TABLE IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`, `DROP POLICY IF EXISTS`).
3. **Wajib lengkapi setiap tabel baru dengan:**
   - Primary key UUID (`id uuid PRIMARY KEY DEFAULT gen_random_uuid()`) + `created_at` & `updated_at` (`timestamptz DEFAULT now()`).
   - Foreign key dan `CHECK` constraint yang jelas.
   - `ALTER TABLE public.<nama_tabel> ENABLE ROW LEVEL SECURITY;`
   - Policy RLS eksplisit memakai helper keamanan yang sudah ada (`public.is_authenticated_active()`, `public.is_operational_role()`, `public.is_admin_or_super()`, `public.is_super_admin()`).
   - Trigger audit otomatis untuk tabel transaksi/master kritikal.
4. **Transaksi Multi-Tabel via RPC:** Jika modul memotong/menambah stok, menutup WO, atau mencatat transaksi lintas tabel, buat fungsi PostgreSQL `SECURITY DEFINER` (`SET search_path = public`) dengan `FOR UPDATE` row lock dan validasi peran di awal fungsi.
5. **Terapkan Langsung ke Supabase Live:** Segera setelah file `.sql` atau seed data selesai dibuat, jalankan `npm run db:apply supabase/migrations/<file>.sql` (untuk DDL/RPC/RLS bila `SUPABASE_ACCESS_TOKEN` tersedia di `.env.local`) dan/atau `npm run migrate:push` / skrip `SUPABASE_SERVICE_ROLE_KEY` (untuk DML/seed data). Tetap konfirmasi ke user sebelum operasi destruktif (`DROP`/`TRUNCATE`).

### Langkah 2: RBAC, Tipe, Query Hook & Realtime Sync
1. **RBAC (`src/stores/useTabStore.ts` & `src/lib/rbac.ts`):**
   - Pastikan `ModuleKey` sudah terdaftar dan dipetakan di `SUPER_ADMIN_MODULES` / `OPERATIONAL_MODULES` (atau set izin khusus bila modul hanya untuk `admin`/`super_admin`).
   - Pastikan dropdown teknisi selalu memakai `useTechnicians()` (tidak pernah menyertakan `super_admin`).
2. **TanStack Query (`src/hooks/useCmmsQueries.ts` atau hook modular `src/hooks/use<Module>Queries.ts`):**
   - Definisikan interface TypeScript yang bersih (hindari `any`).
   - Gunakan `staleTime: 1000 * 60 * 5` dan invalidasi seluruh `queryKey` terkait di `onSuccess` mutation.
3. **Realtime (`src/hooks/useRealtimeSync.ts`):**
   - Daftarkan listener `postgres_changes` dengan debounce `300ms` ke `scheduleInvalidate(...)` untuk tabel-tabel utama modul baru agar sinkron lintas pengguna dan lintas tab.

### Langkah 3: Komponen UI Modul & Navigasi 4-Tingkat Keep-Alive (*Dark Luxury Navigation*)
1. **Lokasi Modul:** Tempatkan di `src/modules/<domain>/<NamaModule>.tsx`.
2. **Hierarki Navigasi, UI/UX Dark Luxury & Standar Keep-Alive:**
   - Ikuti standar `.agent/skills/mtccore-ui-ux/SKILL.md` serta pola `Primary Sidebar Luxury Rail (Hover Tooltip -> Klik Buka Grid Ikon -> Hover Spotlight Non-Clickable -> Klik Tile Buka Tab)` -> `Tab Bar` -> `Secondary Sidebar / Docked Inspector (Sec-bar Auto-Adjust 0ms Instant Smooth)` -> `Slide-Over Layer / Drawer (Portal z-[100])`.
   - **Auto-Adjust Fluid Layout:** Kontainer modul kerja wajib memakai lebar penuh (`w-full`) tanpa `max-w-*` sempit agar layar penuh (100% zoom) tidak menyisakan ruang kosong berlebih di kiri/kanan, dipadukan `SecondarySidebar` responsif (`lg:`) serta CSS `@container` untuk grid kartu internal.
   - Desain ***Dark Luxury Navigation* (*Obsidian & Champagne Gold*) + Mieruka Safety Contrast**: kanvas obsidian `#07080B`, kartu elevated `#0E1117` (`rounded-2xl border border-white/[0.08] shadow-luxury-card`), CTA/aksen utama Champagne Gold (`#D4AF37`), status semantik kontras tinggi (`Normal` `#10B981`, `Waspada` `#F59E0B`, `Kritis` `#EF4444`), form input recessed `#0B0D12` berikon leading + focus ring emas, serta header/card bergaya Bento & Spotlight bila sesuai.
   - Gunakan `SecondarySidebar` (`src/components/layout/SecondarySidebar.tsx`), `SlideOverLayer` (`src/components/layout/SlideOverLayer.tsx`), `VirtualTable` (`@tanstack/react-virtual`) untuk tabel besar, `FlaticonIcon` (`src/components/ui/FlaticonIcon.tsx` — `@flaticon/flaticon-uicons` `rr`/`sr`), `TactileButton` / `AnimatedCard` (tactile press `scale: 0.97`), dan `SkeletonShimmer` (`src/components/ui/SkeletonShimmer.tsx`) untuk loading state. Jangan memakai `lucide-react` untuk modul baru dan jangan memasang Lenis di `window` karena setiap tab sudah dibungkus `TabScrollContainer`.
   - Pastikan seluruh area cetak (`FR.PMT.13`, **`FR.PMT.43-00` + Logo PT LBI lokal `public/images/logo-lbi.png`**, label QR `35x35 mm` / `50x50 mm` / `A4`, print denah LBI) memakai override `@media print` kertas putih (`#FFFFFF`) & tinta hitam (`#000000`) agar pemindaian QR dan cetak laser tetap tajam.
   - Untuk foto Activity Logbook (`FR.PMT.43-00`), kompres di browser target `< 200KB` (WebP/JPEG) sebelum unggah ke Supabase Storage, dan pastikan edit `super_admin` tercatat silent ke `activity_audit_logs` tanpa menampilkan nama `super_admin` di kolom form/TTD.
   - Modul multi-fitur menerima prop `parentTab: WorkspaceTab` dan mengelola tampilan internalnya melalui `Sec-bar` / sub-tab Keep-Alive (`openSubTab`, `setActiveSubTab`, `closeSubTab`, `setSubTabDirty`) serta `Layer / Drawer` untuk form detail/inspektor agar posisi scroll dan input form tidak hilang saat berpindah tab.
   - Pada modul **`Monitoring Suhu & Energi`**, pengambilan foto wajib memakai kamera langsung `LiveCameraCapture` (`getUserMedia` + watermark kanvas WIB mengacu `get_server_time()`, anti-galeri) ke bucket `monitoring-photos`, serta menerapkan validasi ketat logika **`AND`** (nilai valid DAN foto kamera langsung wajib terisi pada tiap titik non-OFF) + banner peringatan kesesuaian titik & area. Untuk modul lain (Spek Mesin, WO Before/After, Activity, PM, Gudangku), gunakan `ImageFileUploader` (pilih file/galeri terkompres ke bucket `cmms-attachments`).
   - **Aturan Wajib Monitoring Energi SCADA/EMS (`DashboardEnergyEmsView.tsx`, `energyFormulaEngine.ts`, `EnergyFormulaSettingsDrawer.tsx`):**
     1. **Eksklusif Shift 3:** Pendataan Energi (Listrik kWh/kVArh, Air WM, Gas FM) dilakukan 1x/hari pada akhir Shift 3; query/grafik/kalkulasi energi wajib memfilter eksklusif `shift = 3` (mengabaikan S1/S2).
     2. **Pemakaian Riil & Label UI:** Pemakaian riil = `(Stand Sekarang − Stand Sebelumnya) × Faktor CT`. Total periode (`1D`/`1W`/`1M` [default]/`3M`/`6M`/`1Y`/`Custom`) menjumlahkan pemakaian riil (bukan stand kumulatif mentah). Label UI wajib memakai **`Data Terupdate`** (stand meter) dan **`Penggunaan Terakhir`** (selisih riil).
     3. **Tarif Terpisah & CT Factor:** Pisahkan tarif `Rp/kWh BP` (`*_BP`/`*_T2`), `Rp/kWh LBP` (`*_LBP`/`*_T1`), `Rp/kVArh`, `Rp/m³ Air`, `Rp/m³ Gas`, serta `ct_factor` per meteran dan Custom Rumus (`+`/`-`/`×`/`÷`).
     4. **3 Mode Tampilan & 5 Highlight Box Listrik:** Toggle `Penggunaan` (default) | `Cost (Rp)` | `Gabungan`; urutan 5 Highlight Box Listrik: `Total Listrik LBI`, `Listrik LBI 2 (CJ)`, `Listrik LBI 1`, `Energi Reaktif LBI 1 (kVArh)`, `Energi Reaktif LBI 2 (kVArh)`.
     5. **Sumber Input History (`monitoring_logs.source_type`):** Rekam & tampilkan badge **`Data Grup WA`** (via Paste WA) vs **`Input Monitoring Web`** (via form web) pada seluruh tabel History Monitoring.
    - Penentuan shift aktif, `Tanggal Monitoring`, dan batas jendela waktu pengisian spesifik per Shift & per Modul (`module_windows`) wajib mengacu ke jam server absolut (`get_server_time()` WIB + offset monotonik `performance.now()`), bukan jam perangkat OS; tampilan `teknisi` terkunci otomatis pada shift aktif tanpa panel `Status Hari Ini`.
   - Jika modul memerlukan TTD digital, pakai kanvas tanda tangan langsung (PNG ke Supabase Storage `cmms-signatures`), bukan upload file bebas.
   - Untuk fitur pengaturan urutan item (misal `monitoring_items`), sediakan tombol **Up/Down** dan **Drag-and-Drop** yang menyimpan `sort_order` secara atomik.
   - Untuk cetak label QR (tertanam di modul pemiliknya masing-masing), patuhi ukuran fisik preset: **QR Sparepart `35x35 mm`** (di `Database -> Master Sparepart`), **QR Mesin `50x50 mm`** (di `Database -> Master Aset Mesin`), dan **QR Jadwal Bulanan PM `A4`** (di `Maintenance -> Preventive PM`).
   - Untuk komponen denah `ac_unit` & `air_curtain`, simpan parameter `kapasitas`, `freon`, `jadwal_pm`, serta relasi `asset_id` agar panel detail langsung memuat riwayat perbaikan (WO), PM, dan aktivitas layaknya Kartu Mesin.
   - **Solid Full-Viewport & Isolasi Wheel Kanvas (`Layout LBI` / Web-CAD):** Modul kanvas denah (`lbi_layout`, `lbi_monitoring`, `lbi_cad`) wajib menggunakan `disableScroll` di `TabScrollContainer`, `h-full overflow-hidden flex flex-col` (anti-scroll halaman luar), kertas blueprint `1320×820` bergrid `24×24px` + simbol warna asli per tipe (`lbiSymbols.tsx`), serta listener native non-passive `{ passive: false }` (`e.preventDefault()` + `e.stopPropagation()`): `Ctrl+Scroll` Zoom In/Out, `Shift+Scroll` geser kiri/kanan, scroll biasa geser atas/bawah, klik tengah (*capture phase*) murni Pan denah tanpa menggeser objek, dan Grid Snap (`6/12/24px`) + Magnet Snap.
   - Untuk analitik harga vendor (`Rating Harga Vendor`), hitung dinamis **per unit/qty** (`total / qty`) di setiap vendor per part sehingga rata-rata harga selalu mengikuti seluruh data PO terbaru tanpa angka statis.
   - **Aturan Wajib Modul Gudangku — Pembelian (`PR -> PO & RO`, Split PO / Multi-PO):**
     1. **Relasi `1 PR -> Banyak PO & RO`:** Satu dokumen PR (`purchase_requests`) dapat dipecah menjadi beberapa PO & RO (`purchase_orders.pr_id` *one-to-many* ke `purchase_requests`, dan setiap baris `purchase_order_items` wajib mereferensikan `pr_item_id`) sehingga sistem selalu menghitung sisa kuantitas PR yang belum ter-cover PO.
     2. **Kunci Identitas Barang PR (`Read-Only`):** Nama barang (serta identitas kode/satuan/jenis) yang ditarik dari PR wajib **terkunci (`read-only` / tidak dapat diedit)** pada form PO & RO di UI sekaligus dipaksakan di RPC server `rpc_gudang_create_po` agar 100% sesuai PR yang disetujui.
     3. **Keluarkan Baris Draft PO Tanpa Membatalkan PR:** User tetap boleh menghapus/mengeluarkan baris tertentu dari draft PO saat barang tidak tersedia atau tidak dipesan di PO tersebut; item PR yang dikeluarkan **tidak dibatalkan di PR** dan tetap berstatus sisa/tersedia untuk dibuatkan PO baru dengan nomor PO lain dari PR yang sama.
     4. **Riwayat Lacak PR & Status Otomatis:** Detail PR & halaman Lacak PR wajib menampilkan seluruh daftar nomor PO & RO yang terhubung ke PR tersebut, serta memperbarui status PR secara otomatis (**`Open (Menunggu PO)` -> `Partial PO (Sebagian PO)` -> `Full PO (Selesai PO)`**) berdasarkan sisa kuantitas item PR.
   - **Aturan Wajib Multi-Satuan & Konversi Bertingkat (Maks. 3 Satuan per SKU):**
     1. `master_spareparts.base_uom_id` adalah patokan tunggal saldo stok aktual gudang, sedangkan satuan tambahan (maks. 2 baris konversi = total maks. 3 satuan per SKU) disimpan di `sparepart_uom_conversions` dengan `conversion_factor > 0`, anti-duplikasi, dan re-basing atomik `rpc_rebase_sparepart_base_uom` saat menambah satuan lebih kecil.
     2. Form Master Sparepart menggunakan tombol `+ Tambah Satuan` ala Accurate (disable + keterangan `(Maks. 3 satuan)` di batas 3); daftar stok menampilkan Satuan Dasar sekaligus rincian & tooltip konversi (`formatStockWithConversions`, mis. `2.500 gr (2,5 kg)`).
     3. Seluruh form transaksi yang memilih Master Sparepart (PR, PO, RO, Permintaan Barang, Work Order, Activity Logbook) wajib mengisi dropdown Satuan HANYA dari `getSparepartUomOptions(sparepart)` (maks. 3 opsi) dan mengirim `satuan` + `uom_id` agar RPC database (`fn_resolve_sparepart_uom_factor`, `fn_deduct_sparepart_stock`, dll.) mengonversi kuantitas input ke Satuan Dasar sebelum memutasi stok.
   - **Aturan Wajib Smart Auto-Numbering Master Data (`src/lib/masterAutoNumber.ts`, `AutoCodeField.tsx`):** Gunakan `AutoCodeField` (`readOnly` + badge `Auto`) dan RPC ber-`pg_advisory_xact_lock` + `fn_find_smallest_missing_seq` (Gap-Filling): Sparepart (`ITM-000001` + `[PREFIX]-001`, terpisah dari Tools), Tools (`TLS-000001` + `[PREFIX]-001`), Gedung (`GDG-01`), Area (`ARE-01`), Ruangan (`RM-001` per `parent_building_id`), Teknisi (`TEK-001`), Kategori (`CAT-01` + singkatan unik 2–4 huruf kapital), Vendor (`VND-0001`), serta Equipment/Mesin (`AST-0001` + Prefix Equipment auto-number `CH-01`, `ABF-02`, dst.).
   - Setiap modul transaksi wajib memancarkan notifikasi in-app ke grup terpusat **Notifikasi** (`public.notifications` + Supabase Realtime, tanpa integrasi sosmed/WA eksternal).
3. **Registrasi Navigasi:**
   - Daftarkan menu/submenu di `NAV_GROUPS` pada `src/components/workspace/SidebarPopover.tsx`.
   - Hubungkan `lazy(() => import(...))` dan `switch (tab.moduleKey)` di `src/components/workspace/WorkspaceTabs.tsx`.

### Langkah 4: Validasi Akhir (Wajib Sebelum Selesai)
Jalankan pemeriksaan berikut secara berurutan dan pastikan nol error:
1. Type-check & lint:
   ```bash
   npx tsc --noEmit
   npm run lint
   ```
2. Production build:
   ```bash
   npm run build
   ```
3. Verifikasi manual di checklist sebelum melapor ke user:
   - [ ] SQL migration & RLS policy sudah lengkap, tidak ada policy permisif `USING (true)` untuk write, dan sudah diterapkan ke Supabase live (`npm run db:apply` / `npm run migrate:push`).
   - [ ] Mutasi lintas tabel memakai RPC atomik.
   - [ ] `super_admin` tidak muncul di daftar teknisi lapangan.
   - [ ] Tab Keep-Alive & dirty state (`setTabDirty` / `setSubTabDirty`) berfungsi.
   - [ ] `npx tsc --noEmit`, `npm run lint`, dan `npm run build` lolos tanpa error.
   - [ ] Perubahan sudah di-commit & di-push ke `origin main` (`.env.local`, `docs/`, & `supabase/migrations/seed_phase7/` tetap di-ignore) agar Vercel otomatis ter-update.
