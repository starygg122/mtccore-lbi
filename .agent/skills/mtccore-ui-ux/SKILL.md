---
name: mtccore-ui-ux
description: Standar UI/UX Design System Dark Luxury Navigation (Obsidian & Champagne Gold, Premium • Cinematic • Refined) + Industrial Mieruka Contrast, GPU Micro-Interactions, Isolated Lenis Smooth Scroll, dan GSAP ScrollTrigger untuk proyek mtccore-lbi. Gunakan saat mendesain atau mengimplementasikan App Shell, Bento Mega-Menu Popover, layout tab Keep-Alive, form & kartu interaktif, animasi scroll, skeleton loading, dan peningkatan pengalaman pengguna lintas fase.
---

# Standar UI/UX Design & Motion System `mtccore-lbi`: *Dark Luxury Navigation*

Skill ini menanamkan standar visual **Dark Luxury Navigation (*Premium • Cinematic • Refined*)** yang dipadukan dengan ketegasan status keselamatan pabrik (*Industrial Mieruka Safety*), interaksi mikro berbasis GPU, isolasi scroll multi-tab, dan aksesibilitas gerak untuk seluruh antarmuka **MTCCore LBI (PT Laukita Bersama Indonesia)**.

> **Prinsip Utama:** *Dark Luxury Industrial* — permukaan obsidian pekat yang tenang, aksen **Champagne & Brushed Gold** untuk navigasi aktif, spotlight CTA, dan penanda hierarki, dipadukan status **Normal / Waspada / Kritis** ber-kontras tinggi agar teknisi di lantai pabrik maupun manajemen di kantor dapat memindai data secara instan tanpa lelah mata dan dengan performa 60fps.

---

## 1. Kepatuhan Arsitektur Wajib

Seluruh pekerjaan UI/UX wajib selaras dengan `.agent/rules/mtccore-lbi-memory.md` dan `.agent/skills/mtccore-module-builder/SKILL.md`:
- **Hierarki Navigasi 4-Tingkat:** `Primary Sidebar Luxury Rail (w-14)` -> `Top Pill Tab Bar (Maksimal 10 Tab Keep-Alive)` -> `Secondary Sidebar / Docked Inspector (Sec-bar)` -> `Slide-Over Layer / Drawer`.
- **RBAC Ketat:** Jangan menampilkan kontrol/menu yang tidak diizinkan oleh `canAccessModule` / `isOperationalRole` / `canManageUsers`. `super_admin` tetap dikecualikan dari daftar teknisi lapangan.
- **Jam Server WIB Absolut & Kamera Langsung (Khusus Monitoring Suhu):** Penentuan shift, tanggal monitoring, dan watermark foto wajib menggunakan waktu absolut server Supabase (`get_server_time()` WIB `Asia/Jakarta` + offset monotonik `performance.now()`) agar kebal terhadap manipulasi jam perangkat. Kamera langsung anti-galeri (`LiveCameraCapture` `getUserMedia` + watermark kanvas) **hanya diterapkan pada `Monitoring Suhu & Energi`** dengan validasi ketat logika **`AND`** (nilai terisi valid DAN foto kamera wajib ada) + banner caution area permanen; modul lain menggunakan `ImageFileUploader` (galeri/file ke `cmms-attachments`).
- **`@media print` White-Paper Override (Wajib):** Seluruh output cetak (`FR.PMT.13`, `QR Mesin 50x50 mm`, `QR Sparepart 35x35 mm`, `QR Jadwal PM A4`, `Print Layout LBI`) **WAJIB** memaksa latar putih bersih (`#FFFFFF`) dan tinta hitam pekat (`#000000`) di mode `@media print` agar barcode/QR terbaca sempurna dan printer laser pabrik tidak membuang toner hitam.

---

## 2. Design Tokens (*Dark Luxury Navigation* + *Mieruka High-Contrast*)

Seluruh token terdaftar di `src/index.css` melalui `@theme` Tailwind v4 dan `:root` (detail kode hex & utilitas lengkap ada di `references/design-tokens-and-phases.md`):

