import React, { useEffect, useMemo, useState } from 'react';
import { useTabStore, type WorkspaceTab } from '../../stores/useTabStore';
import { useGranularRbac, useModulePermission } from '../../hooks/useGranularRbac';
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

export const GudangkuSummaryModule: React.FC<Props> = () => {
  const { openTab } = useTabStore();
  const { canViewModule } = useGranularRbac();
  const canOpenPurchasing = canViewModule('gdk_purchasing');

  const [section, setSection] = useState<SummarySection>('money_expense');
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
        title="Dashboard Ringkasan"
        subtitle="Money Expense & Gudangku"
        items={secItems}
        activeItemId={section}
        onSelect={(id) => setSection(id as SummarySection)}
        collapsed={secCollapsed}
        onToggleCollapse={() => setSecCollapsed((c) => !c)}
      />

      <div className="flex-1 min-w-0 w-full space-y-4 @container">
        {/* Header Modul + Navigasi Tab Atas */}
        <header className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 shadow-[var(--shadow-luxury-card)] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-base font-semibold text-[#F8FAFC]">
                  {section === 'money_expense'
                    ? 'Money Expense — Belanja MTC'
                    : section === 'gudangku'
                    ? 'Gudangku — Stok & Pemakaian Part MTC'
                    : 'Rating Harga Vendor Otomatis (Per Unit / Qty)'}
                </h1>
                {section === 'money_expense' && (
                  <span className="px-2 py-0.5 rounded-lg bg-[#D4AF37]/15 border border-[#D4AF37]/40 text-[11px] font-semibold text-[#F3DC99]">
                    Belanja MTC
                  </span>
                )}
              </div>
              <p className="text-xs text-[#A1A1AA]">
                {section === 'money_expense'
                  ? 'Analitik pengeluaran Belanja MTC dengan Stacked Bar kategori, filter real-time, dan ranking dinamis.'
                  : section === 'gudangku'
                  ? 'Ringkasan angka stok gudang, Top 5 Consumable kritis perlu order, kesehatan stok tipis, dan tren pemakaian part.'
                  : 'Rata-rata harga per unit tiap part dihitung dinamis dari seluruh PO aktif tanpa input manual.'}
              </p>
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
                  {tab.id === 'money_expense' && (
                    <span className="text-[10px] font-medium text-[#A1A1AA]">· Belanja MTC</span>
                  )}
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
      </DraggableModal>
    </div>
  );
};
