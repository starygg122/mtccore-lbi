import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  Check,
  Download,
  FileText,
  Layers,
  Printer,
  QrCode,
  Table,
  X,
} from 'lucide-react';
import type { MasterAssetFull } from '../../hooks/useMasterDatabaseQueries';
import {
  MONTH_NAMES_ID,
  buildMonthlyPmMatrix,
  filterAssetsByCategoryTab,
  formatShortDateId,
  sortAssetsForPm,
  type ComputedPmDataset,
  type PmCategoryTabDef,
  type PmDisplayMode,
} from '../../utils/pmScheduleEngine';
import {
  exportMultiAreaPmScheduleExcel,
  exportPmScheduleCsv,
  type ExcelSheetMode,
  type PmExportCategorySection,
  type PrintOrientation,
  type PrintPaperSize,
} from '../../utils/pmScheduleOfficialExport';
import { downloadAssetQrStickersA4Pdf } from '../../utils/pmAssetQrPdfExport';

export type ScheduleExportActionType = 'print' | 'qr' | 'csv' | 'excel';
export type QrOutputMode = 'preview_print' | 'download_pdf';

export interface SchedulePrintRequestPayload {
  sections: PmExportCategorySection[];
  combinedLabel: string;
  paperSize: PrintPaperSize;
  orientation: PrintOrientation;
  separatePagesByCategory: boolean;
}

export interface ScheduleQrPreviewRequestPayload {
  assets: MasterAssetFull[];
  areaSummaryLabel: string;
}

interface ScheduleExportModalProps {
  open: boolean;
  onClose: () => void;
  assets: MasterAssetFull[];
  categoryTabs: PmCategoryTabDef[];
  activeTabId: string;
  dataset: ComputedPmDataset;
  selectedYear: number;
  selectedMonth: number;
  refDateIso: string;
  displayMode: PmDisplayMode;
  canManage: boolean;
  onLaunchPrint: (payload: SchedulePrintRequestPayload) => void;
  onLaunchQrPreview: (payload: ScheduleQrPreviewRequestPayload) => void;
  onOpenQrMonitoringForm?: () => void;
}

const ACTION_CARDS: Array<{
  id: ScheduleExportActionType;
  title: string;
  subtitle: string;
  ctaLabel: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    id: 'print',
    title: 'Cetak',
    subtitle: 'Cetak Master Schedule PM berformat resmi A4 / A3',
    ctaLabel: 'Cetak Sekarang',
    icon: Printer,
  },
  {
    id: 'qr',
    title: 'QR',
    subtitle: 'Cetak atau unduh stiker QR A4 mesin / aset',
    ctaLabel: 'Unduh QR',
    icon: QrCode,
  },
  {
    id: 'csv',
    title: 'CSV',
    subtitle: 'Unduh data jadwal bulanan ke format .csv',
    ctaLabel: 'Download CSV',
    icon: FileText,
  },
  {
    id: 'excel',
    title: 'Excel',
    subtitle: 'Unduh data jadwal resmi ke format .xlsx',
    ctaLabel: 'Download Excel',
    icon: Table,
  },
];

