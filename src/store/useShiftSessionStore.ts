import { create } from 'zustand';

export type ShiftCode = 'SHIFT_1' | 'SHIFT_2' | 'SHIFT_3';

export type ShiftDraftModuleKey = 'monitoring' | 'activity' | 'pm' | 'wo' | 'new_item_pr';

export type ToastTone = 'info' | 'warning' | 'success' | 'danger';

export interface ShiftRuleConfig {
  shift_code: ShiftCode;
  shift_name: string;
  work_start: string;
  work_end: string;
  input_start: string;
  input_end: string;
  extend_minutes: number;
  max_technician_slots: number;
  updated_by?: string | null;
  updated_at?: string;
}

export interface ShiftActiveTechnician {
  id: string;
  user_id: string | null;
  nama: string;
  inisial: string;
  jabatan: string;
  divisi: string;
  is_active: boolean;
}

export interface ShiftOverlapOption {
  shiftCode: ShiftCode;
  shiftName: string;
  operationalDate: string;
  timeRangeLabel?: string;
  label: string;
}

export interface ShiftDraftItem {
  id: string;
  module: ShiftDraftModuleKey;
  title: string;
  operational_date: string;
  shift_code: ShiftCode;
  draft_payload: Record<string, unknown>;
  updated_at: string;
}

export interface ToastAction {
  label: string;
  onClick: () => void | Promise<void>;
}

export interface RealtimeToastPayload {
  id: number;
  message: string;
  tone: ToastTone;
  durationMs: number;
  action?: ToastAction;
  showProgress?: boolean;
}

export interface DeviceActivePic {
  id: string;
  nama: string;
  inisial?: string;
  jabatan?: string;
  divisi?: string;
}

const ACTIVE_PIC_LS_KEY = 'activePic';
const ACTIVE_PIC_SHIFT_LS_KEY = 'activePicShiftId';
const ACTIVE_PIC_DATE_LS_KEY = 'activePicDate';

function readStoredActivePic(): {
  activePic: DeviceActivePic | null;
  activePicShiftId: ShiftCode | null;
  activePicDate: string | null;
} {
  if (typeof window === 'undefined') {
    return { activePic: null, activePicShiftId: null, activePicDate: null };
  }
  try {
    const rawPic = window.localStorage.getItem(ACTIVE_PIC_LS_KEY);
    const rawShift = window.localStorage.getItem(ACTIVE_PIC_SHIFT_LS_KEY);
    const rawDate = window.localStorage.getItem(ACTIVE_PIC_DATE_LS_KEY);

    let parsedPic: DeviceActivePic | null = null;
    if (rawPic && rawPic.trim()) {
      try {
        const obj = JSON.parse(rawPic) as Partial<DeviceActivePic>;
        if (obj && typeof obj === 'object' && typeof obj.nama === 'string' && obj.nama.trim()) {
          parsedPic = {
            id: typeof obj.id === 'string' && obj.id.trim() ? obj.id : obj.nama.trim(),
            nama: obj.nama.trim(),
            inisial: typeof obj.inisial === 'string' ? obj.inisial : undefined,
            jabatan: typeof obj.jabatan === 'string' ? obj.jabatan : undefined,
            divisi: typeof obj.divisi === 'string' ? obj.divisi : undefined,
          };
        }
      } catch {
        // Fallback jika tersimpan sebagai string nama polos
        parsedPic = { id: rawPic.trim(), nama: rawPic.trim() };
      }
    }

    const validShift: ShiftCode | null =
      rawShift === 'SHIFT_1' || rawShift === 'SHIFT_2' || rawShift === 'SHIFT_3'
        ? rawShift
        : null;
    const validDate = rawDate && /^\d{4}-\d{2}-\d{2}$/.test(rawDate.trim()) ? rawDate.trim() : null;

    return {
      activePic: parsedPic,
      activePicShiftId: parsedPic ? validShift : null,
      activePicDate: parsedPic ? validDate : null,
    };
  } catch {
    return { activePic: null, activePicShiftId: null, activePicDate: null };
  }
}

