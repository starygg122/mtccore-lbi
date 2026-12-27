import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  useMasterBuildings,
  useMasterRooms,
} from '../../hooks/useActivityFr43Queries';
import {
  extractSupabaseErrorMessage,
  useSavePmQrMonitor,
  type PmQrMonitorRecord,
  type PmQrPeriodeType,
} from '../../hooks/usePmQrQueries';
import { MONTH_NAMES_ID, type PmDisplayMode } from '../../utils/pmScheduleEngine';
import {
  formatBuildingDropdownLabel,
  normalizeRoomCodeNoDash,
} from '../../lib/masterAutoNumber';
import {
  doesRoomBelongToBuilding,
  filterAndSortRoomsByBuilding,
  getRoomRangeLabel,
} from '../../lib/roomCascading';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { SearchableSelect } from '../../components/ui/SearchableSelect';

interface PmQrMonitorFormModalProps {
  open: boolean;
  onClose: () => void;
  editingRecord?: PmQrMonitorRecord | null;
  defaultYear?: number;
  defaultMonth?: number;
  defaultMode?: PmDisplayMode;
  onSaved?: (saved: PmQrMonitorRecord, isNew: boolean) => void;
}

const YEARS = [2024, 2025, 2026, 2027, 2028, 2029, 2030] as const;

interface FormValues {
  nama: string;
  periodeType: PmQrPeriodeType;
  bulan: number;
  tahun: number;
  buildingId: string; // '' => Semua Lokasi (pengunjung pilih)
  roomId: string; // '' => Semua Area / Ruangan
  mode: PmDisplayMode;
  bolehGantiMode: boolean;
  isActive: boolean;
}

function createInitialFormValues(
  editingRecord: PmQrMonitorRecord | null | undefined,
  defaultYear: number,
  defaultMonth: number,
  defaultMode: PmDisplayMode
): FormValues {
  if (editingRecord) {
    return {
      nama: editingRecord.nama,
      periodeType: editingRecord.periode_type,
      bulan: editingRecord.bulan || defaultMonth,
      tahun: editingRecord.tahun || defaultYear,
      buildingId: editingRecord.building_id || '',
      roomId: editingRecord.room_id || '',
      mode: editingRecord.mode,
      bolehGantiMode: editingRecord.boleh_ganti_mode,
      isActive: editingRecord.is_active,
    };
  }
  return {
    nama: '',
    periodeType: 'pilih_bulan',
    bulan: defaultMonth,
    tahun: defaultYear,
    buildingId: '',
    roomId: '',
    mode: defaultMode,
    bolehGantiMode: false,
    isActive: true,
  };
}