- **Permukaan & Kanvas Obsidian:**
  - Workspace Canvas: `--color-luxury-canvas` (`#07080B`)
  - Card Surface Elevated: `--color-luxury-surface` (`#0E1117`)
  - Interactive / Sub-Card Surface: `--color-luxury-surface-2` (`#141821`)
  - Popover / Mega-Menu / Drawer: `--color-luxury-popover` (`#181C26`)
  - Primary Luxury Rail: `--color-luxury-rail` (`#080A0E`)
  - Recessed Input Field: `--color-luxury-input` (`#0B0D12`)
  - Hairline Border: `--color-luxury-border` (`rgba(255, 255, 255, 0.08)`)
  - Gold Hairline Border: `--color-luxury-border-gold` (`rgba(212, 175, 55, 0.28)`)
- **Tipografi Obsidian:**
  - Primary Text: `#F8FAFC` (putih bersih, kontras tinggi)
  - Secondary Text: `#A1A1AA` (zinc-400 untuk deskripsi & subtitle)
  - Muted / Meta Text: `#71717A` (zinc-500 untuk label kecil & timestamp)
- **Aksen Utama *Champagne & Brushed Gold*:**
  - Gold Highlight: `#F3DC99` | Gold Primary: `#D4AF37` | Gold Deep: `#A67C2E`
  - Gold Gradient CTA: `linear-gradient(135deg, #F3DC99 0%, #D4AF37 52%, #A67C2E 100%)` (teks di atas tombol emas wajib gelap `#0B0D12` `font-semibold` agar kontras tajam!)
  - Active Nav Pill Tint: `linear-gradient(90deg, rgba(212, 175, 55, 0.16) 0%, rgba(212, 175, 55, 0.04) 100%)` + glowing dot `#E8C670`.
- **Palet Status Mieruka (Kontras Tinggi di Latar Gelap):**
  - **Normal** (Aman / Running / Verified / Optimal): `#10B981` (bg `rgba(16, 185, 129, 0.12)`, border `rgba(16, 185, 129, 0.32)`, text `#6EE7B7`)
  - **Waspada** (Margin Suhu / Pending / Dirty / Wear >= 80%): `#F59E0B` (bg `rgba(245, 158, 11, 0.14)`, border `rgba(245, 158, 11, 0.35)`, text `#FCD34D`)
  - **Kritis** (Out-of-Range / Rusak / Stop / Overdue): `#EF4444` (bg `rgba(239, 68, 68, 0.14)`, border `rgba(239, 68, 68, 0.35)`, text `#FCA5A5`)
- **Elevation Shadows & Glow:**
  - `shadow-luxury-card`, `shadow-luxury-hover`, `shadow-luxury-popover`, `shadow-luxury-drawer`, `shadow-luxury-gold-glow` (`0 0 24px -4px rgba(212, 175, 55, 0.25)`).
- **Kurva & Durasi Transisi Cepat (180–250ms):**
  - `--ease-luxury: cubic-bezier(0.22, 1, 0.36, 1)`
  - `--ease-tactile: cubic-bezier(0.2, 0, 0, 1)`
  - `--duration-fast: 180ms` | `--duration-normal: 220ms` | `--duration-panel: 240ms`
- **Aksesibilitas Gerak (`prefers-reduced-motion`):**
  - `@media (prefers-reduced-motion: reduce)` di `src/index.css` menonaktifkan animasi shimmer/glow & memendekkan transisi.
  - Root aplikasi dibungkus `<MotionConfig reducedMotion="user">`.
  - `Lenis` mengaktifkan `respectReducedMotion: true`.
  - GSAP menggunakan `gsap.matchMedia()` untuk melewati animasi transform/reveal jika user memilih `reduce`.

---

## 3. Pola Komponen *Dark Luxury* Wajib (Adaptasi Referensi Visual)

