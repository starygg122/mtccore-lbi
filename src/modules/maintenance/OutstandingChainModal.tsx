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
      subtitle={`Bagian: ${outstanding.bagian} · Target Shift ${outstanding.target_shift}`}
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
          <p className="text-xs text-[#71717A]">Belum ada riwayat activity terhubung.</p>
        ) : (
          sorted.map((act, idx) => (
            <div
              key={act.id}
              className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 space-y-2 relative"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded-md bg-[#141821] border border-[#D4AF37]/30 font-mono text-[11px] text-[#E8C670]">
                    #{idx + 1} · {act.activity_code}
                  </span>
                  <span className="text-xs text-[#A1A1AA] tabular-nums">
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

              <p className="text-xs font-semibold text-[#F8FAFC]">
                {act.nama_mesin || act.lokasi || 'Umum / Non-Mesin'}
              </p>
              <p className="text-xs text-[#A1A1AA]">
                <strong>PIC:</strong> {act.pic_names || act.created_by_name}
              </p>
              <p className="text-xs text-[#E4E4E7]">
                <strong>Issue:</strong> {act.issue_text || '-'}
              </p>
              <p className="text-xs text-[#6EE7B7]">
                <strong>Rincian:</strong> {act.detail_text || '-'}
              </p>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-white/[0.06]">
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
