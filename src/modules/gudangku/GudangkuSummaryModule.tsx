import React, { useEffect, useMemo, useState } from 'react';
import { useTabStore, type WorkspaceTab } from '../../stores/useTabStore';
import { useGranularRbac, useModulePermission } from '../../hooks/useGranularRbac';
import { usePersistedTabSection } from '../../hooks/usePersistedTabSection';
import { useSpareparts } from '../../hooks/useCmmsQueries';
import {
  usePurchaseOrders,
  usePurchaseRequests,
  useReceivingOrders,
  useVendorPartPriceMatrix,
  useVendorPriceRatings,
  type VendorPartPriceRow,
  type VendorPriceRating,
} from '../../hooks/useGudangkuQueries';
import { GudangkuExpenseDashboard } from './GudangkuExpenseDashboard';
import { DashboardGudangkuStockView } from './DashboardGudangkuStockView';
import { SecondarySidebar, type SecBarItem } from '../../components/layout/SecondarySidebar';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { VirtualTable, type VirtualColumn } from '../../components/ui/VirtualTable';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { StatusBadge, type MierukaStatusTone } from '../../components/ui/StatusBadge';
import {
  exportRowsToExcel,
  formatQty,
  formatRupiah,
} from '../../lib/accurateParser';

interface Props {
  parentTab: WorkspaceTab;
}

type SummarySection = 'money_expense' | 'gudangku' | 'vendor_rating';

