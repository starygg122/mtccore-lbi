import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { SearchableSelect } from '../../components/ui/SearchableSelect';
import { LbiCanvasSvg, type LbiTypographyConfig } from './LbiCanvasSvg';
import { LbiItemSymbol } from './lbiSymbols';
import { buildLayoutCanvasTitle, formatCleanAreaName, normalizeRoomKey } from './lbiGeometry';
import type {
  LbiArea,
  LbiCadShape,
  LbiLayoutItemHealth,
  LbiRoomLabel,
} from '../../hooks/useLayoutLbiQueries';
import {
  CONDITION_META,
  LBI_LAYERS,
  formatNumberId,
  getLayerLabel,
  type LbiConditionFilter,
  type LbiLayerKey,
} from './lbiConstants';
import { buildLbiMonitoringQrUrl, generateQrDataUrl } from '../../lib/qrUtils';

interface LbiPrintModalProps {
  open: boolean;
  onClose: () => void;
  areas: LbiArea[];
  activeArea: LbiArea | null;
  allShapes: LbiCadShape[];
  allRooms: LbiRoomLabel[];
  allItems: LbiLayoutItemHealth[];
  visibleLayers: ReadonlySet<LbiLayerKey>;
  showItemLabels?: boolean;
  showRoomLabels?: boolean;
  hideAllPoints?: boolean;
  hiddenRoomsByArea?: Record<string, string[]>;
  typography?: LbiTypographyConfig;
}

type PrintTab = 'blueprint' | 'qr';

export const LbiPrintModal: React.FC<LbiPrintModalProps> = (props) => {
  if (!props.open) return null;
  return (
    <LbiPrintModalInner
      key={`print-${Array.from(props.visibleLayers).sort().join(',')}-${props.activeArea?.id || 'none'}`}
      {...props}
    />
  );
};

