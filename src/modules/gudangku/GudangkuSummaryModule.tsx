import React, { useEffect, useMemo, useRef, useState } from 'react';
import gsap from 'gsap';
import { useTabStore, type WorkspaceTab } from '../../stores/useTabStore';
import { canAccessModule } from '../../lib/rbac';
import { useSpareparts, type Sparepart } from '../../hooks/useCmmsQueries';
import { useGudangkuSettings } from '../../hooks/useMasterDatabaseQueries';
import {
  usePurchaseOrders,
  usePurchaseRequests,
  useReceivingOrders,
  useSparepartTransactions,
  useVendorPartPriceMatrix,
  useVendorPriceRatings,
  type VendorPartPriceRow,
  type VendorPriceRating,
} from '../../hooks/useGudangkuQueries';
import { GudangkuExpenseDashboard } from './GudangkuExpenseDashboard';
import { SecondarySidebar, type SecBarItem } from '../../components/layout/SecondarySidebar';
import { SlideOverLayer } from '../../components/layout/SlideOverLayer';
import { VirtualTable, type VirtualColumn } from '../../components/ui/VirtualTable';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { StatusBadge, type MierukaStatusTone } from '../../components/ui/StatusBadge';
import { SkeletonCard } from '../../components/ui/SkeletonShimmer';
import {
  exportRowsToExcel,
  formatQty,
  formatRupiah,
} from '../../lib/accurateParser';
import { formatDateIdStandard, shiftIsoDate } from '../../lib/dateFormat';
import { formatStockWithConversions } from '../../lib/uomUtils';
import {
  EXPENSE_CATEGORY_META,
  flattenPoLines,
  formatCompactRupiah,
  formatPercentId,
  type ExpenseCategory,
} from '../../utils/gudangExpenseAnalytics';

interface Props {
  parentTab: WorkspaceTab;
}

type SummarySection = 'belanja' | 'tren_analitik' | 'vendor_rating';
type PurchaseFreqPeriod = '30d' | '3m' | '6m' | '1y' | 'all';
type CriticalFilterMode = 'all_priority' | 'consumable' | 'other';

function resolveValidPrice(part: Sparepart, mode: string): number {
  const std = Number(part.unit_price || 0);
  const po = Number(part.harga_po_terakhir || 0);
  const valid = Number(part.harga_valid || 0);
  if (mode === 'po_lalu_standar') return po > 0 ? po : std > 0 ? std : valid;
  if (mode === 'tertinggi') return Math.max(std, po, valid);
  if (valid > 0) return valid;
  return std > 0 ? std : po;
}

