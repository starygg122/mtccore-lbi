import React from 'react';
import { ActivityLogFr43, ActivityOutstandingRecord } from '../../hooks/useActivityFr43Queries';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { TactileButton } from '../../components/ui/MotionPrimitives';

interface OutstandingChainModalProps {
  open: boolean;
  onClose: () => void;
  outstanding: ActivityOutstandingRecord | null;
  chainActivities: ActivityLogFr43[];
  onPrintPdf: (act: ActivityLogFr43) => void;
  onOpenSign: (act: ActivityLogFr43) => void;
}

export const OutstandingChainModal: React.FC<OutstandingChainModalProps> = ({
  open,
  onClose,
  outstanding,
  chainActivities,
  onPrintPdf,
  onOpenSign,
}) => {
  if (!outstanding) return null;

  const sorted = [...chainActivities].sort(
    (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
  );

  return (
    <DraggableModal
      open={open}
      onClose={onClose}
      title={`Rantai Outstanding · ${outstanding.outstanding_code}`}
      icon="layers"
      badge={
        <StatusBadge
          tone={outstanding.status === 'Done' ? 'normal' : 'waspada'}
          dot
          label={outstanding.status}
        />
      }
      size="lg"
      footer={
        <TactileButton variant="secondary" onClick={onClose} className="px-4 py-2 text-xs">
          Tutup
        </TactileButton>
      }
    >
      <div className="space-y-3">
        {sorted.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">Belum ada riwayat activity terhubung.</p>
        ) : (
          sorted.map((act, idx) => (
            <div
              key={act.id}
              className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 space-y-2 relative"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-[#1e293b] border border-amber-400/60 dark:border-[#f59e0b]/40 font-mono text-[11px] text-amber-700 dark:text-amber-300">
                    #{idx + 1} · {act.activity_code}
                  </span>
                  <span className="text-xs text-[#475569] dark:text-slate-400 tabular-nums">
                    {act.tanggal} · Shift {act.shift}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <StatusBadge
                    tone={act.completion_status === 'Final' ? 'normal' : 'waspada'}
                    dot
                    label={
                      act.completion_status === 'Temporary' && act.temporary_sub_status
                        ? `Temporary (${act.temporary_sub_status})`
                        : act.completion_status
                    }
                  />
                  <StatusBadge tone="gold" icon={false} label={act.approval_status} />
                </div>
              </div>

              <p className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                {act.nama_mesin || act.lokasi || 'Umum / Non-Mesin'}
              </p>
              <p className="text-xs text-[#475569] dark:text-slate-400">
                <strong>PIC:</strong> {act.pic_names || act.created_by_name}
              </p>
              <p className="text-xs text-slate-700 dark:text-slate-200">
                <strong>Issue:</strong> {act.issue_text || '-'}
              </p>
              <p className="text-xs text-emerald-700 dark:text-emerald-300">
                <strong>Rincian:</strong> {act.detail_text || '-'}
              </p>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-700/60">
                <TactileButton
                  variant="secondary"
                  onClick={() => onOpenSign(act)}
                  icon="edit"
                  className="px-3 py-1 text-[11px]"
                >
                  TTD &amp; QC
                </TactileButton>
                <TactileButton
                  variant="obsidian"
                  disabled={act.approval_status === 'Draft'}
                  onClick={() => onPrintPdf(act)}
                  icon="print"
                  className="px-3 py-1 text-[11px]"
                >
                  PDF FR.PMT.43
                </TactileButton>
              </div>
            </div>
          ))
        )}
      </div>
    </DraggableModal>
  );
};
