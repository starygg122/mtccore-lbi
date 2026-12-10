import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Asset } from '../../../hooks/useCmmsQueries';
import { FlaticonIcon } from '../../../components/ui/FlaticonIcon';

interface EquipmentHybridInputProps {
  assets: Asset[];
  value: string;
  assetId: string | null;
  disabled?: boolean;
  placeholder?: string;
  onChange: (mesinUnit: string, assetId: string | null) => void;
}

/**
 * Searchable Select ke Master Equipment (`master_assets`) + dukungan ketik manual
 * untuk unit baru / proyek. Dropdown dirender lewat Portal agar tidak terpotong scroll tabel.
 */
export const EquipmentHybridInput: React.FC<EquipmentHybridInputProps> = ({
  assets,
  value,
  assetId,
  disabled = false,
  placeholder = 'Cari mesin atau ketik manual',
  onChange,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const dropdownRef = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number; width: number }>({
    top: 0,
    left: 0,
    width: 240,
  });

  const filteredAssets = useMemo(() => {
    const q = value.trim().toLowerCase();
    const list = q
      ? assets.filter(
          (a) =>
            a.asset_code.toLowerCase().includes(q) ||
            a.asset_name.toLowerCase().includes(q) ||
            (a.lokasi || '').toLowerCase().includes(q) ||
            (a.area_zone || '').toLowerCase().includes(q)
        )
      : assets;
    return list.slice(0, 40);
  }, [assets, value]);

  const updatePosition = () => {
    const el = inputRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const dropWidth = Math.max(rect.width, 260);
    const maxLeft = Math.max(8, window.innerWidth - dropWidth - 8);
    setCoords({
      top: rect.bottom + 4,
      left: Math.min(rect.left, maxLeft),
      width: dropWidth,
    });
  };

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, value]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (inputRef.current?.contains(target) || dropdownRef.current?.contains(target)) return;
      setOpen(false);
    };
    const handleScrollOrResize = () => updatePosition();
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('resize', handleScrollOrResize);
    window.addEventListener('scroll', handleScrollOrResize, true);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('resize', handleScrollOrResize);
      window.removeEventListener('scroll', handleScrollOrResize, true);
    };
  }, [open]);

  return (
    <div className="relative w-full">
      <div className="relative flex items-center">
        <input
          ref={inputRef}
          type="text"
          value={value}
          disabled={disabled}
          onFocus={() => {
            if (!disabled) setOpen(true);
          }}
          onChange={(e) => {
            const next = e.target.value;
            onChange(next, null);
            if (!open) setOpen(true);
          }}
          placeholder={placeholder}
          className={`luxury-input w-full pl-2.5 pr-7 py-1.5 rounded-lg text-xs ${
            assetId ? 'border-emerald-500/40' : ''
          }`}
        />
        <button
          type="button"
          tabIndex={-1}
          disabled={disabled}
          onClick={() => {
            if (disabled) return;
            setOpen((prev) => !prev);
            inputRef.current?.focus();
          }}
          aria-label="Pilih dari Master Equipment"
          className="absolute right-1.5 p-1 text-[#71717A] hover:text-[#E8C670] cursor-pointer disabled:opacity-40"
        >
          <FlaticonIcon name="angle-small-down" size="xs" />
        </button>
      </div>

      {open &&
        !disabled &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={dropdownRef}
            style={{
              top: `${coords.top}px`,
              left: `${coords.left}px`,
              width: `${coords.width}px`,
            }}
            className="fixed z-[1100] max-h-60 overflow-y-auto rounded-xl bg-[#181C26] border border-white/[0.12] shadow-2xl p-1.5 lenis-scroller"
          >
            {value.trim() && !assetId && (
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onChange(value.trim(), null);
                  setOpen(false);
                }}
                className="w-full text-left px-2.5 py-1.5 rounded-lg text-[11px] text-[#F3DC99] hover:bg-[#D4AF37]/15 flex items-center gap-1.5 cursor-pointer mb-1 border-b border-white/[0.06]"
              >
                <FlaticonIcon name="edit" size="xs" />
                <span className="truncate">Gunakan manual: &quot;{value.trim()}&quot;</span>
              </button>
            )}

            {filteredAssets.length === 0 ? (
              <div className="px-2.5 py-2 text-[11px] text-[#71717A]">
                Tidak ada di Master Equipment — tekan lanjut untuk input manual.
              </div>
            ) : (
              filteredAssets.map((asset) => {
                const label = `${asset.asset_name} (${asset.asset_code})`;
                const selected = assetId === asset.id;
                return (
                  <button
                    key={asset.id}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      onChange(label, asset.id);
                      setOpen(false);
                    }}
                    className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs transition-colors cursor-pointer ${
                      selected
                        ? 'bg-[#D4AF37]/20 text-[#F3DC99]'
                        : 'text-[#E4E4E7] hover:bg-white/[0.06]'
                    }`}
                  >
                    <div className="font-medium truncate">{asset.asset_name}</div>
                    <div className="text-[10px] text-[#A1A1AA] font-mono truncate">
                      {asset.asset_code} · {asset.lokasi || asset.facility}
                    </div>
                  </button>
                );
              })
            )}
          </div>,
          document.body
        )}
    </div>
  );
};
