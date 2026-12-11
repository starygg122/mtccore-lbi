import React, { useMemo, useState } from 'react';
import { useEscalateOutstandingItem } from '../../hooks/useActivityFr43Queries';
import { useShiftRulesConfig } from '../../hooks/useShiftSecurityQueries';
import { useServerTime } from '../../hooks/useServerTime';
import { useShiftSessionStore } from '../../store/useShiftSessionStore';
import { useTabStore } from '../../stores/useTabStore';
import { isAdminOrSuper } from '../../lib/rbac';
import { getErrorMessage } from '../../lib/supabase';
import { resolveCurrentOperationalShift } from '../../utils/outstandingShiftHelpers';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { StatusBadge } from '../../components/ui/StatusBadge';

interface Props {
  open: boolean;
  onClose: () => void;
  itemType: 'ACTIVITY' | 'WO';
  itemId: string;
  itemCode: string;
  itemTitle: string;
  currentTargetShift?: number;
}

export const OutstandingEscalationModal: React.FC<Props> = ({
  open,
  onClose,
  itemType,
  itemId,
  itemCode,
  itemTitle,
  currentTargetShift,
}) => {
  const currentUser = useTabStore((s) => s.currentUser);
  const isAdmin = isAdminOrSuper(currentUser?.role);
  const sessionShiftCode = useShiftSessionStore((s) => s.activeShiftCode);
  const sessionOpDate = useShiftSessionStore((s) => s.operationalDate);
  const { data: rules = [] } = useShiftRulesConfig();
  const { wibDate, wibTimeShort } = useServerTime(30_000);
  const escalateMut = useEscalateOutstandingItem();

  const activeShiftNo = useMemo(
    () => resolveCurrentOperationalShift(rules, wibTimeShort, sessionShiftCode, isAdmin),
    [rules, wibTimeShort, sessionShiftCode, isAdmin]
  );

  const effectiveShift =
    currentTargetShift && currentTargetShift >= 1 && currentTargetShift <= 3
      ? currentTargetShift
      : activeShiftNo;
  const nextShift = effectiveShift === 1 ? 2 : effectiveShift === 2 ? 3 : 1;

  const [reason, setReason] = useState('');
  const [action, setAction] = useState<'OPER_NEXT_SHIFT' | 'RESCHEDULE_ADMIN'>('OPER_NEXT_SHIFT');
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrMsg(null);
    const trimmed = reason.trim();
    if (trimmed.length < 3) {
      setErrMsg('Wajib mengisi "Alasan Tidak Bisa Dikerjakan" minimal 3 karakter.');
      return;
    }

    try {
      await escalateMut.mutateAsync({
        item_type: itemType,
        item_id: itemId,
        action,
        reason: trimmed,
        current_shift: effectiveShift,
        operational_date: sessionOpDate || wibDate,
      });
      setReason('');
      onClose();
    } catch (err) {
      setErrMsg(getErrorMessage(err, 'Gagal mengirim eskalasi Outstanding.'));
    }
  };

  return (
    <DraggableModal
      open={open}
      onClose={onClose}
      title={`Laporkan Kendala & Eskalasi · ${itemCode}`}
      icon="exchange"
      size="md"
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <div className="rounded-xl bg-[#07080B] border border-white/[0.08] p-3.5 space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-mono font-semibold text-[#F3DC99]">{itemCode}</span>
            <StatusBadge
              tone="gold"
              icon={false}
              label={`Shift Dilaporkan: Shift ${effectiveShift}`}
            />
          </div>
          <p className="text-xs text-[#E4E4E7] font-medium leading-snug">{itemTitle}</p>
        </div>

        <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-3 flex items-start gap-2.5 text-[11px] text-[#A7F3D0]">
          <FlaticonIcon name="shield-check" size="sm" className="shrink-0 mt-0.5 text-[#34D399]" />
          <p className="leading-relaxed">
            Melaporkan kendala secara resmi disertai <strong>Alasan</strong> dan tindakan Oper Shift / Reschedule Admin akan mencatat status <strong>Excused</strong> sehingga <strong>TIDAK mengurangi skor KPI teknisi</strong> shift berjalan.
          </p>
        </div>

        <div>
          <label className="text-xs font-semibold text-[#F8FAFC] block mb-1.5">
            Alasan Tidak Bisa Dikerjakan <span className="text-rose-400">*</span>
          </label>
          <textarea
            required
            minLength={3}
            rows={3}
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
              if (errMsg) setErrMsg(null);
            }}
            placeholder="Contoh: Menunggu sparepart PR belum datang / Mesin sedang running produksi penuh hingga besok pagi..."
            className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
          />
        </div>

        <div className="space-y-2">
          <label className="text-xs font-semibold text-[#F8FAFC] block">
            Pilih Tindakan Lanjutan <span className="text-rose-400">*</span>
          </label>

          <label
            className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition-colors ${
              action === 'OPER_NEXT_SHIFT'
                ? 'bg-[#D4AF37]/10 border-[#D4AF37]/50'
                : 'bg-[#07080B] border-white/[0.08] hover:border-white/[0.18]'
            }`}
          >
            <input
              type="radio"
              name="escalation_action"
              checked={action === 'OPER_NEXT_SHIFT'}
              onChange={() => setAction('OPER_NEXT_SHIFT')}
              className="mt-1 accent-[#D4AF37] cursor-pointer"
            />
            <div className="text-xs">
              <p className="font-semibold text-[#F3DC99]">
                Oper ke Shift Berikutnya (Shift {nextShift})
              </p>
              <p className="text-[11px] text-[#A1A1AA] mt-0.5">
                Otomatis memindahkan Target Shift ke Shift {nextShift} dan mencatat log serah terima shift secara resmi.
              </p>
            </div>
          </label>

          <label
            className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition-colors ${
              action === 'RESCHEDULE_ADMIN'
                ? 'bg-amber-500/12 border-amber-500/50'
                : 'bg-[#07080B] border-white/[0.08] hover:border-white/[0.18]'
            }`}
          >
            <input
              type="radio"
              name="escalation_action"
              checked={action === 'RESCHEDULE_ADMIN'}
              onChange={() => setAction('RESCHEDULE_ADMIN')}
              className="mt-1 accent-[#F59E0B] cursor-pointer"
            />
            <div className="text-xs">
              <p className="font-semibold text-[#FCD34D]">
                Kirim ke Admin untuk Reschedule
              </p>
              <p className="text-[11px] text-[#A1A1AA] mt-0.5">
                Mengubah status menjadi Menunggu Reschedule Admin agar Admin/Super Admin dapat menjadwalkan ulang tanggal &amp; shift.
              </p>
            </div>
          </label>
        </div>

        {errMsg && (
          <div className="rounded-xl bg-rose-500/12 border border-rose-500/35 px-3 py-2 text-xs text-rose-200">
            {errMsg}
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-white/[0.08]">
          <TactileButton variant="secondary" onClick={onClose} className="px-4 py-2 text-xs">
            Batal
          </TactileButton>
          <TactileButton
            type="submit"
            variant="gold"
            icon="check"
            disabled={escalateMut.isPending}
            className="px-4 py-2 text-xs"
          >
            {escalateMut.isPending ? 'Memproses...' : 'Kirim & Tandai Excused'}
          </TactileButton>
        </div>
      </form>
    </DraggableModal>
  );
};
