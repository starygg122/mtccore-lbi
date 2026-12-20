import React, { useMemo, useState } from 'react';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { SearchableSelect } from '../../components/ui/SearchableSelect';
import { useTechnicians } from '../../hooks/useCmmsQueries';
import { useStockRekap } from '../../hooks/useGudangkuQueries';
import { useGudangkuSettings, useSparepartCategories } from '../../hooks/useMasterDatabaseQueries';
import {
  FULL_MONTHS_ID,
  formatFullDateId,
  getMondaySundayRange,
  getMonthRange,
} from '../../lib/globalPrintExport';
import {
  STOCK_CONDITION_OPTIONS,
  buildStockRekapFileName,
  exportStockRekapExcel,
  exportStockRekapPdf,
  filterStockRekapRows,
  type RekapConditionFilter,
  type RekapOutputFormat,
  type RekapPeriodMode,
  type StockRekapExportOptions,
} from '../../utils/stockRekapExport';

export interface InitialStockExportFilters {
  periodMode: RekapPeriodMode;
  weeklyAnchorDate: string;
  monthNum: number;
  monthYear: number;
  customStartDate: string;
  customEndDate: string;
  selectedCategories: string[]; // [] = Semua Kategori
  conditionFilter: RekapConditionFilter;
  searchQuery?: string;
}

interface StockRekapExportModalProps {
  open: boolean;
  onClose: () => void;
  initialFilters: InitialStockExportFilters;
  availableCategories: string[];
  onOpenPrintPreview: (opts: StockRekapExportOptions) => void;
  onExportDone?: (message: string) => void;
}