function persistActivePicToStorage(
  pic: DeviceActivePic | null,
  shiftId: ShiftCode | null,
  dateStr: string | null
): void {
  if (typeof window === 'undefined') return;
  try {
    if (!pic) {
      window.localStorage.removeItem(ACTIVE_PIC_LS_KEY);
      window.localStorage.removeItem(ACTIVE_PIC_SHIFT_LS_KEY);
      window.localStorage.removeItem(ACTIVE_PIC_DATE_LS_KEY);
      return;
    }
    window.localStorage.setItem(ACTIVE_PIC_LS_KEY, JSON.stringify(pic));
    if (shiftId) {
      window.localStorage.setItem(ACTIVE_PIC_SHIFT_LS_KEY, shiftId);
    } else {
      window.localStorage.removeItem(ACTIVE_PIC_SHIFT_LS_KEY);
    }
    if (dateStr) {
      window.localStorage.setItem(ACTIVE_PIC_DATE_LS_KEY, dateStr);
    } else {
      window.localStorage.removeItem(ACTIVE_PIC_DATE_LS_KEY);
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function shiftCodeToNumber(code?: ShiftCode | string | null): 1 | 2 | 3 {
  if (code === 'SHIFT_2') return 2;
  if (code === 'SHIFT_3') return 3;
  return 1;
}

export function shiftNumberToCode(num?: number | null): ShiftCode {
  if (num === 2) return 'SHIFT_2';
  if (num === 3) return 'SHIFT_3';
  return 'SHIFT_1';
}

export const DEFAULT_SHIFT_RULES: ShiftRuleConfig[] = [
  {
    shift_code: 'SHIFT_1',
    shift_name: 'Shift 1 (Pagi)',
    work_start: '07:00:00',
    work_end: '15:30:00',
    input_start: '07:00:00',
    input_end: '15:30:00',
    extend_minutes: 0,
    max_technician_slots: 3,
  },
  {
    shift_code: 'SHIFT_2',
    shift_name: 'Shift 2 (Sore)',
    work_start: '15:00:00',
    work_end: '23:30:00',
    input_start: '15:00:00',
    input_end: '23:30:00',
    extend_minutes: 0,
    max_technician_slots: 2,
  },
  {
    shift_code: 'SHIFT_3',
    shift_name: 'Shift 3 (Malam)',
    work_start: '23:00:00',
    work_end: '07:30:00',
    input_start: '23:00:00',
    input_end: '07:30:00',
    extend_minutes: 0,
    max_technician_slots: 2,
  },
];

interface ShiftSessionState {
  rules: ShiftRuleConfig[];
  serverWibNowMs: number;
  serverWibDate: string;
  serverWibTimeShort: string;
  serverWibTimeFull: string;
  isServerSynced: boolean;

  activeShiftCode: ShiftCode | null;
  operationalDate: string | null;
  isInOverlapWindow: boolean;
  overlapOptions: { previous: ShiftOverlapOption; next: ShiftOverlapOption } | null;
  shiftChoiceConfirmed: boolean;
  forceShiftChooserOpen: boolean;

  hardCutoffMs: number | null;
  remainingSecondsToCutoff: number | null;
  cutoffModalOpen: boolean;

  activeSessionId: string | null;
  activeTechnicianIds: string[];
  activeTechnicians: ShiftActiveTechnician[];
  allMasterTechnicians: ShiftActiveTechnician[];
  sessionLoadedKey: string | null;
  teamModalOpen: boolean;
  teamEditMode: boolean;

  pendingDraftToResume: ShiftDraftItem | null;
  draftSavers: Record<string, () => Promise<void>>;
  realtimeToast: RealtimeToastPayload | null;

  activePic: DeviceActivePic | null;
  activePicShiftId: ShiftCode | null;
  activePicDate: string | null;

  setRules: (rules: ShiftRuleConfig[]) => void;
  setAllMasterTechnicians: (techs: ShiftActiveTechnician[]) => void;
  setClockSnapshot: (snap: {
    serverWibNowMs: number;
    serverWibDate: string;
    serverWibTimeShort: string;
    serverWibTimeFull: string;
    isServerSynced: boolean;
    isInOverlapWindow: boolean;
    overlapOptions: { previous: ShiftOverlapOption; next: ShiftOverlapOption } | null;
    hardCutoffMs: number | null;
    remainingSecondsToCutoff: number | null;
  }) => void;
  selectShift: (shiftCode: ShiftCode, operationalDate: string, confirmed?: boolean) => void;
  setAutoShiftIfUnset: (shiftCode: ShiftCode, operationalDate: string) => void;
  openShiftSwitchModal: () => void;
  closeShiftSwitchModal: () => void;

  setTeamSession: (params: {
    sessionId: string | null;
    sessionKey: string;
    technicianIds: string[];
    technicians: ShiftActiveTechnician[];
  }) => void;
  clearTeamSessionLoaded: () => void;
  openTeamModal: (editMode?: boolean) => void;
  closeTeamModal: () => void;

  setCutoffModalOpen: (open: boolean) => void;
  setPendingDraftToResume: (draft: ShiftDraftItem | null) => void;
  registerDraftSaver: (key: string, fn: () => Promise<void>) => void;
  unregisterDraftSaver: (key: string) => void;
  runAllDraftSavers: () => Promise<void>;

  showRealtimeToast: (
    message: string,
    tone?: ToastTone,
    durationMs?: number,
    options?: { action?: ToastAction; showProgress?: boolean }
  ) => void;
  clearRealtimeToast: () => void;
  setActivePic: (
    pic: DeviceActivePic | null,
    shiftId?: ShiftCode | null,
    dateStr?: string | null
  ) => void;
  confirmActivePicForShift: (shiftId: ShiftCode, dateStr: string) => void;
  syncActivePicFromStorage: () => void;
  resetShiftSession: () => void;
}

const initialStoredPic = readStoredActivePic();

export const useShiftSessionStore = create<ShiftSessionState>((set, get) => ({
  rules: DEFAULT_SHIFT_RULES,
  serverWibNowMs: Date.now(),
  serverWibDate: '',
  serverWibTimeShort: '--:--',
  serverWibTimeFull: '--:--:--',
  isServerSynced: false,

  activeShiftCode: null,
  operationalDate: null,
  isInOverlapWindow: false,
  overlapOptions: null,
  shiftChoiceConfirmed: false,
  forceShiftChooserOpen: false,

  hardCutoffMs: null,
  remainingSecondsToCutoff: null,
  cutoffModalOpen: false,

  activeSessionId: null,
  activeTechnicianIds: [],
  activeTechnicians: [],
  allMasterTechnicians: [],
  sessionLoadedKey: null,
  teamModalOpen: false,
  teamEditMode: false,

  pendingDraftToResume: null,
  draftSavers: {},
  realtimeToast: null,

  activePic: initialStoredPic.activePic,
  activePicShiftId: initialStoredPic.activePicShiftId,
  activePicDate: initialStoredPic.activePicDate,

  setRules: (rules) => set({ rules: rules.length > 0 ? rules : DEFAULT_SHIFT_RULES }),
  setAllMasterTechnicians: (techs) => set({ allMasterTechnicians: techs }),

  setClockSnapshot: (snap) => set(snap),

  selectShift: (shiftCode, operationalDate, confirmed = true) =>
    set((state) => {
      const changed =
        state.activeShiftCode !== shiftCode || state.operationalDate !== operationalDate;
      return {
        activeShiftCode: shiftCode,
        operationalDate,
        shiftChoiceConfirmed: confirmed,
        forceShiftChooserOpen: false,
        ...(changed
          ? {
              activeSessionId: null,
              activeTechnicianIds: [],
              activeTechnicians: [],
              sessionLoadedKey: null,
            }
          : {}),
      };
    }),

  setAutoShiftIfUnset: (shiftCode, operationalDate) =>
    set((state) => {
      if (state.activeShiftCode === shiftCode && state.operationalDate === operationalDate) {
        return state.shiftChoiceConfirmed ? state : { shiftChoiceConfirmed: true };
      }
      return {
        activeShiftCode: shiftCode,
        operationalDate,
        shiftChoiceConfirmed: true,
        forceShiftChooserOpen: false,
        activeSessionId: null,
        activeTechnicianIds: [],
        activeTechnicians: [],
        sessionLoadedKey: null,
      };
    }),

  openShiftSwitchModal: () => set({ forceShiftChooserOpen: true }),
  closeShiftSwitchModal: () => set({ forceShiftChooserOpen: false }),

  setTeamSession: ({ sessionId, sessionKey, technicianIds, technicians }) =>
    set({
      activeSessionId: sessionId,
      sessionLoadedKey: sessionKey,
      activeTechnicianIds: technicianIds,
      activeTechnicians: technicians,
      teamModalOpen: false,
      teamEditMode: false,
    }),

  clearTeamSessionLoaded: () =>
    set({
      activeSessionId: null,
      sessionLoadedKey: null,
      activeTechnicianIds: [],
      activeTechnicians: [],
    }),

  openTeamModal: (editMode = true) => set({ teamModalOpen: true, teamEditMode: editMode }),
  closeTeamModal: () => set({ teamModalOpen: false, teamEditMode: false }),

  setCutoffModalOpen: (open) => set({ cutoffModalOpen: open }),
  setPendingDraftToResume: (draft) => set({ pendingDraftToResume: draft }),

  registerDraftSaver: (key, fn) =>
    set((state) => ({
      draftSavers: { ...state.draftSavers, [key]: fn },
    })),

  unregisterDraftSaver: (key) =>
    set((state) => {
      if (!state.draftSavers[key]) return state;
      const next = { ...state.draftSavers };
      delete next[key];
      return { draftSavers: next };
    }),

  runAllDraftSavers: async () => {
    const savers = Object.values(get().draftSavers);
    if (savers.length === 0) return;
    await Promise.allSettled(savers.map((fn) => fn()));
  },

  showRealtimeToast: (message, tone = 'info', durationMs, options) => {
    const resolvedDuration = durationMs ?? (options?.action ? 5000 : 3000);
    set({
      realtimeToast: {
        id: Date.now() + Math.floor(Math.random() * 1000),
        message,
        tone,
        durationMs: resolvedDuration,
        action: options?.action,
        showProgress: options?.showProgress ?? Boolean(options?.action),
      },
    });
  },

  clearRealtimeToast: () => set({ realtimeToast: null }),

  setActivePic: (pic, shiftId, dateStr) => {
    const state = get();
    const resolvedShift = pic ? (shiftId ?? state.activeShiftCode) : null;
    const resolvedDate = pic ? (dateStr ?? (state.operationalDate || state.serverWibDate || null)) : null;
    persistActivePicToStorage(pic, resolvedShift, resolvedDate);
    set({
      activePic: pic,
      activePicShiftId: resolvedShift,
      activePicDate: resolvedDate,
    });
  },

  confirmActivePicForShift: (shiftId, dateStr) => {
    const pic = get().activePic;
    if (!pic) return;
    persistActivePicToStorage(pic, shiftId, dateStr);
    set({
      activePicShiftId: shiftId,
      activePicDate: dateStr,
    });
  },

  syncActivePicFromStorage: () => {
    const loaded = readStoredActivePic();
    set({
      activePic: loaded.activePic,
      activePicShiftId: loaded.activePicShiftId,
      activePicDate: loaded.activePicDate,
    });
  },

  resetShiftSession: () =>
    set({
      activeShiftCode: null,
      operationalDate: null,
      isInOverlapWindow: false,
      overlapOptions: null,
      shiftChoiceConfirmed: false,
      forceShiftChooserOpen: false,
      hardCutoffMs: null,
      remainingSecondsToCutoff: null,
      cutoffModalOpen: false,
      activeSessionId: null,
      activeTechnicianIds: [],
      activeTechnicians: [],
      sessionLoadedKey: null,
      teamModalOpen: false,
      teamEditMode: false,
      pendingDraftToResume: null,
    }),
}));