1. **Primary Rail & Grid Ikon ala Accurate + Hover Spotlight Non-Clickable (`SidebarPopover.tsx`):**
   - Rail kiri ramping `#080A0E` dengan monogram ring emas, pill aktif bergradasi lembut + border emas tipis.
   - **Hover Ikon Rail:** Hanya menampilkan tooltip nama grup menu (tidak langsung membuka panel grid).
   - **Klik Ikon Rail:** Membuka popover (dirender via `createPortal` `z-[70]`) berisi **Grid Kotak Ikon + Nama Modul Saja** (`grid-cols-2 sm:grid-cols-3`, ringkas & bersih tanpa teks deskripsi panjang di dalam grid).
   - **Hover Tile di Grid -> Spotlight Modul (Non-Clickable):** Mengarahkan kursor ke kotak ikon di dalam grid memunculkan panel **Spotlight Modul** di sisi kanan secara halus (`opacity` + `translateX` + `scale` ~`180ms`). Panel Spotlight Modul murni kartu informasi singkat (**non-clickable**, tanpa tombol/navigasi); user mengklik kotak ikon di dalam grid untuk membuka modul ke Tab Bar.
   - Pada mode sidebar lebar (`w-68`), akordeon submenu juga hanya menampilkan grid ikon + nama modul ringkas beserta hover Spotlight Modul non-clickable di sampingnya.
2. **Auto-Adjust Fluid Layout, Instant Smooth `SecondarySidebar` & Anti-Clipping Portal:**
   - Seluruh kontainer modul memakai lebar fluid (`w-full`) tanpa pembatas `max-w-*` sempit agar tampilan layar penuh (zoom 100%) tidak menyisakan ruang kosong berlebih di sisi kiri/kanan.
   - `SecondarySidebar` beradaptasi responsif (bar horizontal di `< lg`, docked rail `lg:w-56 xl:w-60` di `>= lg`), dengan tombol show/hide **0ms delay** dan animasi GPU mulus (`~200ms cubic-bezier(0.22, 1, 0.36, 1)` tanpa `AnimatePresence mode="popLayout"` yang menyebabkan jeda), dipadukan CSS `@container` pada grid kartu internal.
   - `SlideOverLayer` (`z-[100]`) dan `LiveCameraCapture` (`z-[110]`) wajib dirender menggunakan `createPortal(..., document.body)` agar tidak terpotong oleh header aplikasi (`h-11`) maupun `TabScrollContainer`.
2. **Top Tab Bar Pill Keep-Alive (`WorkspaceTabs.tsx`):**
   - Bar mengambang / strip obsidian `#0A0C10` dengan tab berbentuk pill halus.
   - Tab aktif memiliki shared `layoutId="active-workspace-tab-indicator"`, latar tint emas tipis, teks `#F8FAFC`, serta **titik cahaya emas (`•`)** di bawah/samping label. Tab dirty menampilkan titik amber berdenyut lembut.
3. **Hero Header Banner & Bento KPI Grid (`DashboardModule.tsx` & Header Modul):**
   - Header modul memakai kartu gelap atmospheric dengan `radial-gradient` champagne gold sudut kanan atas + pola garis gelombang tipis (GPU `transform`/`opacity` only, **dilarang** menaruh parallax di tabel atau form).
   - Kartu fitur/KPI memakai **Bento Grid**: ikon di dalam kotak `rounded-xl` berbingkai emas tipis, angka `NumberTicker` besar, dan 1 baris konteks.
4. **Recessed Dark Form & Leading Icon Inputs:**
   - Seluruh input form (WO, Input Suhu, Gudangku, Login) menggunakan latar `#0B0D12`, border `1px solid rgba(255,255,255,0.10)`, **leading icon** `FlaticonIcon` di dalam kotak input, dan focus glow emas (`border-[#D4AF37]/60 ring-2 ring-[#D4AF37]/20`).
5. **Luxury Gradient Active Accordion (`PM Checksheet`, `FAQ/Detail WO`, `Sec-bar`):**
   - Item accordion yang sedang dibuka memiliki header bar beraksen gradient emas/obsidian hangat dengan teks kontras tinggi dan ikon chevron berputar `180ms`, sedangkan item tertutup tetap ringkas dan tenang.
