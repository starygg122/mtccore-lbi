import React, { useEffect, useMemo, useRef, useState } from 'react';
import gsap from 'gsap';
import type { WorkspaceTab } from '../../stores/useTabStore';
import { useSpareparts, type Sparepart } from '../../hooks/useCmmsQueries';
import { useGudangkuSettings } from '../../hooks/useMasterDatabaseQueries';
import {
  useRoSpendingByJenis,
  useSparepartTransactions,
  useVendorPartPriceMatrix,
  useVendorPriceRatings,
  type GudangJenis,
  type VendorPartPriceRow,
  type VendorPriceRating,
} from '../../hooks/useGudangkuQueries';
import { SecondarySidebar, type SecBarItem } from '../../components/layout/SecondarySidebar';
import { SlideOverLayer } from '../../components/layout/SlideOverLayer';
import { VirtualTable, type VirtualColumn } from '../../components/ui/VirtualTable';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { StatusBadge, type MierukaStatusTone } from '../../components/ui/StatusBadge';
import { SkeletonCard } from '../../components/ui/SkeletonShimmer';
import {
  exportRowsToExcel,
  formatDateId,
  formatQty,
  formatRupiah,
} from '../../lib/accurateParser';

interface Props {
  parentTab: WorkspaceTab;
}

type SummarySection = 'gudang' | 'belanja' | 'vendor_rating';

const JENIS_META: Array<{ key: GudangJenis; label: string; colorClass: string; barClass: string }> = [
  { key: 'Sparepart', label: 'Sparepart', colorClass: 'text-[#F3DC99]', barClass: 'bg-[#D4AF37]' },
  { key: 'Consumable', label: 'Consumable', colorClass: 'text-emerald-300', barClass: 'bg-emerald-500' },
  { key: 'Tool', label: 'Tool / Tools', colorClass: 'text-sky-300', barClass: 'bg-sky-500' },
  { key: 'Jasa', label: 'Jasa', colorClass: 'text-amber-300', barClass: 'bg-amber-500' },
  { key: 'Project', label: 'Project / Sumur', colorClass: 'text-rose-300', barClass: 'bg-rose-500' },
];

function resolveValidPrice(part: Sparepart, mode: string): number {
  const std = Number(part.unit_price || 0);
  const po = Number(part.harga_po_terakhir || 0);
  const valid = Number(part.harga_valid || 0);
  if (mode === 'po_lalu_standar') return po > 0 ? po : std > 0 ? std : valid;
  if (mode === 'tertinggi') return Math.max(std, po, valid);
  if (valid > 0) return valid;
  return std > 0 ? std : po;
}

const AnimatedRupiahValue: React.FC<{ value: number; className?: string }> = ({
  value,
  className = '',
}) => {
  const spanRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    const el = spanRef.current;
    if (!el) return;
    const mm = gsap.matchMedia();
    mm.add('(prefers-reduced-motion: no-preference)', () => {
      const obj = { v: 0 };
      const ctx = gsap.context(() => {
        gsap.to(obj, {
          v: value,
          duration: 0.45,
          ease: 'power2.out',
          onUpdate: () => {
            if (el) el.textContent = formatRupiah(Math.round(obj.v));
          },
        });
      }, el);
      return () => ctx.revert();
    });
    mm.add('(prefers-reduced-motion: reduce)', () => {
      el.textContent = formatRupiah(value);
    });
    return () => mm.revert();
  }, [value]);

  return (
    <span ref={spanRef} className={`tabular-nums ${className}`}>
      {formatRupiah(value)}
    </span>
  );
};

