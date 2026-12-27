import React, { useMemo, useState } from 'react';
import {
  checkMonitoringDetailConflict,
  evaluateMonitoringStatus,
  useAddMonitoringDetail,
  useEditMonitoringDetail,
  useMonitoringItems,
  type EditMonitoringDetailResult,
  type EditMonitoringStatusChoice,
  type MonitoringItem,
  type MonitoringStatusIsian,
  type MonitoringTipeInput,
} from '../../hooks/useMonitoringQueries';
import { isAdminOrSuper } from '../../lib/rbac';
import { useTabStore } from '../../stores/useTabStore';
import { toStrictFiniteNumber } from '../../utils/energyFormulaEngine';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { SearchableSelect } from '../../components/ui/SearchableSelect';

export interface MonitoringEditTarget {
  detailId: string;
  logId: string;
  itemId: string;
  itemCode: string;
  itemName: string;
  groupName: string;
  category: 'suhu' | 'energi';
  unit: string;
  logDate: string;
  shift: number;
  currentValue: number | null;
  currentValueText: string | null;
  currentIsOff: boolean;
  currentStatus: MonitoringStatusIsian;
  currentCatatan: string;
  minVal: number | null;
  maxVal: number | null;
  margin: number;
  tipeInput: MonitoringTipeInput;
}

const STATUS_CHOICES: Array<{
  id: EditMonitoringStatusChoice;
  label: string;
  activeClass: string;
}> = [
  {
    id: 'Normal',
    label: 'Normal',
    activeClass: 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-500/50 text-emerald-700 dark:text-emerald-300',
  },
  {
    id: 'Waspada',
    label: 'Waspada',
    activeClass: 'bg-amber-50 dark:bg-amber-500/15 border-amber-500/50 text-amber-800 dark:text-amber-300',
  },
  {
    id: 'Bahaya',
    label: 'Bahaya',
    activeClass: 'bg-red-50 dark:bg-red-500/15 border-red-500/50 text-red-700 dark:text-red-300',
  },
  {
    id: 'OFF',
    label: 'OFF',
    activeClass: 'bg-zinc-500/20 border-zinc-400/50 text-slate-700 dark:text-slate-200',
  },
  {
    id: 'Rusak',
    label: 'Rusak',
    activeClass: 'bg-red-50 dark:bg-red-500/15 border-red-400/60 text-red-700 dark:text-red-300',
  },
];

interface ConflictPromptState {
  summary: string;
  destLabel: string;
}

function deriveInitialStatusChoice(target: MonitoringEditTarget): EditMonitoringStatusChoice {
  if (target.currentIsOff || target.currentStatus === 'OFF') return 'OFF';
  if (
    target.currentStatus === 'Bahaya' &&
    target.currentValueText &&
    /rusak/i.test(target.currentValueText)
  ) {
    return 'Rusak';
  }
  return target.currentStatus || 'Normal';
}

function formatPreviewOld(target: MonitoringEditTarget): string {
  if (target.currentIsOff || target.currentStatus === 'OFF') return 'OFF';
  if (target.currentValue !== null && Number.isFinite(target.currentValue)) {
    return `${target.currentValue.toLocaleString('id-ID', { maximumFractionDigits: 3 })}${
      target.unit ? ` ${target.unit}` : ''
    }`;
  }
  return target.currentValueText || target.currentStatus || '—';
}

function groupItemsByGroupName(list: MonitoringItem[]): Array<[string, MonitoringItem[]]> {
  const map = new Map<string, MonitoringItem[]>();
  for (const it of list) {
    const g = it.group_name || 'Lainnya';
    const arr = map.get(g) || [];
    arr.push(it);
    map.set(g, arr);
  }
  return Array.from(map.entries());
}

