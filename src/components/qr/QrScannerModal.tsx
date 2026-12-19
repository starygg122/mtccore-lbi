import React, { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Html5Qrcode } from 'html5-qrcode';
import { ParsedQrPayload, parseQrScanPayload } from '../../lib/qrUtils';
import { FlaticonIcon } from '../ui/FlaticonIcon';
import { TactileButton } from '../ui/MotionPrimitives';

interface QrScannerModalProps {
  open: boolean;
  onClose: () => void;
  onDetected: (parsed: ParsedQrPayload) => void;
  title?: string;
}

export const QrScannerModal: React.FC<QrScannerModalProps> = ({
  open,
  onClose,
  onDetected,
  title = 'Scan QR Mesin / Sparepart',
}) => {
  const regionId = useId().replace(/:/g, '_');
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const onDetectedRef = useRef(onDetected);
  const onCloseRef = useRef(onClose);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [manualCode, setManualCode] = useState('');

  useEffect(() => {
    onDetectedRef.current = onDetected;
    onCloseRef.current = onClose;
  }, [onDetected, onClose]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    let started = false;

    const startScanner = async () => {
      await new Promise((r) => setTimeout(r, 80));
      if (!active) return;

      const hostEl = document.getElementById(regionId);
      if (!hostEl) return;

      setCameraError(null);
      try {
        const scanner = new Html5Qrcode(regionId);
        scannerRef.current = scanner;
        await scanner.start(
          { facingMode: 'environment' },
          { fps: 10, qrbox: { width: 220, height: 220 } },
          (decodedText) => {
            if (!active) return;
            const parsed = parseQrScanPayload(decodedText);
            void scanner
              .stop()
              .then(() => scanner.clear())
              .catch(() => undefined);
            onDetectedRef.current(parsed);
            onCloseRef.current();
          },
          () => {
            // frame without QR — ignore silently
          }
        );
        started = true;
      } catch (err: unknown) {
        if (!active) return;
        const msg = err instanceof Error ? err.message : 'Kamera tidak tersedia atau izin ditolak.';
        setCameraError(msg);
      }
    };

    void startScanner();

    return () => {
      active = false;
      const sc = scannerRef.current;
      scannerRef.current = null;
      if (sc) {
        if (started) {
          void sc
            .stop()
            .then(() => sc.clear())
            .catch(() => undefined);
        } else {
          try {
            sc.clear();
          } catch {
            // ignore
          }
        }
      }
    };
  }, [open, regionId]);

  if (!open) return null;

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualCode.trim()) return;
    onDetected(parseQrScanPayload(manualCode));
    setManualCode('');
    onClose();
  };

  const content = (
    <div
      className="fixed inset-0 z-[120] bg-slate-900/45 dark:bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="bg-white dark:bg-[#152033] border border-amber-400/60 dark:border-[#f59e0b]/40 rounded-2xl max-w-md w-full overflow-hidden shadow-[var(--shadow-luxury-popover)]">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-700/60 flex items-center justify-between gap-2 bg-slate-100 dark:bg-[#1e293b]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-amber-50 dark:bg-[#f59e0b]/15 border border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300 flex items-center justify-center shrink-0">
              <FlaticonIcon name="barcode-read" variant="sr" size="md" />
            </div>
            <div className="min-w-0">
              <h3 className="text-xs font-bold text-[#0f172a] dark:text-[#f8fafc] truncate">{title}</h3>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="luxury-tactile w-8 h-8 rounded-xl bg-slate-100/80 dark:bg-white/[0.05] hover:bg-slate-100 dark:hover:bg-white/[0.08] text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] flex items-center justify-center cursor-pointer"
          >
            <FlaticonIcon name="cross-small" size="md" />
          </button>
        </div>

        <div className="p-4 space-y-4">
          <div className="rounded-xl overflow-hidden bg-[#f8fafc] dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700/60 min-h-[240px] flex items-center justify-center relative">
            <div id={regionId} className="w-full" />
            {cameraError && (
              <div className="absolute inset-0 p-4 flex flex-col items-center justify-center text-center bg-slate-50/95 dark:bg-[#0b1220]/95 gap-2">
                <FlaticonIcon name="camera" size="xl" className="text-amber-700 dark:text-amber-400" />
                <p className="text-xs font-semibold text-amber-800 dark:text-amber-300">Kamera QR tidak dapat dibuka</p>
                <p className="text-[11px] text-[#475569] dark:text-slate-400 max-w-xs">{cameraError}</p>
              </div>
            )}
          </div>

          <form onSubmit={handleManualSubmit} className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-700/60">
            <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block">
              Atau ketik / tempel Kode Mesin / URL QR secara manual:
            </label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={manualCode}
                onChange={(e) => setManualCode(e.target.value)}
                placeholder="Mis. MSN-001 atau URL scan..."
                className="luxury-input flex-1 px-3 py-2 rounded-xl text-xs font-mono"
              />
              <TactileButton type="submit" variant="gold" className="px-3.5 py-2 text-xs">
                Proses
              </TactileButton>
            </div>
          </form>
        </div>
      </div>
    </div>
  );

  if (typeof document === 'undefined') return content;
  return createPortal(content, document.body);
};
