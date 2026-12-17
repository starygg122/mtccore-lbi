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
  getAssetRoomSubtitle,
  getSafeAssetDisplayCode,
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
              const payload = buildMachineIssueQrUrl(asset.asset_code || asset.asset_name);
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
      className="qr-print-portal-root fixed inset-0 z-[1050] bg-black/80 backdrop-blur-xs flex flex-col overflow-hidden"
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
      <div className="no-print bg-[#0E1117] border-b border-white/[0.08] px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-[#D4AF37]/15 border border-[#D4AF37]/35 text-[#F3DC99] flex items-center justify-center shrink-0">
            <QrCode className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-[#F8FAFC] truncate">
              Stiker QR A4 Mesin / Aset — {areaSummaryLabel}
            </h3>
            <p className="text-[11px] text-[#A1A1AA]">
              {assets.length} aset · {pages.length} lembar A4 (12 stiker/halaman · tanpa hex ID &amp; URL)
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-[#141821] border border-white/[0.1] text-[#A1A1AA] hover:text-[#F8FAFC] cursor-pointer transition-colors"
          >
            <X className="w-3.5 h-3.5" />
            Tutup
          </button>
          <button
            type="button"
            onClick={handleDownloadPdf}
            disabled={generating || downloadingPdf || assets.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-[#141821] border border-[#D4AF37]/40 text-[#F3DC99] hover:bg-[#D4AF37]/15 disabled:opacity-50 cursor-pointer transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            {downloadingPdf ? 'Membuat PDF...' : 'Unduh PDF (A4)'}
          </button>
          <button
            type="button"
            onClick={handlePrint}
            disabled={generating || printing || assets.length === 0}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl text-xs font-bold bg-gradient-to-br from-[#F3DC99] via-[#D4AF37] to-[#A67C2E] text-[#0B0D12] hover:brightness-105 active:scale-[0.98] disabled:opacity-50 cursor-pointer transition-all"
          >
            <Printer className="w-3.5 h-3.5" />
            {printing ? 'Menyiapkan...' : 'Cetak A4'}
          </button>
        </div>
      </div>

      {/* Lembar Pratinjau Putih A4 */}
      <div className="qr-print-scroll-body flex-1 overflow-auto p-4 sm:p-6">
        {assets.length === 0 ? (
          <div className="max-w-md mx-auto bg-[#0E1117] border border-white/[0.08] rounded-2xl p-8 text-center text-xs text-[#A1A1AA]">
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
                    const safeCode = getSafeAssetDisplayCode(asset);
                    const roomSub = getAssetRoomSubtitle(asset);
                    const metaLine = [safeCode, roomSub].filter(Boolean).join(' · ');

                    return (
                      <div
                        key={asset.id}
                        className="pm-qr-a4-sticker border border-slate-900 rounded-md bg-white text-black px-2 py-1.5 flex flex-col items-center justify-between text-center overflow-hidden"
                      >
                        <div className="w-full border-b border-slate-300 pb-1 flex items-center justify-between gap-1 text-[6.5pt]">
                          <span className="font-bold text-slate-900 shrink-0">PT LBI • MTC</span>
                          <span className="text-slate-600 truncate">{asset.lokasi || 'LBI'}</span>
                        </div>

                        <div className="my-auto py-0.5 flex items-center justify-center">
                          {generating || !qrSrc ? (
                            <SkeletonBlock className="w-[30mm] h-[30mm]" />
                          ) : (
                            <img
                              src={qrSrc}
                              alt={`QR ${asset.asset_name}`}
                              className="w-[31mm] h-[31mm] object-contain block"
                            />
                          )}
                        </div>

                        <div className="w-full space-y-0.5">
                          <p className="text-[7.5pt] font-bold text-black leading-tight line-clamp-2 break-words">
                            {asset.asset_name}
                          </p>
                          {metaLine && (
                            <p className="text-[5.8pt] text-slate-600 leading-tight truncate">
                              {metaLine}
                            </p>
                          )}
                          <p className="text-[5.5pt] font-bold uppercase tracking-wider text-slate-800 border-t border-slate-200 pt-0.5">
                            SCAN LAPOR MASALAH / CEK PM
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
