import React, { useState } from 'react';
import { getErrorMessage } from '../../lib/supabase';
import type { WorkOrderV4 } from '../../hooks/useMaintenanceQueries';
import {
  WoHandoverSignaturesMap,
  useCompleteWoPendingSignatures,
} from '../../hooks/useWoFr13Queries';
import { DraggableModal } from '../../components/ui/DraggableModal';
import {
  HybridSignaturePicker,
  HybridSignatureValue,
  toWoSingleSignatureData,
} from '../../components/ui/HybridSignaturePicker';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';

interface WoPendingSignatureModalProps {
  open: boolean;
  onClose: () => void;
  wo: WorkOrderV4 | null;
  onCompleted?: (res: { wo_number: string; status: string }) => void;
}

function initSig(
  raw?: {
    name?: string;
    department?: string;
    signature_url?: string;
    storage_path?: string;
    master_signature_id?: string | null;
    status?: 'Signed' | 'Pending' | 'N/A';
  },
  fallbackName = '',
  fallbackStatus: 'Signed' | 'Pending' | 'N/A' = 'Pending'
): HybridSignatureValue {
  return {
    name: raw?.name || fallbackName || '',
    department: raw?.department || '',
    signature_url: raw?.signature_url || '',
    storage_path: raw?.storage_path || '',
    master_signature_id: raw?.master_signature_id ?? null,
    status: raw?.status || fallbackStatus,
  };
}

export const WoPendingSignatureModal: React.FC<WoPendingSignatureModalProps> = ({
  open,
  onClose,
  wo,
  onCompleted,
}) => {
  const completePendingMut = useCompleteWoPendingSignatures();
  const hs = (wo?.handover_signatures || {}) as WoHandoverSignaturesMap;

  const [qcVal, setQcVal] = useState<HybridSignatureValue>(() =>
    initSig(hs.qc, wo?.qc_name, wo?.qc_status || 'Pending')
  );
  const [userVal, setUserVal] = useState<HybridSignatureValue>(() =>
    initSig(hs.user, wo?.user_name, wo?.user_status || 'Pending')
  );
  const [koorVal, setKoorVal] = useState<HybridSignatureValue>(() =>
    initSig(hs.koor_mtc, wo?.koor_mtc_name, wo?.koor_mtc_status || 'Pending')
  );
  const [errMsg, setErrMsg] = useState<string | null>(null);

  if (!open || !wo) return null;

  const handleSave = async () => {
    setErrMsg(null);
    try {
      const payload: WoHandoverSignaturesMap = {
        qc: toWoSingleSignatureData(qcVal),
        user: toWoSingleSignatureData(userVal),
        koor_mtc: toWoSingleSignatureData(koorVal),
      };
      const res = await completePendingMut.mutateAsync({
        wo_id: wo.id,
        handover_signatures: payload,
      });
      onCompleted?.(res);
      onClose();
    } catch (err) {
      setErrMsg(getErrorMessage(err, 'Gagal menyimpan TTD menyusul.'));
    }
  };

  return (
    <DraggableModal
      open={open}
      onClose={onClose}
      title={`Lengkapi TTD Serah Terima — ${wo.wo_number}`}
      icon="pencil"
      size="xl"
    >
      <div className="space-y-4">
        <div className="rounded-xl bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 p-3 text-xs text-slate-700 dark:text-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">
              {wo.master_assets?.asset_name || wo.objek_non_mesin || wo.departemen}
            </p>
            <p className="text-[11px] text-[#475569] dark:text-slate-400 mt-0.5 line-clamp-2">
              {wo.action_taken || wo.problem_description}
            </p>
          </div>
          {wo.outstanding_shift ? (
            <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/35">
              Outstanding Shift {wo.outstanding_shift}
            </span>
          ) : null}
        </div>

        <p className="text-[11px] text-[#475569] dark:text-slate-400 flex items-center gap-1.5">
          <FlaticonIcon name="info" size="xs" className="text-amber-700 dark:text-amber-300" />
          Jika seluruh slot TTD (QC, User, &amp; Koor Maintenance) sudah lengkap atau ditandai N/A,
          status WO otomatis berubah menjadi <strong className="text-emerald-700 dark:text-emerald-300">Completed / Closed</strong>{' '}
          dan siap cetak PDF FR.PMT.13.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <HybridSignaturePicker
            label="Verifikasi QC"
            roleCategory="QC"
            value={qcVal}
            onChange={setQcVal}
            allowSkip
            allowNA
            defaultDepartment="Quality Control"
            compact
          />
          <HybridSignaturePicker
            label="Penerima / User"
            roleCategory="User"
            value={userVal}
            onChange={setUserVal}
            allowSkip
            allowNA
            defaultDepartment={wo.departemen || ''}
            compact
          />
          <HybridSignaturePicker
            label="Koor Maintenance"
            roleCategory="Koor Maintenance"
            value={koorVal}
            onChange={setKoorVal}
            allowSkip
            allowNA
            defaultDepartment="Maintenance"
            compact
          />
        </div>

        {errMsg && (
          <div className="rounded-xl bg-rose-50 dark:bg-rose-500/15 border border-rose-500/35 px-3.5 py-2 text-xs text-rose-700 dark:text-rose-300">
            {errMsg}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-700/60">
          <TactileButton
            type="button"
            variant="secondary"
            onClick={onClose}
            className="px-4 py-2 text-xs"
          >
            Batal
          </TactileButton>
          <TactileButton
            type="button"
            variant="gold"
            disabled={completePendingMut.isPending}
            onClick={() => void handleSave()}
            icon="check"
            className="px-4 py-2 text-xs"
          >
            {completePendingMut.isPending ? 'Menyimpan...' : 'Simpan TTD Serah Terima'}
          </TactileButton>
        </div>
      </div>
    </DraggableModal>
  );
};
