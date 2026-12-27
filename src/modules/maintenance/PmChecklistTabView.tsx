import React from 'react';
import { useTabStore, type WorkspaceTab } from '../../stores/useTabStore';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { PmExecutionChecklistForm } from './PmExecutionChecklistForm';

interface PmChecklistTabViewProps {
  parentTab: WorkspaceTab;
}

/**
 * Dynamic Internal Workspace Tab untuk Input Preventive Maintenance (Keep-Alive).
 * Setiap mesin + tanggal jadwal memiliki `parentTab.id` unik (`pm-checklist-${machineId}-${date}`)
 * sehingga banyak jadwal PM bisa dikerjakan paralel tanpa saling menimpa state maupun draft.
 */
export const PmChecklistTabView: React.FC<PmChecklistTabViewProps> = ({ parentTab }) => {
  const setTabDirty = useTabStore((s) => s.setTabDirty);
  const closeTab = useTabStore((s) => s.closeTab);
  const openTab = useTabStore((s) => s.openTab);
  const meta = parentTab.pmChecklistMeta;

  return (
    <div className="w-full max-w-4xl mx-auto px-3 sm:px-5 lg:px-6 py-4 sm:py-5 pb-20">
      <PmExecutionChecklistForm
        draftScopeKey={parentTab.id}
        machineId={meta?.machineId}
        machineName={meta?.machineName}
        assetCode={meta?.assetCode}
        lokasi={meta?.lokasi}
        planId={meta?.planId}
        targetDate={meta?.targetDate}
        frekuensi={meta?.frekuensi}
        serverDraftId={meta?.draftId}
        onDirtyChange={(dirty) => setTabDirty(parentTab.id, dirty)}
        onCloseRequest={() => closeTab(parentTab.id)}
        closeLabel="Tutup Tab Checklist Ini"
        secondaryBackAction={
          <TactileButton
            variant="obsidian"
            onClick={() => {
              openTab({
                id: 'tab-pm-schedule',
                moduleKey: 'pm_schedule',
                title: 'Preventive (PM)',
                defaultSubTabTitle: 'Jadwal & Monitoring PM',
              });
            }}
            icon="calendar-check"
            className="px-4 py-2 text-xs"
          >
            Kembali ke Preventive (PM)
          </TactileButton>
        }
      />
    </div>
  );
};
