import React, { useMemo, useRef, useState } from 'react';
import { isAdminOrSuper } from '../../lib/rbac';
import { supabase } from '../../lib/supabase';
import { useTabStore } from '../../stores/useTabStore';
import { useShiftSessionStore } from '../../store/useShiftSessionStore';
import type { MasterAssetFull } from '../../hooks/useMasterDatabaseQueries';
import {
  formatPmHistoryTechnicians,
  getPmHistoryTechnicians,
  normalizePmFrequencyLabel,
  useAdminDeletePmHistory,
  useAdminUpdatePmHistory,
  type PmChecklistAnswer,
  type PmChecklistTemplate,
  type PmFrequency,
  type PmHistoryRecord,
  type PmPlanRecord,
} from '../../hooks/useMaintenanceQueries';
import {
  STANDARD_PM_FREQUENCIES,
  buildDefaultStandardChecklistAnswers,
  filterChecklistTemplatesForSchedule,
} from '../../utils/pmChecklistMatching';
import {
  formatPmDateDDMMYYYY,
  formatPmEditedAuditLine,
  formatPmTimeWib,
} from '../../utils/pmExecutionReportPdf';
import { processAndUploadPmChecklistPhoto } from '../../utils/pmPhotoProcessor';
import { normalizeHHMM } from '../../utils/pmShiftTimeRules';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { SearchableSelect } from '../../components/ui/SearchableSelect';
import { CustomTimePicker } from '../../components/ui/CustomTimePicker';
import {
  PmTechnicianMultiSelect,
  type PmSelectedTechnician,
  type PmTechnicianOption,
} from '../../components/maintenance/PmTechnicianMultiSelect';
import { openImageLightbox } from '../../components/ui/ImageLightbox';

function isChecklistItemActualFilled(item: PmChecklistAnswer): boolean {
  const st = String(item.status || '').trim().toUpperCase();
  const val = String(item.nilai ?? '').trim();
  if (item.tipe === 'ok_ng') return st === 'OK' || st === 'NG';
  if (item.tipe === 'ok_ng_nilai') return (st === 'OK' || st === 'NG') && val !== '';
  return val !== '';
}

function countHistoryPhotos(h: PmHistoryRecord): number {
  const set = new Set<string>();
  const top = (h.foto_path || h.foto_url || '').trim();
  if (top) set.add(top);
  if (Array.isArray(h.detail_cek)) {
    for (const item of h.detail_cek) {
      const p = (item.foto_path || item.foto_url || '').trim();
      if (p) set.add(p);
    }
  }
  return set.size;
}

export interface PmHistoryEditModalProps {
  open: boolean;
  history: PmHistoryRecord | null;
  assets: readonly MasterAssetFull[];
  plans?: readonly PmPlanRecord[];
  templates?: readonly PmChecklistTemplate[];
  onClose: () => void;
  onSaved?: (updated: PmHistoryRecord) => void;
}

interface EditBodyProps {
  history: PmHistoryRecord;
  assets: readonly MasterAssetFull[];
  plans: readonly PmPlanRecord[];
  templates: readonly PmChecklistTemplate[];
  onClose: () => void;
  onSaved?: (updated: PmHistoryRecord) => void;
}

