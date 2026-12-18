import React, { useMemo, useState } from 'react';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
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
        <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-[#D4AF37]/15 text-[#F3DC99] border border-[#D4AF37]/30">
          A4 Landscape · 12 Kolom
        </span>
      }
      footerLeft={
        <div className="text-xs text-[#A1A1AA] flex items-center gap-2">
          <FlaticonIcon name="document" size="xs" className="text-[#E8C670]" />
          <span className="font-mono text-[#F3DC99] truncate max-w-[280px] sm:max-w-[380px]">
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
          <label className="text-xs font-semibold text-[#F8FAFC] block">
            1. Format Output Dokumen
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setOutputFormat('pdf_print')}
              className={`p-3 rounded-xl border text-left transition-all cursor-pointer flex items-center gap-3 ${
                outputFormat === 'pdf_print'
                  ? 'bg-[#141821] border-[#D4AF37]/55 shadow-[0_0_0_1px_rgba(212,175,55,0.2)]'
                  : 'bg-[#0E1117] border-white/[0.08] hover:border-white/[0.18]'
              }`}
            >
              <div
                className={`w-9 h-9 rounded-lg flex items-center justify-center ${
                  outputFormat === 'pdf_print'
                    ? 'bg-[#D4AF37]/20 text-[#F3DC99]'
                    : 'bg-white/[0.05] text-[#A1A1AA]'
                }`}
              >
                <FlaticonIcon name="print" variant="sr" size="md" />
              </div>
              <div>
                <p className="text-xs font-semibold text-[#F8FAFC]">PDF / Print (A4 Landscape)</p>
                <p className="text-[11px] text-[#A1A1AA]">
                  Margin 1 cm, Fit to Width, Repeat Header &amp; Nomor Halaman
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setOutputFormat('excel')}
              className={`p-3 rounded-xl border text-left transition-all cursor-pointer flex items-center gap-3 ${
                outputFormat === 'excel'
                  ? 'bg-[#141821] border-[#D4AF37]/55 shadow-[0_0_0_1px_rgba(212,175,55,0.2)]'
                  : 'bg-[#0E1117] border-white/[0.08] hover:border-white/[0.18]'
              }`}
            >
              <div
                className={`w-9 h-9 rounded-lg flex items-center justify-center ${
                  outputFormat === 'excel'
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : 'bg-white/[0.05] text-[#A1A1AA]'
                }`}
              >
                <FlaticonIcon name="file-excel" variant="sr" size="md" />
              </div>
              <div>
                <p className="text-xs font-semibold text-[#F8FAFC]">Excel (.xlsx)</p>
                <p className="text-[11px] text-[#A1A1AA]">
                  Format 12 kolom standar, rumus SUM, &amp; siap cetak A4 Landscape
                </p>
              </div>
            </button>
          </div>
        </div>

        {/* 2. Filter Periode (Mingguan / Bulanan / Rentang Hari) */}
        <div className="bg-[#0E1117] rounded-xl border border-white/[0.08] p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="text-xs font-semibold text-[#F8FAFC]">
              2. Filter Periode Rekapitulasi
            </label>
            <span className="text-[11px] text-[#E8C670] font-medium">
              {formatFullDateId(resolvedRange.startDate)} – {formatFullDateId(resolvedRange.endDate)}
            </span>
          </div>

          <div className="grid grid-cols-3 gap-1.5 bg-[#07080B] p-1 rounded-xl border border-white/[0.06]">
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
                    ? 'bg-[#181C26] text-[#F3DC99] border border-[#D4AF37]/35'
                    : 'text-[#A1A1AA] hover:text-[#F8FAFC]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {periodMode === 'weekly' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
              <div>
                <label className="text-[11px] text-[#A1A1AA] block mb-1">
                  Pilih Tanggal dalam Minggu (Otomatis Senin – Minggu)
                </label>
                <input
                  type="date"
                  value={weeklyAnchorDate}
                  onChange={(e) => setWeeklyAnchorDate(e.target.value)}
                  className="luxury-input w-full rounded-xl px-3 py-2 text-xs"
                />
              </div>
              <div className="text-xs bg-[#141821] border border-white/[0.06] rounded-xl px-3 py-2">
                <span className="text-[10px] text-[#71717A] block">Rentang Otomatis</span>
                <span className="text-[#F8FAFC] font-medium">
                  Senin, {formatFullDateId(resolvedRange.startDate)} s/d Minggu,{' '}
                  {formatFullDateId(resolvedRange.endDate)}
                </span>
              </div>
            </div>
          )}

          {periodMode === 'monthly' && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-[11px] text-[#A1A1AA] block mb-1">Bulan</label>
                <select
                  value={monthNum}
                  onChange={(e) => setMonthNum(Number(e.target.value))}
                  className="luxury-input w-full rounded-xl px-3 py-2 text-xs"
                >
                  {FULL_MONTHS_ID.map((mName, idx) => (
                    <option key={mName} value={idx + 1}>
                      {String(idx + 1).padStart(2, '0')} - {mName}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-[11px] text-[#A1A1AA] block mb-1">Tahun</label>
                <select
                  value={monthYear}
                  onChange={(e) => setMonthYear(Number(e.target.value))}
                  className="luxury-input w-full rounded-xl px-3 py-2 text-xs"
                >
                  {yearOptions.map((yr) => (
                    <option key={yr} value={yr}>
                      {yr}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {periodMode === 'custom' && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-[11px] text-[#A1A1AA] block mb-1">Tanggal Awal</label>
                <input
                  type="date"
                  value={customStartDate}
                  onChange={(e) => setCustomStartDate(e.target.value)}
                  className="luxury-input w-full rounded-xl px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="text-[11px] text-[#A1A1AA] block mb-1">Tanggal Akhir</label>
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
          <div className="md:col-span-7 bg-[#0E1117] rounded-xl border border-white/[0.08] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-semibold text-[#F8FAFC]">
                3. Filter Kategori Item
              </label>
              <button
                type="button"
                onClick={() => setSelectedCategories([])}
                className={`text-[11px] px-2.5 py-1 rounded-lg border cursor-pointer transition-colors ${
                  isAllCategories
                    ? 'bg-[#D4AF37]/15 text-[#F3DC99] border-[#D4AF37]/40'
                    : 'bg-white/[0.04] text-[#A1A1AA] border-white/[0.08] hover:text-[#F8FAFC]'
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
                        ? 'bg-[#D4AF37]/15 text-[#F3DC99] border-[#D4AF37]/40 font-medium'
                        : checked
                        ? 'bg-[#141821] text-[#E4E4E7] border-white/[0.12]'
                        : 'bg-[#07080B] text-[#71717A] border-white/[0.06]'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={!isAllCategories && selectedCategories.includes(cat)}
                      onChange={() => toggleCategory(cat)}
                      className="accent-[#D4AF37] rounded cursor-pointer"
                    />
                    <span>{cat}</span>
                  </label>
                );
              })}
            </div>
            <p className="text-[10px] text-[#71717A]">
              {isAllCategories
                ? 'Semua kategori aktif akan disertakan. Centang kategori tertentu untuk mencetak sebagian.'
                : `${selectedCategories.length} kategori dipilih: ${selectedCategories.join(', ')}`}
            </p>
          </div>

          <div className="md:col-span-5 bg-[#0E1117] rounded-xl border border-white/[0.08] p-3.5 space-y-2.5">
            <label className="text-xs font-semibold text-[#F8FAFC] block">
              4. Filter Kondisi Stok
            </label>
            <div className="grid grid-cols-1 gap-1.5">
              {STOCK_CONDITION_OPTIONS.map((opt) => (
                <label
                  key={opt.value}
                  className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer transition-colors ${
                    conditionFilter === opt.value
                      ? 'bg-[#141821] text-[#F3DC99] border-[#D4AF37]/40 font-medium'
                      : 'bg-[#07080B] text-[#A1A1AA] border-white/[0.06] hover:text-[#F8FAFC]'
                  }`}
                >
                  <input
                    type="radio"
                    name="rekap-condition-filter"
                    checked={conditionFilter === opt.value}
                    onChange={() => setConditionFilter(opt.value)}
                    className="accent-[#D4AF37] cursor-pointer"
                  />
                  <span>{opt.label}</span>
                </label>
              ))}
            </div>
          </div>
        </div>

        {/* 5. Dibuat Oleh & Metadata Dokumen */}
        <div className="bg-[#0E1117] rounded-xl border border-white/[0.08] p-3.5 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
            <div className="sm:col-span-7">
              <label className="text-xs font-semibold text-[#F8FAFC] block mb-1">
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
                    className="px-2.5 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-[11px] text-[#A1A1AA] cursor-pointer"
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

            <div className="sm:col-span-5 flex items-center justify-between gap-2 bg-[#141821] border border-white/[0.06] rounded-xl px-3 py-2">
              <div className="text-xs">
                <span className="text-[10px] text-[#71717A] block">Jumlah Baris Siap Ekspor</span>
                <span className="font-semibold text-[#F3DC99] tabular-nums">
                  {loadingRekap || fetchingRekap ? 'Menghitung...' : `${filteredExportRows.length} item`}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowDocMeta((v) => !v)}
                className="text-[11px] text-[#E8C670] hover:underline cursor-pointer"
              >
                {showDocMeta ? 'Tutup Doc/Rev' : 'Edit Doc/Rev'}
              </button>
            </div>
          </div>

          {showDocMeta && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 border-t border-white/[0.06]">
              <div>
                <label className="text-[11px] text-[#A1A1AA] block mb-1">Doc No.</label>
                <input
                  type="text"
                  value={docNo}
                  onChange={(e) => setDocNo(e.target.value)}
                  placeholder="Kosong / mis. FR.PMT.XX"
                  className="luxury-input w-full rounded-xl px-3 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="text-[11px] text-[#A1A1AA] block mb-1">Rev No.</label>
                <input
                  type="text"
                  value={revNo}
                  onChange={(e) => setRevNo(e.target.value)}
                  placeholder="Kosong / mis. 00"
                  className="luxury-input w-full rounded-xl px-3 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="text-[11px] text-[#A1A1AA] block mb-1">Rev.</label>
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
