import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  buildMachineIssueQrUrl,
  buildSparepartQrPayload,
  generateQrDataUrl,
} from '../../lib/qrUtils';
import { useLogQrPrint } from '../../hooks/useMasterDatabaseQueries';
import { FlaticonIcon } from '../ui/FlaticonIcon';
import { TactileButton } from '../ui/MotionPrimitives';
import { SkeletonBlock } from '../ui/SkeletonShimmer';

export interface QrPrintableItem {
  id: string;
  asset_id?: string | null;
  sparepart_id?: string | null;
  code: string;
  name: string;
  subLabel?: string;
  lokasi?: string;
}

interface QrLabelPrintModalProps {
  open: boolean;
  onClose: () => void;
  preset: 'MESIN_50MM' | 'SPAREPART_35MM';
  items: QrPrintableItem[];
}

export const QrLabelPrintModal: React.FC<QrLabelPrintModalProps> = ({
  open,
  onClose,
  preset,
  items,
}) => {
  const logPrint = useLogQrPrint();
  const [copiesMap, setCopiesMap] = useState<Record<string, number>>({});
  const [qrImages, setQrImages] = useState<Record<string, string>>({});
  const [generating, setGenerating] = useState(false);
  const [printing, setPrinting] = useState(false);

  const isMachine = preset === 'MESIN_50MM';

  useEffect(() => {
    if (!open) return;
    document.body.classList.add('printing-qr-sheet');
    return () => {
      document.body.classList.remove('printing-qr-sheet');
    };
  }, [open]);

  useEffect(() => {
    if (!open || items.length === 0) return;
    let active = true;
    const buildAll = async () => {
      setGenerating(true);
      try {
        const entries = await Promise.all(
          items.map(async (item) => {
            const payload = isMachine
              ? buildMachineIssueQrUrl(item.code)
              : buildSparepartQrPayload({ id_item: item.subLabel, part_code: item.code });
            const url = await generateQrDataUrl(payload, isMachine ? 260 : 200);
            return [item.id, url] as const;
          })
        );
        if (active) {
          setQrImages(Object.fromEntries(entries));
        }
      } finally {
        if (active) setGenerating(false);
      }
    };
    void buildAll();
    return () => {
      active = false;
    };
  }, [open, items, isMachine]);

  const expandedLabels = useMemo(() => {
    const out: Array<{ item: QrPrintableItem; copyIndex: number }> = [];
    items.forEach((item) => {
      const count = Math.max(1, Math.min(24, copiesMap[item.id] ?? 1));
      for (let i = 0; i < count; i += 1) {
        out.push({ item, copyIndex: i });
      }
    });
    return out;
  }, [items, copiesMap]);

  if (!open) return null;

  const handlePrint = async () => {
    if (expandedLabels.length === 0 || printing) return;
    setPrinting(true);
    try {
      await logPrint.mutateAsync({
        labelType: preset,
        items: items.map((item) => ({
          asset_id: item.asset_id || null,
          sparepart_id: item.sparepart_id || null,
          item_code: item.code,
          item_name: item.name,
          lokasi: item.lokasi || item.subLabel || '',
          jumlah_label: Math.max(1, Math.min(24, copiesMap[item.id] ?? 1)),
        })),
      });
    } catch (err) {
      console.warn('[QR Print Log] Gagal mencatat log cetak:', err);
    } finally {
      setPrinting(false);
      setTimeout(() => {
        window.print();
      }, 60);
    }
  };

  const content = (
    <div
      className="qr-print-portal-root fixed inset-0 z-[1050] bg-black/80 backdrop-blur-xs flex flex-col overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label={isMachine ? 'Cetak Label QR Mesin 50x50 mm' : 'Cetak Label QR Sparepart 35x35 mm'}
    >
      {/* Toolbar Modal (Disembunyikan saat @media print) */}
      <div className="no-print bg-[#0E1117] border-b border-white/[0.08] px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-[#D4AF37]/15 border border-[#D4AF37]/35 text-[#F3DC99] flex items-center justify-center">
            <FlaticonIcon name="qrcode" variant="sr" size="md" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-[#F8FAFC]">
              {isMachine
                ? 'Cetak Label QR Mesin (Presisi 50 × 50 mm)'
                : 'Cetak Label QR Sparepart (Presisi 35 × 35 mm)'}
            </h3>
            <p className="text-[11px] text-[#A1A1AA]">
              {items.length} item dipilih • Total {expandedLabels.length} stiker label • White-Paper Override aktif
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <TactileButton
            variant="secondary"
            onClick={onClose}
            icon="cross-small"
            className="px-3.5 py-2 text-xs"
          >
            Tutup
          </TactileButton>
          <TactileButton
            variant="gold"
            onClick={handlePrint}
            disabled={generating || printing || expandedLabels.length === 0}
            icon="print"
            iconVariant="sr"
            className="px-4 py-2 text-xs"
          >
            {printing ? 'Menyiapkan...' : `Cetak ${expandedLabels.length} Label`}
          </TactileButton>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 sm:p-6 flex flex-col lg:flex-row gap-5">
        {/* Pengaturan Jumlah Salinan per Item (no-print) */}
        <div className="no-print lg:w-72 shrink-0 bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 space-y-3 h-fit">
          <p className="text-xs font-semibold text-[#E8C670]">
            Salinan per label
          </p>
          <div className="space-y-2 max-h-96 overflow-y-auto pr-1 lenis-scroller">
            {items.map((item) => {
              const count = copiesMap[item.id] ?? 1;
              return (
                <div
                  key={item.id}
                  className="p-2.5 rounded-xl bg-[#141821] border border-white/[0.06] flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-mono font-bold text-[#F3DC99] truncate">
                      {item.code}
                    </p>
                    <p className="text-[11px] text-[#A1A1AA] truncate">{item.name}</p>
                  </div>
                  <input
                    type="number"
                    min={1}
                    max={24}
                    value={count}
                    onChange={(e) =>
                      setCopiesMap((prev) => ({
                        ...prev,
                        [item.id]: Math.max(1, Math.min(24, Number(e.target.value) || 1)),
                      }))
                    }
                    className="luxury-input w-14 px-2 py-1 rounded-lg text-xs font-bold text-center"
                  />
                </div>
              );
            })}
          </div>
          <p className="text-[10px] text-[#71717A] leading-relaxed">
            Pastikan skala cetak browser disetel ke <strong>100% (Actual Size)</strong> dan margin{' '}
            <strong>Default/Minimal</strong> agar ukuran fisik {isMachine ? '50×50 mm' : '35×35 mm'} akurat.
          </p>
        </div>

        {/* Kanvas Pratinjau Putih Bersih (`print-sheet-white`) */}
        <div className="flex-1 flex justify-center">
          <div className="print-sheet-white bg-white text-black rounded-2xl p-4 sm:p-6 shadow-2xl w-fit h-fit">
            {generating ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 p-4">
                <SkeletonBlock className="w-36 h-36" />
                <SkeletonBlock className="w-36 h-36" />
                <SkeletonBlock className="w-36 h-36" />
              </div>
            ) : (
              <div
                className="flex flex-wrap gap-[3mm] justify-start"
                style={{ maxWidth: '190mm' }}
              >
                {expandedLabels.map(({ item, copyIndex }) => {
                  const qrSrc = qrImages[item.id];
                  if (isMachine) {
                    return (
                      <div
                        key={`${item.id}-${copyIndex}`}
                        className="qr-label-50mm border border-slate-900 bg-white text-black p-[2mm] flex flex-col items-center justify-between text-center overflow-hidden"
                        style={{ width: '50mm', height: '50mm', boxSizing: 'border-box' }}
                      >
                        <div className="w-full border-b border-slate-800 pb-[0.8mm] flex items-center justify-between text-[7pt] font-bold tracking-tight">
                          <span>PT LBI • MTC</span>
                          <span className="truncate max-w-[24mm]">{item.lokasi || 'LBI'}</span>
                        </div>

                        {qrSrc && (
                          <img
                            src={qrSrc}
                            alt={`QR ${item.code}`}
                            className="object-contain"
                            style={{ width: '26mm', height: '26mm' }}
                          />
                        )}

                        <div className="w-full space-y-[0.35mm]">
                          <p
                            className={`font-mono font-bold ${
                              item.code.length > 26
                                ? 'text-[5.4pt] leading-tight break-all'
                                : item.code.length > 20
                                ? 'text-[6pt] leading-tight break-all'
                                : 'text-[8.5pt] leading-none truncate'
                            }`}
                          >
                            {item.code}
                          </p>
                          <p className="text-[6.4pt] font-semibold leading-tight line-clamp-1">
                            {item.name}
                          </p>
                          {item.subLabel && (
                            <p className="text-[5.4pt] text-slate-700 leading-tight truncate">
                              {item.subLabel}
                            </p>
                          )}
                          <p className="text-[5.5pt] font-bold uppercase tracking-wider border-t border-slate-300 pt-[0.4mm]">
                            SCAN LAPOR MASALAH
                          </p>
                        </div>
                      </div>
                    );
                  }

                  return (
                    <div
                      key={`${item.id}-${copyIndex}`}
                      className="qr-label-35mm border border-slate-900 bg-white text-black p-[1.5mm] flex flex-col items-center justify-between text-center overflow-hidden"
                      style={{ width: '35mm', height: '35mm', boxSizing: 'border-box' }}
                    >
                      <div className="w-full flex items-center justify-between text-[5.5pt] font-bold border-b border-slate-300 pb-[0.4mm]">
                        <span className="truncate">{item.subLabel || 'PART'}</span>
                        <span className="truncate max-w-[14mm]">{item.lokasi || '-'}</span>
                      </div>

                      {qrSrc && (
                        <img
                          src={qrSrc}
                          alt={`QR ${item.code}`}
                          className="object-contain"
                          style={{ width: '17mm', height: '17mm' }}
                        />
                      )}

                      <div className="w-full">
                        <p className="font-mono font-extrabold text-[7pt] leading-none truncate">
                          {item.code}
                        </p>
                        <p className="text-[5.5pt] font-semibold leading-tight line-clamp-2 mt-[0.4mm]">
                          {item.name}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );

  if (typeof document === 'undefined') return content;
  return createPortal(content, document.body);
};