export const StockRekapExportModal: React.FC<StockRekapExportModalProps> = ({
  open,
  onClose,
  initialFilters,
  availableCategories,
  onOpenPrintPreview,
  onExportDone,
}) => {
  const { data: masterCategories = [] } = useSparepartCategories();
  const { data: gdkSettings = [] } = useGudangkuSettings();
  const { data: technicians = [] } = useTechnicians();

  const settingDefaults = useMemo(() => {
    const getVal = (key: string, fallback: string) => {
      const found = gdkSettings.find((s) => s.key === key);
      if (!found || found.value === null || found.value === undefined) return fallback;
      return typeof found.value === 'string' ? found.value : String(found.value);
    };
    return {
      judul: getVal('GDK_JUDUL_REKAP', 'Rekapitulasi Persediaan Sparepart Maintenance'),
      docNo: getVal('GDK_DOC_NO', ''),
      revNo: getVal('GDK_REV_NO', ''),
      revDate: getVal('GDK_REV_TGL', ''),
    };
  }, [gdkSettings]);

  const [outputFormat, setOutputFormat] = useState<RekapOutputFormat>('pdf_print');
  const [periodMode, setPeriodMode] = useState<RekapPeriodMode>(initialFilters.periodMode);
  const [weeklyAnchorDate, setWeeklyAnchorDate] = useState(initialFilters.weeklyAnchorDate);
  const [monthNum, setMonthNum] = useState<number>(initialFilters.monthNum);
  const [monthYear, setMonthYear] = useState<number>(initialFilters.monthYear);
  const [customStartDate, setCustomStartDate] = useState(initialFilters.customStartDate);
  const [customEndDate, setCustomEndDate] = useState(initialFilters.customEndDate);
  const [selectedCategories, setSelectedCategories] = useState<string[]>(
    initialFilters.selectedCategories
  );
  const [conditionFilter, setConditionFilter] = useState<RekapConditionFilter>(
    initialFilters.conditionFilter
  );
  const [dibuatOleh, setDibuatOleh] = useState('');
  const [docNo, setDocNo] = useState(settingDefaults.docNo);
  const [revNo, setRevNo] = useState(settingDefaults.revNo);
  const [revDate, setRevDate] = useState(settingDefaults.revDate);
  const [showDocMeta, setShowDocMeta] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Sinkronkan filter saat modal dibuka ulang
  const syncKey = `${open ? '1' : '0'}|${initialFilters.periodMode}|${initialFilters.weeklyAnchorDate}|${initialFilters.monthNum}|${initialFilters.monthYear}|${initialFilters.customStartDate}|${initialFilters.customEndDate}|${initialFilters.selectedCategories.join(',')}|${initialFilters.conditionFilter}|${settingDefaults.docNo}|${settingDefaults.revNo}|${settingDefaults.revDate}`;
  const [prevSyncKey, setPrevSyncKey] = useState(syncKey);
  if (syncKey !== prevSyncKey) {
    setPrevSyncKey(syncKey);
    if (open) {
      setPeriodMode(initialFilters.periodMode);
      setWeeklyAnchorDate(initialFilters.weeklyAnchorDate);
      setMonthNum(initialFilters.monthNum);
      setMonthYear(initialFilters.monthYear);
      setCustomStartDate(initialFilters.customStartDate);
      setCustomEndDate(initialFilters.customEndDate);
      setSelectedCategories(initialFilters.selectedCategories);
      setConditionFilter(initialFilters.conditionFilter);
      setDocNo(settingDefaults.docNo);
      setRevNo(settingDefaults.revNo);
      setRevDate(settingDefaults.revDate);
      setExportError(null);
    }
  }

  const allCategoryNames = useMemo(() => {
    const map = new Map<string, string>();
    masterCategories.forEach((c) => {
      if (c.is_active !== false && c.kategori?.trim()) {
        map.set(c.kategori.trim().toLowerCase(), c.kategori.trim());
      }
    });
    availableCategories.forEach((name) => {
      const clean = (name || '').trim();
      if (clean && !map.has(clean.toLowerCase())) {
        map.set(clean.toLowerCase(), clean);
      }
    });
    return Array.from(map.values());
  }, [masterCategories, availableCategories]);

  const resolvedRange = useMemo(() => {
    if (periodMode === 'weekly') {
      return getMondaySundayRange(weeklyAnchorDate);
    }
    if (periodMode === 'monthly') {
      return getMonthRange(monthYear, monthNum);
    }
    const s = customStartDate || customEndDate;
    const e = customEndDate || customStartDate;
    if (s && e && e < s) {
      return { startDate: e, endDate: s };
    }
    return { startDate: s, endDate: e };
  }, [periodMode, weeklyAnchorDate, monthYear, monthNum, customStartDate, customEndDate]);

  const {
    data: rekapRows = [],
    isLoading: loadingRekap,
    isFetching: fetchingRekap,
  } = useStockRekap(resolvedRange.startDate, resolvedRange.endDate, open);

  const filteredExportRows = useMemo(
    () =>
      filterStockRekapRows(rekapRows, {
        selectedCategories,
        conditionFilter,
      }),
    [rekapRows, selectedCategories, conditionFilter]
  );

  const isAllCategories = selectedCategories.length === 0;

  const toggleCategory = (cat: string) => {
    setSelectedCategories((prev) => {
      if (prev.includes(cat)) {
        return prev.filter((c) => c !== cat);
      }
      const next = [...prev, cat];
      if (allCategoryNames.length > 0 && next.length >= allCategoryNames.length) {
        return []; // Semua terpilih = reset ke Semua Kategori
      }
      return next;
    });
  };

  const [yearOptions] = useState<number[]>(() => {
    const cur = new Date().getFullYear();
    return [cur - 2, cur - 1, cur, cur + 1];
  });

  const previewExt = outputFormat === 'excel' ? 'xlsx' : 'pdf';
  const previewFileName = buildStockRekapFileName(
    resolvedRange.startDate,
    resolvedRange.endDate,
    previewExt
  );

  const buildPayload = (): StockRekapExportOptions => ({
    rows: filteredExportRows,
    startDate: resolvedRange.startDate,
    endDate: resolvedRange.endDate,
    selectedCategories,
    conditionFilter,
    dibuatOleh: dibuatOleh.trim(),
    docNo: docNo.trim(),
    revNo: revNo.trim(),
    revDate: revDate.trim(),
    judulDokumen: settingDefaults.judul,
    fetchedAtMs: Date.now(),
  });

  const handleDownloadPrimary = async () => {
    setExportError(null);
    if (!resolvedRange.startDate || !resolvedRange.endDate) {
      setExportError('Tanggal periode awal dan akhir wajib diisi.');
      return;
    }
    setSubmitting(true);
    try {
      const payload = buildPayload();
      if (outputFormat === 'excel') {
        const fname = await exportStockRekapExcel(payload);
        onExportDone?.(`File Excel berhasil diunduh: ${fname}`);
        onClose();
      } else {
        const fname = await exportStockRekapPdf(payload);
        onExportDone?.(`File PDF berhasil diunduh: ${fname}`);
        onClose();
      }
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Gagal mengekspor dokumen.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleOpenPreview = () => {
    setExportError(null);
    if (!resolvedRange.startDate || !resolvedRange.endDate) {
      setExportError('Tanggal periode awal dan akhir wajib diisi.');
      return;
    }
    const payload = buildPayload();
    onClose();
    onOpenPrintPreview(payload);
  };

  return (
    <DraggableModal
      open={open}
      onClose={onClose}
      title="Pengaturan Ekspor & Cetak Rekapitulasi Stok"
      icon="print"
      size="xl"
      badge={
        <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-amber-50 dark:bg-[#f59e0b]/15 text-amber-800 dark:text-amber-300 border border-amber-400/60 dark:border-[#f59e0b]/40">
          A4 Landscape · 12 Kolom
        </span>
      }
      footerLeft={
        <div className="text-xs text-[#475569] dark:text-slate-400 flex items-center gap-2">
          <FlaticonIcon name="document" size="xs" className="text-amber-700 dark:text-amber-300" />
          <span className="font-mono text-amber-800 dark:text-amber-300 truncate max-w-[280px] sm:max-w-[380px]">
            {previewFileName}
          </span>
        </div>
      }
      footer={
        <>
          <TactileButton variant="secondary" onClick={onClose} className="px-4 py-2 text-xs">
            Batal
          </TactileButton>
          {outputFormat === 'pdf_print' && (
            <TactileButton
              variant="secondary"
              icon="print"
              disabled={loadingRekap || submitting}
              onClick={handleOpenPreview}
              className="px-4 py-2 text-xs"
            >
              Pratinjau &amp; Cetak
            </TactileButton>
          )}
          <TactileButton
            variant="gold"
            icon={outputFormat === 'excel' ? 'file-excel' : 'download'}
            disabled={loadingRekap || submitting}
            onClick={handleDownloadPrimary}
            className="px-4 py-2 text-xs"
          >
            {submitting
              ? 'Memproses...'
              : outputFormat === 'excel'
              ? 'Unduh Excel (.xlsx)'
              : 'Unduh PDF (.pdf)'}
          </TactileButton>
        </>
      }
    >
      <div className="space-y-4">
        {exportError && (
          <div className="rounded-xl px-3.5 py-2.5 text-xs mieruka-pill-kritis">
            {exportError}
          </div>
        )}

        {/* 1. Pilihan Format Output */}
        <div className="space-y-1.5">
          <label className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] block">
            1. Format Output Dokumen
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setOutputFormat('pdf_print')}
              className={`p-3 rounded-xl border text-left transition-colors cursor-pointer flex items-center gap-3 ${
                outputFormat === 'pdf_print'
                  ? 'bg-slate-100 dark:bg-[#1e293b] border-amber-400/60 dark:border-[#f59e0b]/40 ring-1 ring-amber-500/30'
                  : 'bg-white dark:bg-[#152033] border-slate-200 dark:border-slate-700/60 hover:border-slate-300 dark:hover:border-slate-600'
              }`}
            >
              <div
                className={`w-9 h-9 rounded-lg flex items-center justify-center ${
                  outputFormat === 'pdf_print'
                    ? 'bg-amber-50 dark:bg-[#f59e0b]/15 text-amber-800 dark:text-amber-300'
                    : 'bg-slate-100/80 dark:bg-white/[0.05] text-[#475569] dark:text-slate-400'
                }`}
              >
                <FlaticonIcon name="print" variant="sr" size="md" />
              </div>
              <div>
                <p className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">PDF / Print (A4 Landscape)</p>
                <p className="text-[11px] text-[#475569] dark:text-slate-400">
                  Margin 1 cm, Fit to Width, Repeat Header &amp; Nomor Halaman
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setOutputFormat('excel')}
              className={`p-3 rounded-xl border text-left transition-colors cursor-pointer flex items-center gap-3 ${
                outputFormat === 'excel'
                  ? 'bg-slate-100 dark:bg-[#1e293b] border-amber-400/60 dark:border-[#f59e0b]/40 ring-1 ring-amber-500/30'
                  : 'bg-white dark:bg-[#152033] border-slate-200 dark:border-slate-700/60 hover:border-slate-300 dark:hover:border-slate-600'
              }`}
            >
              <div
                className={`w-9 h-9 rounded-lg flex items-center justify-center ${
                  outputFormat === 'excel'
                    ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : 'bg-slate-100/80 dark:bg-white/[0.05] text-[#475569] dark:text-slate-400'
                }`}
              >
                <FlaticonIcon name="file-excel" variant="sr" size="md" />
              </div>
              <div>
                <p className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">Excel (.xlsx)</p>
                <p className="text-[11px] text-[#475569] dark:text-slate-400">
                  Format 12 kolom standar, rumus SUM, &amp; siap cetak A4 Landscape
                </p>
              </div>
            </button>
          </div>
        </div>

        {/* 2. Filter Periode (Mingguan / Bulanan / Rentang Hari) */}
        <div className="bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">
              2. Filter Periode Rekapitulasi
            </label>
            <span className="text-[11px] text-amber-700 dark:text-amber-300 font-medium">
              {formatFullDateId(resolvedRange.startDate)} – {formatFullDateId(resolvedRange.endDate)}
            </span>
          </div>

          <div className="grid grid-cols-3 gap-1.5 bg-[#f8fafc] dark:bg-[#0f172a] p-1 rounded-xl border border-slate-200 dark:border-slate-700/60">
            {[
              { id: 'weekly', label: 'Mingguan (Sen–Min)' },
              { id: 'monthly', label: 'Bulanan' },
              { id: 'custom', label: 'Rentang Hari' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setPeriodMode(tab.id as RekapPeriodMode)}
                className={`py-1.5 px-2.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                  periodMode === tab.id
                    ? 'bg-white dark:bg-[#182234] text-amber-800 dark:text-amber-300 border border-amber-400/60 dark:border-[#f59e0b]/40'
                    : 'text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {periodMode === 'weekly' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
              <div>
                <label className="text-[11px] text-[#475569] dark:text-slate-400 block mb-1">
                  Pilih Tanggal dalam Minggu (Otomatis Senin – Minggu)
                </label>
                <input
                  type="date"
                  value={weeklyAnchorDate}
                  onChange={(e) => setWeeklyAnchorDate(e.target.value)}
                  className="luxury-input w-full rounded-xl px-3 py-2 text-xs"
                />
              </div>
              <div className="text-xs bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 rounded-xl px-3 py-2">
                <span className="text-[10px] text-slate-500 dark:text-slate-400 block">Rentang Otomatis</span>
                <span className="text-[#0f172a] dark:text-[#f8fafc] font-medium">
                  Senin, {formatFullDateId(resolvedRange.startDate)} s/d Minggu,{' '}
                  {formatFullDateId(resolvedRange.endDate)}
                </span>
              </div>
            </div>
          )}

          {periodMode === 'monthly' && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-[11px] text-[#475569] dark:text-slate-400 block mb-1">Bulan</label>
                <SearchableSelect
                  value={monthNum}
                  onChange={(val) => setMonthNum(Number(val))}
                  className="luxury-input w-full rounded-xl px-3 py-2 text-xs"
                >
                  {FULL_MONTHS_ID.map((mName, idx) => (
                    <option key={mName} value={idx + 1}>
                      {String(idx + 1).padStart(2, '0')} - {mName}
                    </option>
                  ))}
                </SearchableSelect>
              </div>
              <div>
                <label className="text-[11px] text-[#475569] dark:text-slate-400 block mb-1">Tahun</label>
                <SearchableSelect
                  value={monthYear}
                  onChange={(val) => setMonthYear(Number(val))}
                  className="luxury-input w-full rounded-xl px-3 py-2 text-xs"
                >
                  {yearOptions.map((yr) => (
                    <option key={yr} value={yr}>
                      {yr}
                    </option>
                  ))}
                </SearchableSelect>
              </div>
            </div>
          )}

          {periodMode === 'custom' && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-[11px] text-[#475569] dark:text-slate-400 block mb-1">Tanggal Awal</label>
                <input
                  type="date"
                  value={customStartDate}
                  onChange={(e) => setCustomStartDate(e.target.value)}
                  className="luxury-input w-full rounded-xl px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="text-[11px] text-[#475569] dark:text-slate-400 block mb-1">Tanggal Akhir</label>
                <input
                  type="date"
                  value={customEndDate}
                  onChange={(e) => setCustomEndDate(e.target.value)}
                  className="luxury-input w-full rounded-xl px-3 py-2 text-xs"
                />
              </div>
            </div>
          )}
        </div>

        {/* 3. Filter Kategori Item (Multi-Select Checkbox) + Kondisi Stok */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="md:col-span-7 bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                3. Filter Kategori Item
              </label>
              <button
                type="button"
                onClick={() => setSelectedCategories([])}
                className={`text-[11px] px-2.5 py-1 rounded-lg border cursor-pointer transition-colors ${
                  isAllCategories
                    ? 'bg-amber-50 dark:bg-[#f59e0b]/15 text-amber-800 dark:text-amber-300 border-amber-400/60 dark:border-[#f59e0b]/40'
                    : 'bg-slate-100/80 dark:bg-white/[0.05] text-[#475569] dark:text-slate-400 border-slate-200 dark:border-slate-700/60 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                }`}
              >
                Semua Kategori
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto pr-1 lenis-scroller">
              {allCategoryNames.map((cat) => {
                const checked = isAllCategories || selectedCategories.includes(cat);
                return (
                  <label
                    key={cat}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] cursor-pointer transition-colors select-none ${
                      checked && !isAllCategories
                        ? 'bg-amber-50 dark:bg-[#f59e0b]/15 text-amber-800 dark:text-amber-300 border-amber-400/60 dark:border-[#f59e0b]/40 font-medium'
                        : checked
                        ? 'bg-slate-100 dark:bg-[#1e293b] text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700/60'
                        : 'bg-[#f8fafc] dark:bg-[#0f172a] text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700/60'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={!isAllCategories && selectedCategories.includes(cat)}
                      onChange={() => toggleCategory(cat)}
                      className="accent-amber-600 dark:accent-[#f59e0b] rounded cursor-pointer"
                    />
                    <span>{cat}</span>
                  </label>
                );
              })}
            </div>
            <p className="text-[10px] text-slate-500 dark:text-slate-400">
              {isAllCategories
                ? 'Semua kategori aktif akan disertakan. Centang kategori tertentu untuk mencetak sebagian.'
                : `${selectedCategories.length} kategori dipilih: ${selectedCategories.join(', ')}`}
            </p>
          </div>

          <div className="md:col-span-5 bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 p-3.5 space-y-2.5">
            <label className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] block">
              4. Filter Kondisi Stok
            </label>
            <div className="grid grid-cols-1 gap-1.5">
              {STOCK_CONDITION_OPTIONS.map((opt) => (
                <label
                  key={opt.value}
                  className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer transition-colors ${
                    conditionFilter === opt.value
                      ? 'bg-slate-100 dark:bg-[#1e293b] text-amber-800 dark:text-amber-300 border-amber-400/60 dark:border-[#f59e0b]/40 font-medium'
                      : 'bg-[#f8fafc] dark:bg-[#0f172a] text-[#475569] dark:text-slate-400 border-slate-200 dark:border-slate-700/60 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                  }`}
                >
                  <input
                    type="radio"
                    name="rekap-condition-filter"
                    checked={conditionFilter === opt.value}
                    onChange={() => setConditionFilter(opt.value)}
                    className="accent-amber-600 dark:accent-[#f59e0b] cursor-pointer"
                  />
                  <span>{opt.label}</span>
                </label>
              ))}
            </div>
          </div>
        </div>

        {/* 5. Dibuat Oleh & Metadata Dokumen */}
        <div className="bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 p-3.5 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
            <div className="sm:col-span-7">
              <label className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] block mb-1">
                5. Dibuat Oleh (Opsional)
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  list="stock-rekap-creator-list"
                  value={dibuatOleh}
                  onChange={(e) => setDibuatOleh(e.target.value)}
                  placeholder="Ketik nama / pilih dari daftar, atau kosongkan untuk (..............................)"
                  className="luxury-input flex-1 rounded-xl px-3 py-2 text-xs"
                />
                {dibuatOleh && (
                  <button
                    type="button"
                    onClick={() => setDibuatOleh('')}
                    className="px-2.5 py-2 rounded-xl bg-slate-100/80 dark:bg-white/[0.05] hover:bg-slate-100 dark:hover:bg-white/[0.08] text-[11px] text-[#475569] dark:text-slate-400 cursor-pointer"
                    title="Kosongkan nama"
                  >
                    Kosongkan
                  </button>
                )}
              </div>
              <datalist id="stock-rekap-creator-list">
                {technicians.map((t) => (
                  <option key={t.id} value={t.full_name} />
                ))}
              </datalist>
            </div>

            <div className="sm:col-span-5 flex items-center justify-between gap-2 bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 rounded-xl px-3 py-2">
              <div className="text-xs">
                <span className="text-[10px] text-slate-500 dark:text-slate-400 block">Jumlah Baris Siap Ekspor</span>
                <span className="font-semibold text-amber-800 dark:text-amber-300 tabular-nums">
                  {loadingRekap || fetchingRekap ? 'Menghitung...' : `${filteredExportRows.length} item`}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowDocMeta((v) => !v)}
                className="text-[11px] text-amber-700 dark:text-amber-300 hover:underline cursor-pointer"
              >
                {showDocMeta ? 'Tutup Doc/Rev' : 'Edit Doc/Rev'}
              </button>
            </div>
          </div>

          {showDocMeta && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 border-t border-slate-200 dark:border-slate-700/60">
              <div>
                <label className="text-[11px] text-[#475569] dark:text-slate-400 block mb-1">Doc No.</label>
                <input
                  type="text"
                  value={docNo}
                  onChange={(e) => setDocNo(e.target.value)}
                  placeholder="Kosong / mis. FR.PMT.XX"
                  className="luxury-input w-full rounded-xl px-3 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="text-[11px] text-[#475569] dark:text-slate-400 block mb-1">Rev No.</label>
                <input
                  type="text"
                  value={revNo}
                  onChange={(e) => setRevNo(e.target.value)}
                  placeholder="Kosong / mis. 00"
                  className="luxury-input w-full rounded-xl px-3 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="text-[11px] text-[#475569] dark:text-slate-400 block mb-1">Rev.</label>
                <input
                  type="text"
                  value={revDate}
                  onChange={(e) => setRevDate(e.target.value)}
                  placeholder="Kosong / tanggal revisi"
                  className="luxury-input w-full rounded-xl px-3 py-1.5 text-xs"
                />
              </div>
            </div>
          )}
        </div>
      </div>
    </DraggableModal>
  );
};