export const ScheduleExportModal: React.FC<ScheduleExportModalProps> = ({
  open,
  onClose,
  assets,
  categoryTabs,
  activeTabId,
  dataset,
  selectedYear,
  selectedMonth,
  refDateIso,
  displayMode,
  canManage,
  onLaunchPrint,
  onLaunchQrPreview,
  onOpenQrMonitoringForm,
}) => {
  const [selectedAction, setSelectedAction] = useState<ScheduleExportActionType | null>(null);
  const [selectedAreaIds, setSelectedAreaIds] = useState<string[]>([activeTabId]);
  const [paperSize, setPaperSize] = useState<PrintPaperSize>('A4');
  const [orientation, setOrientation] = useState<PrintOrientation>('landscape');
  const [separatePagesByCategory, setSeparatePagesByCategory] = useState<boolean>(true);
  const [excelSheetMode, setExcelSheetMode] = useState<ExcelSheetMode>('separate');
  const [qrOutputMode, setQrOutputMode] = useState<QrOutputMode>('preview_print');
  const [busy, setBusy] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Reset state saat modal dibuka ulang agar selalu mulai dari Langkah 1 dengan default tab aktif
  const modalSessionKey = `${open ? '1' : '0'}|${activeTabId}`;
  const [trackedSessionKey, setTrackedSessionKey] = useState<string>(modalSessionKey);
  if (modalSessionKey !== trackedSessionKey) {
    setTrackedSessionKey(modalSessionKey);
    if (open) {
      setSelectedAction(null);
      setSelectedAreaIds(activeTabId ? [activeTabId] : categoryTabs[0] ? [categoryTabs[0].id] : []);
      setErrorMsg(null);
      setBusy(false);
    }
  }

  // Tutup dengan tombol Esc
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, busy, onClose]);

  // Total aset aktif unik di seluruh area (untuk badge Semua Area)
  const totalUniqueActiveAssets = useMemo(
    () => assets.filter((a) => a.status !== 'Disposed').length,
    [assets]
  );

  const isAllAreasSelected = useMemo(
    () => categoryTabs.length > 0 && categoryTabs.every((t) => selectedAreaIds.includes(t.id)),
    [categoryTabs, selectedAreaIds]
  );

  // Tab kategori terpilih sesuai urutan standar (Mesin LBI 1, Mesin LBI 2, Ruang Kompresor, Fac & Util LBI 1, Fac & Util LBI 2, ...)
  const orderedSelectedTabs = useMemo(
    () => categoryTabs.filter((t) => selectedAreaIds.includes(t.id)),
    [categoryTabs, selectedAreaIds]
  );

  const isMultiArea = orderedSelectedTabs.length > 1 || isAllAreasSelected;

  // Gabungan aset unik dari seluruh kategori yang dicentang (terurut rapi per kategori & sort_order)
  const combinedSelectedAssets = useMemo(() => {
    const seen = new Set<string>();
    const list: MasterAssetFull[] = [];
    for (const tab of orderedSelectedTabs) {
      const sorted = sortAssetsForPm(filterAssetsByCategoryTab(assets, tab.id));
      for (const a of sorted) {
        if (!seen.has(a.id)) {
          seen.add(a.id);
          list.push(a);
        }
      }
    }
    return list;
  }, [assets, orderedSelectedTabs]);

  const areaSummaryLabel = useMemo(() => {
    if (isAllAreasSelected) return 'Semua Area';
    if (orderedSelectedTabs.length === 0) return 'Belum dipilih';
    if (orderedSelectedTabs.length === 1) return orderedSelectedTabs[0].label;
    return orderedSelectedTabs.map((t) => t.label).join(' + ');
  }, [isAllAreasSelected, orderedSelectedTabs]);

  if (!open) return null;

  const activeActionMeta = selectedAction
    ? ACTION_CARDS.find((c) => c.id === selectedAction) || null
    : null;

  const handleToggleAllAreas = () => {
    setErrorMsg(null);
    if (isAllAreasSelected) {
      setSelectedAreaIds([]);
    } else {
      setSelectedAreaIds(categoryTabs.map((t) => t.id));
    }
  };

  const handleToggleArea = (tabId: string) => {
    setErrorMsg(null);
    setSelectedAreaIds((prev) =>
      prev.includes(tabId) ? prev.filter((id) => id !== tabId) : [...prev, tabId]
    );
  };

  const buildCombinedMatrix = () =>
    buildMonthlyPmMatrix({
      dataset,
      categoryAssets: combinedSelectedAssets,
      year: selectedYear,
      month: selectedMonth,
      displayMode,
      customOrderIds: combinedSelectedAssets.map((a) => a.id),
    });

  const buildCategorySections = (): PmExportCategorySection[] =>
    orderedSelectedTabs.map((tab) => {
      const tabAssets = filterAssetsByCategoryTab(assets, tab.id);
      return {
        categoryId: tab.id,
        categoryLabel: tab.label,
        matrix: buildMonthlyPmMatrix({
          dataset,
          categoryAssets: tabAssets,
          year: selectedYear,
          month: selectedMonth,
          displayMode,
        }),
      };
    });

  const handleExecute = async () => {
    if (!selectedAction || busy) return;
    if (orderedSelectedTabs.length === 0) {
      setErrorMsg('Pilih minimal satu area / kategori terlebih dahulu.');
      return;
    }
    setErrorMsg(null);

    if (selectedAction === 'print') {
      const shouldSeparate = isMultiArea && separatePagesByCategory;
      const sections: PmExportCategorySection[] = shouldSeparate
        ? buildCategorySections()
        : [
            {
              categoryId: isAllAreasSelected ? 'all' : orderedSelectedTabs[0].id,
              categoryLabel: areaSummaryLabel,
              matrix: buildCombinedMatrix(),
            },
          ];

      onClose();
      onLaunchPrint({
        sections,
        combinedLabel: areaSummaryLabel,
        paperSize,
        orientation,
        separatePagesByCategory: shouldSeparate,
      });
      return;
    }

    if (selectedAction === 'qr') {
      if (combinedSelectedAssets.length === 0) {
        setErrorMsg('Tidak ada mesin/aset aktif pada area yang dipilih.');
        return;
      }

      if (qrOutputMode === 'download_pdf') {
        setBusy(true);
        try {
          await downloadAssetQrStickersA4Pdf(combinedSelectedAssets, areaSummaryLabel);
          onClose();
        } catch (err: unknown) {
          setErrorMsg(err instanceof Error ? err.message : 'Gagal membuat file PDF Stiker QR A4.');
        } finally {
          setBusy(false);
        }
        return;
      }

      onClose();
      onLaunchQrPreview({
        assets: combinedSelectedAssets,
        areaSummaryLabel,
      });
      return;
    }

    if (selectedAction === 'csv') {
      const matrix = buildCombinedMatrix();
      exportPmScheduleCsv({
        matrix,
        categoryLabel: areaSummaryLabel,
        displayMode,
        includeCategoryColumn: isMultiArea,
      });
      onClose();
      return;
    }

    if (selectedAction === 'excel') {
      setBusy(true);
      try {
        const effectiveSheetMode: ExcelSheetMode = isMultiArea ? excelSheetMode : 'combined';
        const combinedMatrix = buildCombinedMatrix();
        const sections =
          effectiveSheetMode === 'separate' && orderedSelectedTabs.length > 1
            ? buildCategorySections()
            : [
                {
                  categoryId: isAllAreasSelected ? 'all' : orderedSelectedTabs[0].id,
                  categoryLabel: areaSummaryLabel,
                  matrix: combinedMatrix,
                },
              ];

        await exportMultiAreaPmScheduleExcel({
          sections,
          combinedMatrix,
          combinedLabel: areaSummaryLabel,
          displayMode,
          sheetMode: effectiveSheetMode,
          paperSize: 'A4',
          orientation: 'landscape',
        });
        onClose();
      } catch (err: unknown) {
        setErrorMsg(err instanceof Error ? err.message : 'Gagal mengekspor Excel Jadwal PM.');
      } finally {
        setBusy(false);
      }
    }
  };

  const monthName = MONTH_NAMES_ID[selectedMonth - 1] || String(selectedMonth);
  const modeLabel = displayMode === 'rencana' ? 'Rencana (P saja)' : 'Lengkap (P / D / PD / !)';

  const modalNode = (
    <div
      className="fixed inset-0 z-[106] bg-black/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Unduh atau Cetak Jadwal Bulanan PM"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div className="bg-[#0E1117] border border-white/[0.1] rounded-2xl shadow-[var(--shadow-luxury-popover)] w-full max-w-xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header Modal */}
        <div className="px-4 sm:px-5 py-3.5 bg-[#141821] border-b border-white/[0.08] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            {selectedAction ? (
              <button
                type="button"
                onClick={() => {
                  setSelectedAction(null);
                  setErrorMsg(null);
                }}
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#0B0D12] border border-white/[0.1] text-xs font-medium text-[#E4E4E7] hover:border-[#D4AF37]/45 hover:text-[#F3DC99] disabled:opacity-50 cursor-pointer transition-colors shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Kembali</span>
              </button>
            ) : (
              <div className="w-8 h-8 rounded-xl bg-[#D4AF37]/15 border border-[#D4AF37]/40 text-[#F3DC99] flex items-center justify-center shrink-0">
                <Download className="w-4 h-4" />
              </div>
            )}

            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-[#F8FAFC] truncate">
                {activeActionMeta ? `Pengaturan ${activeActionMeta.title}` : 'Unduh / Cetak Jadwal PM'}
              </h3>
              <p className="text-[11px] text-[#A1A1AA] truncate">
                {activeActionMeta
                  ? activeActionMeta.subtitle
                  : 'Pilih format keluaran untuk Jadwal Bulanan Preventive Maintenance'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label="Tutup modal"
            className="w-8 h-8 rounded-lg bg-[#0B0D12] border border-white/[0.08] text-[#A1A1AA] hover:text-[#F8FAFC] hover:border-white/[0.18] flex items-center justify-center cursor-pointer transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 overflow-y-auto space-y-4 lenis-scroller">
          {!selectedAction ? (
            /* ================================================================
             * LANGKAH 1: PILIH AKSI (4 SUB-MENU BER-IKON)
             * ================================================================ */
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {ACTION_CARDS.map((card) => {
                  const IconComp = card.icon;
                  return (
                    <button
                      key={card.id}
                      type="button"
                      onClick={() => {
                        setSelectedAction(card.id);
                        setErrorMsg(null);
                      }}
                      className="group text-left p-4 rounded-xl bg-[#141821] border border-white/[0.08] hover:border-[#D4AF37]/50 hover:bg-[#181D29] active:scale-[0.985] transition-all cursor-pointer flex items-start gap-3.5"
                    >
                      <div className="w-10 h-10 rounded-xl bg-[#0B0D12] border border-white/[0.08] group-hover:border-[#D4AF37]/45 group-hover:bg-[#D4AF37]/12 text-[#E8C670] flex items-center justify-center shrink-0 transition-colors">
                        <IconComp className="w-5 h-5" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-semibold text-[#F8FAFC] group-hover:text-[#F3DC99] transition-colors">
                          {card.title}
                        </div>
                        <p className="text-[11px] text-[#A1A1AA] mt-0.5 leading-relaxed">
                          {card.subtitle}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Ringkasan Filter Aktif */}
              <div className="rounded-xl bg-[#0B0D12] border border-white/[0.07] px-3.5 py-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#A1A1AA]">
                <span>
                  Periode: <strong className="text-[#F3DC99]">{monthName} {selectedYear}</strong>
                </span>
                <span className="text-white/20">•</span>
                <span>
                  Acuan: <strong className="text-[#E4E4E7]">{formatShortDateId(refDateIso)}</strong>
                </span>
                <span className="text-white/20">•</span>
                <span>
                  Mode: <strong className="text-[#E4E4E7]">{modeLabel}</strong>
                </span>
              </div>
            </div>
          ) : (
            /* ================================================================
             * LANGKAH 2: PENGATURAN AKSI
             * ================================================================ */
            <div className="space-y-4">
              {errorMsg && (
                <div className="rounded-xl bg-rose-500/12 border border-rose-500/35 px-3.5 py-2 text-xs text-rose-200">
                  {errorMsg}
                </div>
              )}

              {/* Strip Filter Aktif (untuk Cetak, CSV, Excel) */}
              {selectedAction !== 'qr' && (
                <div className="rounded-xl bg-[#0B0D12] border border-white/[0.07] px-3.5 py-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#A1A1AA]">
                  <span>
                    Filter Aktif: <strong className="text-[#F3DC99]">{monthName} {selectedYear}</strong>
                  </span>
                  <span className="text-white/20">•</span>
                  <span>
                    Tgl Acuan: <strong className="text-[#E4E4E7]">{formatShortDateId(refDateIso)}</strong>
                  </span>
                  <span className="text-white/20">•</span>
                  <span>
                    Mode: <strong className="text-[#E4E4E7]">{modeLabel}</strong>
                  </span>
                </div>
              )}

              {/* 1. Cakupan Area / Kategori (Wajib di keempat aksi) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-[#F8FAFC]">
                    Cakupan Area / Kategori
                  </label>
                  <span className="text-[11px] text-[#E8C670] tabular-nums font-medium">
                    {combinedSelectedAssets.length} aset terpilih
                  </span>
                </div>

                <div className="rounded-xl bg-[#141821] border border-white/[0.08] p-2.5 space-y-2">
                  {/* Opsi 1: Semua Area */}
                  <button
                    type="button"
                    onClick={handleToggleAllAreas}
                    className={`w-full px-3 py-2 rounded-lg border text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                      isAllAreasSelected
                        ? 'bg-[#D4AF37]/15 border-[#D4AF37]/50 text-[#F3DC99]'
                        : 'bg-[#0B0D12] border-white/[0.08] text-[#E4E4E7] hover:border-white/[0.18]'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 text-xs font-semibold">
                      <span
                        className={`w-4 h-4 rounded flex items-center justify-center border transition-colors ${
                          isAllAreasSelected
                            ? 'bg-[#D4AF37] border-[#D4AF37] text-[#0B0D12]'
                            : 'bg-[#141821] border-white/[0.2] text-transparent'
                        }`}
                      >
                        <Check className="w-3 h-3 stroke-[3]" />
                      </span>
                      <span>Semua Area</span>
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-md text-[10.5px] font-semibold tabular-nums ${
                        isAllAreasSelected
                          ? 'bg-[#D4AF37]/25 text-[#F3DC99]'
                          : 'bg-[#141821] text-[#A1A1AA]'
                      }`}
                    >
                      {totalUniqueActiveAssets}
                    </span>
                  </button>

                  {/* Grid Opsi Kategori Riil */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {categoryTabs.map((tab) => {
                      const checked = selectedAreaIds.includes(tab.id);
                      const isCurrentPageTab = tab.id === activeTabId;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => handleToggleArea(tab.id)}
                          className={`px-3 py-2 rounded-lg border text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                            checked
                              ? 'bg-[#D4AF37]/12 border-[#D4AF37]/45 text-[#F8FAFC]'
                              : 'bg-[#0B0D12] border-white/[0.07] text-[#A1A1AA] hover:text-[#E4E4E7] hover:border-white/[0.16]'
                          }`}
                        >
                          <span className="flex items-center gap-2 min-w-0 text-xs">
                            <span
                              className={`w-4 h-4 rounded flex items-center justify-center border shrink-0 transition-colors ${
                                checked
                                  ? 'bg-[#D4AF37] border-[#D4AF37] text-[#0B0D12]'
                                  : 'bg-[#141821] border-white/[0.2] text-transparent'
                              }`}
                            >
                              <Check className="w-3 h-3 stroke-[3]" />
                            </span>
                            <span className="truncate font-medium">
                              {tab.label}
                              {isCurrentPageTab && (
                                <span className="ml-1.5 text-[10px] text-[#E8C670]/90 font-normal">
                                  (Aktif)
                                </span>
                              )}
                            </span>
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10.5px] font-semibold tabular-nums shrink-0 ${
                              checked
                                ? 'bg-[#D4AF37]/20 text-[#F3DC99]'
                                : 'bg-[#141821] text-[#71717A]'
                            }`}
                          >
                            {tab.count}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* 2. Pengaturan Spesifik: CETAK */}
              {selectedAction === 'print' && (
                <div className="space-y-3 rounded-xl bg-[#141821] border border-white/[0.08] p-3.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {/* Ukuran Kertas */}
                    <div className="space-y-1.5">
                      <label className="block text-[11px] font-semibold text-[#E4E4E7]">
                        Ukuran Kertas
                      </label>
                      <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#0B0D12] border border-white/[0.08]">
                        {(['A4', 'A3'] as const).map((sz) => (
                          <button
                            key={sz}
                            type="button"
                            onClick={() => setPaperSize(sz)}
                            className={`py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                              paperSize === sz
                                ? 'bg-[#D4AF37] text-[#0B0D12]'
                                : 'text-[#A1A1AA] hover:text-[#F8FAFC]'
                            }`}
                          >
                            {sz}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Orientasi */}
                    <div className="space-y-1.5">
                      <label className="block text-[11px] font-semibold text-[#E4E4E7]">
                        Orientasi
                      </label>
                      <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#0B0D12] border border-white/[0.08]">
                        {(
                          [
                            { id: 'landscape', label: 'Landscape' },
                            { id: 'portrait', label: 'Portrait' },
                          ] as const
                        ).map((ori) => (
                          <button
                            key={ori.id}
                            type="button"
                            onClick={() => setOrientation(ori.id)}
                            className={`py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                              orientation === ori.id
                                ? 'bg-[#D4AF37] text-[#0B0D12]'
                                : 'text-[#A1A1AA] hover:text-[#F8FAFC]'
                            }`}
                          >
                            {ori.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Toggle Pisahkan Halaman per Kategori (jika > 1 area / Semua Area) */}
                  {isMultiArea && (
                    <div className="pt-2.5 border-t border-white/[0.07]">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={separatePagesByCategory}
                        onClick={() => setSeparatePagesByCategory((v) => !v)}
                        className="w-full text-left flex items-center justify-between gap-3 cursor-pointer group"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-[#F8FAFC] group-hover:text-[#F3DC99] transition-colors">
                            Pisahkan halaman per kategori
                          </div>
                          <p className="text-[11px] text-[#A1A1AA]">
                            Setiap kategori area dicetak pada lembar halaman tersendiri dengan kop masing-masing.
                          </p>
                        </div>
                        <span
                          aria-hidden="true"
                          className={`relative inline-flex items-center w-11 h-6 rounded-full transition-colors shrink-0 ${
                            separatePagesByCategory
                              ? 'bg-[#D4AF37]'
                              : 'bg-[#0B0D12] border border-white/[0.16]'
                          }`}
                        >
                          <span
                            className={`w-5 h-5 rounded-full bg-white shadow transition-transform ${
                              separatePagesByCategory ? 'translate-x-5.5' : 'translate-x-0.5'
                            }`}
                          />
                        </span>
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* 2. Pengaturan Spesifik: QR */}
              {selectedAction === 'qr' && (
                <div className="space-y-3 rounded-xl bg-[#141821] border border-white/[0.08] p-3.5">
                  <div className="space-y-1.5">
                    <label className="block text-[11px] font-semibold text-[#E4E4E7]">
                      Mode Keluaran Stiker QR A4
                    </label>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setQrOutputMode('preview_print')}
                        className={`p-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                          qrOutputMode === 'preview_print'
                            ? 'bg-[#D4AF37]/14 border-[#D4AF37]/50 text-[#F3DC99]'
                            : 'bg-[#0B0D12] border-white/[0.08] text-[#A1A1AA] hover:text-[#F8FAFC]'
                        }`}
                      >
                        <div className="text-xs font-semibold">Pratinjau &amp; Cetak A4</div>
                        <p className="text-[10.5px] opacity-80 mt-0.5">
                          Tampilkan lembar A4 bersih (12 stiker/halaman) untuk cetak atau simpan PDF.
                        </p>
                      </button>

                      <button
                        type="button"
                        onClick={() => setQrOutputMode('download_pdf')}
                        className={`p-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                          qrOutputMode === 'download_pdf'
                            ? 'bg-[#D4AF37]/14 border-[#D4AF37]/50 text-[#F3DC99]'
                            : 'bg-[#0B0D12] border-white/[0.08] text-[#A1A1AA] hover:text-[#F8FAFC]'
                        }`}
                      >
                        <div className="text-xs font-semibold">Langsung Unduh PDF A4</div>
                        <p className="text-[10.5px] opacity-80 mt-0.5">
                          Unduh otomatis file .pdf stiker QR A4 tanpa hex ID &amp; footer URL.
                        </p>
                      </button>
                    </div>
                  </div>

                  {canManage && onOpenQrMonitoringForm && (
                    <div className="pt-2.5 border-t border-white/[0.07] flex items-center justify-between gap-2 text-[11px]">
                      <span className="text-[#A1A1AA]">
                        Butuh QR papan jadwal publik (read-only)?
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenQrMonitoringForm();
                        }}
                        className="text-[#E8C670] hover:text-[#F3DC99] font-semibold underline underline-offset-2 cursor-pointer shrink-0"
                      >
                        Buat QR Monitoring
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* 2. Pengaturan Spesifik: EXCEL */}
              {selectedAction === 'excel' && isMultiArea && (
                <div className="space-y-2 rounded-xl bg-[#141821] border border-white/[0.08] p-3.5">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#E4E4E7]">
                    <Layers className="w-3.5 h-3.5 text-[#E8C670]" />
                    <span>Pengaturan Sheet Excel (.xlsx)</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setExcelSheetMode('combined')}
                      className={`p-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                        excelSheetMode === 'combined'
                          ? 'bg-[#D4AF37]/14 border-[#D4AF37]/50 text-[#F3DC99]'
                          : 'bg-[#0B0D12] border-white/[0.08] text-[#A1A1AA] hover:text-[#F8FAFC]'
                      }`}
                    >
                      <div className="text-xs font-semibold">Gabung dalam 1 Sheet</div>
                      <p className="text-[10.5px] opacity-80 mt-0.5">
                        Seluruh kategori terpilih digabung dalam satu lembar Excel.
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => setExcelSheetMode('separate')}
                      className={`p-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                        excelSheetMode === 'separate'
                          ? 'bg-[#D4AF37]/14 border-[#D4AF37]/50 text-[#F3DC99]'
                          : 'bg-[#0B0D12] border-white/[0.08] text-[#A1A1AA] hover:text-[#F8FAFC]'
                      }`}
                    >
                      <div className="text-xs font-semibold">Pisahkan per Sheet</div>
                      <p className="text-[10.5px] opacity-80 mt-0.5">
                        Buat 1 tab sheet terpisah untuk setiap kategori area ({orderedSelectedTabs.length} tab).
                      </p>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer Modal */}
        <div className="px-4 sm:px-5 py-3 bg-[#141821] border-t border-white/[0.08] flex items-center justify-between gap-3 shrink-0">
          {selectedAction ? (
            <>
              <span className="text-[11px] text-[#71717A] truncate">
                {orderedSelectedTabs.length > 0
                  ? `${orderedSelectedTabs.length} kategori · ${combinedSelectedAssets.length} aset`
                  : 'Belum ada kategori dipilih'}
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={onClose}
                  disabled={busy}
                  className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-[#0B0D12] border border-white/[0.1] text-[#A1A1AA] hover:text-[#F8FAFC] disabled:opacity-50 cursor-pointer transition-colors"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={handleExecute}
                  disabled={busy || orderedSelectedTabs.length === 0}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-gradient-to-br from-[#F3DC99] via-[#D4AF37] to-[#A67C2E] text-[#0B0D12] shadow-sm hover:brightness-105 active:scale-[0.98] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer transition-all"
                >
                  {activeActionMeta && <activeActionMeta.icon className="w-3.5 h-3.5" />}
                  <span>{busy ? 'Memproses...' : activeActionMeta?.ctaLabel}</span>
                </button>
              </div>
            </>
          ) : (
            <div className="w-full flex items-center justify-between gap-2">
              <span className="text-[11px] text-[#71717A]">
                Tekan Esc atau klik di luar jendela untuk menutup
              </span>
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-[#0B0D12] border border-white/[0.1] text-[#A1A1AA] hover:text-[#F8FAFC] cursor-pointer transition-colors"
              >
                Tutup
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );

  if (typeof document === 'undefined') return modalNode;
  return createPortal(modalNode, document.body);
};