const EditDetailInnerForm: React.FC<{
  target: MonitoringEditTarget;
  categoryItems: MonitoringItem[];
  onClose: () => void;
  onSaved?: (result: EditMonitoringDetailResult) => void;
}> = ({ target, categoryItems, onClose, onSaved }) => {
  const currentUser = useTabStore((s) => s.currentUser);
  const editMutation = useEditMonitoringDetail();

  const [targetDate, setTargetDate] = useState<string>(() => target.logDate);
  const [targetShift, setTargetShift] = useState<number>(() => target.shift);
  const [selectedItemId, setSelectedItemId] = useState<string>(() => target.itemId);

  const [statusChoice, setStatusChoice] = useState<EditMonitoringStatusChoice>(() =>
    deriveInitialStatusChoice(target)
  );
  const [statusManual, setStatusManual] = useState(false);
  const [valueInput, setValueInput] = useState<string>(() => {
    if (target.currentValue !== null && Number.isFinite(target.currentValue)) {
      return String(target.currentValue);
    }
    if (
      target.currentValueText &&
      target.currentValueText !== 'Kosong' &&
      !/rusak/i.test(target.currentValueText)
    ) {
      return target.currentValueText;
    }
    return '';
  });
  const [catatan, setCatatan] = useState<string>(() => target.currentCatatan || '');
  const [alasanKoreksi, setAlasanKoreksi] = useState<string>('');
  const [conflictPrompt, setConflictPrompt] = useState<ConflictPromptState | null>(null);
  const [checkingConflict, setCheckingConflict] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const selectedMasterItem = useMemo(
    () => categoryItems.find((it) => it.id === selectedItemId) ?? null,
    [categoryItems, selectedItemId]
  );

  const activeCode = selectedMasterItem?.code ?? target.itemCode;
  const activeName = selectedMasterItem?.name ?? target.itemName;
  const activeGroup = selectedMasterItem?.group_name ?? target.groupName;
  const activeUnit = selectedMasterItem?.unit ?? target.unit;
  const activeMinVal = selectedMasterItem ? selectedMasterItem.min_val : target.minVal;
  const activeMaxVal = selectedMasterItem ? selectedMasterItem.max_val : target.maxVal;
  const activeMargin = selectedMasterItem ? selectedMasterItem.margin : target.margin;
  const activeTipeInput = selectedMasterItem?.tipe_input ?? target.tipeInput;

  const groupedOptions = useMemo(() => groupItemsByGroupName(categoryItems), [categoryItems]);

  const isNonNumericStatus = statusChoice === 'OFF' || statusChoice === 'Rusak';
  const parsedNumber = !isNonNumericStatus ? toStrictFiniteNumber(valueInput) : null;

  const previewNewDisplay = isNonNumericStatus
    ? statusChoice
    : parsedNumber !== null
    ? `${parsedNumber.toLocaleString('id-ID', { maximumFractionDigits: 3 })}${
        activeUnit ? ` ${activeUnit}` : ''
      }`
    : valueInput.trim() || '—';

  const slotChanged =
    targetDate !== target.logDate ||
    targetShift !== target.shift ||
    selectedItemId !== target.itemId;

  const handleSelectItemChange = (nextItemId: string) => {
    setSelectedItemId(nextItemId);
    setConflictPrompt(null);
    setErrorMsg(null);
    // Nilai pengukurannya dipertahankan agar Admin bisa mengganti titik tanpa mengetik ulang angka!
    const nextItem = categoryItems.find((it) => it.id === nextItemId);
    if (nextItem && !statusManual && !isNonNumericStatus && nextItem.tipe_input === 'angka') {
      const n = toStrictFiniteNumber(valueInput);
      if (n !== null && nextItem.min_val !== null && nextItem.max_val !== null) {
        setStatusChoice(
          evaluateMonitoringStatus(
            {
              category: nextItem.category,
              tipe_input: nextItem.tipe_input,
              min_val: nextItem.min_val,
              max_val: nextItem.max_val,
              margin: nextItem.margin,
            },
            String(n),
            false
          )
        );
      }
    }
  };

  const handleValueChange = (nextRaw: string) => {
    setValueInput(nextRaw);
    setErrorMsg(null);
    if (!statusManual && !isNonNumericStatus && activeTipeInput === 'angka') {
      const n = toStrictFiniteNumber(nextRaw);
      if (n !== null && activeMinVal !== null && activeMaxVal !== null) {
        const auto = evaluateMonitoringStatus(
          {
            category: target.category,
            tipe_input: activeTipeInput,
            min_val: activeMinVal,
            max_val: activeMaxVal,
            margin: activeMargin,
          },
          String(n),
          false
        );
        setStatusChoice(auto);
      }
    }
  };

  const executeSave = async (overwriteConflict: boolean) => {
    setErrorMsg(null);

    if (!isAdminOrSuper(currentUser?.role)) {
      setErrorMsg('Hanya Super Admin dan Admin yang dapat mengedit hasil monitoring.');
      return;
    }

    if (!targetDate) {
      setErrorMsg('Tanggal monitoring wajib dipilih.');
      return;
    }

    const trimmedReason = alasanKoreksi.trim();
    if (trimmedReason.length < 3) {
      setErrorMsg('Alasan koreksi (catatan edit) wajib diisi minimal 3 karakter.');
      return;
    }

    let nextValue: number | null = null;
    let nextValueText: string | null = null;

    if (statusChoice === 'OFF') {
      nextValue = null;
      nextValueText = null;
    } else if (statusChoice === 'Rusak') {
      nextValue = null;
      nextValueText = activeCode.startsWith('WM_') ? 'WM Rusak' : 'Rusak';
    } else if (activeTipeInput === 'angka') {
      const n = toStrictFiniteNumber(valueInput);
      if (n === null) {
        setErrorMsg(
          'Masukkan angka pengukuran yang valid (gunakan titik/koma untuk desimal), atau pilih status OFF / Rusak.'
        );
        return;
      }
      nextValue = Number(n);
      if (activeCode === 'LVL_TANKI' || activeCode === 'LVL_GT') {
        nextValueText = `${nextValue}%`;
      } else if (activeCode === 'LVL_RO') {
        nextValueText = String(nextValue);
      }
    } else {
      const txt = valueInput.trim();
      if (!txt) {
        setErrorMsg('Isi nilai hasil pengukuran atau pilih status OFF / Rusak.');
        return;
      }
      nextValue = toStrictFiniteNumber(txt);
      nextValueText = txt;
    }

    // Cek konflik kombinasi (Titik + Tanggal + Shift) sebelum simpan bila tujuan berubah
    if (!overwriteConflict && slotChanged) {
      setCheckingConflict(true);
      try {
        const conflict = await checkMonitoringDetailConflict({
          logDate: targetDate,
          shift: targetShift,
          itemId: selectedItemId,
          excludeDetailId: target.detailId,
        });
        if (conflict.exists) {
          const existingDisp =
            conflict.status === 'OFF'
              ? 'OFF'
              : conflict.value !== null && conflict.value !== undefined
              ? `${conflict.value}${activeUnit ? ` ${activeUnit}` : ''}`
              : conflict.valueText || conflict.status || 'Terisi';
          setConflictPrompt({
            summary: `${existingDisp} (${conflict.status || 'Normal'})`,
            destLabel: `${activeName} · ${targetDate} Shift ${targetShift}`,
          });
          setCheckingConflict(false);
          return;
        }
      } catch {
        // Jika cek pre-flight gagal, server RPC tetap mengecek konflik secara atomik
      } finally {
        setCheckingConflict(false);
      }
    }

    try {
      const res = await editMutation.mutateAsync({
        detailId: target.detailId,
        logId: target.logId,
        itemId: target.itemId,
        itemCode: target.itemCode,
        itemName: target.itemName,
        unit: activeUnit,
        logDate: target.logDate,
        shift: target.shift,
        targetLogDate: targetDate,
        targetShift,
        targetItemId: selectedItemId,
        targetItemCode: activeCode,
        targetItemName: activeName,
        overwriteConflict,
        value: nextValue,
        valueText: nextValueText,
        statusChoice,
        catatan: catatan.trim(),
        alasanKoreksi: trimmedReason,
        oldValue: target.currentValue,
        oldValueText: target.currentValueText,
        oldStatus: target.currentStatus,
        oldCatatan: target.currentCatatan,
        callerRole: currentUser?.role,
        editorUserId: currentUser?.id,
        editorUsername: currentUser?.username,
        editorFullName: currentUser?.full_name,
      });

      if (res.conflict) {
        const existingDisp =
          res.existing_status === 'OFF'
            ? 'OFF'
            : res.existing_value !== null && res.existing_value !== undefined
            ? `${res.existing_value}${activeUnit ? ` ${activeUnit}` : ''}`
            : res.existing_value_text || res.existing_status || 'Terisi';
        setConflictPrompt({
          summary: `${existingDisp} (${res.existing_status || 'Normal'})`,
          destLabel: `${res.dest_item_name || activeName} · ${res.dest_log_date || targetDate} Shift ${
            res.dest_shift || targetShift
          }`,
        });
        return;
      }

      onSaved?.(res);
      onClose();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan koreksi data.');
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void executeSave(false);
  };

  return (
    <form id="monitoring-edit-detail-form" onSubmit={handleSubmit} className="space-y-4">
      {/* Pratinjau Nilai Lama vs Baru */}
      <div className="p-3.5 rounded-2xl bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 space-y-2.5">
        <div className="grid grid-cols-2 gap-3 text-xs">
          <div>
            <p className="text-[10px] text-slate-500 dark:text-slate-400">Data Asal</p>
            <p className="font-semibold text-slate-700 dark:text-slate-300 truncate mt-0.5">{target.itemName}</p>
            <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
              {target.logDate} · Shift {target.shift}
            </p>
            <div className="flex items-center gap-1.5 mt-1">
              <span className="font-mono font-semibold text-slate-700 dark:text-slate-300 tabular-nums">
                {formatPreviewOld(target)}
              </span>
              <StatusBadge
                tone={
                  target.currentStatus === 'Bahaya'
                    ? 'kritis'
                    : target.currentStatus === 'Waspada'
                    ? 'waspada'
                    : target.currentStatus === 'Normal'
                    ? 'normal'
                    : 'neutral'
                }
                label={target.currentStatus}
              />
            </div>
          </div>
          <div>
            <p className="text-[10px] text-slate-500 dark:text-slate-400">Pratinjau Hasil Simpan</p>
            <p className="font-semibold text-[#0f172a] dark:text-[#f8fafc] truncate mt-0.5">{activeName}</p>
            <p className="text-[10px] font-mono text-amber-700 dark:text-amber-300 tabular-nums">
              {targetDate} · Shift {targetShift}
            </p>
            <div className="flex items-center gap-1.5 mt-1">
              <span className="font-mono font-semibold text-amber-800 dark:text-amber-300 tabular-nums">
                {previewNewDisplay}
              </span>
              <StatusBadge
                tone={
                  statusChoice === 'Bahaya' || statusChoice === 'Rusak'
                    ? 'kritis'
                    : statusChoice === 'Waspada'
                    ? 'waspada'
                    : statusChoice === 'Normal'
                    ? 'normal'
                    : 'neutral'
                }
                label={statusChoice}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Edit Tanggal & Shift */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-slate-700 dark:text-slate-200 block">Tanggal Monitoring</label>
          <input
            type="date"
            value={targetDate}
            onChange={(e) => {
              setTargetDate(e.target.value);
              setConflictPrompt(null);
              setErrorMsg(null);
            }}
            className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-mono tabular-nums"
          />
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-medium text-slate-700 dark:text-slate-200 block">Shift</label>
          <div className="grid grid-cols-3 gap-1.5">
            {[1, 2, 3].map((sh) => (
              <button
                key={sh}
                type="button"
                onClick={() => {
                  setTargetShift(sh);
                  setConflictPrompt(null);
                  setErrorMsg(null);
                }}
                className={`py-2 rounded-xl text-xs font-semibold border cursor-pointer transition-colors ${
                  targetShift === sh
                    ? 'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300'
                    : 'bg-white dark:bg-[#152033] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                }`}
              >
                Shift {sh}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Ganti Titik / Item Tanpa Mengubah Nilai */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <label className="text-xs font-medium text-slate-700 dark:text-slate-200">
            Titik / Item Pengecekan ({target.category === 'energi' ? 'Energi' : 'Suhu'})
          </label>
          <span className="text-[10px] text-slate-500 dark:text-slate-400">{activeGroup}</span>
        </div>
        <SearchableSelect
          value={selectedItemId}
          onChange={(val) => handleSelectItemChange(val)}
          className="luxury-input w-full px-3 py-2.5 rounded-xl text-xs"
        >
          {!categoryItems.some((it) => it.id === selectedItemId) && (
            <option value={target.itemId}>
              {target.itemName} ({target.groupName}
              {target.unit ? ` · ${target.unit}` : ''})
            </option>
          )}
          {groupedOptions.map(([grp, list]) => (
            <optgroup key={grp} label={grp}>
              {list.map((it) => (
                <option key={it.id} value={it.id}>
                  {it.name} {it.unit ? `(${it.unit})` : ''}
                </option>
              ))}
            </optgroup>
          ))}
        </SearchableSelect>
        <p className="text-[10px] text-slate-500 dark:text-slate-400">
          Ganti titik di dropdown jika petugas salah memilih posisi — nilai pengukuran di bawah tetap terjaga.
        </p>
      </div>

      {/* Pilihan Status */}
      <div className="space-y-1.5">
        <label className="text-xs font-medium text-slate-700 dark:text-slate-200 block">Status Kondisi</label>
        <div className="grid grid-cols-5 gap-1.5">
          {STATUS_CHOICES.map((st) => (
            <button
              key={st.id}
              type="button"
              onClick={() => {
                setStatusChoice(st.id);
                setStatusManual(true);
                setErrorMsg(null);
              }}
              className={`px-2 py-2 rounded-xl text-[11px] font-semibold border cursor-pointer transition-colors ${
                statusChoice === st.id
                  ? st.activeClass
                  : 'bg-white dark:bg-[#152033] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
              }`}
            >
              {st.label}
            </button>
          ))}
        </div>
      </div>

      {/* Input Angka Pengukuran */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <label className="text-xs font-medium text-slate-700 dark:text-slate-200">
            Angka / Nilai Pengukuran {activeUnit ? `(${activeUnit})` : ''}
          </label>
          {activeMinVal !== null && activeMaxVal !== null && (
            <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
              Standar: {activeMinVal} s/d {activeMaxVal} {activeUnit}
            </span>
          )}
        </div>
        <input
          type="text"
          inputMode={activeTipeInput === 'angka' ? 'decimal' : 'text'}
          disabled={isNonNumericStatus}
          value={isNonNumericStatus ? statusChoice : valueInput}
          onChange={(e) => handleValueChange(e.target.value)}
          placeholder={
            isNonNumericStatus
              ? `Status ${statusChoice} (angka dinonaktifkan)`
              : activeTipeInput === 'angka'
              ? 'Masukkan angka pengukuran...'
              : 'Masukkan nilai...'
          }
          className="luxury-input w-full px-3.5 py-2.5 rounded-xl text-sm font-mono tabular-nums disabled:opacity-50"
        />
      </div>

      {/* Catatan Baris Item */}
      <div className="space-y-1.5">
        <label className="text-xs font-medium text-slate-700 dark:text-slate-200 block">Catatan Titik (Opsional)</label>
        <input
          type="text"
          value={catatan}
          onChange={(e) => setCatatan(e.target.value)}
          placeholder="Catatan kondisi lapangan pada titik ini..."
          className="luxury-input w-full px-3.5 py-2 rounded-xl text-xs"
        />
      </div>

      {/* Alasan Koreksi (WAJIB) */}
      <div className="space-y-1.5">
        <label className="text-xs font-semibold text-amber-800 dark:text-amber-300 block">
          Alasan Koreksi / Catatan Edit <span className="text-red-600 dark:text-red-400">*</span>
        </label>
        <textarea
          required
          rows={2}
          value={alasanKoreksi}
          onChange={(e) => {
            setAlasanKoreksi(e.target.value);
            setErrorMsg(null);
          }}
          placeholder="Contoh: Salah pilih titik saat input atau koreksi angka stand meter..."
          className="luxury-input w-full px-3.5 py-2 rounded-xl text-xs resize-none"
        />
        <p className="text-[10px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
          <FlaticonIcon name="shield-check" size="xs" className="text-amber-700 dark:text-amber-300" />
          Tercatat permanen ke Audit Log (nilai/lokasi lama → baru, pengubah: {currentUser?.full_name}).
        </p>
      </div>

      {/* Konfirmasi Konflik (Jika kombinasi Titik + Tanggal + Shift sudah terisi) */}
      {conflictPrompt && (
        <div className="p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-500/15 border border-amber-400/50 space-y-2.5 text-xs">
          <div className="flex items-start gap-2 text-amber-800 dark:text-amber-300">
            <FlaticonIcon name="triangle-warning" variant="sr" size="sm" className="shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-semibold">Konflik Data Tujuan Ditemukan</p>
              <p className="text-[11px] text-amber-900 dark:text-amber-100/90 leading-relaxed">
                Kombinasi <strong>{conflictPrompt.destLabel}</strong> sudah memiliki data:{' '}
                <strong className="font-mono">{conflictPrompt.summary}</strong>. Timpa data tersebut dengan koreksi ini?
              </p>
            </div>
          </div>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setConflictPrompt(null)}
              className="px-3 py-1.5 rounded-lg bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:text-[#0f172a] dark:hover:text-white cursor-pointer"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={editMutation.isPending}
              onClick={() => void executeSave(true)}
              className="px-3 py-1.5 rounded-lg bg-amber-500/25 border border-amber-400/60 text-[11px] font-semibold text-amber-800 dark:text-amber-300 hover:bg-amber-500/35 cursor-pointer"
            >
              {editMutation.isPending ? 'Menimpa...' : 'Ya, Timpa Data Tujuan'}
            </button>
          </div>
        </div>
      )}

      {errorMsg && (
        <div className="p-3 rounded-xl bg-red-50 dark:bg-red-500/15 border border-red-500/35 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
          <FlaticonIcon name="triangle-warning" variant="sr" size="sm" />
          <span>{errorMsg}</span>
        </div>
      )}

      <div className="pt-2 flex items-center justify-end gap-2 border-t border-slate-200 dark:border-slate-700/60">
        <TactileButton
          type="button"
          variant="obsidian"
          onClick={onClose}
          className="px-4 py-2 text-xs"
        >
          Batal
        </TactileButton>
        <TactileButton
          type="submit"
          variant="gold"
          icon="disk"
          iconVariant="sr"
          iconSize="sm"
          disabled={editMutation.isPending || checkingConflict || alasanKoreksi.trim().length < 3}
          className="px-4 py-2 text-xs font-semibold"
        >
          {checkingConflict
            ? 'Cek Konflik...'
            : editMutation.isPending
            ? 'Menyimpan...'
            : 'Simpan Perubahan'}
        </TactileButton>
      </div>
    </form>
  );
};

export const MonitoringEditDetailModal: React.FC<{
  open: boolean;
  target: MonitoringEditTarget | null;
  onClose: () => void;
  onSaved?: (result: EditMonitoringDetailResult) => void;
}> = ({ open, target, onClose, onSaved }) => {
  const currentUser = useTabStore((s) => s.currentUser);
  const { data: allItems = [] } = useMonitoringItems();

  const categoryItems = useMemo(() => {
    if (!target) return [];
    return allItems.filter((it) => it.category === target.category && it.is_active);
  }, [allItems, target]);

  if (!isAdminOrSuper(currentUser?.role)) return null;

  return (
    <DraggableModal
      open={open && Boolean(target)}
      onClose={onClose}
      title="Edit Detail History Monitoring"
      icon="edit"
      size="md"
    >
      {target && (
        <EditDetailInnerForm
          key={`${target.detailId}-${target.logDate}-${target.shift}`}
          target={target}
          categoryItems={categoryItems}
          onClose={onClose}
          onSaved={onSaved}
        />
      )}
    </DraggableModal>
  );
};

// ============================================================================
// MODAL "+ TAMBAH ITEM" SUSULAN DI DALAM DETAIL & EDIT HISTORY
// ============================================================================
const AddDetailInnerForm: React.FC<{
  category: 'suhu' | 'energi';
  logDate: string;
  shift: number;
  availableItems: MonitoringItem[];
  onClose: () => void;
  onSaved?: (result: EditMonitoringDetailResult) => void;
}> = ({ category, logDate, shift, availableItems, onClose, onSaved }) => {
  const currentUser = useTabStore((s) => s.currentUser);
  const addMutation = useAddMonitoringDetail();

  const [selectedItemId, setSelectedItemId] = useState<string>(() => availableItems[0]?.id ?? '');
  const [statusChoice, setStatusChoice] = useState<EditMonitoringStatusChoice>('Normal');
  const [statusManual, setStatusManual] = useState(false);
  const [valueInput, setValueInput] = useState('');
  const [catatan, setCatatan] = useState('');
  const [alasanKoreksi, setAlasanKoreksi] = useState('Penambahan item susulan Admin');
  const [conflictPrompt, setConflictPrompt] = useState<ConflictPromptState | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const selectedItem = useMemo(
    () => availableItems.find((it) => it.id === selectedItemId) ?? availableItems[0] ?? null,
    [availableItems, selectedItemId]
  );

  const groupedOptions = useMemo(() => groupItemsByGroupName(availableItems), [availableItems]);
  const isNonNumericStatus = statusChoice === 'OFF' || statusChoice === 'Rusak';

  const handleValueChange = (nextRaw: string) => {
    setValueInput(nextRaw);
    setErrorMsg(null);
    if (
      selectedItem &&
      !statusManual &&
      !isNonNumericStatus &&
      selectedItem.tipe_input === 'angka'
    ) {
      const n = toStrictFiniteNumber(nextRaw);
      if (n !== null && selectedItem.min_val !== null && selectedItem.max_val !== null) {
        setStatusChoice(
          evaluateMonitoringStatus(
            {
              category: selectedItem.category,
              tipe_input: selectedItem.tipe_input,
              min_val: selectedItem.min_val,
              max_val: selectedItem.max_val,
              margin: selectedItem.margin,
            },
            String(n),
            false
          )
        );
      }
    }
  };

  const executeAdd = async (overwriteConflict: boolean) => {
    if (!selectedItem) return;
    setErrorMsg(null);

    if (!isAdminOrSuper(currentUser?.role)) {
      setErrorMsg('Akses ditolak.');
      return;
    }

    const alasan = alasanKoreksi.trim();
    if (alasan.length < 3) {
      setErrorMsg('Alasan penambahan item wajib diisi minimal 3 karakter.');
      return;
    }

    let nextValue: number | null = null;
    let nextValueText: string | null = null;

    if (statusChoice === 'OFF') {
      nextValue = null;
      nextValueText = null;
    } else if (statusChoice === 'Rusak') {
      nextValue = null;
      nextValueText = selectedItem.code.startsWith('WM_') ? 'WM Rusak' : 'Rusak';
    } else if (selectedItem.tipe_input === 'angka') {
      const n = toStrictFiniteNumber(valueInput);
      if (n === null) {
        setErrorMsg('Masukkan angka pengukuran yang valid atau pilih status OFF / Rusak.');
        return;
      }
      nextValue = Number(n);
      if (selectedItem.code === 'LVL_TANKI' || selectedItem.code === 'LVL_GT') {
        nextValueText = `${nextValue}%`;
      } else if (selectedItem.code === 'LVL_RO') {
        nextValueText = String(nextValue);
      }
    } else {
      const txt = valueInput.trim();
      if (!txt) {
        setErrorMsg('Isi nilai hasil pengukuran atau pilih status OFF / Rusak.');
        return;
      }
      nextValue = toStrictFiniteNumber(txt);
      nextValueText = txt;
    }

    try {
      const res = await addMutation.mutateAsync({
        logDate,
        shift,
        itemId: selectedItem.id,
        itemCode: selectedItem.code,
        itemName: selectedItem.name,
        value: nextValue,
        valueText: nextValueText,
        statusChoice,
        catatan: catatan.trim(),
        alasanKoreksi: alasan,
        overwriteConflict,
        callerRole: currentUser?.role,
        editorUserId: currentUser?.id,
        editorUsername: currentUser?.username,
        editorFullName: currentUser?.full_name,
      });

      if (res.conflict) {
        const existingDisp =
          res.existing_status === 'OFF'
            ? 'OFF'
            : res.existing_value !== null && res.existing_value !== undefined
            ? `${res.existing_value} ${selectedItem.unit || ''}`
            : res.existing_value_text || res.existing_status || 'Terisi';
        setConflictPrompt({
          summary: `${existingDisp} (${res.existing_status || 'Normal'})`,
          destLabel: `${selectedItem.name} · ${logDate} Shift ${shift}`,
        });
        return;
      }

      onSaved?.(res);
      onClose();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menambahkan item susulan.');
    }
  };

  if (availableItems.length === 0) {
    return (
      <div className="space-y-4">
        <div className="p-5 rounded-2xl bg-white dark:bg-[#152033] border border-emerald-500/30 text-center space-y-2">
          <FlaticonIcon name="check-circle" variant="sr" size="lg" className="text-emerald-700 dark:text-emerald-400 mx-auto" />
          <p className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc]">
            Semua Titik {category === 'energi' ? 'Energi' : 'Suhu'} Sudah Terinput
          </p>
          <p className="text-xs text-[#475569] dark:text-slate-400">
            Seluruh master titik aktif kategori {category === 'energi' ? 'Energi' : 'Suhu'} sudah memiliki data pada{' '}
            <strong className="text-[#0f172a] dark:text-[#f8fafc]">{logDate} Shift {shift}</strong>. Gunakan tombol{' '}
            <strong className="text-amber-800 dark:text-amber-300">Edit Nilai</strong> pada baris yang ingin diubah.
          </p>
        </div>
        <div className="flex justify-end">
          <TactileButton type="button" variant="obsidian" onClick={onClose} className="px-4 py-2 text-xs">
            Tutup
          </TactileButton>
        </div>
      </div>
    );
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void executeAdd(false);
      }}
      className="space-y-4"
    >
      <div className="p-3 rounded-xl bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 flex items-center justify-between text-xs">
        <span className="text-[#475569] dark:text-slate-400">
          Sesi Target:{' '}
          <strong className="font-mono text-[#0f172a] dark:text-[#f8fafc]">
            {logDate} · Shift {shift}
          </strong>
        </span>
        <span className="px-2 py-0.5 rounded bg-amber-50 dark:bg-[#f59e0b]/15 text-amber-800 dark:text-amber-300 text-[10px] font-semibold">
          {availableItems.length} titik belum terisi
        </span>
      </div>

      <div className="space-y-1.5">
        <label className="text-xs font-medium text-slate-700 dark:text-slate-200 block">
          Pilih Titik {category === 'energi' ? 'Energi' : 'Suhu'} yang Belum Terinput
        </label>
        <SearchableSelect
          value={selectedItem?.id || ''}
          onChange={(val) => {
            setSelectedItemId(val);
            setConflictPrompt(null);
            setErrorMsg(null);
          }}
          className="luxury-input w-full px-3 py-2.5 rounded-xl text-xs"
        >
          {groupedOptions.map(([grp, list]) => (
            <optgroup key={grp} label={grp}>
              {list.map((it) => (
                <option key={it.id} value={it.id}>
                  {it.name} {it.unit ? `(${it.unit})` : ''}
                </option>
              ))}
            </optgroup>
          ))}
        </SearchableSelect>
      </div>

      <div className="space-y-1.5">
        <label className="text-xs font-medium text-slate-700 dark:text-slate-200 block">Status Kondisi</label>
        <div className="grid grid-cols-5 gap-1.5">
          {STATUS_CHOICES.map((st) => (
            <button
              key={st.id}
              type="button"
              onClick={() => {
                setStatusChoice(st.id);
                setStatusManual(true);
                setErrorMsg(null);
              }}
              className={`px-2 py-2 rounded-xl text-[11px] font-semibold border cursor-pointer transition-colors ${
                statusChoice === st.id
                  ? st.activeClass
                  : 'bg-white dark:bg-[#152033] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
              }`}
            >
              {st.label}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <label className="text-xs font-medium text-slate-700 dark:text-slate-200">
            Nilai Pengukuran {selectedItem?.unit ? `(${selectedItem.unit})` : ''}
          </label>
          {selectedItem?.min_val !== null &&
            selectedItem?.min_val !== undefined &&
            selectedItem?.max_val !== null &&
            selectedItem?.max_val !== undefined && (
              <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                Standar: {selectedItem.min_val} s/d {selectedItem.max_val} {selectedItem.unit}
              </span>
            )}
        </div>
        <input
          type="text"
          inputMode={selectedItem?.tipe_input === 'angka' ? 'decimal' : 'text'}
          disabled={isNonNumericStatus}
          value={isNonNumericStatus ? statusChoice : valueInput}
          onChange={(e) => handleValueChange(e.target.value)}
          placeholder={
            isNonNumericStatus
              ? `Status ${statusChoice}`
              : selectedItem?.opsi
              ? `Pilihan: ${selectedItem.opsi}`
              : 'Masukkan angka hasil pengukuran...'
          }
          className="luxury-input w-full px-3.5 py-2.5 rounded-xl text-sm font-mono tabular-nums disabled:opacity-50"
        />
      </div>

      <div className="space-y-1.5">
        <label className="text-xs font-medium text-slate-700 dark:text-slate-200 block">Catatan (Opsional)</label>
        <input
          type="text"
          value={catatan}
          onChange={(e) => setCatatan(e.target.value)}
          placeholder="Catatan lapangan item susulan..."
          className="luxury-input w-full px-3.5 py-2 rounded-xl text-xs"
        />
      </div>

      <div className="space-y-1.5">
        <label className="text-xs font-semibold text-amber-800 dark:text-amber-300 block">
          Alasan Penambahan Susulan <span className="text-red-600 dark:text-red-400">*</span>
        </label>
        <input
          type="text"
          required
          value={alasanKoreksi}
          onChange={(e) => {
            setAlasanKoreksi(e.target.value);
            setErrorMsg(null);
          }}
          placeholder="Contoh: Titik terlewat saat submit awal / susulan foto WA..."
          className="luxury-input w-full px-3.5 py-2 rounded-xl text-xs"
        />
      </div>

      {conflictPrompt && (
        <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-500/15 border border-amber-400/50 text-xs space-y-2">
          <p className="text-amber-800 dark:text-amber-300">
            Titik <strong>{conflictPrompt.destLabel}</strong> baru saja terisi ({conflictPrompt.summary}). Timpa?
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setConflictPrompt(null)}
              className="px-3 py-1 rounded bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 text-[11px] cursor-pointer"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={() => void executeAdd(true)}
              className="px-3 py-1 rounded bg-amber-500/25 border border-amber-400/60 text-[11px] font-semibold text-amber-800 dark:text-amber-300 cursor-pointer"
            >
              Timpa
            </button>
          </div>
        </div>
      )}

      {errorMsg && (
        <div className="p-3 rounded-xl bg-red-50 dark:bg-red-500/15 border border-red-500/35 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
          <FlaticonIcon name="triangle-warning" variant="sr" size="sm" />
          <span>{errorMsg}</span>
        </div>
      )}

      <div className="pt-2 flex items-center justify-end gap-2 border-t border-slate-200 dark:border-slate-700/60">
        <TactileButton type="button" variant="obsidian" onClick={onClose} className="px-4 py-2 text-xs">
          Batal
        </TactileButton>
        <TactileButton
          type="submit"
          variant="gold"
          icon="plus-small"
          iconSize="sm"
          disabled={addMutation.isPending || alasanKoreksi.trim().length < 3}
          className="px-4 py-2 text-xs font-semibold"
        >
          {addMutation.isPending ? 'Menyimpan...' : 'Tambahkan ke History'}
        </TactileButton>
      </div>
    </form>
  );
};

export const MonitoringAddDetailModal: React.FC<{
  open: boolean;
  onClose: () => void;
  category: 'suhu' | 'energi';
  logDate: string;
  shift: number;
  existingItemIds: string[];
  onSaved?: (result: EditMonitoringDetailResult) => void;
}> = ({ open, onClose, category, logDate, shift, existingItemIds, onSaved }) => {
  const currentUser = useTabStore((s) => s.currentUser);
  const { data: allItems = [] } = useMonitoringItems();

  const availableItems = useMemo(() => {
    const existingSet = new Set(existingItemIds);
    return allItems.filter(
      (it) => it.is_active && it.category === category && !existingSet.has(it.id)
    );
  }, [allItems, category, existingItemIds]);

  if (!isAdminOrSuper(currentUser?.role)) return null;

  return (
    <DraggableModal
      open={open}
      onClose={onClose}
      title={`Tambah Item ${category === 'energi' ? 'Energi' : 'Suhu'} Susulan`}
      icon="plus-small"
      size="md"
    >
      {open && (
        <AddDetailInnerForm
          key={`${category}-${logDate}-${shift}-${existingItemIds.length}`}
          category={category}
          logDate={logDate}
          shift={shift}
          availableItems={availableItems}
          onClose={onClose}
          onSaved={onSaved}
        />
      )}
    </DraggableModal>
  );
};
