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
  new_item_pr: {
    tabId: 'tab-gdk-new-item-pr',
    moduleKey: 'gdk_new_item_pr',
    title: 'Permintaan Barang Baru',
    defaultSubTabTitle: 'Input Permintaan',
  },
};

export const ShiftDraftBanner: React.FC = () => {
  const currentUser = useTabStore((s) => s.currentUser);
  const openTab = useTabStore((s) => s.openTab);
  const openPmChecklistTab = useTabStore((s) => s.openPmChecklistTab);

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
      const machineName =
        (typeof dp.execMesin === 'string' && dp.execMesin) || draft.title || 'Checklist PM';
      openPmChecklistTab({
        machineId,
        machineName,
        lokasi: typeof dp.execLokasi === 'string' ? dp.execLokasi : undefined,
        planId: typeof dp.selectedPlanId === 'string' ? dp.selectedPlanId : null,
        targetDate: typeof dp.execDate === 'string' ? dp.execDate : draft.operational_date,
        frekuensi: typeof dp.execFreq === 'string' ? dp.execFreq : undefined,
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
      className="bg-amber-50 dark:bg-[#f59e0b]/15 border-b border-amber-300 dark:border-[#f59e0b]/45 px-3 sm:px-4 py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950 dark:text-amber-100 shrink-0 z-20"
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <span className="w-6 h-6 rounded-md bg-[#f59e0b] text-[#0f172a] flex items-center justify-center shrink-0">
          <FlaticonIcon name="triangle-warning" variant="sr" size="sm" />
        </span>
        <div className="min-w-0">
          <span className="font-semibold text-amber-800 dark:text-[#f59e0b]">
            Draft Shift ({drafts.length} belum selesai):
          </span>{' '}
          <span className="text-amber-900 dark:text-amber-50 truncate">
            {primaryDraft.title}
            {drafts.length > 1 ? ` (+${drafts.length - 1} lainnya)` : ''}
          </span>
        </div>
      </div>

      <TactileButton
        variant="gold"
        onClick={() => handleResumeDraft(primaryDraft)}
        icon="edit"
        iconVariant="sr"
        className="px-3 py-1 text-xs font-semibold shrink-0"
      >
        Lanjutkan
      </TactileButton>
    </div>
  );
};