export const GudangkuSummaryModule: React.FC<Props> = () => {
  const [section, setSection] = useState<SummarySection>('gudang');
  const [secCollapsed, setSecCollapsed] = useState(false);

  // Filter Belanja RO
  const [filterYear, setFilterYear] = useState<string>('all');
  const [filterMonth, setFilterMonth] = useState<string>('all');

  // Filter Rating Harga Vendor
  const [vendorViewMode, setVendorViewMode] = useState<'vendors' | 'parts'>('vendors');
  const [vendorSearch, setVendorSearch] = useState('');
  const [onlyMultiVendor, setOnlyMultiVendor] = useState(true);
  const [selectedVendor, setSelectedVendor] = useState<VendorPriceRating | null>(null);

  const { data: spareparts = [], isLoading: loadingParts } = useSpareparts();
  const { data: gdkSettings = [] } = useGudangkuSettings();
  const { data: transactions = [], isLoading: loadingTx } = useSparepartTransactions(500);
  const { data: roSpending = [], isLoading: loadingSpending } = useRoSpendingByJenis();
  const { data: vendorRatings = [], isLoading: loadingRatings } = useVendorPriceRatings();
  const { data: vendorMatrix = [], isLoading: loadingMatrix } = useVendorPartPriceMatrix();

  const hargaMode = useMemo(() => {
    const row = gdkSettings.find((s) => s.key === 'GDK_HARGA_VALID');
    return typeof row?.value === 'string' ? row.value : 'standar_lalu_po';
  }, [gdkSettings]);

  // 1. Metrik Ringkasan Gudang
  const gudangStats = useMemo(() => {
    const active = spareparts.filter((p) => (p.status || 'Aktif') === 'Aktif');
    let totalValue = 0;
    let habisCount = 0;
    let belowMinCount = 0;
    let unverifiedCount = 0;
    let reservedSkuCount = 0;

    const alertItems: Array<Sparepart & { avail: number; nilai: number; level: 'habis' | 'waspada' }> = [];

    for (const p of active) {
      const stock = Number(p.current_stock || 0);
      const rsv = Number(p.stok_reservasi || 0);
      const avail = stock - rsv;
      const price = resolveValidPrice(p, hargaMode);
      const nilai = Math.max(0, stock) * price;
      totalValue += nilai;

      if (p.verifikasi !== 'Terverifikasi') unverifiedCount += 1;
      if (rsv > 0) reservedSkuCount += 1;

      if (p.lacak_stok !== false) {
        if (stock <= 0) {
          habisCount += 1;
          alertItems.push({ ...p, avail, nilai, level: 'habis' });
        } else if (p.min_stock > 0 && avail <= p.min_stock) {
          belowMinCount += 1;
          alertItems.push({ ...p, avail, nilai, level: 'waspada' });
        }
      }
    }

    alertItems.sort((a, b) => (a.level === 'habis' ? -1 : 1) - (b.level === 'habis' ? -1 : 1) || a.avail - b.avail);

    return {
      totalSku: active.length,
      totalValue,
      habisCount,
      belowMinCount,
      unverifiedCount,
      reservedSkuCount,
      alertItems,
    };
  }, [spareparts, hargaMode]);

  // Top pemakaian barang keluar
  const topUsage = useMemo(() => {
    const map = new Map<
      string,
      { partCode: string; partName: string; unit: string; totalKeluar: number; txCount: number; estValue: number }
    >();
    for (const tx of transactions) {
      const outQty = Number(tx.keluar || 0);
      if (outQty <= 0) continue;
      const code = tx.master_spareparts?.part_code || tx.sparepart_id;
      const name = tx.master_spareparts?.part_name || 'Sparepart';
      const unit = tx.master_spareparts?.unit || 'pcs';
      const price = Number(tx.master_spareparts?.harga_valid || tx.master_spareparts?.unit_price || 0);
      const prev = map.get(tx.sparepart_id);
      if (prev) {
        prev.totalKeluar += outQty;
        prev.txCount += 1;
        prev.estValue += outQty * price;
      } else {
        map.set(tx.sparepart_id, {
          partCode: code,
          partName: name,
          unit,
          totalKeluar: outQty,
          txCount: 1,
          estValue: outQty * price,
        });
      }
    }
    return Array.from(map.values())
      .sort((a, b) => b.totalKeluar - a.totalKeluar)
      .slice(0, 10);
  }, [transactions]);

  // 2. Agregasi Ringkasan Belanja RO per Jenis
  const availableYears = useMemo(() => {
    const set = new Set<string>();
    roSpending.forEach((r) => set.add(String(r.tahun)));
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [roSpending]);

  const availableMonths = useMemo(() => {
    const set = new Set<string>();
    roSpending.forEach((r) => {
      if (filterYear === 'all' || String(r.tahun) === filterYear) {
        set.add(r.periode_bulan);
      }
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [roSpending, filterYear]);

  const filteredSpending = useMemo(() => {
    return roSpending.filter((r) => {
      if (filterYear !== 'all' && String(r.tahun) !== filterYear) return false;
      if (filterMonth !== 'all' && r.periode_bulan !== filterMonth) return false;
      return true;
    });
  }, [roSpending, filterYear, filterMonth]);

  const spendingSummary = useMemo(() => {
    const byJenis = new Map<
      GudangJenis,
      { jenis: GudangJenis; totalNilai: number; totalQty: number; barisCount: number; docCount: number }
    >();
    JENIS_META.forEach((m) =>
      byJenis.set(m.key, { jenis: m.key, totalNilai: 0, totalQty: 0, barisCount: 0, docCount: 0 })
    );

    let grandTotal = 0;
    let totalBaris = 0;
    for (const r of filteredSpending) {
      const k = (byJenis.has(r.jenis) ? r.jenis : 'Sparepart') as GudangJenis;
      const bucket = byJenis.get(k)!;
      const val = Number(r.total_nilai_ro || 0);
      bucket.totalNilai += val;
      bucket.totalQty += Number(r.total_qty_diterima || 0);
      bucket.barisCount += Number(r.jumlah_baris_ro || 0);
      bucket.docCount += Number(r.jumlah_dokumen_ro || 0);
      grandTotal += val;
      totalBaris += Number(r.jumlah_baris_ro || 0);
    }

    return {
      grandTotal,
      totalBaris,
      buckets: JENIS_META.map((m) => {
        const b = byJenis.get(m.key)!;
        const pct = grandTotal > 0 ? Math.round((b.totalNilai / grandTotal) * 1000) / 10 : 0;
        return { ...m, ...b, pct };
      }),
    };
  }, [filteredSpending]);

  // 3. Rating Harga Vendor
  const filteredVendorRatings = useMemo(() => {
    const q = vendorSearch.trim().toLowerCase();
    return vendorRatings.filter((v) => {
      if (!q) return true;
      return (
        v.nama_vendor.toLowerCase().includes(q) ||
        v.vendor_code.toLowerCase().includes(q) ||
        v.kategori_harga.toLowerCase().includes(q)
      );
    });
  }, [vendorRatings, vendorSearch]);

  const filteredPartMatrix = useMemo(() => {
    const q = vendorSearch.trim().toLowerCase();
    return vendorMatrix.filter((row) => {
      if (onlyMultiVendor && row.vendor_count < 2) return false;
      if (!q) return true;
      return (
        row.part_code.toLowerCase().includes(q) ||
        row.nama_barang.toLowerCase().includes(q) ||
        row.nama_vendor.toLowerCase().includes(q)
      );
    });
  }, [vendorMatrix, onlyMultiVendor, vendorSearch]);

  const selectedVendorParts = useMemo(() => {
    if (!selectedVendor) return [];
    return vendorMatrix.filter(
      (r) =>
        (selectedVendor.vendor_id && r.vendor_id === selectedVendor.vendor_id) ||
        r.nama_vendor === selectedVendor.nama_vendor
    );
  }, [vendorMatrix, selectedVendor]);

  const secItems: SecBarItem[] = [
    {
      id: 'gudang',
      label: 'Ringkasan Gudang',
      description: 'Nilai stok & peringatan',
      icon: 'boxes',
      badge: gudangStats.habisCount + gudangStats.belowMinCount,
      badgeTone: gudangStats.habisCount > 0 ? 'kritis' : gudangStats.belowMinCount > 0 ? 'waspada' : 'normal',
    },
    {
      id: 'belanja',
      label: 'Ringkasan Belanja',
      description: 'Belanja RO per Jenis',
      icon: 'shopping-cart',
      badge: spendingSummary.totalBaris,
      badgeTone: 'gold',
    },
    {
      id: 'vendor_rating',
      label: 'Rating Harga Vendor',
      description: 'Analitik dinamis / unit',
      icon: 'chart-histogram',
      badge: vendorRatings.length,
      badgeTone: 'neutral',
    },
  ];

  const alertColumns: VirtualColumn<(typeof gudangStats.alertItems)[number]>[] = [
    {
      key: 'code',
      header: 'Kode Barang',
      width: '120px',
      render: (r) => <span className="font-mono text-[#F3DC99]">{r.part_code}</span>,
    },
    {
      key: 'name',
      header: 'Nama Sparepart',
      render: (r) => (
        <div>
          <p className="font-medium text-[#F8FAFC]">{r.part_name}</p>
          <p className="text-[11px] text-[#71717A]">
            {r.category} • Rak {r.rack_location || '-'}
          </p>
        </div>
      ),
    },
    {
      key: 'stock',
      header: 'Stok Tersedia',
      width: '120px',
      align: 'right',
      render: (r) => (
        <span className={r.level === 'habis' ? 'text-[#FCA5A5] font-semibold' : 'text-[#FCD34D] font-semibold'}>
          {formatQty(r.avail)} {r.unit}
        </span>
      ),
    },
    {
      key: 'min',
      header: 'Min Stok',
      width: '100px',
      align: 'right',
      render: (r) => <span className="text-[#A1A1AA]">{formatQty(r.min_stock)}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      width: '120px',
      align: 'center',
      render: (r) => (
        <StatusBadge
          tone={r.level === 'habis' ? 'kritis' : 'waspada'}
          label={r.level === 'habis' ? 'Stok Habis' : 'Di Bawah Min'}
        />
      ),
    },
  ];

  const vendorRatingColumns: VirtualColumn<VendorPriceRating>[] = [
    {
      key: 'vendor',
      header: 'Vendor / Penyedia',
      render: (r) => (
        <div>
          <p className="font-medium text-[#F8FAFC]">{r.nama_vendor}</p>
          <p className="text-[11px] text-[#71717A] font-mono">
            {r.vendor_code} • {r.jumlah_part} part ({r.jumlah_part_terbanding} terbanding)
          </p>
        </div>
      ),
    },
    {
      key: 'po_count',
      header: 'Baris PO',
      width: '90px',
      align: 'right',
      render: (r) => <span className="text-[#E4E4E7]">{r.total_po_baris}</span>,
    },
    {
      key: 'nilai',
      header: 'Total Nilai PO',
      width: '140px',
      align: 'right',
      render: (r) => <span className="text-[#F8FAFC]">{formatRupiah(r.total_nilai_po)}</span>,
    },
    {
      key: 'deviasi',
      header: 'Selisih vs Rata-rata',
      width: '160px',
      align: 'right',
      render: (r) => {
        const pct = Number(r.avg_deviasi_persen || 0);
        const cls =
          pct >= 10
            ? 'text-[#FCA5A5]'
            : pct > 2
            ? 'text-[#FCD34D]'
            : pct <= -5
            ? 'text-[#6EE7B7]'
            : 'text-[#F3DC99]';
        return (
          <div className="text-right">
            <span className={`font-semibold ${cls}`}>
              {pct > 0 ? `+${pct.toFixed(1)}%` : `${pct.toFixed(1)}%`}
            </span>
            <p className="text-[10px] text-[#71717A]">{formatRupiah(r.avg_selisih_rupiah)}/unit</p>
          </div>
        );
      },
    },
    {
      key: 'rating',
      header: 'Skor Kemahalan',
      width: '140px',
      align: 'center',
      render: (r) => {
        const score = Number(r.rating_kemahalan || 3);
        const pctWidth = Math.min(100, Math.max(10, (score / 5) * 100));
        const barColor =
          r.kategori_harga === 'Termahal'
            ? 'bg-red-500'
            : r.kategori_harga === 'Di Atas Rata-Rata'
            ? 'bg-amber-500'
            : r.kategori_harga === 'Termurah'
            ? 'bg-emerald-500'
            : 'bg-[#D4AF37]';
        return (
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-mono font-semibold text-[#F8FAFC]">{score.toFixed(2)}</span>
              <span className="text-[10px] text-[#71717A]">/ 5.0</span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-white/[0.08] overflow-hidden">
              <div className={`h-full rounded-full ${barColor}`} style={{ width: `${pctWidth}%` }} />
            </div>
          </div>
        );
      },
    },
    {
      key: 'lead',
      header: 'Avg Lead RO',
      width: '100px',
      align: 'right',
      render: (r) => (
        <span className="text-[#A1A1AA]">
          {r.avg_lead_days !== null ? `${r.avg_lead_days} hr` : '-'}
        </span>
      ),
    },
    {
      key: 'kategori',
      header: 'Kategori',
      width: '130px',
      align: 'center',
      render: (r) => {
        const tone: MierukaStatusTone =
          r.kategori_harga === 'Termahal'
            ? 'kritis'
            : r.kategori_harga === 'Di Atas Rata-Rata'
            ? 'waspada'
            : r.kategori_harga === 'Termurah'
            ? 'normal'
            : 'gold';
        return <StatusBadge tone={tone} label={r.kategori_harga} />;
      },
    },
  ];

  const partMatrixColumns: VirtualColumn<VendorPartPriceRow>[] = [
    {
      key: 'part',
      header: 'Sparepart',
      render: (r) => (
        <div>
          <p className="font-medium text-[#F8FAFC]">{r.nama_barang}</p>
          <p className="text-[11px] text-[#71717A] font-mono">
            {r.part_code} • {r.jenis} • {r.vendor_count} vendor
          </p>
        </div>
      ),
    },
    {
      key: 'vendor',
      header: 'Vendor',
      width: '170px',
      render: (r) => (
        <div>
          <p className="text-[#E4E4E7] font-medium truncate">{r.nama_vendor}</p>
          <p className="text-[10px] text-[#71717A]">{r.jumlah_po} PO • {formatQty(r.total_qty)} {r.satuan}</p>
        </div>
      ),
    },
    {
      key: 'avg_vendor',
      header: 'Rata-rata Vendor / Unit',
      width: '150px',
      align: 'right',
      render: (r) => <span className="font-semibold text-[#F8FAFC]">{formatRupiah(r.avg_unit_price_vendor)}</span>,
    },
    {
      key: 'avg_part',
      header: 'Rata-rata Semua Vendor',
      width: '150px',
      align: 'right',
      render: (r) => <span className="text-[#A1A1AA]">{formatRupiah(r.part_avg_unit_price)}</span>,
    },
    {
      key: 'dev',
      header: 'Selisih / Unit',
      width: '140px',
      align: 'right',
      render: (r) => {
        const dev = Number(r.deviasi_persen || 0);
        const cls = dev > 5 ? 'text-[#FCA5A5]' : dev < -5 ? 'text-[#6EE7B7]' : 'text-[#F3DC99]';
        return (
          <div>
            <span className={`font-semibold ${cls}`}>
              {dev > 0 ? `+${dev.toFixed(1)}%` : `${dev.toFixed(1)}%`}
            </span>
            <p className="text-[10px] text-[#71717A]">{formatRupiah(r.selisih_harga_unit)}</p>
          </div>
        );
      },
    },
  ];

  const handleExportSpending = () => {
    exportRowsToExcel(
      filteredSpending.map((r) => ({
        Periode: r.periode_bulan,
        Tahun: r.tahun,
        Jenis: r.jenis,
        'Jumlah Dokumen RO': r.jumlah_dokumen_ro,
        'Jumlah Baris RO': r.jumlah_baris_ro,
        'Total Qty Diterima': r.total_qty_diterima,
        'Total Nilai RO (Rp)': r.total_nilai_ro,
        'RO Terakhir': formatDateId(r.tgl_ro_terakhir),
      })),
      'Belanja_RO_Jenis',
      `Ringkasan_Belanja_RO_${filterMonth !== 'all' ? filterMonth : filterYear}.xlsx`
    );
  };

  const handleExportVendorRatings = () => {
    exportRowsToExcel(
      filteredVendorRatings.map((v) => ({
        'Kode Vendor': v.vendor_code,
        'Nama Vendor': v.nama_vendor,
        'Jumlah Part': v.jumlah_part,
        'Part Terbanding (>=2 Vendor)': v.jumlah_part_terbanding,
        'Total Baris PO': v.total_po_baris,
        'Total Nilai PO (Rp)': v.total_nilai_po,
        'Rata-rata Deviasi (%)': v.avg_deviasi_persen,
        'Rata-rata Selisih / Unit (Rp)': v.avg_selisih_rupiah,
        'Skor Kemahalan (1-5)': v.rating_kemahalan,
        'Avg Lead Time RO (Hari)': v.avg_lead_days ?? '',
        'Kategori Harga': v.kategori_harga,
      })),
      'Rating_Harga_Vendor',
      'Rating_Harga_Vendor_Gudangku.xlsx'
    );
  };

  return (
    <div className="w-full p-4 lg:p-5 flex flex-col lg:flex-row gap-4 items-start">
      <SecondarySidebar
        title="Ringkasan Gudangku"
        subtitle="Stok, Belanja RO & Harga Vendor"
        items={secItems}
        activeItemId={section}
        onSelect={(id) => setSection(id as SummarySection)}
        collapsed={secCollapsed}
        onToggleCollapse={() => setSecCollapsed((c) => !c)}
      />

      <div className="flex-1 min-w-0 w-full space-y-4 @container">
        {/* Header Modul */}
        <header className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 shadow-[var(--shadow-luxury-card)] flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <h1 className="text-base font-semibold text-[#F8FAFC]">
              {section === 'gudang'
                ? 'Ringkasan Gudang & Kesehatan Persediaan'
                : section === 'belanja'
                ? 'Ringkasan Belanja Berbasis RO per Jenis'
                : 'Rating Harga Vendor Otomatis (Per Unit / Qty)'}
            </h1>
            <p className="text-xs text-[#A1A1AA]">
              {section === 'gudang'
                ? 'Valuasi persediaan aktif, stok di bawah batas minimum, verifikasi SKU, dan top konsumsi barang.'
                : section === 'belanja'
                ? 'Agregasi realisasi penerimaan barang (Receiving Order) dikelompokkan berdasarkan jenis item.'
                : 'Rata-rata harga per unit tiap part dihitung dinamis dari seluruh PO aktif tanpa input manual.'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {section === 'belanja' && (
              <TactileButton
                variant="secondary"
                icon="file-excel"
                onClick={handleExportSpending}
                disabled={filteredSpending.length === 0}
                className="px-3 py-2 text-xs"
              >
                Ekspor Excel
              </TactileButton>
            )}
            {section === 'vendor_rating' && (
              <TactileButton
                variant="secondary"
                icon="file-excel"
                onClick={handleExportVendorRatings}
                disabled={filteredVendorRatings.length === 0}
                className="px-3 py-2 text-xs"
              >
                Ekspor Rating
              </TactileButton>
            )}
          </div>
        </header>

        {/* SECTION 1: RINGKASAN GUDANG */}
        {section === 'gudang' && (
          <div className="space-y-4">
            {loadingParts ? (
              <div className="grid grid-cols-1 @md:grid-cols-2 @3xl:grid-cols-4 gap-3">
                <SkeletonCard />
                <SkeletonCard />
                <SkeletonCard />
                <SkeletonCard />
              </div>
            ) : (
              <div className="grid grid-cols-1 @md:grid-cols-2 @3xl:grid-cols-4 gap-3">
                <div className="bg-[#0E1117] rounded-2xl border border-[#D4AF37]/25 p-4 shadow-[var(--shadow-luxury-card)] space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-[#A1A1AA]">Nilai Total Persediaan</span>
                    <span className="w-8 h-8 rounded-lg bg-[#141821] border border-[#D4AF37]/30 text-[#E8C670] flex items-center justify-center">
                      <FlaticonIcon name="boxes" variant="sr" size="sm" />
                    </span>
                  </div>
                  <p className="text-xl font-semibold text-[#F3DC99]">
                    <AnimatedRupiahValue value={gudangStats.totalValue} />
                  </p>
                  <p className="text-[11px] text-[#71717A] tabular-nums">
                    {gudangStats.totalSku} SKU aktif • {gudangStats.reservedSkuCount} SKU tereservasi
                  </p>
                </div>

                <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 shadow-[var(--shadow-luxury-card)] space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-[#A1A1AA]">Stok Habis (Kritis)</span>
                    <span className="w-8 h-8 rounded-lg mieruka-pill-kritis flex items-center justify-center">
                      <FlaticonIcon name="triangle-warning" variant="sr" size="sm" />
                    </span>
                  </div>
                  <p className="text-2xl font-semibold text-[#FCA5A5] tabular-nums">
                    {gudangStats.habisCount}
                  </p>
                  <p className="text-[11px] text-[#71717A]">Item terlacak dengan stok fisik 0</p>
                </div>

                <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 shadow-[var(--shadow-luxury-card)] space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-[#A1A1AA]">Di Bawah Min Stok</span>
                    <span className="w-8 h-8 rounded-lg mieruka-pill-waspada flex items-center justify-center">
                      <FlaticonIcon name="shield-exclamation" variant="sr" size="sm" />
                    </span>
                  </div>
                  <p className="text-2xl font-semibold text-[#FCD34D] tabular-nums">
                    {gudangStats.belowMinCount}
                  </p>
                  <p className="text-[11px] text-[#71717A]">Stok tersedia ≤ batas minimal</p>
                </div>

                <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 shadow-[var(--shadow-luxury-card)] space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-[#A1A1AA]">Belum Verifikasi Master</span>
                    <span className="w-8 h-8 rounded-lg bg-[#141821] border border-white/[0.08] text-[#A1A1AA] flex items-center justify-center">
                      <FlaticonIcon name="clipboard-list-check" size="sm" />
                    </span>
                  </div>
                  <p className="text-2xl font-semibold text-[#F8FAFC] tabular-nums">
                    {gudangStats.unverifiedCount}
                  </p>
                  <p className="text-[11px] text-[#71717A]">SKU perlu verifikasi kode/rak</p>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 @4xl:grid-cols-3 gap-4">
              <div className="@4xl:col-span-2 space-y-2">
                <div className="flex items-center justify-between px-1">
                  <h2 className="text-xs font-semibold text-[#F8FAFC]">
                    Daftar Item Kritis & Di Bawah Minimum ({gudangStats.alertItems.length})
                  </h2>
                  <span className="text-[11px] text-[#71717A]">Prioritas pengajuan PR</span>
                </div>
                <VirtualTable
                  data={gudangStats.alertItems}
                  columns={alertColumns}
                  getRowKey={(r) => r.id}
                  isLoading={loadingParts}
                  maxHeightClass="max-h-[420px]"
                  emptyTitle="Seluruh stok dalam kondisi aman"
                  emptyDescription="Tidak ada item terlacak yang habis atau di bawah stok minimum."
                  emptyIcon="check-circle"
                />
              </div>

              <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 shadow-[var(--shadow-luxury-card)] space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-xs font-semibold text-[#F8FAFC]">Top 10 Pemakaian Barang</h2>
                  <span className="text-[11px] text-[#71717A]">Berdasarkan mutasi keluar</span>
                </div>
                {loadingTx ? (
                  <SkeletonCard />
                ) : topUsage.length === 0 ? (
                  <p className="text-xs text-[#71717A] py-8 text-center">
                    Belum ada transaksi pengeluaran barang tercatat.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {topUsage.map((item, idx) => {
                      const maxQty = topUsage[0]?.totalKeluar || 1;
                      const pct = Math.max(8, Math.round((item.totalKeluar / maxQty) * 100));
                      return (
                        <div key={item.partCode} className="space-y-1">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="truncate text-[#E4E4E7]">
                              <span className="font-mono text-[#71717A] mr-1.5">{idx + 1}.</span>
                              {item.partName}
                            </span>
                            <span className="font-mono font-semibold text-[#F3DC99] shrink-0 tabular-nums">
                              {formatQty(item.totalKeluar)} {item.unit}
                            </span>
                          </div>
                          <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                            <div
                              className="h-full rounded-full bg-[#D4AF37]"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <p className="text-[10px] text-[#71717A] tabular-nums">
                            {item.partCode} • {item.txCount} transaksi • Est. {formatRupiah(item.estValue)}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* SECTION 2: RINGKASAN BELANJA RO PER JENIS */}
        {section === 'belanja' && (
          <div className="space-y-4">
            <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 shadow-[var(--shadow-luxury-card)] flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="text-xs text-[#A1A1AA]">Total Belanja RO Terfilter</p>
                <p className="text-2xl font-semibold text-[#F3DC99] mt-0.5">
                  <AnimatedRupiahValue value={spendingSummary.grandTotal} />
                </p>
                <p className="text-[11px] text-[#71717A] tabular-nums mt-0.5">
                  {spendingSummary.totalBaris} baris penerimaan barang (Receiving Order)
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div>
                  <label className="text-[11px] text-[#A1A1AA] block mb-1">Tahun</label>
                  <select
                    value={filterYear}
                    onChange={(e) => {
                      setFilterYear(e.target.value);
                      setFilterMonth('all');
                    }}
                    className="luxury-input rounded-xl px-3 py-2 text-xs min-w-28"
                  >
                    <option value="all">Semua Tahun</option>
                    {availableYears.map((y) => (
                      <option key={y} value={y}>
                        {y}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-[11px] text-[#A1A1AA] block mb-1">Periode Bulan</label>
                  <select
                    value={filterMonth}
                    onChange={(e) => setFilterMonth(e.target.value)}
                    className="luxury-input rounded-xl px-3 py-2 text-xs min-w-36"
                  >
                    <option value="all">Semua Bulan</option>
                    {availableMonths.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            {loadingSpending ? (
              <div className="grid grid-cols-1 @md:grid-cols-2 @3xl:grid-cols-5 gap-3">
                <SkeletonCard />
                <SkeletonCard />
                <SkeletonCard />
                <SkeletonCard />
                <SkeletonCard />
              </div>
            ) : (
              <div className="grid grid-cols-1 @md:grid-cols-2 @3xl:grid-cols-5 gap-3">
                {spendingSummary.buckets.map((b) => (
                  <div
                    key={b.key}
                    className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 shadow-[var(--shadow-luxury-card)] space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className={`text-xs font-semibold ${b.colorClass}`}>{b.label}</span>
                      <span className="font-mono text-[11px] text-[#A1A1AA] tabular-nums">
                        {b.pct.toFixed(1)}%
                      </span>
                    </div>
                    <p className="text-base font-semibold text-[#F8FAFC] tabular-nums">
                      {formatRupiah(b.totalNilai)}
                    </p>
                    <div className="h-1.5 w-full rounded-full bg-white/[0.06] overflow-hidden">
                      <div
                        className={`h-full rounded-full ${b.barClass}`}
                        style={{ width: `${Math.min(100, Math.max(b.totalNilai > 0 ? 4 : 0, b.pct))}%` }}
                      />
                    </div>
                    <p className="text-[11px] text-[#71717A] tabular-nums">
                      {b.barisCount} baris RO • Qty {formatQty(b.totalQty)}
                    </p>
                  </div>
                ))}
              </div>
            )}

            <VirtualTable
              data={filteredSpending}
              getRowKey={(r, i) => `${r.periode_bulan}-${r.jenis}-${i}`}
              isLoading={loadingSpending}
              maxHeightClass="max-h-[420px]"
              emptyTitle="Belum ada data belanja RO"
              emptyDescription="Data belanja otomatis terisi saat Receiving Order (RO) diproses di menu Pembelian."
              emptyIcon="shopping-cart"
              columns={[
                {
                  key: 'periode',
                  header: 'Periode',
                  width: '110px',
                  render: (r) => <span className="font-mono text-[#F3DC99]">{r.periode_bulan}</span>,
                },
                {
                  key: 'jenis',
                  header: 'Jenis Barang',
                  width: '160px',
                  render: (r) => {
                    const meta = JENIS_META.find((m) => m.key === r.jenis);
                    return <span className={`font-medium ${meta?.colorClass || 'text-[#F8FAFC]'}`}>{meta?.label || r.jenis}</span>;
                  },
                },
                {
                  key: 'docs',
                  header: 'Dokumen RO',
                  width: '110px',
                  align: 'right',
                  render: (r) => <span>{r.jumlah_dokumen_ro}</span>,
                },
                {
                  key: 'lines',
                  header: 'Baris Item',
                  width: '100px',
                  align: 'right',
                  render: (r) => <span>{r.jumlah_baris_ro}</span>,
                },
                {
                  key: 'qty',
                  header: 'Total Qty',
                  width: '110px',
                  align: 'right',
                  render: (r) => <span>{formatQty(r.total_qty_diterima)}</span>,
                },
                {
                  key: 'nilai',
                  header: 'Total Nilai RO',
                  width: '160px',
                  align: 'right',
                  render: (r) => <span className="font-semibold text-[#F8FAFC]">{formatRupiah(r.total_nilai_ro)}</span>,
                },
                {
                  key: 'last',
                  header: 'RO Terakhir',
                  width: '115px',
                  align: 'center',
                  render: (r) => <span className="text-[#A1A1AA]">{formatDateId(r.tgl_ro_terakhir)}</span>,
                },
              ]}
            />
          </div>
        )}

        {/* SECTION 3: RATING HARGA VENDOR OTOMATIS PER UNIT/QTY */}
        {section === 'vendor_rating' && (
          <div className="space-y-4">
            <div className="bg-[#0E1117] rounded-2xl border border-[#D4AF37]/25 p-3.5 text-xs text-[#E4E4E7] flex items-start gap-3">
              <FlaticonIcon name="chart-histogram" variant="sr" size="md" className="text-[#E8C670] mt-0.5" />
              <div className="space-y-0.5">
                <p className="font-medium text-[#F3DC99]">
                  Kalkulasi Dinamis Per Unit / Qty Tanpa Input Manual
                </p>
                <p className="text-[#A1A1AA] leading-relaxed">
                  Sistem menghitung rata-rata harga per unit efektif (Total PO / Qty) setiap part di masing-masing vendor dari seluruh data PO aktif. Vendor dengan selisih positif terbesar terhadap rata-rata part memperoleh Skor Kemahalan tertinggi (maks 5.00). Klik baris vendor untuk melihat rincian harga per part.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1.5 bg-[#0E1117] p-1 rounded-xl border border-white/[0.08]">
                <button
                  type="button"
                  onClick={() => setVendorViewMode('vendors')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                    vendorViewMode === 'vendors'
                      ? 'bg-[#141821] text-[#F3DC99] border border-[#D4AF37]/30'
                      : 'text-[#A1A1AA] hover:text-[#F8FAFC]'
                  }`}
                >
                  Peringkat Vendor ({filteredVendorRatings.length})
                </button>
                <button
                  type="button"
                  onClick={() => setVendorViewMode('parts')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                    vendorViewMode === 'parts'
                      ? 'bg-[#141821] text-[#F3DC99] border border-[#D4AF37]/30'
                      : 'text-[#A1A1AA] hover:text-[#F8FAFC]'
                  }`}
                >
                  Matriks Per Part ({filteredPartMatrix.length})
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {vendorViewMode === 'parts' && (
                  <label className="flex items-center gap-2 text-xs text-[#A1A1AA] bg-[#0E1117] px-3 py-2 rounded-xl border border-white/[0.08] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={onlyMultiVendor}
                      onChange={(e) => setOnlyMultiVendor(e.target.checked)}
                      className="accent-[#D4AF37]"
                    />
                    Hanya part ≥ 2 vendor
                  </label>
                )}
                <div className="relative">
                  <FlaticonIcon
                    name="search"
                    size="sm"
                    className="text-[#71717A] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  />
                  <input
                    type="text"
                    value={vendorSearch}
                    onChange={(e) => setVendorSearch(e.target.value)}
                    placeholder="Cari vendor atau nama part"
                    className="luxury-input rounded-xl pl-9 pr-3 py-2 text-xs w-60"
                  />
                </div>
              </div>
            </div>

            {vendorViewMode === 'vendors' ? (
              <VirtualTable
                data={filteredVendorRatings}
                columns={vendorRatingColumns}
                getRowKey={(r, i) => `${r.vendor_id || r.nama_vendor}-${i}`}
                isLoading={loadingRatings}
                onRowClick={(row) => setSelectedVendor(row)}
                maxHeightClass="max-h-[480px]"
                emptyTitle="Belum ada data PO untuk rating vendor"
                emptyDescription="Buat Purchase Order di menu Pembelian agar rating harga vendor terhitung otomatis."
                emptyIcon="chart-histogram"
              />
            ) : (
              <VirtualTable
                data={filteredPartMatrix}
                columns={partMatrixColumns}
                getRowKey={(r, i) => `${r.part_key}-${r.nama_vendor}-${i}`}
                isLoading={loadingMatrix}
                maxHeightClass="max-h-[480px]"
                emptyTitle="Belum ada part yang dapat dibandingkan"
                emptyDescription="Nonaktifkan filter multi-vendor atau tambahkan PO dari beberapa vendor."
                emptyIcon="layers"
              />
            )}
          </div>
        )}
      </div>

      {/* SlideOver Detail Harga Per Part Milik Vendor Terpilih */}
      <SlideOverLayer
        open={Boolean(selectedVendor)}
        onClose={() => setSelectedVendor(null)}
        title={selectedVendor?.nama_vendor || 'Detail Vendor'}
        subtitle={
          selectedVendor
            ? `${selectedVendor.vendor_code} • Skor Kemahalan ${Number(selectedVendor.rating_kemahalan).toFixed(2)}/5.00 • Deviasi ${selectedVendor.avg_deviasi_persen}%`
            : undefined
        }
        icon="chart-histogram"
        size="lg"
      >
        {selectedVendor && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="bg-[#0E1117] rounded-xl border border-white/[0.08] p-3">
                <p className="text-[11px] text-[#71717A]">Total Nilai PO</p>
                <p className="text-sm font-semibold text-[#F3DC99] tabular-nums mt-0.5">
                  {formatRupiah(selectedVendor.total_nilai_po)}
                </p>
              </div>
              <div className="bg-[#0E1117] rounded-xl border border-white/[0.08] p-3">
                <p className="text-[11px] text-[#71717A]">Avg Deviasi</p>
                <p className="text-sm font-semibold text-[#F8FAFC] tabular-nums mt-0.5">
                  {selectedVendor.avg_deviasi_persen > 0
                    ? `+${selectedVendor.avg_deviasi_persen}%`
                    : `${selectedVendor.avg_deviasi_persen}%`}
                </p>
              </div>
              <div className="bg-[#0E1117] rounded-xl border border-white/[0.08] p-3">
                <p className="text-[11px] text-[#71717A]">Part Terbanding</p>
                <p className="text-sm font-semibold text-[#F8FAFC] tabular-nums mt-0.5">
                  {selectedVendor.jumlah_part_terbanding} / {selectedVendor.jumlah_part}
                </p>
              </div>
              <div className="bg-[#0E1117] rounded-xl border border-white/[0.08] p-3">
                <p className="text-[11px] text-[#71717A]">Avg Lead RO</p>
                <p className="text-sm font-semibold text-[#F8FAFC] tabular-nums mt-0.5">
                  {selectedVendor.avg_lead_days !== null ? `${selectedVendor.avg_lead_days} hari` : '-'}
                </p>
              </div>
            </div>

            <div className="space-y-2">
              <h4 className="text-xs font-semibold text-[#F8FAFC]">
                Rincian Harga Rata-rata Per Unit ({selectedVendorParts.length} part)
              </h4>
              <div className="space-y-2">
                {selectedVendorParts.map((item) => {
                  const dev = Number(item.deviasi_persen || 0);
                  const tone: MierukaStatusTone =
                    dev >= 10 ? 'kritis' : dev > 2 ? 'waspada' : dev <= -5 ? 'normal' : 'gold';
                  return (
                    <div
                      key={`${item.part_key}-${item.vendor_code}`}
                      className="bg-[#0E1117] rounded-xl border border-white/[0.08] p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-medium text-[#F8FAFC]">{item.nama_barang}</p>
                        <p className="text-[11px] text-[#71717A] font-mono">
                          {item.part_code} • {item.jumlah_po} PO • {formatQty(item.total_qty)} {item.satuan} •{' '}
                          {item.vendor_count} vendor pembanding
                        </p>
                      </div>
                      <div className="text-right space-y-0.5 tabular-nums">
                        <p className="font-semibold text-[#F8FAFC]">
                          {formatRupiah(item.avg_unit_price_vendor)}/{item.satuan}
                        </p>
                        <p className="text-[11px] text-[#71717A]">
                          Rata-rata pasar: {formatRupiah(item.part_avg_unit_price)}
                        </p>
                        <StatusBadge
                          tone={tone}
                          label={`${dev > 0 ? '+' : ''}${dev.toFixed(1)}% (${formatRupiah(item.selisih_harga_unit)})`}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </SlideOverLayer>
    </div>
  );
};
