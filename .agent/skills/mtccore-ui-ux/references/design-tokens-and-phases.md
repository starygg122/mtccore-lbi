# Referensi Design Tokens & Peta Jalan UI/UX *Dark Luxury Navigation* (`mtccore-lbi`)

Dokumen referensi ini melengkapi skill `.agent/skills/mtccore-ui-ux/SKILL.md` dan aturan permanen di `.agent/rules/mtccore-lbi-memory.md`.

## 1. Spesifikasi Design Tokens (Tailwind v4 / CSS)

Seluruh token didefinisikan di `src/index.css`:

| Kategori | Token CSS / Tailwind | Nilai | Kegunaan |
| :--- | :--- | :--- | :--- |
| Obsidian Canvas | `--color-luxury-canvas` | `#07080B` | Latar utama workspace Keep-Alive |
| Card Elevated | `--color-luxury-surface` | `#0E1117` | Kartu KPI, panel tabel, modal, container utama |
| Interactive Surface | `--color-luxury-surface-2` | `#141821` | Hover row, nested bento card, header strip |
| Popover / Drawer | `--color-luxury-popover` | `#181C26` | Mega-Menu Popover, AccountMenu, SlideOverLayer |
| Primary Rail | `--color-luxury-rail` | `#080A0E` | Primary Sidebar gelap (`w-14`) |
| Recessed Input | `--color-luxury-input` | `#0B0D12` | Input field, select, textarea berikon leading |
| Hairline Border | `--color-luxury-border` | `rgba(255, 255, 255, 0.08)` | Pembatas kartu & garis tabel halus |
| Gold Border | `--color-luxury-border-gold` | `rgba(212, 175, 55, 0.28)` | Bingkai pill aktif, spotlight card, focus ring |
| Champagne Gold | `--color-luxury-gold` / `-light` / `-deep` | `#D4AF37` / `#F3DC99` / `#A67C2E` | CTA utama, active dot, badge notifikasi, monogram |
| Text Primary / Muted | `--color-luxury-text` / `-muted` | `#F8FAFC` / `#A1A1AA` | Kontras tinggi judul vs subtitle deskriptif |
| Status **Normal** | `--color-status-normal` / `-bg` / `-border` / `-fg` | `#10B981` / `rgba(16,185,129,0.12)` / `rgba(16,185,129,0.32)` / `#6EE7B7` | Suhu aman, mesin running, stok sehat |
| Status **Waspada** | `--color-status-waspada` / `-bg` / `-border` / `-fg` | `#F59E0B` / `rgba(245,158,11,0.14)` / `rgba(245,158,11,0.35)` / `#FCD34D` | Margin batas suhu, stok min, wear >=80%, tab dirty |
| Status **Kritis** | `--color-status-kritis` / `-bg` / `-border` / `-fg` | `#EF4444` / `rgba(239,68,68,0.14)` / `rgba(239,68,68,0.35)` / `#FCA5A5` | Out-of-range, mesin berhenti/rusak, overdue |
| Elevation Card | `--shadow-luxury-card` | `0 8px 24px -8px rgba(0, 0, 0, 0.65), inset 0 1px 0 rgba(255, 255, 255, 0.04)` | Kedalaman kartu obsidian + inner top sheen |
| Elevation Gold Glow | `--shadow-luxury-gold-glow` | `0 0 24px -4px rgba(212, 175, 55, 0.28)` | CTA emas & active pill glow |
| Elevation Popover | `--shadow-luxury-popover` | `0 24px 48px -12px rgba(0, 0, 0, 0.85), 0 0 0 1px rgba(212, 175, 55, 0.16)` | Bento Mega-Menu Popover & SlideOverLayer |
| Curve Luxury | `--ease-luxury` | `cubic-bezier(0.22, 1, 0.36, 1)` | Transisi UI sinematik & presisi |
| Durasi Cepat | `--duration-fast` / `--duration-normal` | `180ms` / `220ms` | Hover, tactile press, tab switch |

## 2. Arsitektur `TabScrollContainer` (Lenis + GSAP ScrollTrigger)

```text
WorkspaceTabs (Keep-Alive Pool, max 10 tabs, Obsidian Shell)
 └── TabScrollContainer (isActive: boolean)
      ├── wrapperRef (<section class="lenis-scroller absolute inset-0 ...">)
      │    ├── isActive ? opacity-100 visible pointer-events-auto z-10
      │    └── !isActive ? opacity-0 invisible pointer-events-none z-0
      ├── contentRef (<div class="min-h-full">)
      ├── Lenis instance (eventsTarget: wrapper, allowNestedScroll: true)
      │    ├── isActive -> lenis.start() + per-tab RAF + ScrollTrigger.refresh()
      │    └── !isActive -> lenis.stop() + cancel RAF (0% idle CPU)
      └── ScrollTrigger.scrollerProxy(wrapper, { scrollTop, getBoundingClientRect, pinType })
```

## 3. Aturan `@media print` (Wajib untuk Cetak Lapangan)
- Seluruh halaman/modal cetak (`FR.PMT.13`, `QR Mesin 50x50 mm`, `QR Sparepart 35x35 mm`, `QR Jadwal PM A4`, `Print Denah LBI`) membungkus area cetaknya dalam kelas `.print-sheet-white` yang pada `@media print` memaksa `background: #ffffff !important; color: #000000 !important; border-color: #1e293b !important; box-shadow: none !important;`.

## 4. Peta Jalan Transformasi UI/UX
- **Fase 0B — Transformasi Total *Dark Luxury Navigation*:**
  - Refaktor `src/index.css`, `LoginScreen`, `SidebarPopover` (Rail + Bento Mega-Menu + Spotlight Card), `WorkspaceTabs` (Gold pill + active dot), `SecondarySidebar`, `SlideOverLayer`, `AccountMenu`, `MotionPrimitives`, `SkeletonShimmer`, dan modul awal ke tema Obsidian & Champagne Gold.
- **Fase 1–5 — Modul Operasional & Denah Web-CAD Gelap:**
  - Recessed dark inputs di Monitoring Suhu, WO, Gudangku; Gradient-header active accordion di PM Checksheet; Dark Blueprint CAD Grid di Layout LBI agar ikon lampu/CCTV/AC menyala jelas.
- **Fase 6–7 — Cinematic KPI Dashboard & Profiling Lapangan:**
  - Parallax GPU terukur pada Hero Banner Dashboard KPI + `NumberTicker` emas + profiling FPS di HP teknisi.
