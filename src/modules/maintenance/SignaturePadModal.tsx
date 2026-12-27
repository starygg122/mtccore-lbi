import React, { useState } from 'react';
import { useTabStore } from '../../stores/useTabStore';
import { isSuperAdmin } from '../../lib/rbac';
import {
  ActivityLogFr43,
  DEFAULT_QC_CHECKLIST,
  QcChecklistItem,
  SignatureSlotKey,
  useSignActivityFr43,
} from '../../hooks/useActivityFr43Queries';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { SignatureCanvas } from '../../components/ui/SignatureCanvas';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';

interface SignaturePadModalProps {
  open: boolean;
  onClose: () => void;
  activity: ActivityLogFr43 | null;
}

const SLOT_ORDER: Array<{ key: SignatureSlotKey; label: string; subtitle: string }> = [
  { key: 'teknisi', label: '1. PIC Maintenance (Teknisi)', subtitle: 'Tanda tangan teknisi pelaksana' },
  { key: 'qc', label: '2. Verif By QC', subtitle: 'Wajib lengkapi 6 item Daftar Pengecekan QC' },
  { key: 'user', label: '3. Verif By User', subtitle: 'Serah terima area / mesin ke User (nama manual)' },
  { key: 'koordinator', label: '4. Verif By Koordinator', subtitle: 'Terbuka setelah TTD Teknisi, QC & User lengkap' },
  { key: 'head_dept', label: '5. Mengetahui Head Dept', subtitle: 'Sesuai Bagian Facility / Machine' },
  { key: 'plant_manager', label: '6. Mengetahui Plant Manager', subtitle: 'Pengesahan akhir Global' },
];

