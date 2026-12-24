import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Printer, QrCode, X } from 'lucide-react';
import type { MasterAssetFull } from '../../hooks/useMasterDatabaseQueries';
import { useLogQrPrint } from '../../hooks/useMasterDatabaseQueries';
import { buildMachineIssueQrUrl, generateQrDataUrl } from '../../lib/qrUtils';
import {
  QR_A4_STICKERS_PER_PAGE,
  chunkQrAssets,
  downloadAssetQrStickersA4Pdf,
} from '../../utils/pmAssetQrPdfExport';
import { SkeletonBlock } from '../../components/ui/SkeletonShimmer';

interface PmAssetQrA4PrintModalProps {
  open: boolean;
  onClose: () => void;
  assets: MasterAssetFull[];
  areaSummaryLabel: string;
}

export const PmAssetQrA4PrintModal: React.FC<PmAssetQrA4PrintModalProps> = ({
  open,
  onClose,
  assets,
  areaSummaryLabel,
}) => {
  const logPrint = useLogQrPrint();
  const [qrImages, setQrImages] = useState<Record<string, string>>({});
  const [generating, setGenerating] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [printing, setPrinting] = useState(false);

  useEffect(() => {
    if (!open) return;
    document.body.classList.add('printing-qr-sheet');
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => {
      document.body.classList.remove('printing-qr-sheet');
      window.removeEventListener('keydown', handleKey);
    };
  }, [open, onClose]);

  useEffect(() => {
    if (!open || assets.length === 0) return;
    let active = true;
    const run = async () => {
      setGenerating(true);
      try {
        const collected: Record<string, string> = {};
        const batchSize = 24;
        for (let i = 0; i < assets.length; i += batchSize) {
          if (!active) return;
          const slice = assets.slice(i, i + batchSize);
          const entries = await Promise.all(
            slice.map(async (asset) => {
              const payload = buildMachineIssueQrUrl(
                asset.id || asset.asset_code || asset.asset_name
              );
              const url = await generateQrDataUrl(payload, 280);
              return [asset.id, url] as const;
            })
          );
          for (const [id, url] of entries) {
            collected[id] = url;
          }
        }
        if (active) setQrImages(collected);
      } finally {
        if (active) setGenerating(false);
      }
    };
    void run();
    return () => {
      active = false;
    };
  }, [open, assets]);

  const pages = useMemo(() => chunkQrAssets(assets, QR_A4_STICKERS_PER_PAGE), [assets]);

  if (!open) return null;

  const handlePrint = async () => {
    if (printing || assets.length === 0) return;
    setPrinting(true);
    try {
      await logPrint.mutateAsync({
        labelType: 'MESIN_50MM',
        items: assets.slice(0, 100).map((asset) => ({
          asset_id: asset.id,
          item_code: asset.asset_code || asset.asset_name,
          item_name: asset.asset_name,
          lokasi: asset.lokasi || areaSummaryLabel,
          jumlah_label: 1,
        })),
      });
    } catch (err) {
      console.warn('[PM QR A4 Print] Gagal mencatat log cetak:', err);
    } finally {
      setPrinting(false);
      window.setTimeout(() => window.print(), 60);
    }
  };

  const handleDownloadPdf = async () => {
    if (downloadingPdf || assets.length === 0) return;
    setDownloadingPdf(true);
    try {
      await downloadAssetQrStickersA4Pdf(assets, areaSummaryLabel);
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Gagal membuat file PDF stiker QR A4.');
    } finally {
      setDownloadingPdf(false);
    }
  };

  const content = (
    <div
      className="qr-print-portal-root fixed inset-0 z-[1050] bg-slate-900/45 dark:bg-black/75 backdrop-blur-xs flex flex-col overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label={`Stiker QR A4 — ${areaSummaryLabel}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {/* @page margin: 0 + padding internal lembar A4 mencegah header/footer URL browser */}
      <style>{`
        .pm-qr-a4-page {
          width: 210mm;
          min-height: 297mm;
          padding: 10mm;
          box-sizing: border-box;
          background: #ffffff;
          color: #000000;
          -webkit-print-color-adjust: exact !important;
          print-color-adjust: exact !important;
        }
        .pm-qr-a4-grid {
          display: grid;
          grid-template-columns: repeat(3, 1fr);
          gap: 4.5mm 5mm;
        }
        .pm-qr-a4-sticker {
          height: 63.5mm;
          box-sizing: border-box;
          break-inside: avoid;
          page-break-inside: avoid;
        }
        @media print {
          @page {
            size: A4 portrait;
            margin: 0;
          }
          html, body {
            background: #ffffff !important;
            margin: 0 !important;
            padding: 0 !important;
          }
          .pm-qr-a4-stack {
            display: block !important;
            gap: 0 !important;
            padding: 0 !important;
            margin: 0 !important;
          }
          .pm-qr-a4-page {
            width: 210mm !important;
            min-height: 296mm !important;
            height: 296mm !important;
            padding: 10mm !important;
            margin: 0 !important;
            box-shadow: none !important;
            border-radius: 0 !important;
            overflow: hidden !important;
          }
          .pm-qr-a4-page-break {
            break-before: page !important;
            page-break-before: always !important;
          }
        }
      `}</style>

      {/* Toolbar Preview (No-Print) */}
      <div className="no-print bg-white dark:bg-[#152033] border-b border-slate-200 dark:border-slate-700/60 px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-amber-50 dark:bg-[#f59e0b]/15 border border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300 flex items-center justify-center shrink-0">
            <QrCode className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc] truncate">
              Stiker QR A4 Mesin / Aset — {areaSummaryLabel}
            </h3>
            <p className="text-[11px] text-[#475569] dark:text-slate-400">
              {assets.length} aset · {pages.length} lembar A4 (12 stiker/halaman · QR, gedung &amp; nama mesin)
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] cursor-pointer transition-colors"
          >
            <X className="w-3.5 h-3.5" />
            Tutup
          </button>
          <button
            type="button"
            onClick={handleDownloadPdf}
            disabled={generating || downloadingPdf || assets.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-[#1e293b] border border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-[#f59e0b]/25 disabled:opacity-50 cursor-pointer transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            {downloadingPdf ? 'Membuat PDF...' : 'Unduh PDF (A4)'}
          </button>
          <button
            type="button"
            onClick={handlePrint}
            disabled={generating || printing || assets.length === 0}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl text-xs font-bold bg-[#f59e0b] hover:bg-[#d97706] dark:hover:bg-[#fbbf24] text-[#0B0D12] hover:brightness-105 active:scale-[0.98] disabled:opacity-50 cursor-pointer transition-colors"
          >
            <Printer className="w-3.5 h-3.5" />
            {printing ? 'Menyiapkan...' : 'Cetak A4'}
          </button>
        </div>
      </div>

      {/* Lembar Pratinjau Putih A4 */}
      <div className="qr-print-scroll-body flex-1 overflow-auto p-4 sm:p-6">
        {assets.length === 0 ? (
          <div className="max-w-md mx-auto bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 rounded-2xl p-8 text-center text-xs text-[#475569] dark:text-slate-400">
            Tidak ada mesin/aset pada cakupan area yang dipilih.
          </div>
        ) : (
          <div className="pm-qr-a4-stack flex flex-col items-center gap-6">
            {pages.map((pageAssets, pageIdx) => (
              <div
                key={`qr-page-${pageIdx}`}
                className={`pm-qr-a4-page print-sheet-white shadow-2xl rounded-sm ${
                  pageIdx > 0 ? 'pm-qr-a4-page-break' : ''
                }`}
              >
                {/* Header Halaman A4 Bersih */}
                <div className="flex items-center justify-between border-b border-slate-400 pb-1.5 mb-3">
                  <div className="text-[9pt] font-bold uppercase tracking-wide text-slate-900 truncate pr-2">
                    STIKER QR MESIN / ASET — {areaSummaryLabel}
                  </div>
                  <div className="text-[7.5pt] text-slate-600 shrink-0 tabular-nums">
                    PT Laukita Bersama Indonesia · Hal {pageIdx + 1} / {pages.length}
                  </div>
                </div>

                {/* Grid Stiker 3 x 4 */}
                <div className="pm-qr-a4-grid">
                  {pageAssets.map((asset) => {
                    const qrSrc = qrImages[asset.id];
                    const buildingName =
                      (asset.gedung_area || '').trim() ||
                      (asset.lokasi || '').trim() ||
                      (asset.facility || '').trim() ||
                      'LBI';

                    return (
                      <div
                        key={asset.id}
                        className="pm-qr-a4-sticker border border-slate-900 rounded-md bg-white text-black px-2.5 py-2.5 flex flex-col items-center justify-center gap-1.5 text-center overflow-hidden"
                      >
                        <div className="flex items-center justify-center shrink-0">
                          {generating || !qrSrc ? (
                            <SkeletonBlock className="w-[38mm] h-[38mm]" />
                          ) : (
                            <img
                              src={qrSrc}
                              alt={`QR ${asset.asset_name}`}
                              className="w-[38mm] h-[38mm] object-contain block"
                            />
                          )}
                        </div>

                        <div className="w-full space-y-0.5">
                          <p className="text-[8pt] font-semibold text-slate-700 leading-tight truncate">
                            {buildingName}
                          </p>
                          <p className="text-[8.5pt] font-bold text-black leading-tight line-clamp-2 break-words">
                            {asset.asset_name}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );

  if (typeof document === 'undefined') return content;
  return createPortal(content, document.body);
};