6. **Spotlight Profile / Machine / Technician Cards:**
   - Kartu mesin, kartu teknisi, atau catatan serah terima menampilkan avatar/ikon berbingkai ring emas, pill badge lokasi (`LBI 1`, `LBI 2 - Mandu`), indikator bintang/skor/status Mieruka, dan tipografi rapi 2–3 tingkat.

---

## 4. Aturan Mutlak Smooth Scroll (Lenis) & GSAP ScrollTrigger pada Keep-Alive

1. **DILARANG memasang Lenis pada `window` global.** Aplikasi menggunakan arsitektur Keep-Alive multi-tab; Lenis global akan merusak isolasi scroll antar tab dan mengacaukan modal/table bertingkat.
2. **Gunakan `TabScrollContainer` (`src/components/layout/TabScrollContainer.tsx`):**
   - Setiap tab Keep-Alive membungkus kontennya dalam `TabScrollContainer` dengan satu instance `Lenis` terisolasi yang terikat pada `wrapperRef`, `contentRef`, dan `eventsTarget: wrapper`.
   - Saat tab aktif (`isActive = true`): memanggil `lenis.start()`, `lenis.resize()`, menjalankan loop `requestAnimationFrame` khusus tab tersebut, dan menyinkronkan `ScrollTrigger.refresh()`.
   - Saat tab tersembunyi (`isActive = false`): memanggil `lenis.stop()` dan menghentikan RAF tab tersebut (**0% beban CPU/GPU di latar belakang**).
   - Tab tersembunyi menggunakan lapisan absolut (`opacity-0 pointer-events-none invisible z-0`) agar `scrollTop` dan dimensi geometri DOM tetap terjaga tanpa unmount.
   - Menghubungkan `ScrollTrigger.scrollerProxy(wrapper, ...)` dan `lenis.on('scroll', ScrollTrigger.update)` secara otomatis, serta menyediakan `useTabScroll()` context bagi komponen GSAP di dalam tab.
   - Mengaktifkan `allowNestedScroll: true` agar tabel tervirtualisasi (`@tanstack/react-virtual`) atau modal internal tetap bisa di-scroll natural.
3. **Aturan Wajib Solid Full-Viewport Page & Isolasi Wheel Kanvas (`Layout LBI` & `Web-CAD`):**
   - Modul berbasis kanvas denah interaktif (`lbi_layout`, `lbi_monitoring`, `lbi_cad`) wajib dibangun sebagai **Solid Single-Viewport Page** (`h-full w-full overflow-hidden flex flex-col`) dengan `disableScroll={true}` pada `TabScrollContainer` (menonaktifkan Lenis pada tab tersebut) sehingga tidak pernah muncul scrollbar atas-bawah pada halaman luar.
   - Seluruh bar kontrol (Header Area Tabs, Chip Layer & Filter, Zoom Toolbar, Baris Kondisi, Bar Web-CAD Tool, Micro-Footer) bersifat `shrink-0`, sedangkan kanvas blueprint putih `1320×820` bergrid `24×24px` (dengan simbol & warna asli per tipe `LbiItemSymbol` setara `LBI_App.html`) mengambil ruang sisa (`flex-1 min-h-0`). Panel inspektor kanan (Mode Monitoring / Web-CAD) memiliki scroll internal (`overflow-y-auto`) tanpa memengaruhi viewport luar.
   - **Isolasi Penuh Event Wheel & Gesture Kanvas (Persis `LBI_App.html`):** Pasang listener native **non-passive (`{ passive: false }`)** pada kontainer kanvas untuk `wheel`, `touchstart`, `touchmove`, dan `touchend`, lalu panggil `e.preventDefault()` & `e.stopPropagation()`: **`Ctrl + Scroll Up/Down`** Zoom In/Out (terpusat ke kursor), **`Shift + Scroll Up/Down`** geser kiri/kanan, **Scroll biasa** geser atas/bawah, **Klik & Drag Scroll Wheel (Tombol Tengah)** pada *capture phase* murni untuk Pan denah (tidak pernah memilih/menggeser objek di bawahnya), **Grid Snap (`Bebas / 6px / 12px / 24px`)** & **Magnet Snap**, serta pinch 2 jari di perangkat sentuh (`touch-action: none`).