export const PmQrMonitorFormModal: React.FC<PmQrMonitorFormModalProps> = ({
  open,
  onClose,
  editingRecord = null,
  defaultYear = 2026,
  defaultMonth = 12,
  defaultMode = 'lengkap',
  onSaved,
}) => {
  const { data: buildings = [] } = useMasterBuildings();
  const { data: allRooms = [] } = useMasterRooms();
  const saveMutation = useSavePmQrMonitor();

  const modalKey = `${open ? '1' : '0'}|${editingRecord?.id || 'new'}|${defaultYear}|${defaultMonth}|${defaultMode}`;
  const [trackedKey, setTrackedKey] = useState(modalKey);
  const [form, setForm] = useState<FormValues>(() =>
    createInitialFormValues(editingRecord, defaultYear, defaultMonth, defaultMode)
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (modalKey !== trackedKey) {
    setTrackedKey(modalKey);
    if (open) {
      setForm(createInitialFormValues(editingRecord, defaultYear, defaultMonth, defaultMode));
      setErrorMsg(null);
    }
  }

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  const activeBuildings = useMemo(
    () => buildings.filter((b) => b.is_active !== false),
    [buildings]
  );

  // Filter Ruangan/Area secara KETAT berdasarkan Gedung terpilih + Natural Sort RMXX
  const filteredRooms = useMemo(
    () => filterAndSortRoomsByBuilding(allRooms, { buildingId: form.buildingId }),
    [allRooms, form.buildingId]
  );

  const selectedBuildingObj = useMemo(
    () => activeBuildings.find((b) => b.id === form.buildingId) || null,
    [activeBuildings, form.buildingId]
  );

  const roomRangeLabel = useMemo(() => getRoomRangeLabel(filteredRooms), [filteredRooms]);

  if (!open) return null;

  const isAllMonths = form.periodeType === 'semua_bulan';
  const isEditing = Boolean(editingRecord?.id);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const cleanName = form.nama.trim();
    if (!cleanName) {
      setErrorMsg('Nama QR wajib diisi.');
      return;
    }

    const selectedBuilding = activeBuildings.find((b) => b.id === form.buildingId) || null;
    const selectedRoom = filteredRooms.find((r) => r.id === form.roomId) || null;

    const lokasiLabel = selectedBuilding
      ? selectedBuilding.building_name
      : 'Semua Lokasi (pengunjung pilih)';
    const areaLabel = selectedRoom
      ? `${normalizeRoomCodeNoDash(selectedRoom.room_code)} - ${selectedRoom.room_name}`
      : 'Semua Area / Ruangan';

    try {
      const saved = await saveMutation.mutateAsync({
        id: editingRecord?.id,
        nama: cleanName,
        periode_type: form.periodeType,
        tahun: isAllMonths ? null : form.tahun,
        bulan: isAllMonths ? null : form.bulan,
        lokasi: lokasiLabel,
        building_id: selectedBuilding?.id ?? null,
        room_id: selectedRoom?.id ?? null,
        area_label: areaLabel,
        mode: form.mode,
        boleh_ganti_mode: form.bolehGantiMode,
        is_active: form.isActive,
      });
      onSaved?.(saved, !isEditing);
      onClose();
    } catch (err: unknown) {
      setErrorMsg(
        extractSupabaseErrorMessage(err, 'Gagal menyimpan konfigurasi QR Monitoring.')
      );
    }
  };

  const modalContent = (
    <div
      className="print:hidden no-print fixed inset-0 z-[105] bg-slate-900/50 dark:bg-black/75 flex items-center justify-center p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={isEditing ? 'Ubah QR Monitoring' : 'Buat QR Monitoring'}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form
        onSubmit={handleSubmit}
        className="bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 rounded-2xl shadow-[var(--shadow-luxury-popover)] w-full max-w-lg overflow-hidden flex flex-col max-h-[92vh]"
      >
        {/* Header Modal */}
        <div className="px-5 py-4 bg-slate-100 dark:bg-[#1e293b] border-b border-slate-200 dark:border-slate-700/60 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-amber-50 dark:bg-[#f59e0b]/15 border border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300 flex items-center justify-center shrink-0">
              <FlaticonIcon name="qrcode" variant="sr" size="md" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                {isEditing ? 'Ubah QR Monitoring' : 'Buat QR Monitoring'}
              </h3>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup modal"
            className="w-8 h-8 rounded-lg bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] flex items-center justify-center cursor-pointer"
          >
            <FlaticonIcon name="cross-small" size="sm" />
          </button>
        </div>

        {/* Body Form */}
        <div className="p-5 space-y-4 overflow-y-auto text-xs lenis-scroller">
          {errorMsg && (
            <div className="bg-rose-50 dark:bg-rose-500/15 border border-rose-500/35 rounded-xl px-3.5 py-2 text-xs text-rose-700 dark:text-rose-300">
              {errorMsg}
            </div>
          )}

          {/* 1. Nama QR */}
          <div>
            <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
              Nama QR <span className="text-rose-600 dark:text-rose-400">*</span>
            </label>
            <input
              type="text"
              required
              autoFocus
              value={form.nama}
              onChange={(e) => setForm((s) => ({ ...s, nama: e.target.value }))}
              placeholder="mis. Papan Mesin LBI 1 - Nov 2026"
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
            />
          </div>

          {/* 2 & 3. Periode + Bulan & Tahun */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                Periode
              </label>
              <SearchableSelect
                value={form.periodeType}
                onChange={(val) =>
                  setForm((s) => ({
                    ...s,
                    periodeType: val as PmQrPeriodeType,
                  }))
                }
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              >
                <option value="pilih_bulan">Pilih Bulan</option>
                <option value="semua_bulan">Semua Bulan</option>
              </SearchableSelect>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                Bulan
              </label>
              <SearchableSelect
                value={isAllMonths ? '' : String(form.bulan)}
                disabled={isAllMonths}
                onChange={(val) => setForm((s) => ({ ...s, bulan: Number(val) }))}
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              >
                {isAllMonths ? (
                  <option value="">ALL (Bebas Pilih)</option>
                ) : (
                  MONTH_NAMES_ID.map((mName, idx) => (
                    <option key={mName} value={idx + 1}>
                      {mName}
                    </option>
                  ))
                )}
              </SearchableSelect>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                Tahun
              </label>
              <SearchableSelect
                value={isAllMonths ? '' : String(form.tahun)}
                disabled={isAllMonths}
                onChange={(val) => setForm((s) => ({ ...s, tahun: Number(val) }))}
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs tabular-nums"
              >
                {isAllMonths ? (
                  <option value="">ALL</option>
                ) : (
                  YEARS.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))
                )}
              </SearchableSelect>
            </div>
          </div>

          <p className="text-[11px] text-slate-500 dark:text-slate-400 -mt-2">
            {isAllMonths
              ? 'Mode Semua Bulan: pengunjung bebas berpindah bulan & tahun langsung di halaman publik.'
              : 'Mode Pilih Bulan: tampilan halaman publik terkunci pada bulan & tahun terpilih.'}
          </p>

          {/* 4 & 5. Lokasi (Gedung) & Area / Ruangan Dinamis */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                Lokasi (Gedung)
              </label>
              <SearchableSelect
                value={form.buildingId}
                onChange={(val) =>
                  setForm((s) => {
                    if (!val) {
                      return { ...s, buildingId: '', roomId: '' };
                    }
                    const currentRoom = s.roomId
                      ? allRooms.find((r) => r.id === s.roomId) || null
                      : null;
                    const keepRoom = Boolean(
                      currentRoom &&
                        doesRoomBelongToBuilding(currentRoom, { buildingId: val })
                    );
                    return {
                      ...s,
                      buildingId: val,
                      roomId: keepRoom ? s.roomId : '',
                    };
                  })
                }
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              >
                <option value="">Semua Lokasi (pengunjung pilih)</option>
                {activeBuildings.map((b) => (
                  <option key={b.id} value={b.id}>
                    {formatBuildingDropdownLabel(b)}
                  </option>
                ))}
              </SearchableSelect>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                Ruangan / Area (Kode RMXX)
              </label>
              <SearchableSelect
                value={form.buildingId ? form.roomId : ''}
                disabled={!form.buildingId}
                placeholder={
                  form.buildingId
                    ? 'Semua Area / Ruangan'
                    : 'Pilih gedung terlebih dahulu'
                }
                searchPlaceholder="Cari kode RMXX atau nama ruangan..."
                onChange={(val) => setForm((s) => ({ ...s, roomId: val }))}
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              >
                {!form.buildingId ? (
                  <option value="">Pilih gedung terlebih dahulu</option>
                ) : (
                  <>
                    <option value="">Semua Area / Ruangan</option>
                    {filteredRooms.map((r) => {
                      const normCode = normalizeRoomCodeNoDash(r.room_code);
                      return (
                        <option key={r.id} value={r.id}>
                          {normCode} — {r.room_name}
                        </option>
                      );
                    })}
                  </>
                )}
              </SearchableSelect>
              {form.buildingId && selectedBuildingObj && (
                <p
                  className={`mt-1 text-[10px] leading-tight ${
                    filteredRooms.length > 0
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-amber-700 dark:text-amber-300'
                  }`}
                >
                  {filteredRooms.length > 0
                    ? `Hanya menampilkan ruangan di ${selectedBuildingObj.building_name} (${roomRangeLabel})`
                    : `Belum ada ruangan terdaftar di ${selectedBuildingObj.building_name}`}
                </p>
              )}
            </div>
          </div>

          {/* 6. Mode Tampilan + Checkbox Pengunjung Boleh Ganti Mode */}
          <div className="space-y-2.5 bg-slate-100 dark:bg-[#1e293b] rounded-xl border border-slate-200 dark:border-slate-700/60 p-3.5">
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                Mode Tampilan
              </label>
              <SearchableSelect
                value={form.mode}
                onChange={(val) => setForm((s) => ({ ...s, mode: val as PmDisplayMode }))}
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              >
                <option value="lengkap">Lengkap (P / D / PD / !)</option>
                <option value="rencana">Rencana saja (P)</option>
              </SearchableSelect>
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200 cursor-pointer pt-0.5">
              <input
                type="checkbox"
                checked={form.bolehGantiMode}
                onChange={(e) =>
                  setForm((s) => ({ ...s, bolehGantiMode: e.target.checked }))
                }
                className="w-3.5 h-3.5 accent-amber-600 dark:accent-[#f59e0b] cursor-pointer"
              />
              <span>Pengunjung boleh ganti mode tampilan</span>
            </label>
          </div>

          {/* 7. Status Aktif */}
          <label className="flex items-center gap-2.5 bg-slate-100 dark:bg-[#1e293b] rounded-xl border border-slate-200 dark:border-slate-700/60 px-3.5 py-2.5 text-xs text-[#0f172a] dark:text-[#f8fafc] cursor-pointer">
            <input
              type="checkbox"
              checked={form.isActive}
              onChange={(e) => setForm((s) => ({ ...s, isActive: e.target.checked }))}
              className="w-4 h-4 accent-emerald-500 cursor-pointer"
            />
            <div>
              <span className="font-semibold">Aktif (QR bisa di-scan)</span>
              <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                Jika tidak dicentang, halaman publik menampilkan pesan bahwa akses QR dinonaktifkan.
              </span>
            </div>
          </label>
        </div>

        {/* Footer Modal */}
        <div className="px-5 py-3.5 bg-slate-100 dark:bg-[#1e293b] border-t border-slate-200 dark:border-slate-700/60 flex items-center justify-end gap-2 shrink-0">
          <TactileButton
            type="button"
            variant="secondary"
            onClick={onClose}
            className="px-4 py-2 text-xs"
          >
            Batal
          </TactileButton>
          <TactileButton
            type="submit"
            variant="gold"
            disabled={saveMutation.isPending}
            icon="disk"
            iconVariant="sr"
            className="px-5 py-2 text-xs"
          >
            {saveMutation.isPending
              ? 'Menyimpan...'
              : isEditing
                ? 'Simpan Perubahan'
                : 'Simpan & Buat QR'}
          </TactileButton>
        </div>
      </form>
    </div>
  );

  if (typeof document === 'undefined') return modalContent;
  return createPortal(modalContent, document.body);
};
