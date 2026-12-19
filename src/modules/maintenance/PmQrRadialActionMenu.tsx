import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { FlaticonIcon, type FlaticonName } from '../../components/ui/FlaticonIcon';

export type RadialQrActionKey = 'print' | 'copy' | 'open' | 'edit' | 'regenerate' | 'delete';

interface RadialActionItem {
  key: RadialQrActionKey;
  label: string;
  icon: FlaticonName;
  angleDeg: number;
  tone: 'default' | 'gold' | 'danger';
  adminOnly?: boolean;
}

const RADIAL_RADIUS = 62; // Compact circle radius (56px–68px)
const BTN_SIZE = 36; // w-9 h-9 (36px)
const RING_SIZE = RADIAL_RADIUS * 2 + 44; // 168px -> margin simetris 4px di luar seluruh 6 ikon

const RADIAL_ITEMS: RadialActionItem[] = [
  { key: 'print', label: 'Cetak QR', icon: 'print', angleDeg: -90, tone: 'gold' },
  { key: 'copy', label: 'Salin Link', icon: 'link-alt', angleDeg: -30, tone: 'default' },
  { key: 'open', label: 'Buka', icon: 'arrow-up-right-from-square', angleDeg: 30, tone: 'default' },
  { key: 'edit', label: 'Ubah', icon: 'pencil', angleDeg: 90, tone: 'default', adminOnly: true },
  {
    key: 'regenerate',
    label: 'Ganti Kode',
    icon: 'refresh',
    angleDeg: 150,
    tone: 'default',
    adminOnly: true,
  },
  {
    key: 'delete',
    label: 'Hapus',
    icon: 'trash',
    angleDeg: 210,
    tone: 'danger',
    adminOnly: true,
  },
];

interface PmQrRadialActionMenuProps {
  open: boolean;
  anchorRect: { centerX: number; centerY: number } | null;
  canManage: boolean;
  onClose: () => void;
  onAction: (action: RadialQrActionKey) => void;
}

/**
 * Compact Radial Action Menu (radius 62px, 6 ikon simetris 60°):
 * - Dirender lewat Portal z-[115] dengan deteksi tepi viewport agar tidak terpotong overflow tabel
 * - Tombol tengah berubah menjadi ikon X (Exit)
 * - Awal terbuka: ikon saja; saat hover: spring bounce (scale 1.15) + pill label nama aksi
 */