const PmHistoryEditModalBody: React.FC<EditBodyProps> = ({
  history,
  assets,
  plans,
  templates,
  onClose,
  onSaved,
}) => {
  const allMasterTechnicians = useShiftSessionStore((s) => s.allMasterTechnicians);
  const showRealtimeToast = useShiftSessionStore((s) => s.showRealtimeToast);
  const updateMutation = useAdminUpdatePmHistory();

  const matchedAsset = useMemo(
    () =>
      assets.find((a) => history.asset_id && a.id === history.asset_id) ||
      assets.find(
        (a) =>
          a.lokasi.trim().toLowerCase() === history.lokasi.trim().toLowerCase() &&
          a.asset_name.trim().toLowerCase() === history.mesin.trim().toLowerCase()
      ) ||
      null,
    [assets, history.asset_id, history.lokasi, history.mesin]
  );

  const matchedPlan = useMemo(
    () =>
      (history.plan_id ? plans.find((p) => p.id === history.plan_id) : null) || null,
    [plans, history.plan_id]
  );

  const displayMachineName = matchedAsset?.asset_name || history.mesin;
  const displayLokasi = matchedAsset?.lokasi || history.lokasi;
  const initialFreq = normalizePmFrequencyLabel(history.frekuensi, history.catatan);

  const [tanggal, setTanggal] = useState<string>(() => String(history.tanggal || '').slice(0, 10));
  const [jamPelaksanaan, setJamPelaksanaan] = useState<string>(() =>
    normalizeHHMM(history.jam_pelaksanaan || '', '08:00')
  );
  const [shift, setShift] = useState<1 | 2 | 3>(() =>
    history.shift === 2 ? 2 : history.shift === 3 ? 3 : 1
  );
  const [frekuensi, setFrekuensi] = useState<PmFrequency>(initialFreq);

  const [selectedTechs, setSelectedTechs] = useState<PmSelectedTechnician[]>(() => {
    const names = getPmHistoryTechnicians(history);
    return names.map((nama) => {
      const found = allMasterTechnicians.find(
        (t) => t.nama.trim().toLowerCase() === nama.trim().toLowerCase()
      );
      return { id: found?.id || '', nama };
    });
  });

  const [isQuickMode, setIsQuickMode] = useState<boolean>(() => Boolean(history.is_quick_mode));
  const [items, setItems] = useState<PmChecklistAnswer[]>(() =>
    Array.isArray(history.detail_cek)
      ? history.detail_cek.map((it, idx) => ({
          ...it,
          urutan: it.urutan ?? idx + 1,
          tipe: it.tipe || 'ok_ng',
          satuan: it.satuan || '',
          status: it.status || '',
          nilai: it.nilai ?? '',
          ada_temuan:
            it.ada_temuan !== undefined
              ? Boolean(it.ada_temuan)
              : String(it.status || '').toUpperCase() === 'NG' ||
                (Boolean(it.catatan?.trim()) && it.catatan?.trim() !== '-'),
          catatan: it.catatan ?? '-',
          foto_path: it.foto_path || '',
          foto_url: it.foto_url || '',
        }))
      : []
  );
  const [catatan, setCatatan] = useState<string>(() => history.catatan || '');
  const [editReason, setEditReason] = useState<string>('');
  const [isDirty, setIsDirty] = useState(false);
  const [uploadingByIdx, setUploadingByIdx] = useState<Record<number, boolean>>({});
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Lacak foto baru yang diunggah selama sesi edit ini agar bila user Batal, foto orphan dibersihkan
  const sessionUploadedPathsRef = useRef<string[]>([]);
  const cameraInputsRef = useRef<Record<number, HTMLInputElement | null>>({});
  const galleryInputsRef = useRef<Record<number, HTMLInputElement | null>>({});

  const techOptions = useMemo<PmTechnicianOption[]>(() => {
    const seen = new Set<string>();
    const opts: PmTechnicianOption[] = [];
    for (const t of allMasterTechnicians) {
      const key = t.nama.trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      opts.push({
        id: t.id,
        nama: t.nama,
        subLabel: [t.jabatan, t.divisi].filter(Boolean).join(' · '),
        isShiftPic: false,
      });
    }
    for (const sel of selectedTechs) {
      const key = sel.nama.trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      opts.push({
        id: sel.id || `legacy:${sel.nama}`,
        nama: sel.nama,
        subLabel: 'Tercatat pada riwayat PM',
        isShiftPic: false,
      });
    }
    return opts;
  }, [allMasterTechnicians, selectedTechs]);

  const auditLine = useMemo(
    () => formatPmEditedAuditLine(history.edited_by_name, history.edited_at),
    [history.edited_by_name, history.edited_at]
  );

  const anyPhotoUploading = Object.values(uploadingByIdx).some(Boolean);

  const loadTemplateItemsIfEmpty = (targetFreq: PmFrequency) => {
    if (items.length > 0) return;
    const matched = filterChecklistTemplatesForSchedule(templates, {
      assetId: matchedAsset?.id || history.asset_id || null,
      assetCode: matchedAsset?.asset_code || null,
      machineName: displayMachineName,
      lokasi: displayLokasi,
      planCode: matchedPlan?.plan_code || null,
      frekuensi: targetFreq,
    });
    if (matched.length > 0) {
      setItems(
        matched.map((tpl, idx) => ({
          urutan: idx + 1,
          template_id: tpl.id,
          kode: tpl.kode,
          pertanyaan: tpl.pertanyaan,
          parameter_standar: tpl.parameter_standar || 'Kondisi baik & berfungsi normal',
          tipe: tpl.tipe,
          satuan: tpl.satuan || '',
          status: tpl.tipe === 'ok_ng' || tpl.tipe === 'ok_ng_nilai' ? 'OK' : '',
          nilai: '',
          ada_temuan: false,
          catatan: '-',
          wajib_foto: tpl.wajib_foto !== false,
          foto_path: '',
          foto_url: '',
        }))
      );
    } else {
      setItems(
        buildDefaultStandardChecklistAnswers(targetFreq, false).map((it) => ({
          ...it,
          status: it.tipe === 'ok_ng' || it.tipe === 'ok_ng_nilai' ? 'OK' : '',
        }))
      );
    }
  };

  const handleSwitchMode = (nextQuick: boolean) => {
    if (nextQuick === isQuickMode) return;
    setIsQuickMode(nextQuick);
    setErrorMsg(null);
    setIsDirty(true);
    if (!nextQuick) {
      loadTemplateItemsIfEmpty(frekuensi);
    }
  };

  const patchItem = (idx: number, patch: Partial<PmChecklistAnswer>) => {
    setItems((prev) =>
      prev.map((row, i) => (i === idx ? { ...row, ...patch } : row))
    );
    setIsDirty(true);
  };

  const handleAddChecklistItem = () => {
    setItems((prev) => [
      ...prev,
      {
        urutan: prev.length + 1,
        kode: `EDIT-${prev.length + 1}`,
        pertanyaan: '',
        parameter_standar: 'Kondisi baik & berfungsi normal',
        tipe: 'ok_ng',
        satuan: '',
        status: 'OK',
        nilai: '',
        ada_temuan: false,
        catatan: '-',
        wajib_foto: false,
        foto_path: '',
        foto_url: '',
      },
    ]);
    setIsDirty(true);
  };

  const handleRemoveChecklistItem = (idx: number) => {
    setItems((prev) => prev.filter((_, i) => i !== idx));
    setIsDirty(true);
  };

  const handleMarkAllOk = () => {
    setItems((prev) =>
      prev.map((it) =>
        it.tipe === 'ok_ng' || it.tipe === 'ok_ng_nilai'
          ? { ...it, status: 'OK' }
          : it
      )
    );
    setIsDirty(true);
  };

  const handleUploadPhoto = async (idx: number, file: File | undefined) => {
    if (!file) return;
    setUploadingByIdx((prev) => ({ ...prev, [idx]: true }));
    setErrorMsg(null);
    try {
      const uploaded = await processAndUploadPmChecklistPhoto(file, {
        machineName: displayMachineName,
        dateIso: tanggal || history.tanggal,
        itemNo: idx + 1,
      });
      sessionUploadedPathsRef.current.push(uploaded.storagePath);
      patchItem(idx, {
        foto_path: uploaded.storagePath,
        foto_url: uploaded.publicUrl,
      });
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal mengunggah foto bukti PM.'
      );
    } finally {
      setUploadingByIdx((prev) => ({ ...prev, [idx]: false }));
    }
  };

  const cleanupUnsavedSessionUploads = () => {
    const unsaved = Array.from(new Set(sessionUploadedPathsRef.current)).filter(
      (p) => p.startsWith('pm-checklist/') || p.startsWith('pm/')
    );
    sessionUploadedPathsRef.current = [];
    if (unsaved.length > 0) {
      void supabase.storage.from('cmms-attachments').remove(unsaved);
    }
  };

  const handleCancel = () => {
    cleanupUnsavedSessionUploads();
    onClose();
  };

  const handleSave = async () => {
    if (updateMutation.isPending || anyPhotoUploading) return;
    setErrorMsg(null);

    if (!tanggal) {
      setErrorMsg('Tanggal pelaksanaan PM wajib diisi.');
      return;
    }

    const techNames = selectedTechs.map((t) => t.nama.trim()).filter(Boolean);
    if (techNames.length === 0) {
      setErrorMsg('Minimal 1 Nama Teknisi / PIC wajib dipilih.');
      return;
    }

    if (!isQuickMode) {
      if (items.length === 0) {
        setErrorMsg('Mode Detail Checklist wajib memiliki minimal 1 item checklist.');
        return;
      }
      for (let i = 0; i < items.length; i += 1) {
        const it = items[i];
        if (!String(it.pertanyaan || '').trim()) {
          setErrorMsg(`Item #${i + 1}: Nama Item Cek tidak boleh kosong.`);
          return;
        }
        if (!isChecklistItemActualFilled(it)) {
          setErrorMsg(
            `Item #${i + 1} (${it.pertanyaan}): Hasil/nilai aktual wajib diisi.`
          );
          return;
        }
        if (it.ada_temuan && (!String(it.catatan || '').trim() || String(it.catatan).trim() === '-')) {
          setErrorMsg(
            `Item #${i + 1} (${it.pertanyaan}): Keterangan temuan wajib diisi jika "Ada Temuan" dicentang.`
          );
          return;
        }
      }
    }

    const normalizedItems: PmChecklistAnswer[] = isQuickMode
      ? []
      : items.map((it, idx) => ({
          ...it,
          urutan: idx + 1,
          pertanyaan: String(it.pertanyaan || '').trim(),
          parameter_standar:
            String(it.parameter_standar || '').trim() || 'Kondisi baik & berfungsi normal',
          catatan: it.ada_temuan ? String(it.catatan || '').trim() : '-',
          foto_path: String(it.foto_path || '').trim(),
          foto_url: String(it.foto_url || '').trim(),
        }));

    try {
      const result = await updateMutation.mutateAsync({
        history_id: history.id,
        tanggal,
        jam_pelaksanaan: jamPelaksanaan,
        shift,
        pelaksana_names: techNames,
        frekuensi,
        is_quick_mode: isQuickMode,
        detail_cek: normalizedItems,
        catatan: catatan.trim(),
        edit_reason: editReason.trim(),
      });

      // Foto sesi yang masih terpakai sekarang tersimpan di DB; bersihkan jika ada foto sesi yang sudah diganti sebelum save
      const keptPaths = new Set(
        normalizedItems.map((it) => it.foto_path).filter(Boolean)
      );
      const discardedSessionUploads = sessionUploadedPathsRef.current.filter(
        (p) => !keptPaths.has(p) && (p.startsWith('pm-checklist/') || p.startsWith('pm/'))
      );
      sessionUploadedPathsRef.current = [];
      if (discardedSessionUploads.length > 0) {
        void supabase.storage.from('cmms-attachments').remove(discardedSessionUploads);
      }

      showRealtimeToast(
        `History PM ${result.record.history_code} berhasil diperbarui.`,
        'success',
        3500
      );
      onSaved?.(result.record);
      onClose();
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal menyimpan perubahan History PM.'
      );
    }
  };

  return (
    <DraggableModal
      open
      onClose={handleCancel}
      title={`Edit History PM · ${history.history_code}`}
      icon="edit"
      size="2xl"
      isDirty={isDirty}
      dirtyConfirmText="Perubahan edit History PM belum disimpan. Tutup modal ini?"
      badge={
        <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-white/15 border border-white/25 text-white">
          {displayMachineName}
        </span>
      }
      footerLeft={
        <span className="text-[11px] text-[#475569] dark:text-slate-400">
          Perubahan otomatis tercatat pada jejak audit PM.
        </span>
      }
      footer={
        <>
          <TactileButton
            variant="secondary"
            disabled={updateMutation.isPending}
            onClick={handleCancel}
            className="px-4 py-2 text-xs"
          >
            Batal
          </TactileButton>
          <TactileButton
            variant="gold"
            disabled={updateMutation.isPending || anyPhotoUploading}
            onClick={() => void handleSave()}
            icon={updateMutation.isPending ? 'refresh' : 'disk'}
            iconVariant="sr"
            className="px-4 py-2 text-xs"
          >
            {updateMutation.isPending
              ? 'Menyimpan...'
              : anyPhotoUploading
                ? 'Menunggu Upload Foto...'
                : 'Simpan Perubahan'}
          </TactileButton>
        </>
      }
    >
      <div className="space-y-4">
        {/* Ringkasan Mesin & Jejak Audit */}
        <div className="bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 p-3.5 space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                {displayMachineName}
                {matchedAsset?.asset_code ? (
                  <span className="ml-2 font-mono text-[11px] text-amber-700 dark:text-amber-300">
                    {matchedAsset.asset_code}
                  </span>
                ) : null}
              </p>
              <p className="text-[11px] text-[#475569] dark:text-slate-400">
                {displayLokasi} · Dibuat oleh {history.created_by_name || '-'}
              </p>
            </div>
            <StatusBadge
              tone={isQuickMode ? 'info' : 'gold'}
              icon={false}
              label={isQuickMode ? 'Mode Cepat' : `Detail Checklist (${items.length} Item)`}
            />
          </div>
          {auditLine && (
            <p className="inline-flex items-center gap-1.5 text-[11px] text-sky-700 dark:text-sky-300 bg-sky-50 dark:bg-sky-500/10 border border-sky-300/60 dark:border-sky-500/30 rounded-lg px-2 py-0.5">
              <FlaticonIcon name="edit" size="xs" />
              <span>{auditLine}</span>
            </p>
          )}
        </div>

        {errorMsg && (
          <div className="p-3 rounded-xl bg-red-50 dark:bg-red-500/15 border border-red-500/40 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
            <FlaticonIcon
              name="triangle-warning"
              variant="sr"
              size="sm"
              className="text-red-600 dark:text-red-400 mt-0.5 shrink-0"
            />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Section 1: Waktu, Shift, Frekuensi, & Teknisi */}
        <div className="bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 p-4 space-y-3.5">
          <h4 className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] flex items-center gap-1.5">
            <FlaticonIcon name="clock" variant="sr" size="xs" className="text-amber-700 dark:text-amber-300" />
            <span>Waktu Pelaksanaan, Shift &amp; Teknisi / PIC</span>
          </h4>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-[#475569] dark:text-slate-400 mb-1">
                Tanggal Pelaksanaan *
              </label>
              <input
                type="date"
                required
                value={tanggal}
                onChange={(e) => {
                  setTanggal(e.target.value);
                  setIsDirty(true);
                }}
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs tabular-nums"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-[#475569] dark:text-slate-400 mb-1">
                Jam Pelaksanaan (WIB) *
              </label>
              <CustomTimePicker
                value={jamPelaksanaan}
                restricted={false}
                onChange={(next) => {
                  setJamPelaksanaan(next);
                  setIsDirty(true);
                }}
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-[#475569] dark:text-slate-400 mb-1">
                Frekuensi PM
              </label>
              <SearchableSelect
                value={frekuensi}
                onChange={(val) => {
                  setFrekuensi(val as PmFrequency);
                  setIsDirty(true);
                }}
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              >
                {STANDARD_PM_FREQUENCIES.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </SearchableSelect>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-[11px] font-semibold text-[#475569] dark:text-slate-400 mb-1.5">
                Shift Pelaksanaan *
              </label>
              <div className="grid grid-cols-3 gap-2">
                {([1, 2, 3] as const).map((sNum) => {
                  const active = shift === sNum;
                  return (
                    <button
                      key={sNum}
                      type="button"
                      onClick={() => {
                        setShift(sNum);
                        setIsDirty(true);
                      }}
                      className={`py-2 px-3 rounded-xl text-xs font-semibold border cursor-pointer ${
                        active
                          ? 'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-500/70 dark:border-[#f59e0b]/55 text-amber-900 dark:text-amber-300'
                          : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                      }`}
                    >
                      Shift {sNum}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-[#475569] dark:text-slate-400 mb-1.5">
                Mode Laporan PM
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => handleSwitchMode(true)}
                  className={`py-2 px-3 rounded-xl text-xs font-semibold border cursor-pointer ${
                    isQuickMode
                      ? 'bg-sky-50 dark:bg-sky-500/15 border-sky-500/60 text-sky-800 dark:text-sky-300'
                      : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                  }`}
                >
                  Mode Cepat
                </button>
                <button
                  type="button"
                  onClick={() => handleSwitchMode(false)}
                  className={`py-2 px-3 rounded-xl text-xs font-semibold border cursor-pointer ${
                    !isQuickMode
                      ? 'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-500/70 dark:border-[#f59e0b]/55 text-amber-900 dark:text-amber-300'
                      : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                  }`}
                >
                  Detail Checklist
                </button>
              </div>
            </div>
          </div>

          <PmTechnicianMultiSelect
            label="Nama Teknisi / PIC"
            required
            options={techOptions}
            value={selectedTechs}
            filterMode="all_open"
            filterBadgeText="Mode Admin: seluruh teknisi aktif dapat dipilih"
            onChange={(next) => {
              setSelectedTechs(next);
              setIsDirty(true);
            }}
          />
        </div>

        {/* Section 2: Checklist Items atau Info Mode Cepat */}
        {isQuickMode ? (
          <div className="rounded-xl border border-sky-300/70 dark:border-sky-500/35 bg-sky-50/90 dark:bg-sky-500/10 p-3.5 text-xs text-sky-900 dark:text-sky-200 flex items-start gap-2.5">
            <FlaticonIcon
              name="info"
              variant="sr"
              size="sm"
              className="text-sky-700 dark:text-sky-400 mt-0.5 shrink-0"
            />
            <div className="space-y-0.5">
              <p className="font-semibold">Mode Cepat Aktif</p>
              <p className="text-[11px] opacity-90">
                Saat disimpan dalam Mode Cepat, hasil PM berstatus <strong>Normal</strong> tanpa
                rincian item checklist. Klik &ldquo;Detail Checklist&rdquo; di atas bila ingin
                mengisi item checklist, temuan, atau foto bukti PM.
              </p>
            </div>
          </div>
        ) : (
          <div className="bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] flex items-center gap-1.5">
                <FlaticonIcon
                  name="clipboard-list-check"
                  variant="sr"
                  size="xs"
                  className="text-amber-700 dark:text-amber-300"
                />
                <span>Item Checklist &amp; Foto Bukti PM ({items.length})</span>
              </h4>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleMarkAllOk}
                  className="px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-500/40 text-emerald-700 dark:text-emerald-300 text-[11px] font-semibold cursor-pointer"
                >
                  Tandai Semua OK
                </button>
                <button
                  type="button"
                  onClick={handleAddChecklistItem}
                  className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-[#0f172a] dark:text-[#f8fafc] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <FlaticonIcon name="plus" size="xs" />
                  <span>Tambah Item</span>
                </button>
              </div>
            </div>

            <div className="space-y-2.5">
              {items.length === 0 && (
                <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0b1220] p-4 text-center space-y-2.5">
                  <p className="text-xs text-[#475569] dark:text-slate-400">
                    Belum ada rincian item checklist pada riwayat ini (mis. data histori lama).
                    Muat template checklist mesin, tambah item manual, atau ubah ke{' '}
                    <strong className="text-[#0f172a] dark:text-[#f8fafc]">Mode Cepat</strong>.
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        loadTemplateItemsIfEmpty(frekuensi);
                        setIsDirty(true);
                      }}
                      className="px-3 py-1.5 rounded-lg bg-amber-50 dark:bg-[#f59e0b]/15 border border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300 text-xs font-semibold cursor-pointer"
                    >
                      Muat Template Checklist Mesin
                    </button>
                    <button
                      type="button"
                      onClick={handleAddChecklistItem}
                      className="px-3 py-1.5 rounded-lg bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700 text-[#0f172a] dark:text-[#f8fafc] text-xs font-semibold cursor-pointer"
                    >
                      + Tambah Item Manual
                    </button>
                  </div>
                </div>
              )}
              {items.map((item, idx) => {
                const isUploading = Boolean(uploadingByIdx[idx]);
                return (
                  <div
                    key={`${item.template_id || item.kode || 'item'}-${idx}`}
                    className={`rounded-xl border p-3 space-y-2.5 ${
                      item.ada_temuan || item.status === 'NG'
                        ? 'bg-amber-50/40 dark:bg-amber-500/[0.06] border-amber-400/55 dark:border-amber-500/40'
                        : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex-1 min-w-0 space-y-2.5">
                        {/* Header Item */}
                        <div className="flex items-start gap-2">
                          <span className="w-6 h-6 rounded-md bg-slate-200/80 dark:bg-[#1e293b] border border-slate-300 dark:border-slate-700 text-[11px] font-mono font-semibold text-[#0f172a] dark:text-[#f8fafc] flex items-center justify-center shrink-0 tabular-nums">
                            {idx + 1}
                          </span>
                          <div className="flex-1 min-w-0 space-y-1">
                            <input
                              type="text"
                              value={item.pertanyaan}
                              onChange={(e) => patchItem(idx, { pertanyaan: e.target.value })}
                              placeholder="Nama item pemeriksaan..."
                              className="luxury-input w-full px-2.5 py-1.5 rounded-lg text-xs font-semibold"
                            />
                            <input
                              type="text"
                              value={item.parameter_standar || ''}
                              onChange={(e) =>
                                patchItem(idx, { parameter_standar: e.target.value })
                              }
                              placeholder="Parameter standar / kriteria OK..."
                              className="luxury-input w-full px-2.5 py-1 rounded-lg text-[11px]"
                            />
                          </div>
                          {items.length > 1 && (
                            <button
                              type="button"
                              onClick={() => handleRemoveChecklistItem(idx)}
                              title="Hapus baris item ini"
                              className="w-7 h-7 rounded-lg bg-rose-50 dark:bg-rose-500/15 border border-rose-500/35 text-rose-700 dark:text-rose-300 flex items-center justify-center shrink-0 cursor-pointer"
                            >
                              <FlaticonIcon name="trash" size="xs" />
                            </button>
                          )}
                        </div>

                        {/* Status / Nilai Aktual */}
                        <div className="flex flex-wrap items-center gap-2">
                          {(item.tipe === 'ok_ng' || item.tipe === 'ok_ng_nilai') && (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => patchItem(idx, { status: 'OK' })}
                                className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                                  item.status === 'OK'
                                    ? 'mieruka-pill-normal'
                                    : 'bg-white dark:bg-[#152033] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400'
                                }`}
                              >
                                OK
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  patchItem(idx, {
                                    status: 'NG',
                                    ada_temuan: true,
                                    catatan:
                                      item.catatan && item.catatan !== '-' ? item.catatan : '',
                                  })
                                }
                                className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                                  item.status === 'NG'
                                    ? 'mieruka-pill-kritis'
                                    : 'bg-white dark:bg-[#152033] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400'
                                }`}
                              >
                                NG
                              </button>
                            </div>
                          )}

                          {(item.tipe === 'angka' || item.tipe === 'ok_ng_nilai') && (
                            <div className="flex items-center gap-1.5 min-w-[120px] max-w-[200px]">
                              <input
                                type="number"
                                step="any"
                                inputMode="decimal"
                                value={item.nilai || ''}
                                onChange={(e) => patchItem(idx, { nilai: e.target.value })}
                                placeholder="Nilai ukur..."
                                className="luxury-input w-full px-2.5 py-1.5 rounded-lg text-xs tabular-nums"
                              />
                              {item.satuan && (
                                <span className="px-2 py-1 rounded-md bg-slate-200/70 dark:bg-[#1e293b] text-[11px] font-mono text-amber-800 dark:text-amber-300 shrink-0">
                                  {item.satuan}
                                </span>
                              )}
                            </div>
                          )}

                          {item.tipe === 'teks' && (
                            <input
                              type="text"
                              value={item.nilai || ''}
                              onChange={(e) => patchItem(idx, { nilai: e.target.value })}
                              placeholder="Hasil pemeriksaan aktual..."
                              className="luxury-input flex-1 min-w-[180px] px-2.5 py-1.5 rounded-lg text-xs"
                            />
                          )}

                          <label className="inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer select-none ml-auto">
                            <input
                              type="checkbox"
                              checked={Boolean(item.ada_temuan)}
                              onChange={(e) => {
                                const checked = e.target.checked;
                                patchItem(idx, {
                                  ada_temuan: checked,
                                  catatan: checked
                                    ? item.catatan && item.catatan !== '-'
                                      ? item.catatan
                                      : ''
                                    : '-',
                                });
                              }}
                              className="w-3.5 h-3.5 accent-amber-600 dark:accent-[#f59e0b]"
                            />
                            <span
                              className={
                                item.ada_temuan
                                  ? 'text-amber-800 dark:text-amber-300 font-semibold'
                                  : 'text-[#475569] dark:text-slate-400'
                              }
                            >
                              Ada Temuan
                            </span>
                          </label>
                        </div>

                        {item.ada_temuan && (
                          <textarea
                            rows={2}
                            value={item.catatan === '-' ? '' : item.catatan || ''}
                            onChange={(e) => patchItem(idx, { catatan: e.target.value })}
                            placeholder="Jelaskan temuan / tindak lanjut..."
                            className="luxury-input w-full px-2.5 py-1.5 rounded-lg text-xs"
                          />
                        )}
                      </div>

                      {/* Foto Bukti 1:1 (Tambah / Ganti / Hapus / Zoom) */}
                      <div className="w-24 shrink-0 flex flex-col items-center gap-1.5">
                        <input
                          ref={(el) => {
                            cameraInputsRef.current[idx] = el;
                          }}
                          type="file"
                          accept="image/*"
                          capture="environment"
                          disabled={isUploading}
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            e.target.value = '';
                            void handleUploadPhoto(idx, f);
                          }}
                          className="hidden"
                        />
                        <input
                          ref={(el) => {
                            galleryInputsRef.current[idx] = el;
                          }}
                          type="file"
                          accept="image/*"
                          disabled={isUploading}
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            e.target.value = '';
                            void handleUploadPhoto(idx, f);
                          }}
                          className="hidden"
                        />

                        {isUploading ? (
                          <div className="w-24 h-24 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-amber-400/60 flex flex-col items-center justify-center gap-1 p-1 text-center">
                            <FlaticonIcon
                              name="refresh"
                              variant="sr"
                              size="sm"
                              spin
                              className="text-amber-700 dark:text-amber-300"
                            />
                            <span className="text-[10px] text-amber-800 dark:text-amber-300">
                              Upload...
                            </span>
                          </div>
                        ) : item.foto_url ? (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                openImageLightbox({
                                  url: item.foto_url || '',
                                  alt: item.pertanyaan,
                                  caption: `Item #${idx + 1} · ${item.pertanyaan}`,
                                })
                              }
                              title="Klik untuk memperbesar foto"
                              className="w-24 h-24 rounded-lg overflow-hidden border border-emerald-500/45 bg-slate-950 cursor-zoom-in"
                            >
                              <img
                                src={item.foto_url}
                                alt={`Foto item ${idx + 1}`}
                                className="w-full h-full object-cover"
                              />
                            </button>
                            <div className="w-full grid grid-cols-3 gap-1">
                              <button
                                type="button"
                                onClick={() => cameraInputsRef.current[idx]?.click()}
                                title="Ganti foto via kamera"
                                className="py-1 rounded-md bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 flex items-center justify-center cursor-pointer"
                              >
                                <FlaticonIcon name="camera" size="xs" />
                              </button>
                              <button
                                type="button"
                                onClick={() => galleryInputsRef.current[idx]?.click()}
                                title="Ganti foto dari galeri/file"
                                className="py-1 rounded-md bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 flex items-center justify-center cursor-pointer"
                              >
                                <FlaticonIcon name="picture" size="xs" />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  patchItem(idx, { foto_path: '', foto_url: '' })
                                }
                                title="Hapus foto ini"
                                className="py-1 rounded-md bg-rose-50 dark:bg-rose-500/15 border border-rose-500/35 text-rose-700 dark:text-rose-300 flex items-center justify-center cursor-pointer"
                              >
                                <FlaticonIcon name="trash" size="xs" />
                              </button>
                            </div>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => galleryInputsRef.current[idx]?.click()}
                              className="w-24 h-20 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-[#152033] text-[#475569] dark:text-slate-400 hover:border-amber-500/60 hover:text-amber-700 dark:hover:text-amber-300 flex flex-col items-center justify-center gap-1 p-1.5 cursor-pointer text-center"
                            >
                              <FlaticonIcon name="picture" size="sm" />
                              <span className="text-[10px] font-medium leading-tight">
                                + Foto Bukti
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={() => cameraInputsRef.current[idx]?.click()}
                              className="w-full py-1 rounded-md bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700 text-[10px] font-medium text-[#475569] dark:text-slate-300 flex items-center justify-center gap-1 cursor-pointer"
                            >
                              <FlaticonIcon name="camera" size="xs" />
                              <span>Kamera</span>
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Section 3: Catatan Umum & Alasan Edit */}
        <div className="bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 p-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-[11px] font-semibold text-[#475569] dark:text-slate-400 mb-1">
              Catatan Umum / Keterangan
            </label>
            <textarea
              rows={2}
              value={catatan}
              onChange={(e) => {
                setCatatan(e.target.value);
                setIsDirty(true);
              }}
              placeholder="Catatan tambahan pelaksanaan PM..."
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-[#475569] dark:text-slate-400 mb-1">
              Alasan Edit / Koreksi (Opsional)
            </label>
            <textarea
              rows={2}
              value={editReason}
              onChange={(e) => {
                setEditReason(e.target.value);
                setIsDirty(true);
              }}
              placeholder="Mis: Koreksi nama teknisi / ganti foto buram / perbaikan tanggal..."
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
            />
          </div>
        </div>
      </div>
    </DraggableModal>
  );
};

export const PmHistoryEditModal: React.FC<PmHistoryEditModalProps> = ({
  open,
  history,
  assets,
  plans = [],
  templates = [],
  onClose,
  onSaved,
}) => {
  const currentUser = useTabStore((s) => s.currentUser);
  if (!open || !history || !isAdminOrSuper(currentUser?.role)) return null;

  return (
    <PmHistoryEditModalBody
      key={`${history.id}:${history.edited_at || history.created_at}`}
      history={history}
      assets={assets}
      plans={plans}
      templates={templates}
      onClose={onClose}
      onSaved={onSaved}
    />
  );
};

export interface PmHistoryDeleteConfirmModalProps {
  open: boolean;
  history: PmHistoryRecord | null;
  machineDisplayName?: string;
  lokasiDisplayName?: string;
  onClose: () => void;
  onDeleted?: (deletedId: string) => void;
}

const PmHistoryDeleteConfirmModalBody: React.FC<{
  history: PmHistoryRecord;
  machineDisplayName?: string;
  lokasiDisplayName?: string;
  onClose: () => void;
  onDeleted?: (deletedId: string) => void;
}> = ({ history, machineDisplayName, lokasiDisplayName, onClose, onDeleted }) => {
  const showRealtimeToast = useShiftSessionStore((s) => s.showRealtimeToast);
  const deleteMutation = useAdminDeletePmHistory();
  const [reason, setReason] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const machineLabel = machineDisplayName || history.mesin;
  const lokasiLabel = lokasiDisplayName || history.lokasi;
  const photoCount = countHistoryPhotos(history);
  const techLabel = formatPmHistoryTechnicians(history, '-');
  const freqLabel = normalizePmFrequencyLabel(history.frekuensi, history.catatan);

  const handleClose = () => {
    if (deleteMutation.isPending) return;
    onClose();
  };

  const handleConfirmDelete = async () => {
    if (deleteMutation.isPending) return;
    setErrorMsg(null);
    try {
      const res = await deleteMutation.mutateAsync({
        history_id: history.id,
        reason: reason.trim(),
      });
      showRealtimeToast(
        `History PM ${res.history_code} (${machineLabel}) berhasil dihapus.`,
        'success',
        3800
      );
      onDeleted?.(res.deleted_id);
      onClose();
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal menghapus History PM.'
      );
    }
  };

  return (
    <DraggableModal
      open
      onClose={handleClose}
      title={`Konfirmasi Hapus History PM · ${history.history_code}`}
      icon="trash"
      size="md"
      footer={
        <>
          <TactileButton
            variant="secondary"
            disabled={deleteMutation.isPending}
            onClick={handleClose}
            className="px-4 py-2 text-xs"
          >
            Batal
          </TactileButton>
          <TactileButton
            variant="danger"
            disabled={deleteMutation.isPending}
            onClick={() => void handleConfirmDelete()}
            icon={deleteMutation.isPending ? 'refresh' : 'trash'}
            iconVariant="sr"
            className="px-4 py-2 text-xs font-semibold"
          >
            {deleteMutation.isPending ? 'Menghapus...' : 'Ya, Hapus Permanen'}
          </TactileButton>
        </>
      }
    >
      <div className="space-y-3.5 text-xs">
        <div className="rounded-xl bg-red-50 dark:bg-red-500/12 border border-red-300 dark:border-red-500/40 p-3.5 flex items-start gap-2.5">
          <FlaticonIcon
            name="triangle-warning"
            variant="sr"
            size="lg"
            className="text-red-600 dark:text-red-400 shrink-0 mt-0.5"
          />
          <div className="space-y-1 text-red-900 dark:text-red-200">
            <p className="font-semibold">
              Anda yakin ingin menghapus riwayat Preventive Maintenance ini?
            </p>
            <p className="text-[11px] opacity-90">
              Tindakan ini tidak dapat dibatalkan. Status jadwal pada Master Schedule &amp;
              Outstanding PM akan otomatis tersinkronisasi kembali.
            </p>
          </div>
        </div>

        {/* Detail Identitas PMH yang Akan Dihapus */}
        <div className="bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 p-3.5 space-y-2">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-700/60">
            <span className="text-[11px] text-[#475569] dark:text-slate-400">Kode History PM</span>
            <span className="font-mono font-bold text-amber-700 dark:text-amber-300">
              {history.history_code}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-[#475569] dark:text-slate-400">Mesin / Aset</span>
            <span className="font-semibold text-[#0f172a] dark:text-[#f8fafc] text-right">
              {machineLabel}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-[#475569] dark:text-slate-400">Area / Lokasi</span>
            <span className="text-slate-700 dark:text-slate-300 text-right">{lokasiLabel}</span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-[#475569] dark:text-slate-400">Tanggal &amp; Jam</span>
            <span className="font-mono tabular-nums text-[#0f172a] dark:text-[#f8fafc]">
              {formatPmDateDDMMYYYY(history.tanggal)} •{' '}
              {formatPmTimeWib(history.created_at, history.jam_pelaksanaan)} (Shift {history.shift})
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-[#475569] dark:text-slate-400">Frekuensi &amp; PIC</span>
            <span className="text-slate-700 dark:text-slate-300 text-right">
              {freqLabel} · {techLabel}
            </span>
          </div>
        </div>

        {photoCount > 0 && (
          <div className="rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-300 dark:border-amber-500/35 px-3 py-2 text-[11px] text-amber-900 dark:text-amber-200 flex items-center gap-2">
            <FlaticonIcon name="picture" size="xs" className="shrink-0" />
            <span>
              <strong>{photoCount} file foto bukti PM</strong> terkait di storage juga akan
              dibersihkan secara otomatis.
            </span>
          </div>
        )}

        {history.no_wo && (
          <div className="rounded-xl bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 px-3 py-2 text-[11px] text-[#475569] dark:text-slate-300 flex items-center gap-2">
            <FlaticonIcon name="info" size="xs" className="shrink-0 text-sky-600 dark:text-sky-400" />
            <span>
              Work Order terkait (<strong className="font-mono">{history.no_wo}</strong>) tetap
              dipertahankan agar riwayat perbaikan tidak terputus.
            </span>
          </div>
        )}

        <div>
          <label className="block text-[11px] font-semibold text-[#475569] dark:text-slate-400 mb-1">
            Alasan Penghapusan (Opsional)
          </label>
          <input
            type="text"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Mis: Input ganda / salah mesin..."
            className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
          />
        </div>

        {errorMsg && (
          <div className="p-2.5 rounded-xl bg-red-50 dark:bg-red-500/15 border border-red-500/40 text-xs text-red-700 dark:text-red-300">
            {errorMsg}
          </div>
        )}
      </div>
    </DraggableModal>
  );
};

export const PmHistoryDeleteConfirmModal: React.FC<PmHistoryDeleteConfirmModalProps> = ({
  open,
  history,
  machineDisplayName,
  lokasiDisplayName,
  onClose,
  onDeleted,
}) => {
  const currentUser = useTabStore((s) => s.currentUser);
  if (!open || !history || !isAdminOrSuper(currentUser?.role)) return null;

  return (
    <PmHistoryDeleteConfirmModalBody
      key={history.id}
      history={history}
      machineDisplayName={machineDisplayName}
      lokasiDisplayName={lokasiDisplayName}
      onClose={onClose}
      onDeleted={onDeleted}
    />
  );
};
