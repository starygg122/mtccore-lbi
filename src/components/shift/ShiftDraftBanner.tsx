import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '../../lib/supabase';
import { useTabStore, type ModuleKey } from '../../stores/useTabStore';
import {
  useShiftSessionStore,
  type ShiftDraftItem,
  type ShiftDraftModuleKey,
} from '../../store/useShiftSessionStore';
import { FlaticonIcon } from '../ui/FlaticonIcon';
import { TactileButton } from '../ui/MotionPrimitives';
import { openPmChecklistInNewTab } from '../../utils/pmChecklistLauncher';

const MODULE_ROUTE_MAP: Record<
  ShiftDraftModuleKey,
  { tabId: string; moduleKey: ModuleKey; title: string; defaultSubTabTitle: string }
> = {
  monitoring: {
    tabId: 'tab-suhu-input',
    moduleKey: 'suhu_input',
    title: 'Monitoring Suhu & Energi',
    defaultSubTabTitle: 'Input Suhu & Energi',
  },
  activity: {
    tabId: 'tab-act-logbook',
    moduleKey: 'act_logbook',
    title: 'Activity (Logbook Shift)',
    defaultSubTabTitle: 'Dashboard Activity',
  },
  pm: {
    tabId: 'tab-pm-schedule',
    moduleKey: 'pm_schedule',
    title: 'Preventive (PM)',
    defaultSubTabTitle: 'Jadwal & Kalendar PM',
  },
  wo: {
    tabId: 'tab-wo-main',
    moduleKey: 'wo_list',
    title: 'Work Order (WO)',
    defaultSubTabTitle: 'Daftar Work Order',
  },
};

export const ShiftDraftBanner: React.FC = () => {
  const currentUser = useTabStore((s) => s.currentUser);
  const openTab = useTabStore((s) => s.openTab);

  const activeShiftCode = useShiftSessionStore((s) => s.activeShiftCode);
  const setPendingDraftToResume = useShiftSessionStore((s) => s.setPendingDraftToResume);

  const { data: drafts = [] } = useQuery({
    queryKey: ['shift_drafts_banner', activeShiftCode],
    enabled: Boolean(currentUser && activeShiftCode),
    staleTime: 1000 * 30,
    refetchInterval: 1000 * 60,
    queryFn: async () => {
      if (!activeShiftCode) return [] as ShiftDraftItem[];
      const { data, error } = await supabase.rpc('rpc_get_shift_drafts', {
        p_shift_code: activeShiftCode,
      });
      if (error || !Array.isArray(data)) return [] as ShiftDraftItem[];
      return data as ShiftDraftItem[];
    },
  });

  if (!currentUser || !activeShiftCode || drafts.length === 0) {
    return null;
  }

  const primaryDraft = drafts[0];

  const handleResumeDraft = (draft: ShiftDraftItem) => {
    if (draft.module === 'pm') {
      const dp = (draft.draft_payload || {}) as Record<string, unknown>;
      const machineId =
        (typeof dp.execAssetId === 'string' && dp.execAssetId) ||
        (typeof dp.execMesin === 'string' && dp.execMesin) ||
        'manual';
      openPmChecklistInNewTab({
        machineId,
        planId: typeof dp.selectedPlanId === 'string' ? dp.selectedPlanId : null,
        date: typeof dp.execDate === 'string' ? dp.execDate : draft.operational_date,
        frek: typeof dp.execFreq === 'string' ? dp.execFreq : null,
        draftId: draft.id,
      });
      return;
    }

    setPendingDraftToResume(draft);
    const target = MODULE_ROUTE_MAP[draft.module] || MODULE_ROUTE_MAP.monitoring;
    openTab({
      id: target.tabId,
      moduleKey: target.moduleKey,
      title: target.title,
      defaultSubTabTitle: target.defaultSubTabTitle,
    });
  };

  return (
    <div
      role="region"
      aria-label="Notifikasi Draft Shift"
      className="bg-[#f59e0b]/15 border-b border-[#f59e0b]/50 px-3 sm:px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-100 shrink-0 z-20"
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <span className="w-6 h-6 rounded-lg bg-[#f59e0b] text-[#0f172a] flex items-center justify-center shrink-0">
          <FlaticonIcon name="triangle-warning" variant="sr" size="sm" />
        </span>
        <div className="min-w-0">
          <span className="font-bold text-[#f59e0b]">
            DRAFT Shift Anda ({drafts.length} item belum diselesaikan):
          </span>{' '}
          <span className="text-amber-50 truncate">
            {primaryDraft.title}
            {drafts.length > 1 ? ` (+${drafts.length - 1} draft lainnya)` : ''}
          </span>
        </div>
      </div>

      <TactileButton
        variant="gold"
        onClick={() => handleResumeDraft(primaryDraft)}
        icon="edit"
        iconVariant="sr"
        className="px-3.5 py-1.5 text-xs font-bold shrink-0"
      >
        Lanjutkan Pengisian
      </TactileButton>
    </div>
  );
};
