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
  useMasterAreas,
  useMasterBuildings,
  useMasterRooms,
} from '../../hooks/useActivityFr43Queries';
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

  const { data: buildings = [] } = useMasterBuildings();
  const { data: allRooms = [] } = useMasterRooms();
  const { data: areas = [] } = useMasterAreas();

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

  // Tab kategori terpilih sesuai urutan standar 4 grup utama (Mesin LBI 1, Mesin LBI 2, Fac & Util LBI 1, Fac & Util LBI 2)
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
      const sorted = sortAssetsForPm(
        filterAssetsByCategoryTab(assets, tab.id, buildings, allRooms, areas)
      );
      for (const a of sorted) {
        if (!seen.has(a.id)) {
          seen.add(a.id);
          list.push(a);
        }
      }
    }
    return list;
  }, [assets, orderedSelectedTabs, buildings, allRooms, areas]);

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
      const tabAssets = filterAssetsByCategoryTab(assets, tab.id, buildings, allRooms, areas);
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
      className="fixed inset-0 z-[106] bg-slate-900/45 dark:bg-black/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Unduh atau Cetak Jadwal Bulanan PM"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div className="bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 rounded-2xl shadow-[var(--shadow-luxury-popover)] w-full max-w-xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header Modal */}
        <div className="px-4 sm:px-5 py-3.5 bg-slate-100 dark:bg-[#1e293b] border-b border-slate-200 dark:border-slate-700/60 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            {selectedAction ? (
              <button
                type="button"
                onClick={() => {
                  setSelectedAction(null);
                  setErrorMsg(null);
                }}
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 hover:text-amber-900 dark:hover:text-amber-200 disabled:opacity-50 cursor-pointer transition-colors shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Kembali</span>
              </button>
            ) : (
              <div className="w-8 h-8 rounded-xl bg-amber-50 dark:bg-[#f59e0b]/15 border border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300 flex items-center justify-center shrink-0">
                <Download className="w-4 h-4" />
              </div>
            )}

            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc] truncate">
                {activeActionMeta ? `Pengaturan ${activeActionMeta.title}` : 'Unduh / Cetak Jadwal PM'}
              </h3>
              <p className="text-[11px] text-[#475569] dark:text-slate-400 truncate">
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
            className="w-8 h-8 rounded-lg bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] hover:border-slate-300 dark:hover:border-slate-600 flex items-center justify-center cursor-pointer transition-colors shrink-0"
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
                      className="group text-left p-4 rounded-xl bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 hover:bg-slate-100 dark:hover:bg-[#1e293b] active:scale-[0.985] transition-colors cursor-pointer flex items-start gap-3.5"
                    >
                      <div className="w-10 h-10 rounded-xl bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 group-hover:border-[#D4AF37]/45 group-hover:bg-[#D4AF37]/12 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0 transition-colors">
                        <IconComp className="w-5 h-5" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc] group-hover:text-amber-700 dark:group-hover:text-[#F3DC99] transition-colors">
                          {card.title}
                        </div>
                        <p className="text-[11px] text-[#475569] dark:text-slate-400 mt-0.5 leading-relaxed">
                          {card.subtitle}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Ringkasan Filter Aktif */}
              <div className="rounded-xl bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 px-3.5 py-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#475569] dark:text-slate-400">
                <span>
                  Periode: <strong className="text-amber-800 dark:text-amber-300">{monthName} {selectedYear}</strong>
                </span>
                <span className="text-slate-300 dark:text-white/20">•</span>
                <span>
                  Acuan: <strong className="text-slate-700 dark:text-slate-200">{formatShortDateId(refDateIso)}</strong>
                </span>
                <span className="text-slate-300 dark:text-white/20">•</span>
                <span>
                  Mode: <strong className="text-slate-700 dark:text-slate-200">{modeLabel}</strong>
                </span>
              </div>
            </div>
          ) : (
            /* ================================================================
             * LANGKAH 2: PENGATURAN AKSI
             * ================================================================ */
            <div className="space-y-4">
              {errorMsg && (
                <div className="rounded-xl bg-rose-50 dark:bg-rose-500/15 border border-rose-500/35 px-3.5 py-2 text-xs text-rose-700 dark:text-rose-300">
                  {errorMsg}
                </div>
              )}

              {/* Strip Filter Aktif (untuk Cetak, CSV, Excel) */}
              {selectedAction !== 'qr' && (
                <div className="rounded-xl bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 px-3.5 py-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#475569] dark:text-slate-400">
                  <span>
                    Filter Aktif: <strong className="text-amber-800 dark:text-amber-300">{monthName} {selectedYear}</strong>
                  </span>
                  <span className="text-slate-300 dark:text-white/20">•</span>
                  <span>
                    Tgl Acuan: <strong className="text-slate-700 dark:text-slate-200">{formatShortDateId(refDateIso)}</strong>
                  </span>
                  <span className="text-slate-300 dark:text-white/20">•</span>
                  <span>
                    Mode: <strong className="text-slate-700 dark:text-slate-200">{modeLabel}</strong>
                  </span>
                </div>
              )}

              {/* 1. Cakupan Area / Kategori (Wajib di keempat aksi) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                    Cakupan Area / Kategori
                  </label>
                  <span className="text-[11px] text-amber-700 dark:text-amber-300 tabular-nums font-medium">
                    {combinedSelectedAssets.length} aset terpilih
                  </span>
                </div>

                <div className="rounded-xl bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 p-2.5 space-y-2">
                  {/* Opsi 1: Semua Area */}
                  <button
                    type="button"
                    onClick={handleToggleAllAreas}
                    className={`w-full px-3 py-2 rounded-lg border text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                      isAllAreasSelected
                        ? 'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300'
                        : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60 text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-slate-600'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 text-xs font-semibold">
                      <span
                        className={`w-4 h-4 rounded flex items-center justify-center border transition-colors ${
                          isAllAreasSelected
                            ? 'bg-[#f59e0b] border-amber-500 dark:border-[#f59e0b] text-[#0B0D12]'
                            : 'bg-slate-100 dark:bg-[#1e293b] border-slate-300 dark:border-white/[0.2] text-transparent'
                        }`}
                      >
                        <Check className="w-3 h-3 stroke-[3]" />
                      </span>
                      <span>Semua Area</span>
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-md text-[10.5px] font-semibold tabular-nums ${
                        isAllAreasSelected
                          ? 'bg-amber-50 dark:bg-[#f59e0b]/15 text-amber-800 dark:text-amber-300'
                          : 'bg-slate-100 dark:bg-[#1e293b] text-[#475569] dark:text-slate-400'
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
                              ? 'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-400/60 dark:border-[#f59e0b]/40 text-[#0f172a] dark:text-[#f8fafc]'
                              : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-slate-100 hover:border-slate-300 dark:hover:border-slate-600'
                          }`}
                        >
                          <span className="flex items-center gap-2 min-w-0 text-xs">
                            <span
                              className={`w-4 h-4 rounded flex items-center justify-center border shrink-0 transition-colors ${
                                checked
                                  ? 'bg-[#f59e0b] border-amber-500 dark:border-[#f59e0b] text-[#0B0D12]'
                                  : 'bg-slate-100 dark:bg-[#1e293b] border-slate-300 dark:border-white/[0.2] text-transparent'
                              }`}
                            >
                              <Check className="w-3 h-3 stroke-[3]" />
                            </span>
                            <span className="truncate font-medium">
                              {tab.label}
                              {isCurrentPageTab && (
                                <span className="ml-1.5 text-[10px] text-amber-700 dark:text-[#E8C670]/90 font-normal">
                                  (Aktif)
                                </span>
                              )}
                            </span>
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10.5px] font-semibold tabular-nums shrink-0 ${
                              checked
                                ? 'bg-amber-50 dark:bg-[#f59e0b]/15 text-amber-800 dark:text-amber-300'
                                : 'bg-slate-100 dark:bg-[#1e293b] text-slate-500 dark:text-slate-400'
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
                <div className="space-y-3 rounded-xl bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 p-3.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {/* Ukuran Kertas */}
                    <div className="space-y-1.5">
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                        Ukuran Kertas
                      </label>
                      <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60">
                        {(['A4', 'A3'] as const).map((sz) => (
                          <button
                            key={sz}
                            type="button"
                            onClick={() => setPaperSize(sz)}
                            className={`py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                              paperSize === sz
                                ? 'bg-[#f59e0b] text-[#0B0D12]'
                                : 'text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                            }`}
                          >
                            {sz}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Orientasi */}
                    <div className="space-y-1.5">
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                        Orientasi
                      </label>
                      <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60">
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
                                ? 'bg-[#f59e0b] text-[#0B0D12]'
                                : 'text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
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
                    <div className="pt-2.5 border-t border-slate-200 dark:border-slate-700/60">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={separatePagesByCategory}
                        onClick={() => setSeparatePagesByCategory((v) => !v)}
                        className="w-full text-left flex items-center justify-between gap-3 cursor-pointer group"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] group-hover:text-amber-700 dark:group-hover:text-[#F3DC99] transition-colors">
                            Pisahkan halaman per kategori
                          </div>
                          <p className="text-[11px] text-[#475569] dark:text-slate-400">
                            Setiap kategori area dicetak pada lembar halaman tersendiri dengan kop masing-masing.
                          </p>
                        </div>
                        <span
                          aria-hidden="true"
                          className={`relative inline-flex items-center w-11 h-6 rounded-full transition-colors shrink-0 ${
                            separatePagesByCategory
                              ? 'bg-[#f59e0b]'
                              : 'bg-slate-50 dark:bg-[#0b1220] border border-slate-300 dark:border-slate-600/80'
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
                <div className="space-y-3 rounded-xl bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 p-3.5">
                  <div className="space-y-1.5">
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                      Mode Keluaran Stiker QR A4
                    </label>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setQrOutputMode('preview_print')}
                        className={`p-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                          qrOutputMode === 'preview_print'
                            ? 'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300'
                            : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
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
                            ? 'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300'
                            : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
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
                    <div className="pt-2.5 border-t border-slate-200 dark:border-slate-700/60 flex items-center justify-between gap-2 text-[11px]">
                      <span className="text-[#475569] dark:text-slate-400">
                        Butuh QR papan jadwal publik (read-only)?
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenQrMonitoringForm();
                        }}
                        className="text-amber-700 dark:text-amber-300 hover:text-amber-900 dark:hover:text-amber-200 font-semibold underline underline-offset-2 cursor-pointer shrink-0"
                      >
                        Buat QR Monitoring
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* 2. Pengaturan Spesifik: EXCEL */}
              {selectedAction === 'excel' && isMultiArea && (
                <div className="space-y-2 rounded-xl bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 p-3.5">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                    <Layers className="w-3.5 h-3.5 text-amber-700 dark:text-amber-300" />
                    <span>Pengaturan Sheet Excel (.xlsx)</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setExcelSheetMode('combined')}
                      className={`p-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                        excelSheetMode === 'combined'
                          ? 'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300'
                          : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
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
                          ? 'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300'
                          : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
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
        <div className="px-4 sm:px-5 py-3 bg-slate-100 dark:bg-[#1e293b] border-t border-slate-200 dark:border-slate-700/60 flex items-center justify-between gap-3 shrink-0">
          {selectedAction ? (
            <>
              <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {orderedSelectedTabs.length > 0
                  ? `${orderedSelectedTabs.length} kategori · ${combinedSelectedAssets.length} aset`
                  : 'Belum ada kategori dipilih'}
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={onClose}
                  disabled={busy}
                  className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] disabled:opacity-50 cursor-pointer transition-colors"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={handleExecute}
                  disabled={busy || orderedSelectedTabs.length === 0}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-[#f59e0b] hover:bg-[#d97706] dark:hover:bg-[#fbbf24] text-[#0B0D12] shadow-sm hover:brightness-105 active:scale-[0.98] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer transition-colors"
                >
                  {activeActionMeta && <activeActionMeta.icon className="w-3.5 h-3.5" />}
                  <span>{busy ? 'Memproses...' : activeActionMeta?.ctaLabel}</span>
                </button>
              </div>
            </>
          ) : (
            <div className="w-full flex items-center justify-between gap-2">
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Tekan Esc atau klik di luar jendela untuk menutup
              </span>
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] cursor-pointer transition-colors"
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