const LbiPrintModalInner: React.FC<LbiPrintModalProps> = ({
  open,
  onClose,
  areas,
  activeArea,
  allShapes,
  allRooms,
  allItems,
  visibleLayers,
  showItemLabels: initialShowItemLabels = true,
  showRoomLabels: initialShowRoomLabels = true,
  hideAllPoints = false,
  hiddenRoomsByArea = {},
  typography,
}) => {
  const [printTab, setPrintTab] = useState<PrintTab>('blueprint');
  const [conditionFilter, setConditionFilter] = useState<LbiConditionFilter>('all');
  const [scope, setScope] = useState<'single' | 'all'>('single');
  const [outOfFilterMode, setOutOfFilterMode] = useState<'hide' | 'dim'>('dim');
  const [printColorMode, setPrintColorMode] = useState<'color' | 'mono'>('color');
  const [showGridInPrint, setShowGridInPrint] = useState(false);
  const [showLegend, setShowLegend] = useState(true);
  const [showItemLabels, setShowItemLabels] = useState(initialShowItemLabels);
  const [showRoomLabels, setShowRoomLabels] = useState(initialShowRoomLabels);
  const [includeTable, setIncludeTable] = useState(false);
  const [selectedPrintLayers, setSelectedPrintLayers] = useState<Set<LbiLayerKey>>(
    () => new Set(visibleLayers)
  );
  const [qrLayer, setQrLayer] = useState<LbiLayerKey>('penerangan');
  const [qrDataUrls, setQrDataUrls] = useState<Record<string, string>>({});

  const targetAreas = useMemo(() => {
    if (scope === 'all') return areas;
    return activeArea ? [activeArea] : areas.slice(0, 1);
  }, [scope, areas, activeArea]);

  useEffect(() => {
    if (!open || printTab !== 'qr') return;
    let cancelled = false;
    const generateAll = async () => {
      const next: Record<string, string> = {};
      for (const ar of targetAreas) {
        const url = buildLbiMonitoringQrUrl(ar.area_key, qrLayer);
        next[ar.area_key] = await generateQrDataUrl(url, 240);
      }
      if (!cancelled) setQrDataUrls(next);
    };
    void generateAll();
    return () => {
      cancelled = true;
    };
  }, [open, printTab, targetAreas, qrLayer]);

  useEffect(() => {
    if (!open) return;
    document.body.classList.add('printing-qr-sheet');
    const wasDarkInitially = document.documentElement.classList.contains('dark');

    const applyLightPrintRoot = () => {
      document.documentElement.classList.remove('dark');
      document.documentElement.style.colorScheme = 'light';
      document.documentElement.style.backgroundColor = '#ffffff';
      document.body.style.backgroundColor = '#ffffff';
    };

    const restoreThemeRoot = () => {
      document.documentElement.classList.toggle('dark', wasDarkInitially);
      document.documentElement.style.colorScheme = wasDarkInitially ? 'dark' : 'light';
      document.documentElement.style.backgroundColor = '';
      document.body.style.backgroundColor = '';
    };

    window.addEventListener('beforeprint', applyLightPrintRoot);
    window.addEventListener('afterprint', restoreThemeRoot);
    return () => {
      restoreThemeRoot();
      document.body.classList.remove('printing-qr-sheet');
      window.removeEventListener('beforeprint', applyLightPrintRoot);
      window.removeEventListener('afterprint', restoreThemeRoot);
    };
  }, [open]);

  const togglePrintLayer = (key: LbiLayerKey) => {
    setSelectedPrintLayers((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        if (next.size > 1) next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };

  const handlePrint = () => {
    document.body.classList.add('printing-qr-sheet');
    document.documentElement.classList.remove('dark');
    document.documentElement.style.colorScheme = 'light';
    document.documentElement.style.backgroundColor = '#ffffff';
    document.body.style.backgroundColor = '#ffffff';
    setTimeout(() => {
      window.print();
    }, 80);
  };

  const activeLayerArray = useMemo(
    () => LBI_LAYERS.filter((l) => selectedPrintLayers.has(l.key)),
    [selectedPrintLayers]
  );

  const layerListText = activeLayerArray.map((l) => l.label).join(', ');
  const singleLayerLabel = activeLayerArray.length === 1 ? activeLayerArray[0].label : null;

  // Dynamic @page size: A4 Landscape margin putih bersih tanpa bingkai hitam
  const dynamicPageCss =
    printTab === 'blueprint'
      ? '@page { size: A4 landscape; margin: 6mm; background: #ffffff; }'
      : '@page { size: A4 portrait; margin: 8mm; background: #ffffff; }';

  const modal = (
    <div className="qr-print-portal-root fixed inset-0 z-[1050] bg-slate-900/45 dark:bg-black/75 backdrop-blur-xs flex flex-col overflow-hidden">
      <style>{dynamicPageCss}</style>

      {/* Toolbar Kontrol (disembunyikan saat print) */}
      <div className="no-print bg-white dark:bg-[#152033] border-b border-slate-200 dark:border-slate-700/60 px-4 py-3 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-xl bg-amber-50 dark:bg-[#f59e0b]/15 border border-amber-400/60 dark:border-[#f59e0b]/40 flex items-center justify-center text-amber-700 dark:text-amber-300">
            <FlaticonIcon name="print" variant="sr" size="sm" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc]">
              Cetak Denah Kondisi &amp; QR Monitoring Layout LBI
            </h3>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 rounded-xl p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setPrintTab('blueprint')}
              className={`px-3 py-1.5 rounded-lg font-medium cursor-pointer ${
                printTab === 'blueprint'
                  ? 'bg-white dark:bg-[#182234] text-amber-800 dark:text-amber-300'
                  : 'text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
              }`}
            >
              Denah Kondisi (A4 Landscape)
            </button>
            <button
              type="button"
              onClick={() => setPrintTab('qr')}
              className={`px-3 py-1.5 rounded-lg font-medium cursor-pointer ${
                printTab === 'qr'
                  ? 'bg-white dark:bg-[#182234] text-amber-800 dark:text-amber-300'
                  : 'text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
              }`}
            >
              QR Monitoring LBI
            </button>
          </div>

          <TactileButton
            variant="gold"
            icon="print"
            iconSize="sm"
            onClick={handlePrint}
            className="px-4 py-2 text-xs"
          >
            Cetak / Simpan PDF
          </TactileButton>
          <TactileButton
            variant="secondary"
            icon="cross-small"
            iconSize="sm"
            onClick={onClose}
            className="px-3 py-2 text-xs"
          >
            Tutup
          </TactileButton>
        </div>
      </div>

      {/* Bar Filter Cetak (non-print) */}
      <div className="no-print bg-slate-100 dark:bg-[#1e293b] border-b border-slate-200 dark:border-slate-700/60 px-4 py-2.5 space-y-2 text-xs shrink-0">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5">
            <span className="text-[#475569] dark:text-slate-400">Cakupan:</span>
            <SearchableSelect
              value={scope}
              onChange={(val) => setScope(val as 'single' | 'all')}
              className="luxury-input rounded-lg px-2.5 py-1 text-xs"
            >
              <option value="single">
                Area Aktif ({formatCleanAreaName(activeArea?.title)})
              </option>
              <option value="all">Semua Area ({areas.length} Area Sekaligus)</option>
            </SearchableSelect>
          </div>

          {printTab === 'blueprint' ? (
            <>
              <div className="flex items-center gap-1.5">
                <span className="text-[#475569] dark:text-slate-400">Mode Warna:</span>
                <SearchableSelect
                  value={printColorMode}
                  onChange={(val) => setPrintColorMode(val as 'color' | 'mono')}
                  className="luxury-input rounded-lg px-2.5 py-1 text-xs"
                >
                  <option value="color">Berwarna Asli (Sesuai Layar)</option>
                  <option value="mono">Monokrom Laser (Hitam + Tanda X/Peringatan)</option>
                </SearchableSelect>
              </div>

              <div className="flex items-center gap-1.5">
                <span className="text-[#475569] dark:text-slate-400">Kondisi:</span>
                <SearchableSelect
                  value={conditionFilter}
                  onChange={(val) => setConditionFilter(val as LbiConditionFilter)}
                  className="luxury-input rounded-lg px-2.5 py-1 text-xs"
                >
                  <option value="all">Semua Kondisi</option>
                  <option value="normal">Normal Saja</option>
                  <option value="warning">Waspada (&gt;=80% Wear)</option>
                  <option value="broken">Rusak Saja</option>
                </SearchableSelect>
              </div>

              <div className="flex items-center gap-1.5">
                <span className="text-[#475569] dark:text-slate-400">Luar Filter:</span>
                <SearchableSelect
                  value={outOfFilterMode}
                  onChange={(val) => setOutOfFilterMode(val as 'hide' | 'dim')}
                  className="luxury-input rounded-lg px-2.5 py-1 text-xs"
                >
                  <option value="dim">Samarkan (22%)</option>
                  <option value="hide">Sembunyikan</option>
                </SearchableSelect>
              </div>

              <label className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showItemLabels}
                  onChange={(e) => setShowItemLabels(e.target.checked)}
                  className="accent-amber-600 dark:accent-[#f59e0b]"
                />
                <span>ID Titik</span>
              </label>

              <label className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showRoomLabels}
                  onChange={(e) => setShowRoomLabels(e.target.checked)}
                  className="accent-amber-600 dark:accent-[#f59e0b]"
                />
                <span>Nama Ruang</span>
              </label>

              <label className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showGridInPrint}
                  onChange={(e) => setShowGridInPrint(e.target.checked)}
                  className="accent-amber-600 dark:accent-[#f59e0b]"
                />
                <span>Grid</span>
              </label>

              <label className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showLegend}
                  onChange={(e) => setShowLegend(e.target.checked)}
                  className="accent-amber-600 dark:accent-[#f59e0b]"
                />
                <span>Legenda</span>
              </label>

              <label className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeTable}
                  onChange={(e) => setIncludeTable(e.target.checked)}
                  className="accent-amber-600 dark:accent-[#f59e0b]"
                />
                <span>Lampiran Tabel</span>
              </label>
            </>
          ) : (
            <div className="flex items-center gap-1.5">
              <span className="text-[#475569] dark:text-slate-400">Target Layer QR:</span>
              <SearchableSelect
                value={qrLayer}
                onChange={(val) => setQrLayer(val as LbiLayerKey)}
                className="luxury-input rounded-lg px-2.5 py-1 text-xs"
              >
                {LBI_LAYERS.map((l) => (
                  <option key={l.key} value={l.key}>
                    {l.label}
                  </option>
                ))}
              </SearchableSelect>
            </div>
          )}
        </div>

        {/* Pilihan Layer yang Dicetak (khusus Denah Kondisi) */}
        {printTab === 'blueprint' && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1.5 border-t border-slate-200 dark:border-slate-700/60">
            <span className="text-[11px] text-[#475569] dark:text-slate-400 mr-1">Layer Cetak:</span>
            {LBI_LAYERS.map((ly) => {
              const on = selectedPrintLayers.has(ly.key);
              return (
                <button
                  key={ly.key}
                  type="button"
                  onClick={() => togglePrintLayer(ly.key)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium border cursor-pointer ${
                    on
                      ? 'bg-slate-100 dark:bg-[#1e293b] border-amber-400/60 dark:border-[#f59e0b]/40 text-[#0f172a] dark:text-[#f8fafc]'
                      : 'bg-white dark:bg-[#152033] border-slate-200 dark:border-slate-700/60 text-slate-500 dark:text-slate-400'
                  }`}
                >
                  <span style={{ color: ly.accentHex }}>
                    <FlaticonIcon name={ly.icon} variant={on ? 'sr' : 'rr'} size="xs" />
                  </span>
                  <span>{ly.label}</span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setSelectedPrintLayers(new Set(LBI_LAYERS.map((l) => l.key)))}
              className="px-2 py-0.5 rounded-full text-[11px] bg-white dark:bg-[#182234] border border-slate-200 dark:border-slate-700/60 text-slate-700 dark:text-slate-300 cursor-pointer"
            >
              Semua Layer
            </button>
          </div>
        )}
      </div>

      {/* Area Pratinjau & Cetak Kertas Putih */}
      <div className="qr-print-scroll-body flex-1 overflow-y-auto p-4 sm:p-6 bg-[#f8fafc] dark:bg-[#0f172a]">
        <div className="print-sheet-white print-sheet-fluid max-w-[1160px] mx-auto space-y-6 print:space-y-0 bg-white text-slate-900 rounded-2xl p-5 shadow-xl">
          {printTab === 'blueprint' ? (
            targetAreas.map((area, areaIdx) => {
              const areaShapes = allShapes.filter((s) => s.area_id === area.id);
              const areaRooms = allRooms.filter((r) => r.area_id === area.id);
              const areaItems = allItems.filter((i) => i.area_id === area.id);
              const areaHiddenRooms = new Set(hiddenRoomsByArea[area.area_key] || []);

              const matchingTableItems = areaItems.filter(
                (i) =>
                  !hideAllPoints &&
                  selectedPrintLayers.has(i.layer_key) &&
                  !areaHiddenRooms.has(normalizeRoomKey(i.room_name)) &&
                  (conditionFilter === 'all' || i.effective_condition === conditionFilter)
              );

              const areaNormalCount = matchingTableItems.filter(
                (i) => i.effective_condition === 'normal'
              ).length;
              const areaWarningCount = matchingTableItems.filter(
                (i) => i.effective_condition === 'warning'
              ).length;
              const areaBrokenCount = matchingTableItems.filter(
                (i) => i.effective_condition === 'broken'
              ).length;

              const cleanAreaName = formatCleanAreaName(area.title);
              const canvasTitle = buildLayoutCanvasTitle(area.title, singleLayerLabel);

              // Smart Legend: hanya tampilkan tipe simbol yang benar-benar ada di area ini
              // (atau semua tipe layer jika belum ada titik) agar muat 1 baris rapi di 1 halaman!
              const usedTypesSet = new Set(matchingTableItems.map((i) => i.item_type));
              const legendItems = activeLayerArray.flatMap((ly) =>
                ly.itemTypes
                  .filter((t) => usedTypesSet.size === 0 || usedTypesSet.has(t.value))
                  .map((t) => ({ key: `${ly.key}-${t.value}`, value: t.value, label: t.label }))
              );

              return (
                <section
                  key={area.id}
                  className={areaIdx > 0 ? 'print-break-before' : ''}
                >
                  <div className="lbi-print-page space-y-2">
                    {/* Header Ringkas Cetak (Tanpa garis hitam pekat di tepi) */}
                    <div className="shrink-0 flex items-end justify-between gap-4 border-b border-slate-300 pb-1.5 px-1">
                      <div>
                        <p className="text-[9.5px] font-bold tracking-wider uppercase text-slate-500">
                          PT LAUKITA BERSAMA INDONESIA — MAINTENANCE CMMS
                        </p>
                        <h2 className="text-sm font-bold text-slate-900 leading-tight">
                          Denah Layout {cleanAreaName}
                        </h2>
                        <p className="text-[10px] text-slate-600">
                          Layer: <strong>{layerListText || '-'}</strong> · Filter:{' '}
                          <strong>
                            {conditionFilter === 'all'
                              ? 'Semua Kondisi'
                              : CONDITION_META[conditionFilter].label}
                          </strong>
                        </p>
                      </div>
                      <div className="text-right text-[10px] text-slate-700 tabular-nums leading-snug pr-0.5">
                        <p>Dicetak: {new Date().toLocaleDateString('id-ID')}</p>
                        <p className="font-semibold text-slate-900">
                          Total: {matchingTableItems.length} · Normal: {areaNormalCount} · Warning:{' '}
                          {areaWarningCount} · Rusak: {areaBrokenCount}
                        </p>
                      </div>
                    </div>

                    {/* Kanvas Vektor SVG Murni (Auto-Fit 100% dalam 1 Halaman A4 Landscape) */}
                    <div className="lbi-print-canvas-slot">
                      <LbiCanvasSvg
                        canvasWidth={area.canvas_width}
                        canvasHeight={area.canvas_height}
                        titleHeader={canvasTitle}
                        shapes={areaShapes}
                        rooms={areaRooms}
                        items={areaItems}
                        visibleLayers={selectedPrintLayers}
                        conditionFilter={conditionFilter}
                        outOfFilterMode={outOfFilterMode}
                        showItemLabels={showItemLabels}
                        showRoomLabels={showRoomLabels}
                        hideAllPoints={hideAllPoints}
                        hiddenRooms={areaHiddenRooms}
                        typography={typography}
                        printMode
                        printColorMode={printColorMode}
                        showGridInPrint={showGridInPrint}
                      />
                    </div>

                    {/* Strip Legenda Ringkas 1 Baris di Bawah Kanvas (Tepat di Halaman 1!) */}
                    {showLegend && (
                      <div className="shrink-0 border-t border-slate-300 pt-1.5 px-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[9.5px] text-slate-800">
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                          <span className="font-bold uppercase tracking-wide text-slate-600">
                            Legenda:
                          </span>
                          {legendItems.map((t) => (
                            <span key={t.key} className="inline-flex items-center gap-1">
                              <LbiItemSymbol
                                itemType={t.value}
                                condition="normal"
                                mono={printColorMode === 'mono'}
                                scale={0.68}
                              />
                              <span>{t.label}</span>
                            </span>
                          ))}
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          <span className="inline-flex items-center gap-1 font-semibold text-rose-700">
                            <LbiItemSymbol
                              itemType="square"
                              condition="broken"
                              mono={printColorMode === 'mono'}
                              scale={0.65}
                            />
                            <span>Mati / Rusak</span>
                          </span>
                          <span className="inline-flex items-center gap-1 font-semibold text-amber-700">
                            <LbiItemSymbol
                              itemType="square"
                              condition="warning"
                              mono={printColorMode === 'mono'}
                              scale={0.65}
                            />
                            <span>Warning (&gt;=80%)</span>
                          </span>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Lampiran Tabel Titik (Halaman Berikutnya agar Denah Tetap 1 Halaman Utuh!) */}
                  {includeTable && (
                    <div className="mt-4 print-break-before">
                      <h3 className="text-xs font-bold text-slate-900 mb-2">
                        Lampiran Daftar Titik — {cleanAreaName} ({matchingTableItems.length} titik)
                      </h3>
                      <table className="w-full text-[10.5px] border-collapse border border-slate-400 tabular-nums">
                        <thead>
                          <tr className="bg-slate-100 text-slate-900">
                            <th className="border border-slate-400 px-2 py-1 text-left">Kode</th>
                            <th className="border border-slate-400 px-2 py-1 text-left">Layer</th>
                            <th className="border border-slate-400 px-2 py-1 text-left">Ruangan</th>
                            <th className="border border-slate-400 px-2 py-1 text-left">Spesifikasi</th>
                            <th className="border border-slate-400 px-2 py-1 text-center">Pasang</th>
                            <th className="border border-slate-400 px-2 py-1 text-right">Wear</th>
                            <th className="border border-slate-400 px-2 py-1 text-center">Kondisi</th>
                          </tr>
                        </thead>
                        <tbody>
                          {matchingTableItems.length === 0 ? (
                            <tr>
                              <td
                                colSpan={7}
                                className="border border-slate-400 px-2 py-3 text-center text-slate-500"
                              >
                                Tidak ada titik yang sesuai filter kondisi ini.
                              </td>
                            </tr>
                          ) : (
                            matchingTableItems.map((it) => (
                              <tr key={it.id}>
                                <td className="border border-slate-400 px-2 py-1 font-mono font-semibold">
                                  {it.item_code}
                                </td>
                                <td className="border border-slate-400 px-2 py-1">
                                  {getLayerLabel(it.layer_key)}
                                </td>
                                <td className="border border-slate-400 px-2 py-1">
                                  {it.room_name || '-'}
                                </td>
                                <td className="border border-slate-400 px-2 py-1">
                                  {it.spec_name ||
                                    [it.brand, it.watt].filter(Boolean).join(' ') ||
                                    '-'}
                                </td>
                                <td className="border border-slate-400 px-2 py-1 text-center">
                                  {it.installed_at}
                                </td>
                                <td className="border border-slate-400 px-2 py-1 text-right">
                                  {formatNumberId(it.wear_pct, 1)}%
                                </td>
                                <td className="border border-slate-400 px-2 py-1 text-center font-semibold">
                                  {CONDITION_META[it.effective_condition].label}
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              );
            })
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
              {targetAreas.map((area) => (
                <div
                  key={area.id}
                  className="border-2 border-slate-900 rounded-xl p-5 flex flex-col items-center text-center space-y-3 break-inside-avoid"
                >
                  <p className="text-[11px] font-bold tracking-wide text-slate-700">
                    PT LAUKITA BERSAMA INDONESIA
                  </p>
                  <h3 className="text-base font-bold text-slate-900">
                    QR MONITORING LAYOUT LBI
                  </h3>
                  <div className="px-3 py-1 rounded-md border border-slate-200 dark:border-slate-700/70 text-xs font-bold">
                    {formatCleanAreaName(area.title)} · {getLayerLabel(qrLayer)}
                  </div>
                  {qrDataUrls[area.area_key] ? (
                    <img
                      src={qrDataUrls[area.area_key]}
                      alt={`QR Monitoring ${area.title}`}
                      className="w-48 h-48 object-contain"
                    />
                  ) : (
                    <div className="w-48 h-48 border border-slate-300 flex items-center justify-center text-xs text-slate-500">
                      Membuat QR
                    </div>
                  )}
                  <p className="text-[11px] text-slate-600 leading-snug">
                    Scan via tombol <strong>Scan QR</strong> di aplikasi MTCCore LBI untuk langsung
                    membuka Mode Inspeksi area ini.
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );

  return createPortal(modal, document.body);
};