export const GudangkuSummaryModule: React.FC<Props> = ({ parentTab }) => {
  const openTab = useTabStore((s) => s.openTab);
  const { canViewModule } = useGranularRbac();
  const canOpenPurchasing = canViewModule('gdk_purchasing');

  const [section, setSection] = usePersistedTabSection<SummarySection>(
    parentTab.id,
    'money_expense',
    ['money_expense', 'gudangku', 'vendor_rating'] as const
  );
  const sumPerm = useModulePermission('gdk_summary', section);
  const [secCollapsed, setSecCollapsed] = useState(false);

  // Filter Rating Harga Vendor
  const [vendorViewMode, setVendorViewMode] = useState<'vendors' | 'parts'>('vendors');
  const [vendorSearch, setVendorSearch] = useState('');
  const [onlyMultiVendor, setOnlyMultiVendor] = useState(true);
  const [selectedVendor, setSelectedVendor] = useState<VendorPriceRating | null>(null);

  const { data: spareparts = [] } = useSpareparts();
  const { data: purchaseOrders = [], isLoading: loadingPos } = usePurchaseOrders(1000);
  const { data: purchaseRequests = [], isLoading: loadingPrs } = usePurchaseRequests(1000);
  const { data: receivingOrders = [], isLoading: loadingRos } = useReceivingOrders(1000);
  const { data: vendorRatings = [], isLoading: loadingRatings } = useVendorPriceRatings();
  const { data: vendorMatrix = [], isLoading: loadingMatrix } = useVendorPartPriceMatrix();

  const criticalStockCount = useMemo(
    () =>
      spareparts.filter((p) => {
        if ((p.status || 'Aktif') !== 'Aktif' || p.lacak_stok === false) return false;
        const stock = Number(p.current_stock || 0);
        const avail = stock - Number(p.stok_reservasi || 0);
        const min = Number(p.min_stock || 0);
        return stock <= 0 || (min > 0 && avail <= min);
      }).length,
    [spareparts]
  );

  // Rating Harga Vendor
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

  // Pemisahan arsitektur: Money Expense (sub-menu tunggal "Belanja MTC"), Gudangku (Stok & Part), Rating Vendor
  const secItems: SecBarItem[] = sumPerm.filterSecItems([
    {
      id: 'money_expense',
      label: 'Money Expense',
      description: 'Belanja MTC',
      icon: 'shopping-cart',
      metaText: `${purchaseOrders.length} PO`,
      badgeTooltip: `Dashboard Money Expense — Belanja MTC (${purchaseOrders.length} PO tercatat)`,
    },
    {
      id: 'gudangku',
      label: 'Gudangku',
      description: 'Stok & pemakaian part MTC',
      icon: 'boxes',
      badge: criticalStockCount > 0 ? criticalStockCount : undefined,
      badgeTone: criticalStockCount > 0 ? 'kritis' : 'normal',
      metaText: criticalStockCount === 0 ? `${spareparts.length} SKU` : undefined,
      badgeTooltip:
        criticalStockCount > 0
          ? `${criticalStockCount} item stok habis atau di bawah batas minimum`
          : `Total ${spareparts.length} SKU aktif di gudang`,
    },
    {
      id: 'vendor_rating',
      label: 'Rating Vendor',
      description: 'Analitik harga dinamis / unit',
      icon: 'chart-histogram',
      metaText: `${vendorRatings.length} vendor`,
      badgeTooltip: `Total ${vendorRatings.length} vendor dengan riwayat PO aktif`,
    },
  ]);

  useEffect(() => {
    if (secItems.length > 0 && !secItems.some((it) => it.id === section)) {
      setSection(secItems[0].id as SummarySection);
    }
  }, [secItems, section]);

  const handleOpenPurchaseRequestTab = () => {
    if (!canOpenPurchasing) return;
    openTab({
      id: 'tab-gdk-purchasing',
      moduleKey: 'gdk_purchasing',
      title: 'Pembelian (PR / PO / RO)',
    });
  };

  const vendorRatingColumns: VirtualColumn<VendorPriceRating>[] = [
    {
      key: 'vendor',
      header: 'Vendor / Penyedia',
      sortValue: (r) => r.nama_vendor || '',
      filterValue: (r) => `${r.nama_vendor} ${r.vendor_code}`,
      render: (r) => (
        <div>
          <p className="font-medium text-[#0f172a] dark:text-[#f8fafc]">{r.nama_vendor}</p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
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
      sortValue: (r) => Number(r.total_po_baris ?? 0),
      filterValue: (r) => String(r.total_po_baris ?? ''),
      render: (r) => <span className="text-slate-700 dark:text-slate-200 tabular-nums">{r.total_po_baris}</span>,
    },
    {
      key: 'nilai',
      header: 'Total Nilai PO',
      width: '140px',
      align: 'right',
      sortValue: (r) => Number(r.total_nilai_po ?? 0),
      filterValue: (r) => `${r.total_nilai_po} ${formatRupiah(r.total_nilai_po)}`,
      render: (r) => <span className="text-[#0f172a] dark:text-[#f8fafc] tabular-nums">{formatRupiah(r.total_nilai_po)}</span>,
    },
    {
      key: 'deviasi',
      header: 'Selisih vs Rata-rata',
      width: '160px',
      align: 'right',
      sortValue: (r) => Number(r.avg_deviasi_persen ?? 0),
      filterValue: (r) => `${Number(r.avg_deviasi_persen || 0).toFixed(1)}%`,
      render: (r) => {
        const pct = Number(r.avg_deviasi_persen || 0);
        const cls =
          pct >= 10
            ? 'text-red-700 dark:text-red-300'
            : pct > 2
            ? 'text-amber-800 dark:text-amber-300'
            : pct <= -5
            ? 'text-emerald-700 dark:text-emerald-300'
            : 'text-amber-800 dark:text-amber-300';
        return (
          <div className="text-right tabular-nums">
            <span className={`font-semibold ${cls}`}>
              {pct > 0 ? `+${pct.toFixed(1)}%` : `${pct.toFixed(1)}%`}
            </span>
            <p className="text-[10px] text-slate-500 dark:text-slate-400">{formatRupiah(r.avg_selisih_rupiah)}/unit</p>
          </div>
        );
      },
    },
    {
      key: 'rating',
      header: 'Skor Kemahalan',
      width: '140px',
      align: 'center',
      sortValue: (r) => Number(r.rating_kemahalan ?? 3),
      filterValue: (r) => Number(r.rating_kemahalan || 3).toFixed(2),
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
            : 'bg-[#f59e0b]';
        return (
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] tabular-nums">
              <span className="font-mono font-semibold text-[#0f172a] dark:text-[#f8fafc]">{score.toFixed(2)}</span>
              <span className="text-[10px] text-slate-500 dark:text-slate-400">/ 5.0</span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-slate-100/80 dark:bg-white/[0.05] overflow-hidden">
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
      sortValue: (r) => (r.avg_lead_days !== null ? Number(r.avg_lead_days) : 99999),
      filterValue: (r) => (r.avg_lead_days !== null ? `${r.avg_lead_days} hr` : '-'),
      render: (r) => (
        <span className="text-[#475569] dark:text-slate-400 tabular-nums">
          {r.avg_lead_days !== null ? `${r.avg_lead_days} hr` : '-'}
        </span>
      ),
    },
    {
      key: 'kategori',
      header: 'Kategori',
      width: '130px',
      align: 'center',
      sortValue: (r) => r.kategori_harga || '',
      filterValue: (r) => r.kategori_harga || '',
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
      sortValue: (r) => r.nama_barang || '',
      filterValue: (r) => `${r.nama_barang} ${r.part_code} ${r.jenis}`,
      render: (r) => (
        <div>
          <p className="font-medium text-[#0f172a] dark:text-[#f8fafc]">{r.nama_barang}</p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
            {r.part_code} · {r.jenis} · {r.vendor_count} vendor
          </p>
        </div>
      ),
    },
    {
      key: 'vendor',
      header: 'Vendor',
      width: '170px',
      sortValue: (r) => r.nama_vendor || '',
      filterValue: (r) => `${r.nama_vendor} ${r.satuan}`,
      render: (r) => (
        <div>
          <p className="text-slate-700 dark:text-slate-200 font-medium truncate">{r.nama_vendor}</p>
          <p className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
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
      sortValue: (r) => Number(r.avg_unit_price_vendor ?? 0),
      filterValue: (r) => `${r.avg_unit_price_vendor} ${formatRupiah(r.avg_unit_price_vendor)}`,
      render: (r) => (
        <span className="font-semibold text-[#0f172a] dark:text-[#f8fafc] tabular-nums">
          {formatRupiah(r.avg_unit_price_vendor)}
        </span>
      ),
    },
    {
      key: 'avg_part',
      header: 'Rata-rata Semua Vendor',
      width: '150px',
      align: 'right',
      sortValue: (r) => Number(r.part_avg_unit_price ?? 0),
      filterValue: (r) => `${r.part_avg_unit_price} ${formatRupiah(r.part_avg_unit_price)}`,
      render: (r) => (
        <span className="text-[#475569] dark:text-slate-400 tabular-nums">{formatRupiah(r.part_avg_unit_price)}</span>
      ),
    },
    {
      key: 'dev',
      header: 'Selisih / Unit',
      width: '140px',
      align: 'right',
      sortValue: (r) => Number(r.deviasi_persen ?? 0),
      filterValue: (r) => `${Number(r.deviasi_persen || 0).toFixed(1)}%`,
      render: (r) => {
        const dev = Number(r.deviasi_persen || 0);
        const cls = dev > 5 ? 'text-red-700 dark:text-red-300' : dev < -5 ? 'text-emerald-700 dark:text-emerald-300' : 'text-amber-800 dark:text-amber-300';
        return (
          <div className="tabular-nums">
            <span className={`font-semibold ${cls}`}>
              {dev > 0 ? `+${dev.toFixed(1)}%` : `${dev.toFixed(1)}%`}
            </span>
            <p className="text-[10px] text-slate-500 dark:text-slate-400">{formatRupiah(r.selisih_harga_unit)}</p>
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
    <div className="w-full px-4 sm:px-5 py-4 pb-10 flex flex-col lg:flex-row gap-4 items-start">
      <SecondarySidebar
        title="Gudangku"
        items={secItems}
        activeItemId={section}
        onSelect={(id) => setSection(id as SummarySection)}
        collapsed={secCollapsed}
        onToggleCollapse={() => setSecCollapsed((c) => !c)}
      />

      <div className="flex-1 min-w-0 w-full space-y-4 @container">
        <header className="bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 px-4 py-3 shadow-[var(--shadow-luxury-card)] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-base sm:text-lg font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                {section === 'money_expense'
                  ? 'Money Expense — Belanja MTC'
                  : section === 'gudangku'
                    ? 'Gudangku — Stok & Pemakaian Part'
                    : 'Rating Harga Vendor'}
              </h1>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {section === 'gudangku' && canOpenPurchasing && (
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
            aria-label="Navigasi Money Expense dan Gudangku"
            className="flex flex-wrap items-center gap-1.5 pt-2.5 border-t border-slate-200 dark:border-slate-700/60"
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
                      ? 'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300'
                      : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] hover:border-slate-300 dark:hover:border-slate-600'
                  }`}
                >
                  {tab.icon && (
                    <FlaticonIcon
                      name={tab.icon}
                      variant={isActive ? 'sr' : 'rr'}
                      size="sm"
                      className={isActive ? 'text-amber-700 dark:text-amber-300' : 'text-slate-500 dark:text-slate-400'}
                    />
                  )}
                  <span>{tab.label}</span>
                  {tab.id === 'money_expense' && (
                    <span className="text-[10px] font-medium text-[#475569] dark:text-slate-400">· Belanja MTC</span>
                  )}
                  {tab.badge !== undefined && (
                    <span className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-red-50 dark:bg-red-500/15 text-red-700 dark:text-red-300 border border-red-500/35 tabular-nums">
                      {tab.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </header>

        {/* SECTION 1: MONEY EXPENSE > BELANJA MTC */}
        {section === 'money_expense' && (
          <GudangkuExpenseDashboard
            purchaseOrders={purchaseOrders}
            purchaseRequests={purchaseRequests}
            receivingOrders={receivingOrders}
            spareparts={spareparts}
            isLoading={loadingPos || loadingPrs || loadingRos}
          />
        )}

        {/* SECTION 2: GUDANGKU (STOK & PEMAKAIAN PART MTC) */}
        {section === 'gudangku' && (
          <DashboardGudangkuStockView sparepartsOverride={spareparts} />
        )}

        {/* SECTION 3: RATING VENDOR */}
        {section === 'vendor_rating' && (
          <div className="space-y-4">
            <div className="bg-white dark:bg-[#152033] rounded-2xl border border-amber-400/60 dark:border-[#f59e0b]/40 p-3.5 text-xs text-slate-700 dark:text-slate-200 flex items-start gap-3">
              <FlaticonIcon name="chart-histogram" variant="sr" size="md" className="text-amber-700 dark:text-amber-300 mt-0.5" />
              <div className="space-y-0.5">
                <p className="font-medium text-amber-800 dark:text-amber-300">
                  Kalkulasi Dinamis Per Unit / Qty Tanpa Input Manual
                </p>
                <p className="text-[#475569] dark:text-slate-400 leading-relaxed">
                  Sistem menghitung rata-rata harga per unit efektif (Total PO / Qty) setiap part di masing-masing vendor dari seluruh data PO aktif. Vendor dengan selisih positif terbesar terhadap rata-rata part memperoleh Skor Kemahalan tertinggi (maks 5.00). Klik baris vendor untuk melihat rincian harga per part.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1.5 bg-white dark:bg-[#152033] p-1 rounded-xl border border-slate-200 dark:border-slate-700/60">
                <button
                  type="button"
                  onClick={() => setVendorViewMode('vendors')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                    vendorViewMode === 'vendors'
                      ? 'bg-slate-100 dark:bg-[#1e293b] text-amber-800 dark:text-amber-300 border border-amber-400/60 dark:border-[#f59e0b]/40'
                      : 'text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                  }`}
                >
                  Peringkat Vendor ({filteredVendorRatings.length})
                </button>
                <button
                  type="button"
                  onClick={() => setVendorViewMode('parts')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                    vendorViewMode === 'parts'
                      ? 'bg-slate-100 dark:bg-[#1e293b] text-amber-800 dark:text-amber-300 border border-amber-400/60 dark:border-[#f59e0b]/40'
                      : 'text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                  }`}
                >
                  Matriks Per Part ({filteredPartMatrix.length})
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {vendorViewMode === 'parts' && (
                  <label className="flex items-center gap-2 text-xs text-[#475569] dark:text-slate-400 bg-white dark:bg-[#152033] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700/60 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={onlyMultiVendor}
                      onChange={(e) => setOnlyMultiVendor(e.target.checked)}
                      className="accent-amber-600 dark:accent-[#f59e0b]"
                    />
                    Hanya part ≥ 2 vendor
                  </label>
                )}
                <div className="relative">
                  <FlaticonIcon
                    name="search"
                    size="sm"
                    className="text-slate-500 dark:text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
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

      {/* Modal Detail Harga Per Part Milik Vendor Terpilih */}
      <DraggableModal
        open={Boolean(selectedVendor)}
        onClose={() => setSelectedVendor(null)}
        title={selectedVendor?.nama_vendor || 'Detail Vendor'}
        icon="chart-histogram"
        size="lg"
        footer={
          <TactileButton variant="secondary" onClick={() => setSelectedVendor(null)} className="px-4 py-2 text-xs">
            Tutup
          </TactileButton>
        }
      >
        {selectedVendor && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 p-3">
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Total Nilai PO</p>
                <p className="text-sm font-semibold text-amber-800 dark:text-amber-300 tabular-nums mt-0.5">
                  {formatRupiah(selectedVendor.total_nilai_po)}
                </p>
              </div>
              <div className="bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 p-3">
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Avg Deviasi</p>
                <p className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc] tabular-nums mt-0.5">
                  {selectedVendor.avg_deviasi_persen > 0
                    ? `+${selectedVendor.avg_deviasi_persen}%`
                    : `${selectedVendor.avg_deviasi_persen}%`}
                </p>
              </div>
              <div className="bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 p-3">
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Part Terbanding</p>
                <p className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc] tabular-nums mt-0.5">
                  {selectedVendor.jumlah_part_terbanding} / {selectedVendor.jumlah_part}
                </p>
              </div>
              <div className="bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 p-3">
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Avg Lead RO</p>
                <p className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc] tabular-nums mt-0.5">
                  {selectedVendor.avg_lead_days !== null ? `${selectedVendor.avg_lead_days} hari` : '-'}
                </p>
              </div>
            </div>

            <div className="space-y-2">
              <h4 className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">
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
                      className="bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-medium text-[#0f172a] dark:text-[#f8fafc]">{item.nama_barang}</p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                          {item.part_code} · {item.jumlah_po} PO · {formatQty(item.total_qty)} {item.satuan} ·{' '}
                          {item.vendor_count} vendor pembanding
                        </p>
                      </div>
                      <div className="text-right space-y-0.5 tabular-nums">
                        <p className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                          {formatRupiah(item.avg_unit_price_vendor)}/{item.satuan}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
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
      </DraggableModal>
    </div>
  );
};