---

## 5. Aturan Micro-Interaction Berbasis GPU (`transform` & `opacity`)

Hindari animasi properti layout (`width`, `height`, `top`, `left`, `margin`, `padding`) secara frame-by-frame. Hanya animasikan `transform` dan `opacity`:

1. **Tab Bar Shared Layout Indicator (`WorkspaceTabs.tsx`):**
   - Gunakan `<LayoutGroup>` dan `<motion.span layoutId="active-workspace-tab-indicator" />` dengan border/tint emas halus dan indikator dot `•`.
2. **Interactive Spotlight Hover & Tactile Press (`scale: 0.97`):**
   - Gunakan `TactileButton` (varian `gold`, `obsidian`, `secondary`, `danger`, `emerald`, `ghost`), `AnimatedCard` (dengan efek border sheen emas halus saat hover di desktop), dan kelas `.luxury-tactile` (`active:scale-[0.97]`).
3. **Primary Sidebar, `Sec-bar` & `SlideOverLayer`:**
   - Ekspansi/collapse menggunakan kontainer dalam berlebar tetap dan transisi `transform` + `opacity` agar workspace bebas layout shift dan text-reflow.
4. **Standar Loading State (`src/components/ui/SkeletonShimmer.tsx`):**
   - Gunakan shimmer gelap beraksen `rgba(212,175,55,0.06)` / `rgba(255,255,255,0.05)` (`SkeletonBlock`, `SkeletonCard`, `SkeletonTableRows`, `ModuleSkeleton`) — dilarang teks polos `"Memuat..."`.

---

## 6. Standar Ikonografi & Tombol Flaticon UIcons (`@flaticon/flaticon-uicons`)

Seluruh modul baru dan pembaruan antarmuka **WAJIB** menggunakan ikon dari paket resmi **`@flaticon/flaticon-uicons`** melalui komponen standar **`FlaticonIcon`** (`src/components/ui/FlaticonIcon.tsx`), BUKAN `lucide-react`:

1. **Varian Dual-State Ikonik:**
   - `variant="rr"` (*Regular Rounded* — `fi-rr-*`) untuk state default/inaktif (teks `#A1A1AA` / `#CBD5E1`).
   - `variant="sr"` (*Solid Rounded* — `fi-sr-*`) untuk state **aktif** (ikon di dalam pill aktif `#E8C670`, badge notifikasi, status aktif, dan aksi utama).
2. **Tombol Ikonik Tactile:**
   - Gunakan `<TactileButton variant="gold | obsidian | secondary | danger | emerald | ghost" icon="..." iconVariant="rr | sr" />` dari `src/components/ui/MotionPrimitives.tsx`.
3. **Verifikasi Nama Slug Ikon:**
   - Selalu gunakan slug yang terverifikasi ada di `node_modules/@flaticon/flaticon-uicons/css/regular/rounded.css` & `solid/rounded.css`.

---

## 7. Standar Anti-Slop Craft (`unslop` — CC BY 4.0 oleh Damir Sokolovsky `@heydamir`)

Setiap layar baru atau hasil rombak wajib bebas dari *AI UI slop*:
- **Tanpa Dekorasi Palsu:** Dilarang menaruh `blur-2xl`/`blur-3xl` radial glow blob, garis gelombang SVG dekoratif di latar kartu, neon box-shadow (`shadow-[0_0_...]`), maupun pill badge generik di atas judul (`Live Operations Center`, `RBAC Terproteksi`). Kedalaman dibangun lewat step permukaan obsidian (`#07080B` → `#0E1117` → `#141821` → `#181C26`), hairline `rgba(255,255,255,0.08)`, dan *top inner highlight* `inset 0 1px 0 rgba(255,255,255,0.06)`.
- **Tanpa Gradien Krom & Catch-All Transition:** Bar aktif, accordion, dan kartu memakai step permukaan solid yang tenang; tombol emas memakai warna solid brushed gold `#D4AF37` dengan top highlight tipis. Dilarang memakai `transition-all`, `hover:scale`, lompatan `translateY` pada kartu saat hover, atau animasi `width`/`max-height` — cukup transisi eksplisit warna/border/opacity/transform (`180ms cubic-bezier(0.22, 1, 0.36, 1)`).
- **Tipografi & Angka Presisi:** Gunakan bobot `400`–`600` (`font-medium`/`font-semibold`, tanpa `font-extrabold` 800/900 pada heading web), *sentence case* untuk label navigasi/section (hindari `uppercase tracking-wider` berlebihan), dan wajib `tabular-nums` pada angka KPI, jam, counter tab, dan sel tabel.
- **Grid 4px & Copy Jujur:** Semua jarak, ukuran ikon, dan tinggi kontrol mengikuti skala 4px; hindari tanda seru (`!`) dan elipsis placeholder bertele-tele (`...`).