function isConsumablePart(part: Sparepart): boolean {
  const jenis = String(part.jenis || '').trim().toLowerCase();
  const cat = String(part.category || '').trim().toLowerCase();
  return jenis === 'consumable' || cat.includes('consumable');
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
  const { currentUser, openTab } = useTabStore();
  const canOpenPurchasing = currentUser ? canAccessModule(currentUser.role, 'gdk_purchasing') : false;

  const [section, setSection] = useState<SummarySection>('belanja');
  const [secCollapsed, setSecCollapsed] = useState(false);

  // Filter Tab "Belanja" (Dashboard Gudangku)
  const [freqPeriod, setFreqPeriod] = useState<PurchaseFreqPeriod>('all');
  const [criticalFilter, setCriticalFilter] = useState<CriticalFilterMode>('all_priority');
  const [criticalSearch, setCriticalSearch] = useState('');

  // Filter Rating Harga Vendor
  const [vendorViewMode, setVendorViewMode] = useState<'vendors' | 'parts'>('vendors');
  const [vendorSearch, setVendorSearch] = useState('');
  const [onlyMultiVendor, setOnlyMultiVendor] = useState(true);
  const [selectedVendor, setSelectedVendor] = useState<VendorPriceRating | null>(null);

  const { data: spareparts = [], isLoading: loadingParts } = useSpareparts();
  const { data: gdkSettings = [] } = useGudangkuSettings();
  const { data: transactions = [], isLoading: loadingTx } = useSparepartTransactions(500);
  const { data: purchaseOrders = [], isLoading: loadingPos } = usePurchaseOrders(1000);
  const { data: purchaseRequests = [], isLoading: loadingPrs } = usePurchaseRequests(1000);
  const { data: receivingOrders = [], isLoading: loadingRos } = useReceivingOrders(1000);
  const { data: vendorRatings = [], isLoading: loadingRatings } = useVendorPriceRatings();
  const { data: vendorMatrix = [], isLoading: loadingMatrix } = useVendorPartPriceMatrix();

  const hargaMode = useMemo(() => {
    const row = gdkSettings.find((s) => s.key === 'GDK_HARGA_VALID');
    return typeof row?.value === 'string' ? row.value : 'standar_lalu_po';
  }, [gdkSettings]);

  // 1. Ringkasan Stok Gudang & Monitoring Consumable Kritis / Perlu Order
  const gudangStats = useMemo(() => {
    const active = spareparts.filter((p) => (p.status || 'Aktif') === 'Aktif');
    let totalValue = 0;
    let amanCount = 0;
    let habisCount = 0;
    let belowMinCount = 0;
    let unverifiedCount = 0;
    let reservedSkuCount = 0;
    let consumableTotalCount = 0;
    let consumableHabisCount = 0;
    let consumableBelowMinCount = 0;

    const alertItems: Array<
      Sparepart & {
        avail: number;
        deficit: number;
        nilai: number;
        level: 'habis' | 'waspada';
        isConsumable: boolean;
      }
    > = [];

    for (const p of active) {
      const stock = Number(p.current_stock || 0);
      const rsv = Number(p.stok_reservasi || 0);
      const avail = stock - rsv;
      const minStock = Number(p.min_stock || 0);
      const price = resolveValidPrice(p, hargaMode);
      const nilai = Math.max(0, stock) * price;
      const isCons = isConsumablePart(p);
      totalValue += nilai;

      if (isCons) consumableTotalCount += 1;
      if (p.verifikasi !== 'Terverifikasi') unverifiedCount += 1;
      if (rsv > 0) reservedSkuCount += 1;

      if (p.lacak_stok !== false) {
        if (stock <= 0) {
          habisCount += 1;
          if (isCons) consumableHabisCount += 1;
          alertItems.push({
            ...p,
            avail,
            deficit: Math.max(minStock > 0 ? minStock : 1, minStock - avail),
            nilai,
            level: 'habis',
            isConsumable: isCons,
          });
        } else if (minStock > 0 && avail <= minStock) {
          belowMinCount += 1;
          if (isCons) consumableBelowMinCount += 1;
          alertItems.push({
            ...p,
            avail,
            deficit: Math.max(1, minStock - avail),
            nilai,
            level: 'waspada',
            isConsumable: isCons,
          });
        } else {
          amanCount += 1;
        }
      } else {
        amanCount += 1;
      }
    }

    // Prioritaskan Consumable kritis terlebih dahulu, lalu status habis, lalu defisit terbesar
    alertItems.sort((a, b) => {
      if (a.isConsumable !== b.isConsumable) return a.isConsumable ? -1 : 1;
      if (a.level !== b.level) return a.level === 'habis' ? -1 : 1;
      return b.deficit - a.deficit || a.avail - b.avail;
    });

    const consumableAlerts = alertItems.filter((i) => i.isConsumable);
    const otherAlerts = alertItems.filter((i) => !i.isConsumable);
    const amanPct = active.length > 0 ? (amanCount / active.length) * 100 : 100;

    return {
      totalSku: active.length,
      totalValue,
      amanCount,
      amanPct,
      habisCount,
      belowMinCount,
      unverifiedCount,
      reservedSkuCount,
      consumableTotalCount,
      consumableHabisCount,
      consumableBelowMinCount,
      consumableAlertCount: consumableAlerts.length,
      consumableAlerts,
      otherAlerts,
      alertItems,
    };
  }, [spareparts, hargaMode]);

  const filteredAlertItems = useMemo(() => {
    const base =
      criticalFilter === 'consumable'
        ? gudangStats.consumableAlerts
        : criticalFilter === 'other'
        ? gudangStats.otherAlerts
        : gudangStats.alertItems;

    const q = criticalSearch.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (r) =>
        r.part_code.toLowerCase().includes(q) ||
        r.part_name.toLowerCase().includes(q) ||
        (r.category || '').toLowerCase().includes(q) ||
        (r.rack_location || '').toLowerCase().includes(q)
    );
  }, [gudangStats, criticalFilter, criticalSearch]);

  // 2. Frekuensi & Volume Pembelian Part (Tab "Belanja")
  const allPoLines = useMemo(
    () => flattenPoLines(purchaseOrders, spareparts, purchaseRequests),
    [purchaseOrders, spareparts, purchaseRequests]
  );

  const [todayFallback] = useState(() => new Date().toISOString().slice(0, 10));

  const latestPurchaseDate = useMemo(() => {
    let maxD = '';
    for (const l of allPoLines) {
      if (l.tglPo > maxD) maxD = l.tglPo;
    }
    return maxD || todayFallback;
  }, [allPoLines, todayFallback]);

  const purchaseFreqBounds = useMemo(() => {
    if (freqPeriod === 'all') return { from: '', to: '' };
    const daysMap: Record<Exclude<PurchaseFreqPeriod, 'all'>, number> = {
      '30d': 29,
      '3m': 89,
      '6m': 179,
      '1y': 364,
    };
    return {
      from: shiftIsoDate(latestPurchaseDate, -daysMap[freqPeriod]),
      to: latestPurchaseDate,
    };
  }, [freqPeriod, latestPurchaseDate]);

  const purchaseFreqStats = useMemo(() => {
    const periodPoLines = allPoLines.filter((l) => {
      if (purchaseFreqBounds.from && l.tglPo < purchaseFreqBounds.from) return false;
      if (purchaseFreqBounds.to && l.tglPo > purchaseFreqBounds.to) return false;
      return true;
    });

    const periodPrs = purchaseRequests.filter((pr) => {
      if (pr.batal) return false;
      const tgl = String(pr.tgl_pengajuan || pr.created_at || '').slice(0, 10);
      if (purchaseFreqBounds.from && tgl < purchaseFreqBounds.from) return false;
      if (purchaseFreqBounds.to && tgl > purchaseFreqBounds.to) return false;
      return true;
    });

    const poSet = new Set<string>();
    const prSet = new Set<string>();
    let totalQty = 0;
    let totalValue = 0;

    // Hitung PR per part pada periode sama
    const prCountByPart = new Map<string, Set<string>>();
    for (const pr of periodPrs) {
      prSet.add(pr.nomor_pr || pr.id);
      for (const it of pr.items || []) {
        if (it.batal) continue;
        const pk = (it.part_code && it.part_code !== '-' ? it.part_code : it.nama_barang).trim();
        if (!pk) continue;
        const s = prCountByPart.get(pk) || new Set<string>();
        s.add(pr.nomor_pr || pr.id);
        prCountByPart.set(pk, s);
      }
    }

    const partMap = new Map<
      string,
      {
        key: string;
        partCode: string;
        name: string;
        category: ExpenseCategory;
        unit: string;
        poNumbers: Set<string>;
        prNumbers: Set<string>;
        lineCount: number;
        totalQty: number;
        totalValue: number;
        lastDate: string;
      }
    >();

    for (const l of periodPoLines) {
      poSet.add(l.nomorPo);
      if (l.nomorPr) prSet.add(l.nomorPr);
      totalQty += l.qty;
      totalValue += l.total;

      const key = l.partCode !== '-' ? l.partCode : l.namaBarang;
      const existing = partMap.get(key) || {
        key,
        partCode: l.partCode,
        name: l.namaBarang,
        category: l.category,
        unit: l.satuan,
        poNumbers: new Set<string>(),
        prNumbers: new Set<string>(prCountByPart.get(key) || []),
        lineCount: 0,
        totalQty: 0,
        totalValue: 0,
        lastDate: l.tglPo,
      };
      existing.poNumbers.add(l.nomorPo);
      if (l.nomorPr) existing.prNumbers.add(l.nomorPr);
      existing.lineCount += 1;
      existing.totalQty += l.qty;
      existing.totalValue += l.total;
      if (l.tglPo > existing.lastDate) existing.lastDate = l.tglPo;
      partMap.set(key, existing);
    }

    const rankedParts = [...partMap.values()]
      .map((p) => ({
        key: p.key,
        partCode: p.partCode,
        name: p.name,
        category: p.category,
        unit: p.unit,
        poFreq: p.poNumbers.size,
        prFreq: p.prNumbers.size,
        lineCount: p.lineCount,
        totalQty: p.totalQty,
        totalValue: p.totalValue,
        lastDate: p.lastDate,
      }))
      .sort((a, b) => b.poFreq - a.poFreq || b.lineCount - a.lineCount || b.totalQty - a.totalQty);

    const uniquePartCount = rankedParts.length;
    const repeatPartCount = rankedParts.filter((p) => p.poFreq >= 2 || p.lineCount >= 2).length;
    const avgFreqPerPart = uniquePartCount > 0 ? periodPoLines.length / uniquePartCount : 0;

    return {
      poCount: poSet.size,
      prCount: prSet.size,
      lineCount: periodPoLines.length,
      totalQty,
      totalValue,
      uniquePartCount,
      repeatPartCount,
      avgFreqPerPart,
      topFrequentParts: rankedParts.slice(0, 10),
    };
  }, [allPoLines, purchaseRequests, purchaseFreqBounds]);

  // Top pemakaian barang keluar (mutasi gudang)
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

  const trackedAlertCount = useMemo(
    () =>
      gudangStats.alertItems.filter((item) => Number(item.min_stock || 0) > 0).length,
    [gudangStats.alertItems]
  );

  // Requirement 0: Tab pertama diubah dari "Gudang" menjadi "Belanja", diikuti "Tren & Analitik" dan "Rating Vendor"
  const secItems: SecBarItem[] = [
    {
      id: 'belanja',
      label: 'Belanja',
      description: 'Stok, frekuensi beli & consumable',
      icon: 'shopping-cart',
      badge: trackedAlertCount > 0 ? trackedAlertCount : undefined,
      badgeTone: gudangStats.consumableAlertCount > 0 ? 'kritis' : trackedAlertCount > 0 ? 'waspada' : 'normal',
      metaText: trackedAlertCount === 0 ? `${gudangStats.totalSku} SKU` : undefined,
      badgeTooltip:
        trackedAlertCount > 0
          ? `${trackedAlertCount} item (${gudangStats.consumableAlertCount} Consumable) perlu order ulang`
          : `Total ${gudangStats.totalSku} SKU aktif di gudang`,
    },
    {
      id: 'tren_analitik',
      label: 'Tren & Analitik',
      description: 'Grafik tren PO & komposisi',
      icon: 'pulse',
      metaText: `${purchaseOrders.length} PO`,
      badgeTooltip: `Total ${purchaseOrders.length} dokumen Purchase Order tercatat`,
    },
    {
      id: 'vendor_rating',
      label: 'Rating Vendor',
      description: 'Analitik harga dinamis / unit',
      icon: 'chart-histogram',
      metaText: `${vendorRatings.length} vendor`,
      badgeTooltip: `Total ${vendorRatings.length} vendor dengan riwayat PO aktif`,
    },
  ];

  const handleOpenPurchaseRequestTab = () => {
    if (!canOpenPurchasing) return;
    openTab({
      id: 'tab-gdk-purchasing',
      moduleKey: 'gdk_purchasing',
      title: 'Pembelian (PR / PO / RO)',
    });
  };

  const alertColumns: VirtualColumn<(typeof gudangStats.alertItems)[number]>[] = [
    {
      key: 'code',
      header: 'Kode & Jenis',
      width: '140px',
      render: (r) => (
        <div className="space-y-1">
          <span className="font-mono text-[#F3DC99] text-xs block">{r.part_code}</span>
          <span
            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold border ${
              r.isConsumable
                ? 'bg-yellow-500/15 text-yellow-300 border-yellow-500/35'
                : 'bg-emerald-500/12 text-emerald-300 border-emerald-500/30'
            }`}
          >
            {r.isConsumable ? 'Consumable' : r.jenis || 'Sparepart'}
          </span>
        </div>
      ),
    },
    {
      key: 'name',
      header: 'Nama Item & Lokasi',
      render: (r) => (
        <div className="min-w-0">
          <p className="font-medium text-[#F8FAFC] truncate">{r.part_name}</p>
          <p className="text-[11px] text-[#71717A] truncate">
            {r.category || '-'} · Rak {r.rack_location || '-'}
          </p>
        </div>
      ),
    },
    {
      key: 'stock',
      header: 'Sisa Stok',
      width: '150px',
      align: 'right',
      render: (r) => {
        const display = formatStockWithConversions(r, r.avail);
        return (
          <div className="text-right tabular-nums" title={display.tooltip}>
            <span
              className={
                r.level === 'habis' ? 'text-[#FCA5A5] font-semibold' : 'text-[#FCD34D] font-semibold'
              }
            >
              {display.primary}
            </span>
            {display.secondaryText && (
              <p className="text-[10px] text-[#71717A] truncate">({display.secondaryText})</p>
            )}
          </div>
        );
      },
    },
    {
      key: 'min',
      header: 'Batas Min (ROP)',
      width: '125px',
      align: 'right',
      render: (r) => (
        <div className="text-right tabular-nums">
          {Number(r.min_stock || 0) > 0 ? (
            <>
              <span className="text-[#CBD5E1] font-medium">
                {formatQty(r.min_stock)} {r.unit}
              </span>
              <p className="text-[10px] text-[#FCA5A5]">Kurang {formatQty(r.deficit)}</p>
            </>
          ) : (
            <>
              <span className="text-[#71717A] font-medium">Belum diset</span>
              <p className="text-[10px] text-[#FCA5A5]">Stok kosong</p>
            </>
          )}
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status & Aksi',
      width: '190px',
      align: 'center',
      render: (r) => (
        <div className="flex flex-wrap items-center justify-center gap-1.5">
          <StatusBadge
            tone={r.level === 'habis' ? 'kritis' : 'waspada'}
            label={r.level === 'habis' ? 'Stok Habis' : 'Di Bawah Min'}
          />
          {canOpenPurchasing ? (
            <button
              type="button"
              onClick={handleOpenPurchaseRequestTab}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#D4AF37]/18 text-[#F3DC99] border border-[#D4AF37]/45 hover:bg-[#D4AF37] hover:text-[#0B0D12] transition-colors cursor-pointer"
              title="Buka menu Pembelian untuk membuat PR"
            >
              <span>Perlu Order</span>
              <FlaticonIcon name="arrow-up-right" size="xs" />
            </button>
          ) : (
            <StatusBadge tone="kritis" label="Perlu Order" />
          )}
        </div>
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
            {r.vendor_code} · {r.jumlah_part} part ({r.jumlah_part_terbanding} terbanding)
          </p>
        </div>
      ),
    },
    {
      key: 'po_count',
      header: 'Baris PO',
      width: '90px',
      align: 'right',
      render: (r) => <span className="text-[#E4E4E7] tabular-nums">{r.total_po_baris}</span>,
    },
    {
      key: 'nilai',
      header: 'Total Nilai PO',
      width: '140px',
      align: 'right',
      render: (r) => <span className="text-[#F8FAFC] tabular-nums">{formatRupiah(r.total_nilai_po)}</span>,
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
          <div className="text-right tabular-nums">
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
            <div className="flex items-center justify-between text-[11px] tabular-nums">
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
        <span className="text-[#A1A1AA] tabular-nums">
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
            {r.part_code} · {r.jenis} · {r.vendor_count} vendor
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
          <p className="text-[10px] text-[#71717A] tabular-nums">
            {r.jumlah_po} PO · {formatQty(r.total_qty)} {r.satuan}
          </p>
        </div>
      ),
    },
    {
      key: 'avg_vendor',
      header: 'Rata-rata Vendor / Unit',
      width: '150px',
      align: 'right',
      render: (r) => (
        <span className="font-semibold text-[#F8FAFC] tabular-nums">
          {formatRupiah(r.avg_unit_price_vendor)}
        </span>
      ),
    },
    {
      key: 'avg_part',
      header: 'Rata-rata Semua Vendor',
      width: '150px',
      align: 'right',
      render: (r) => (
        <span className="text-[#A1A1AA] tabular-nums">{formatRupiah(r.part_avg_unit_price)}</span>
      ),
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
          <div className="tabular-nums">
            <span className={`font-semibold ${cls}`}>
              {dev > 0 ? `+${dev.toFixed(1)}%` : `${dev.toFixed(1)}%`}
            </span>
            <p className="text-[10px] text-[#71717A]">{formatRupiah(r.selisih_harga_unit)}</p>
          </div>
        );
      },
    },
  ];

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
        subtitle="Belanja, Tren & Rating Vendor"
        items={secItems}
        activeItemId={section}
        onSelect={(id) => setSection(id as SummarySection)}
        collapsed={secCollapsed}
        onToggleCollapse={() => setSecCollapsed((c) => !c)}
      />

      <div className="flex-1 min-w-0 w-full space-y-4 @container">
        {/* Header Modul + Tab Navigasi Atas ("Belanja", "Tren & Analitik", "Rating Vendor") */}
        <header className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 shadow-[var(--shadow-luxury-card)] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <h1 className="text-base font-semibold text-[#F8FAFC]">
                {section === 'belanja'
                  ? 'Dashboard Gudangku — Belanja, Stok & Consumable Kritis'
                  : section === 'tren_analitik'
                  ? 'Tren & Analitik Belanja Gudangku (PO & RO)'
                  : 'Rating Harga Vendor Otomatis (Per Unit / Qty)'}
              </h1>
              <p className="text-xs text-[#A1A1AA]">
                {section === 'belanja'
                  ? 'Ringkasan stok gudang aktual, frekuensi & volume pembelian part, serta monitoring prioritas Consumable kritis perlu order.'
                  : section === 'tren_analitik'
                  ? 'Analitik tren belanja PO berbasis master timeline penuh, komposisi kategori, dan ranking pembelian.'
                  : 'Rata-rata harga per unit tiap part dihitung dinamis dari seluruh PO aktif tanpa input manual.'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {section === 'belanja' && canOpenPurchasing && (
                <TactileButton
                  variant="gold"
                  icon="shopping-cart"
                  iconVariant="sr"
                  onClick={handleOpenPurchaseRequestTab}
                  className="px-3 py-1.5 text-xs"
                >
                  Buat PR / Pembelian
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
          </div>

          {/* Tab Navigasi Atas sinkron dengan Sec-bar */}
          <div
            role="tablist"
            aria-label="Navigasi Ringkasan Gudangku"
            className="flex flex-wrap items-center gap-1.5 pt-2.5 border-t border-white/[0.06]"
          >
            {secItems.map((tab) => {
              const isActive = section === tab.id;
              return (
                <button
                  key={tab.id}
                  role="tab"
                  aria-selected={isActive}
                  type="button"
                  onClick={() => setSection(tab.id as SummarySection)}
                  className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer transition-colors ${
                    isActive
                      ? 'bg-[#D4AF37]/15 border-[#D4AF37]/50 text-[#F3DC99]'
                      : 'bg-[#0B0D12] border-white/[0.08] text-[#A1A1AA] hover:text-[#F8FAFC] hover:border-white/[0.16]'
                  }`}
                >
                  {tab.icon && (
                    <FlaticonIcon
                      name={tab.icon}
                      variant={isActive ? 'sr' : 'rr'}
                      size="sm"
                      className={isActive ? 'text-[#E8C670]' : 'text-[#71717A]'}
                    />
                  )}
                  <span>{tab.label}</span>
                  {tab.badge !== undefined && (
                    <span className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-red-500/20 text-[#FCA5A5] border border-red-500/35 tabular-nums">
                      {tab.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </header>

        {/* SECTION 1: TAB "BELANJA" (DASHBOARD GUDANGKU) */}
        {section === 'belanja' && (
          <div className="space-y-4">
            {/* 1A. RINGKASAN STOK GUDANG */}
            {loadingParts ? (
              <div className="grid grid-cols-1 @md:grid-cols-2 @3xl:grid-cols-4 gap-3">
                <SkeletonCard />
                <SkeletonCard />
                <SkeletonCard />
                <SkeletonCard />
              </div>
            ) : (
              <div className="grid grid-cols-1 @md:grid-cols-2 @3xl:grid-cols-4 gap-3">
                {/* Nilai Aset Stok & Total SKU */}
                <div className="bg-[#0E1117] rounded-2xl border border-[#D4AF37]/25 p-4 shadow-[var(--shadow-luxury-card)] space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-[#A1A1AA]">Nilai Aset Stok Gudang</span>
                    <span className="w-8 h-8 rounded-lg bg-[#141821] border border-[#D4AF37]/30 text-[#E8C670] flex items-center justify-center">
                      <FlaticonIcon name="boxes" variant="sr" size="sm" />
                    </span>
                  </div>
                  <p className="text-xl font-semibold text-[#F3DC99]">
                    <AnimatedRupiahValue value={gudangStats.totalValue} />
                  </p>
                  <p className="text-[11px] text-[#71717A] tabular-nums">
                    {gudangStats.totalSku.toLocaleString('id-ID')} SKU aktif · {gudangStats.reservedSkuCount} SKU tereservasi
                  </p>
                </div>

                {/* Status Ketersediaan Stok */}
                <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 shadow-[var(--shadow-luxury-card)] space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-[#A1A1AA]">Status Ketersediaan</span>
                    <span className="w-8 h-8 rounded-lg mieruka-pill-normal flex items-center justify-center">
                      <FlaticonIcon name="check-circle" variant="sr" size="sm" />
                    </span>
                  </div>
                  <div className="flex items-baseline gap-2 tabular-nums">
                    <p className="text-2xl font-semibold text-[#6EE7B7]">
                      {formatPercentId(gudangStats.amanPct)}
                    </p>
                    <span className="text-xs text-[#A1A1AA]">
                      ({gudangStats.amanCount} SKU aman)
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-[#181C26] overflow-hidden flex">
                    <div
                      className="h-full bg-emerald-500"
                      style={{
                        width: `${gudangStats.totalSku > 0 ? (gudangStats.amanCount / gudangStats.totalSku) * 100 : 100}%`,
                      }}
                    />
                    <div
                      className="h-full bg-amber-500"
                      style={{
                        width: `${gudangStats.totalSku > 0 ? (gudangStats.belowMinCount / gudangStats.totalSku) * 100 : 0}%`,
                      }}
                    />
                    <div
                      className="h-full bg-red-500"
                      style={{
                        width: `${gudangStats.totalSku > 0 ? (gudangStats.habisCount / gudangStats.totalSku) * 100 : 0}%`,
                      }}
                    />
                  </div>
                  <p className="text-[11px] text-[#71717A] tabular-nums">
                    {gudangStats.unverifiedCount} SKU belum verifikasi master
                  </p>
                </div>

                {/* Consumable Kritis / Perlu Order */}
                <div className="bg-[#0E1117] rounded-2xl border border-yellow-500/30 p-4 shadow-[var(--shadow-luxury-card)] space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-yellow-300">Consumable Perlu Order</span>
                    <span className="w-8 h-8 rounded-lg bg-yellow-500/15 border border-yellow-500/35 text-yellow-300 flex items-center justify-center">
                      <FlaticonIcon name="triangle-warning" variant="sr" size="sm" />
                    </span>
                  </div>
                  <div className="flex items-baseline gap-2 tabular-nums">
                    <p className="text-2xl font-semibold text-[#FCD34D]">
                      {gudangStats.consumableAlertCount}
                    </p>
                    <span className="text-xs text-[#A1A1AA]">
                      / {gudangStats.consumableTotalCount} SKU Consumable
                    </span>
                  </div>
                  <p className="text-[11px] text-[#94A3B8] tabular-nums">
                    {gudangStats.consumableHabisCount} habis · {gudangStats.consumableBelowMinCount} di bawah min stok
                  </p>
                </div>

                {/* Total Kritis & Di Bawah Min (Semua Kategori) */}
                <div className="bg-[#0E1117] rounded-2xl border border-red-500/25 p-4 shadow-[var(--shadow-luxury-card)] space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-[#A1A1AA]">Total Item Perlu Order</span>
                    <span className="w-8 h-8 rounded-lg mieruka-pill-kritis flex items-center justify-center">
                      <FlaticonIcon name="shield-exclamation" variant="sr" size="sm" />
                    </span>
                  </div>
                  <p className="text-2xl font-semibold text-[#FCA5A5] tabular-nums">
                    {gudangStats.alertItems.length}
                  </p>
                  <p className="text-[11px] text-[#94A3B8] tabular-nums">
                    {gudangStats.habisCount} stok habis · {gudangStats.belowMinCount} di bawah min
                  </p>
                </div>
              </div>
            )}

            {/* 1B. FREKUENSI & VOLUME PEMBELIAN PART */}
            <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 shadow-[var(--shadow-luxury-card)] space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-xs font-semibold text-[#E8C670]">
                    Frekuensi &amp; Volume Pembelian Part
                  </h2>
                  <p className="text-[11px] text-[#94A3B8]">
                    Intensitas order PO/PR, total kuantitas dibeli, dan daftar part dengan frekuensi beli tertinggi.
                  </p>
                </div>
                <div className="inline-flex items-center rounded-xl bg-[#0B0D12] border border-white/[0.08] p-0.5">
                  {(
                    [
                      { id: '30d', label: '30 Hari' },
                      { id: '3m', label: '3 Bulan' },
                      { id: '6m', label: '6 Bulan' },
                      { id: '1y', label: '1 Tahun' },
                      { id: 'all', label: 'Semua' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setFreqPeriod(opt.id)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer transition-colors ${
                        freqPeriod === opt.id
                          ? 'bg-[#D4AF37] text-[#0B0D12]'
                          : 'text-[#94A3B8] hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* 4 Metrik Frekuensi & Volume */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
                <div className="rounded-xl bg-[#0B0D12] border border-white/[0.07] p-3">
                  <p className="text-[11px] text-[#94A3B8]">Frekuensi PO &amp; PR</p>
                  <p className="text-base font-semibold text-[#F8FAFC] mt-1 tabular-nums">
                    {purchaseFreqStats.poCount.toLocaleString('id-ID')} PO ·{' '}
                    {purchaseFreqStats.prCount.toLocaleString('id-ID')} PR
                  </p>
                  <p className="text-[10px] text-[#71717A] mt-0.5 tabular-nums">
                    {purchaseFreqStats.lineCount.toLocaleString('id-ID')} baris transaksi PO
                  </p>
                </div>

                <div className="rounded-xl bg-[#0B0D12] border border-white/[0.07] p-3">
                  <p className="text-[11px] text-[#94A3B8]">Total Kuantitas Dibeli</p>
                  <p className="text-base font-semibold text-emerald-300 mt-1 tabular-nums">
                    {formatQty(purchaseFreqStats.totalQty)} unit
                  </p>
                  <p className="text-[10px] text-[#71717A] mt-0.5 tabular-nums">
                    {purchaseFreqStats.uniquePartCount.toLocaleString('id-ID')} part unik dibeli
                  </p>
                </div>

                <div className="rounded-xl bg-[#0B0D12] border border-white/[0.07] p-3">
                  <p className="text-[11px] text-[#94A3B8]">Rata-rata Frekuensi Beli</p>
                  <p className="text-base font-semibold text-[#F3DC99] mt-1 tabular-nums">
                    {purchaseFreqStats.avgFreqPerPart.toFixed(1).replace('.', ',')}× / part
                  </p>
                  <p className="text-[10px] text-[#71717A] mt-0.5 tabular-nums">
                    {purchaseFreqStats.repeatPartCount} part dibeli berulang (≥2×)
                  </p>
                </div>

                <div className="rounded-xl bg-[#0B0D12] border border-white/[0.07] p-3">
                  <p className="text-[11px] text-[#94A3B8]">Total Nilai Pembelian</p>
                  <p
                    className="text-base font-semibold text-[#F8FAFC] mt-1 tabular-nums"
                    title={formatRupiah(purchaseFreqStats.totalValue)}
                  >
                    {formatCompactRupiah(purchaseFreqStats.totalValue)}
                  </p>
                  <p className="text-[10px] text-[#71717A] mt-0.5 tabular-nums">
                    {freqPeriod === 'all'
                      ? 'Seluruh periode tercatat'
                      : `Hingga ${formatDateIdStandard(latestPurchaseDate)}`}
                  </p>
                </div>
              </div>

              {/* Top Part Paling Sering Dibeli + Top Pemakaian Keluar */}
              <div className="grid grid-cols-1 @4xl:grid-cols-12 gap-4">
                <div className="@4xl:col-span-7 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold text-[#F8FAFC]">
                      Top 10 Part Paling Sering Dibeli
                    </h3>
                    <span className="text-[11px] text-[#71717A]">
                      Urut berdasarkan frekuensi PO &amp; volume beli
                    </span>
                  </div>
                  {loadingPos || loadingPrs ? (
                    <SkeletonCard />
                  ) : purchaseFreqStats.topFrequentParts.length === 0 ? (
                    <p className="text-xs text-[#71717A] py-8 text-center rounded-xl bg-[#0B0D12] border border-white/[0.06]">
                      Belum ada data pembelian part pada periode terpilih.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {purchaseFreqStats.topFrequentParts.map((item, idx) => {
                        const maxFreq = purchaseFreqStats.topFrequentParts[0]?.poFreq || 1;
                        const pct = Math.max(10, Math.round((item.poFreq / maxFreq) * 100));
                        const catMeta = EXPENSE_CATEGORY_META[item.category];
                        return (
                          <div
                            key={item.key}
                            className="rounded-xl bg-[#0B0D12] border border-white/[0.06] p-2.5 space-y-1.5"
                          >
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <div className="min-w-0 flex items-center gap-2">
                                <span className="font-mono text-[11px] text-[#71717A] w-5 shrink-0 tabular-nums">
                                  {idx + 1}.
                                </span>
                                <span className="font-medium text-[#F8FAFC] truncate">{item.name}</span>
                                <span
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold shrink-0"
                                  style={{
                                    backgroundColor: catMeta.badgeBg,
                                    color: '#F8FAFC',
                                  }}
                                >
                                  <span
                                    className="w-1.5 h-1.5 rounded-full"
                                    style={{ backgroundColor: catMeta.color }}
                                  />
                                  {catMeta.label}
                                </span>
                              </div>
                              <span className="font-mono font-semibold text-emerald-300 shrink-0 tabular-nums">
                                {item.poFreq}× PO{item.prFreq > 0 ? ` · ${item.prFreq} PR` : ''}
                              </span>
                            </div>

                            <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                              <div
                                className="h-full rounded-full"
                                style={{ width: `${pct}%`, backgroundColor: catMeta.color }}
                              />
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-[#94A3B8] tabular-nums">
                              <span>
                                {item.partCode} · Total Beli:{' '}
                                <strong className="text-[#F8FAFC]">
                                  {formatQty(item.totalQty)} {item.unit}
                                </strong>{' '}
                                ·{' '}
                                <span title={formatRupiah(item.totalValue)}>
                                  {formatCompactRupiah(item.totalValue)}
                                </span>
                              </span>
                              <span className="text-[#71717A]">
                                Terakhir: {formatDateIdStandard(item.lastDate)}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="@4xl:col-span-5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold text-[#F8FAFC]">Top 10 Pemakaian Gudang</h3>
                    <span className="text-[11px] text-[#71717A]">Berdasarkan mutasi keluar</span>
                  </div>
                  {loadingTx ? (
                    <SkeletonCard />
                  ) : topUsage.length === 0 ? (
                    <p className="text-xs text-[#71717A] py-8 text-center rounded-xl bg-[#0B0D12] border border-white/[0.06]">
                      Belum ada transaksi pengeluaran barang tercatat.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {topUsage.map((item, idx) => {
                        const maxQty = topUsage[0]?.totalKeluar || 1;
                        const pct = Math.max(8, Math.round((item.totalKeluar / maxQty) * 100));
                        return (
                          <div
                            key={item.partCode}
                            className="rounded-xl bg-[#0B0D12] border border-white/[0.06] p-2.5 space-y-1"
                          >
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
                              {item.partCode} · {item.txCount} transaksi · Est.{' '}
                              {formatCompactRupiah(item.estValue)}
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* 1C. MONITORING CONSUMABLE KRITIS & PERLU ORDER */}
            <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 shadow-[var(--shadow-luxury-card)] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <h2 className="text-xs font-semibold text-[#F8FAFC]">
                      Monitoring Consumable Kritis &amp; Perlu Order
                    </h2>
                    <StatusBadge
                      tone={gudangStats.consumableAlertCount > 0 ? 'kritis' : 'normal'}
                      label={`${gudangStats.consumableAlertCount} Consumable Perlu Order`}
                    />
                  </div>
                  <p className="text-[11px] text-[#94A3B8]">
                    Daftar prioritas item Consumable dan sparepart terkait yang berada di bawah batas minimum (Reorder Point) atau habis.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="inline-flex items-center rounded-xl bg-[#0B0D12] border border-white/[0.08] p-0.5">
                    <button
                      type="button"
                      onClick={() => setCriticalFilter('all_priority')}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer transition-colors ${
                        criticalFilter === 'all_priority'
                          ? 'bg-[#D4AF37] text-[#0B0D12]'
                          : 'text-[#94A3B8] hover:text-white'
                      }`}
                    >
                      Semua Prioritas ({gudangStats.alertItems.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setCriticalFilter('consumable')}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer transition-colors ${
                        criticalFilter === 'consumable'
                          ? 'bg-yellow-500 text-[#0B0D12]'
                          : 'text-[#94A3B8] hover:text-white'
                      }`}
                    >
                      Consumable ({gudangStats.consumableAlertCount})
                    </button>
                    <button
                      type="button"
                      onClick={() => setCriticalFilter('other')}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer transition-colors ${
                        criticalFilter === 'other'
                          ? 'bg-[#141821] text-[#F3DC99] border border-[#D4AF37]/30'
                          : 'text-[#94A3B8] hover:text-white'
                      }`}
                    >
                      Sparepart Lain ({gudangStats.otherAlerts.length})
                    </button>
                  </div>

                  <div className="relative">
                    <FlaticonIcon
                      name="search"
                      size="sm"
                      className="text-[#71717A] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    />
                    <input
                      type="text"
                      value={criticalSearch}
                      onChange={(e) => setCriticalSearch(e.target.value)}
                      placeholder="Cari item kritis / rak"
                      className="luxury-input rounded-xl pl-8 pr-3 py-1.5 text-xs w-48"
                    />
                  </div>
                </div>
              </div>

              <VirtualTable
                data={filteredAlertItems}
                columns={alertColumns}
                getRowKey={(r) => r.id}
                isLoading={loadingParts}
                maxHeightClass="max-h-[440px]"
                emptyTitle="Seluruh stok dalam kondisi aman"
                emptyDescription={
                  criticalFilter === 'consumable'
                    ? 'Tidak ada item kategori Consumable yang habis atau di bawah batas minimum.'
                    : 'Tidak ada item terlacak yang habis atau di bawah stok minimum.'
                }
                emptyIcon="check-circle"
              />
            </div>
          </div>
        )}

        {/* SECTION 2: TAB "TREN & ANALITIK" (EXPENSE DASHBOARD) */}
        {section === 'tren_analitik' && (
          <GudangkuExpenseDashboard
            purchaseOrders={purchaseOrders}
            purchaseRequests={purchaseRequests}
            receivingOrders={receivingOrders}
            spareparts={spareparts}
            isLoading={loadingPos || loadingPrs || loadingRos}
          />
        )}

        {/* SECTION 3: TAB "RATING VENDOR" (OTOMATIS PER UNIT/QTY) */}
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
            ? `${selectedVendor.vendor_code} · Skor Kemahalan ${Number(selectedVendor.rating_kemahalan).toFixed(2)}/5.00 · Deviasi ${selectedVendor.avg_deviasi_persen}%`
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
                          {item.part_code} · {item.jumlah_po} PO · {formatQty(item.total_qty)} {item.satuan} ·{' '}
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