export const PmQrRadialActionMenu: React.FC<PmQrRadialActionMenuProps> = ({
  open,
  anchorRect,
  canManage,
  onClose,
  onAction,
}) => {
  const [hoveredKey, setHoveredKey] = useState<RadialQrActionKey | null>(null);
  const activeHoveredKey = open ? hoveredKey : null;

  const handleClose = () => {
    setHoveredKey(null);
    onClose();
  };

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setHoveredKey(null);
        onClose();
      }
    };
    const handleScrollOrResize = () => {
      setHoveredKey(null);
      onClose();
    };
    window.addEventListener('keydown', handleKey);
    window.addEventListener('resize', handleScrollOrResize);
    window.addEventListener('scroll', handleScrollOrResize, true);
    return () => {
      window.removeEventListener('keydown', handleKey);
      window.removeEventListener('resize', handleScrollOrResize);
      window.removeEventListener('scroll', handleScrollOrResize, true);
    };
  }, [open, onClose]);

  if (typeof document === 'undefined') return null;

  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const edgePad = 124;
  const cx = anchorRect
    ? Math.max(edgePad, Math.min(anchorRect.centerX, vw - edgePad))
    : vw / 2;
  const cy = anchorRect
    ? Math.max(edgePad, Math.min(anchorRect.centerY, vh - edgePad))
    : vh / 2;

  return createPortal(
    <AnimatePresence>
      {open && anchorRect && (
        <div
          className="fixed inset-0 z-[115]"
          role="menu"
          aria-label="Menu Aksi Radial QR Monitoring"
          onClick={handleClose}
        >
          {/* Backdrop sangat halus agar klik di luar menutup menu */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.14 }}
            className="fixed inset-0 bg-black/25 backdrop-blur-[1px]"
          />

          {/* Pusat Radial Menu — titik origin 0x0 tepat di (cx, cy) agar 100% konsentris */}
          <div
            style={{ left: `${cx}px`, top: `${cy}px`, width: 0, height: 0 }}
            className="fixed"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Ring Orbit Halus (Konsentris tepat di 0,0) */}
            <motion.div
              initial={{ opacity: 0, scale: 0.45 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.45 }}
              transition={{ type: 'spring', stiffness: 420, damping: 26 }}
              style={{
                width: `${RING_SIZE}px`,
                height: `${RING_SIZE}px`,
                left: `${-RING_SIZE / 2}px`,
                top: `${-RING_SIZE / 2}px`,
              }}
              className="pointer-events-none absolute rounded-full bg-white/92 dark:bg-[#152033]/92 border border-amber-400/60 dark:border-[#f59e0b]/40 shadow-[0_14px_40px_rgba(0,0,0,0.75)] backdrop-blur-md"
            />

            {/* 6 Item Ikon Simetris (Interval 60°, origin tepat di 0,0) */}
            {RADIAL_ITEMS.map((item, idx) => {
              const rad = (item.angleDeg * Math.PI) / 180;
              const x = Number((Math.cos(rad) * RADIAL_RADIUS).toFixed(2));
              const y = Number((Math.sin(rad) * RADIAL_RADIUS).toFixed(2));
              const disabled = Boolean(item.adminOnly && !canManage);
              const isHovered = activeHoveredKey === item.key;

              // Posisi pill label ke arah luar sudut ikon agar tidak menutupi tombol tengah
              const labelSideClass =
                item.angleDeg === -90
                  ? 'bottom-full mb-2 left-1/2 -translate-x-1/2'
                  : item.angleDeg === 90
                    ? 'top-full mt-2 left-1/2 -translate-x-1/2'
                    : x > 0
                      ? 'left-full ml-2 top-1/2 -translate-y-1/2'
                      : 'right-full mr-2 top-1/2 -translate-y-1/2';

              const toneClass =
                item.tone === 'danger'
                  ? 'bg-rose-50 dark:bg-[#1D1116] border-rose-300 dark:border-rose-500/45 text-rose-700 dark:text-rose-300 hover:bg-rose-600 hover:text-white dark:hover:text-white hover:border-rose-500 dark:hover:border-rose-400'
                  : item.tone === 'gold'
                    ? 'bg-amber-50 dark:bg-[#1B1810] border-amber-400/70 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300 hover:bg-amber-500 hover:text-slate-950 hover:border-amber-500'
                    : 'bg-white dark:bg-[#1e293b] border-slate-300 dark:border-slate-700/60 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1E2534] hover:text-amber-800 dark:hover:text-amber-200 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55';

              return (
                <motion.div
                  key={item.key}
                  style={{
                    width: `${BTN_SIZE}px`,
                    height: `${BTN_SIZE}px`,
                    left: `${-BTN_SIZE / 2}px`,
                    top: `${-BTN_SIZE / 2}px`,
                  }}
                  initial={{ opacity: 0, x: 0, y: 0, scale: 0.3 }}
                  animate={{ opacity: 1, x, y, scale: 1 }}
                  exit={{ opacity: 0, x: 0, y: 0, scale: 0.3 }}
                  transition={{
                    type: 'spring',
                    stiffness: 460,
                    damping: 22,
                    delay: idx * 0.022,
                  }}
                  className={isHovered ? 'absolute z-30' : 'absolute z-10'}
                >
                  <div className="relative w-full h-full">
                    <motion.button
                      type="button"
                      role="menuitem"
                      disabled={disabled}
                      aria-label={item.label}
                      onMouseEnter={() => setHoveredKey(item.key)}
                      onMouseLeave={() =>
                        setHoveredKey((prev) => (prev === item.key ? null : prev))
                      }
                      onFocus={() => setHoveredKey(item.key)}
                      onBlur={() =>
                        setHoveredKey((prev) => (prev === item.key ? null : prev))
                      }
                      whileHover={
                        disabled
                          ? undefined
                          : {
                              scale: 1.15,
                              y: -2,
                              transition: { type: 'spring', stiffness: 520, damping: 14 },
                            }
                      }
                      whileTap={disabled ? undefined : { scale: 0.94 }}
                      onClick={() => {
                        if (disabled) return;
                        setHoveredKey(null);
                        onClose();
                        onAction(item.key);
                      }}
                      className={`w-9 h-9 rounded-full border shadow-md flex items-center justify-center transition-colors ${
                        disabled
                          ? 'opacity-35 cursor-not-allowed bg-slate-100 dark:bg-[#1e293b] border-slate-200 dark:border-slate-700/60 text-slate-500 dark:text-slate-400'
                          : `cursor-pointer ${toneClass}`
                      }`}
                    >
                      <FlaticonIcon
                        name={item.icon}
                        variant={isHovered ? 'sr' : 'rr'}
                        size="sm"
                      />
                    </motion.button>

                    {/* Pill Label Nama Aksi — hanya tampil saat ikon di-hover */}
                    <AnimatePresence>
                      {isHovered && (
                        <span
                          className={`pointer-events-none select-none absolute ${labelSideClass} z-30`}
                        >
                          <motion.span
                            initial={{ opacity: 0, scale: 0.88 }}
                            animate={{ opacity: 1, scale: 1 }}
                            exit={{ opacity: 0, scale: 0.88 }}
                            transition={{ duration: 0.13 }}
                            className={`block px-2.5 py-1 rounded-full text-[11px] font-semibold whitespace-nowrap shadow-lg border ${
                              item.tone === 'danger'
                                ? 'bg-rose-600 text-white dark:bg-rose-950/95 dark:text-rose-200 border-rose-500/70 dark:border-rose-500/50'
                                : 'bg-slate-900 text-white dark:bg-slate-900/95 border-slate-700 dark:border-white/15'
                            }`}
                          >
                            {item.label}
                            {disabled ? ' (Admin)' : ''}
                          </motion.span>
                        </span>
                      )}
                    </AnimatePresence>
                  </div>
                </motion.div>
              );
            })}

            {/* Tombol Tengah: Transisi mulus ke ikon X (Exit), konsentris tepat di 0,0 */}
            <motion.button
              type="button"
              aria-label="Tutup menu radial"
              style={{
                width: `${BTN_SIZE}px`,
                height: `${BTN_SIZE}px`,
                left: `${-BTN_SIZE / 2}px`,
                top: `${-BTN_SIZE / 2}px`,
              }}
              initial={{ rotate: -90, scale: 0.8 }}
              animate={{ rotate: 0, scale: 1 }}
              exit={{ rotate: 90, scale: 0.8 }}
              transition={{ type: 'spring', stiffness: 460, damping: 24 }}
              whileHover={{ scale: 1.08 }}
              whileTap={{ scale: 0.94 }}
              onClick={handleClose}
              className="absolute z-20 rounded-full bg-[#f59e0b] text-[#0B0D12] border border-[#F3DC99] shadow-lg flex items-center justify-center cursor-pointer"
            >
              <FlaticonIcon name="cross-small" variant="sr" size="md" />
            </motion.button>
          </div>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
};