---

## 8. Standar Dashboard Utama Berbasis Kurva Interaktif & Industrial Telemetry

Seluruh tampilan analitik di `Dashboard Utama` (`src/modules/dashboard/`) wajib mengikuti standar *Dark Luxury + Industrial Energy Telemetry* (adaptasi *Syntek SCADA* & *AI Energy Management Dashboard* tanpa AI slop):
1. **Sec-bar Icon-Only Collapse & Header Bersih:**
   - `SecondarySidebar.tsx` saat `collapsed` wajib menyusut menjadi icon-only rail `lg:w-14` dengan label/header judul `lg:hidden` (dilarang membiarkan `lg:w-auto` menimpa lebar ciut atau teks terpotong di dalam rail) agar area grafik kanan (`flex-1 min-w-0`) otomatis melebar mulus.
   - `Sec-bar Utama` tidak memakai footer `Status Pabrik`, dan header Dashboard Utama bebas tombol shortcut agar fokus 100% pada visualisasi data.
2. **Pustaka Grafik Telemetri Interaktif (`src/components/charts/TelemetryCharts.tsx`):**
   - Gunakan komponen SVG 60fps tanpa beban dependensi berat: `InteractiveAreaLineChart` (kurva mulus dengan garis threshold Min–Max + crosshair klik), `InteractiveBarChart` (grouped/stacked), `InteractiveDonutChart` (ring distribusi + legenda interaktif), `IndustrialRadialGauge` (gauge 180° ber-tick industri), dan `MiniSparklineCard`.
   - Setiap titik, batang, atau segmen grafik **wajib interaktif saat diklik/hover** untuk memperbarui panel detail presisi dengan angka `tabular-nums` dan parameter pendukungnya.
3. **Sub-menu `Monitoring Suhu & Energi` (`DashboardSuhuEnergyView.tsx`):**
   - Dilarang menampilkan grid kotak per titik (`Belum diisi`, dll.).
   - Filter terstruktur: Kategori hanya **`Suhu`** & **`Energi`** (sub-filter **`Listrik`**, **`Air`**, **`Gas`**), Status (**`Semua Status`**, **`Bahaya`**, **`Waspada`**, **`Normal`**, **`OFF`**), Rentang Waktu (**`Hari Ini / Pilih Tanggal`**, **`1 Month`**, **`3 Month`**, **`6 Month`**, **`1 Year`**), serta pencarian & dropdown ruangan/titik.
   - Mode Suhu: Area/Line Chart + garis batas Min–Max + panel detail titik klik (angka, waktu/shift, batas, status, teknisi, thumbnail foto bukti) + tabel History (`VirtualTable`).
   - Mode Energi: Strip metrik `kWh`/`kW`/`m³` + `IndustrialRadialGauge` indeks beban + `InteractiveDonutChart` distribusi titik + kurva konsumsi + detail titik klik + tabel History.
4. **Minimalisir Angka Statis di Seluruh 7 Sub-menu Dashboard:**
   - `Ringkasan KPI MTC`, `Persentase WO`, `Persentase PM`, `Kinerja Teknisi`, `Gudang (Gudangku)`, dan `Monitoring Layout LBI` wajib didominasi grafik kurva/batang/donut/gauge interaktif dengan detail klik per titik/segmen.