export const SignaturePadModal: React.FC<SignaturePadModalProps> = ({
  open,
  onClose,
  activity,
}) => {
  const currentUser = useTabStore((s) => s.currentUser);
  const isSA = isSuperAdmin(currentUser?.role);
  const signMutation = useSignActivityFr43();

  const [activeSlot, setActiveSlot] = useState<SignatureSlotKey>('teknisi');
  const [signerName, setSignerName] = useState('');
  const [qcChecklist, setQcChecklist] = useState<QcChecklistItem[]>(() =>
    DEFAULT_QC_CHECKLIST.map((item) => ({ ...item }))
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!activity) return null;

  const sigs = activity.signatures || {};
  const hasTek = (sigs.teknisi?.length ?? 0) > 0;
  const hasQc = Boolean(sigs.qc?.path);
  const hasUser = Boolean(sigs.user?.path);
  const hasKoor = Boolean(sigs.koordinator?.path);
  const hasHead = Boolean(sigs.head_dept?.path);
  const hasPm = Boolean(sigs.plant_manager?.path);

  const isSlotLocked = (slot: SignatureSlotKey): boolean => {
    if (isSA) return false;
    if (slot === 'koordinator') return !(hasTek && hasQc && hasUser);
    if (slot === 'head_dept') return !hasKoor;
    if (slot === 'plant_manager') return !hasHead;
    return false;
  };

  const isSlotDone = (slot: SignatureSlotKey): boolean => {
    if (slot === 'teknisi') return hasTek;
    if (slot === 'qc') return hasQc;
    if (slot === 'user') return hasUser;
    if (slot === 'koordinator') return hasKoor;
    if (slot === 'head_dept') return hasHead;
    return hasPm;
  };

  const handleSelectSlot = (slot: SignatureSlotKey) => {
    setActiveSlot(slot);
    setErrorMsg(null);
    if (slot === 'qc') {
      setQcChecklist(
        activity.qc_checklist.length >= 6
          ? activity.qc_checklist.map((i) => ({ ...i }))
          : DEFAULT_QC_CHECKLIST.map((i) => ({ ...i }))
      );
      setSignerName('');
    } else if (slot === 'user') {
      setSignerName('');
    } else {
      // Aturan Silent Super Admin: jangan pernah auto-fill nama Super Admin ke kolom TTD
      setSignerName(isSA ? '' : currentUser?.full_name || '');
    }
  };

  const handleSignatureSaved = async (res: { storagePath: string; publicUrl: string }) => {
    setErrorMsg(null);
    const trimmedName = signerName.trim();
    if ((activeSlot === 'qc' || activeSlot === 'user' || isSA) && !trimmedName) {
      setErrorMsg('Nama penanda tangan wajib diisi.');
      return;
    }

    if (activeSlot === 'qc') {
      const invalidNotOk = qcChecklist.find(
        (item) => item.status === 'Not OK' && item.keterangan.trim().length < 2
      );
      if (invalidNotOk) {
        setErrorMsg(`Keterangan wajib diisi untuk Pengecekan QC No. ${invalidNotOk.no} (Not OK).`);
        return;
      }
    }

    try {
      await signMutation.mutateAsync({
        activity_id: activity.id,
        slot: activeSlot,
        signer_name: trimmedName || currentUser?.full_name || '',
        storage_path: res.storagePath,
        public_url: res.publicUrl,
        qc_checklist: activeSlot === 'qc' ? qcChecklist : null,
      });
      setSignerName('');
      alert(`Tanda tangan ${activeSlot.toUpperCase()} berhasil disimpan.`);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan tanda tangan.');
    }
  };

  return (
    <DraggableModal
      open={open}
      onClose={onClose}
      title={`Tanda Tangan & Verifikasi · ${activity.activity_code}`}
      icon="edit"
      size="xl"
      footer={
        <TactileButton variant="secondary" onClick={onClose} className="px-4 py-2 text-xs">
          Selesai
        </TactileButton>
      }
    >
      <div className="space-y-4">
        {/* Progress 6 Tingkat */}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {SLOT_ORDER.map((s) => {
            const done = isSlotDone(s.key);
            const locked = isSlotLocked(s.key);
            const active = activeSlot === s.key;
            return (
              <button
                key={s.key}
                type="button"
                disabled={locked}
                onClick={() => handleSelectSlot(s.key)}
                className={`p-3 rounded-xl border text-left transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                  active
                    ? 'bg-slate-100 dark:bg-[#1e293b] border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300'
                    : 'bg-white dark:bg-[#152033] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:border-slate-300 dark:hover:border-slate-600'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-[11px] font-semibold truncate">{s.label}</span>
                  {done ? (
                    <StatusBadge tone="normal" icon={false} label="Sudah" />
                  ) : locked ? (
                    <StatusBadge tone="waspada" icon={false} label="Terkunci" />
                  ) : (
                    <StatusBadge tone="neutral" icon={false} label="Belum" />
                  )}
                </div>
                <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 line-clamp-1">{s.subtitle}</p>
              </button>
            );
          })}
        </div>

        {!hasTek || !hasQc || !hasUser ? (
          <div className="bg-amber-50 dark:bg-amber-500/15 border border-amber-500/30 rounded-xl px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-300 flex items-center gap-2">
            <FlaticonIcon name="lock" variant="sr" size="sm" />
            <span>
              <strong>Gate Approval:</strong> Koordinator baru dapat menandatangani setelah TTD Teknisi, QC, dan User lengkap.
            </span>
          </div>
        ) : null}

        {/* Daftar Pengecekan QC (6 Item Baku FR.PMT.43-00) */}
        {activeSlot === 'qc' && (
          <div className="bg-white dark:bg-[#152033] rounded-2xl border border-amber-400/60 dark:border-[#f59e0b]/40 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-semibold text-amber-700 dark:text-amber-300">
                Daftar Pengecekan QC (Wajib diisi sebelum TTD QC)
              </h4>
              <span className="text-[10px] text-[#475569] dark:text-slate-400">Not OK wajib isi Keterangan</span>
            </div>

            <div className="space-y-2">
              {qcChecklist.map((item, idx) => (
                <div
                  key={item.no}
                  className={`p-3 rounded-xl border flex flex-col sm:flex-row sm:items-center gap-2.5 ${
                    item.status === 'Not OK'
                      ? 'bg-red-50 dark:bg-red-500/15 border-red-500/35'
                      : 'bg-slate-100 dark:bg-[#1e293b] border-slate-200 dark:border-slate-700/60'
                  }`}
                >
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-medium text-[#0f172a] dark:text-[#f8fafc]">
                      <span className="font-mono text-amber-700 dark:text-amber-300 mr-1.5">{item.no}.</span>
                      {item.label}
                    </p>
                    <input
                      type="text"
                      value={item.keterangan}
                      onChange={(e) => {
                        const val = e.target.value;
                        setQcChecklist((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, keterangan: val } : x))
                        );
                      }}
                      placeholder={
                        item.status === 'Not OK'
                          ? 'Keterangan wajib diisi untuk status Not OK...'
                          : 'Keterangan tambahan (opsional)'
                      }
                      className="luxury-input mt-2 w-full px-2.5 py-1.5 rounded-lg text-xs"
                    />
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        setQcChecklist((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, status: 'OK' } : x))
                        )
                      }
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                        item.status === 'OK'
                          ? 'mieruka-pill-normal'
                          : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400'
                      }`}
                    >
                      OK
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setQcChecklist((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, status: 'Not OK' } : x))
                        )
                      }
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                        item.status === 'Not OK'
                          ? 'mieruka-pill-kritis'
                          : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400'
                      }`}
                    >
                      Not OK
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Input Nama Penanda Tangan & Canvas TTD */}
        <div className="space-y-3">
          <div>
            <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400 block mb-1">
              Nama Lengkap Penanda Tangan ({activeSlot.toUpperCase()}) *
            </label>
            <input
              type="text"
              value={signerName}
              onChange={(e) => setSignerName(e.target.value)}
              placeholder={
                activeSlot === 'qc'
                  ? 'Ketik nama petugas QC...'
                  : activeSlot === 'user'
                  ? 'Ketik nama User / Produksi...'
                  : 'Nama penanda tangan...'
              }
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-medium"
            />
          </div>

          {errorMsg && (
            <p className="text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-500/15 border border-red-500/35 rounded-xl px-3 py-2 flex items-center gap-1.5">
              <FlaticonIcon name="triangle-warning" variant="sr" size="xs" />
              {errorMsg}
            </p>
          )}

          <SignatureCanvas
            label={`Goreskan Tanda Tangan — ${activeSlot.toUpperCase()}`}
            signerName={signerName || undefined}
            filePrefix={`act_${activity.activity_code}_${activeSlot}`}
            onSave={handleSignatureSaved}
            height={140}
          />
        </div>

      </div>
    </DraggableModal>
  );
};
