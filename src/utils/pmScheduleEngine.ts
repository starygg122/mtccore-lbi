import type { MasterAssetFull } from '../hooks/useMasterDatabaseQueries';
import {
  formatPmHistoryTechnicians,
  type PmHistoryRecord,
  type PmPlanRecord,
  type PmScheduleRevision,
} from '../hooks/useMaintenanceQueries';
import {
  PM_FREQUENCY_INTERVAL_DAYS,
  PM_FREQUENCY_MAP,
  PM_FREQUENCY_SORT_ORDER,
  isTargetMonthActiveForPlan,
  normalizePmFrequency,
  type PmCanonicalFrequency,
} from '../constants/pmFrequencies';

// ============================================================================
// PM Monthly Schedule Engine — Adapted from CMMS MTC (`PMD_Engine.gs` & `pmd_core`)
// Pure, timezone-safe integer day-number math (UTC days since 1970-01-01).
// ============================================================================

export type CanonicalPmFrequency = PmCanonicalFrequency;

export type PmDisplayMode = 'lengkap' | 'rencana';

export type PmCellCode = '' | 'P' | 'D' | 'PD' | '!';

export type PmPlanRowStatus = 'Selesai' | 'Overdue' | 'Terjadwal' | 'Tidak Dipantau';

export type PmRiskLevel = 'Aman' | 'Perhatian' | 'Berisiko' | '';

export interface PmCategoryTabDef {
  id: string;
  label: string;
  group: 'Mesin' | 'Fac & Util';
  count: number;
}

export interface PmDayHeader {
  day: number;
  iso: string;
  dn: number;
  /** 1 = Senin ... 7 = Minggu */
  weekday: number;
  /** Inisial hari Indonesia: S, S, R, K, J, S, M */
  initial: string;
  dayName: string;
  isWeekend: boolean;
  isRefDate: boolean;
}

export interface GeneratedPmPlanRow {
  planKey: string;
  planRecordId: string;
  assetId: string;
  assetCode: string;
  assetName: string;
  lokasi: string;
  frekuensi: CanonicalPmFrequency;
  windowStartDn: number;
  windowEndDn: number;
  windowStartIso: string;
  windowEndIso: string;
  autoDateDn: number;
  finalDateDn: number;
  finalDateIso: string;
  month: number; // 1..12
  day: number; // 1..31
  status: PmPlanRowStatus;
  isDone: boolean;
  isOverdue: boolean;
  isMonitored: boolean;
  actualDateIso: string | null;
  matchedHistoryId: string | null;
  revisionId?: string | null;
  revisionReason: string | null;
  revisedFromIso: string | null;
  revisionUpdatedBy?: string | null;
  revisionUpdatedAt?: string | null;
  planRescheduleNote?: string | null;
}

export interface PmGridCell {
  day: number;
  iso: string;
  planCount: number;
  doneCount: number;
  overdueCount: number;
  code: PmCellCode;
  planRows: GeneratedPmPlanRow[];
  histories: PmHistoryRecord[];
}

export interface PmFrequencyMonthlyProgress {
  frekuensi: CanonicalPmFrequency;
  planned: number;
  done: number;
  overdue: number;
  allDone: boolean;
}

export interface PmMatrixMachineRow {
  asset: MasterAssetFull;
  sortOrder: number;
  roomDisplay: string;
  areaDisplay: string;
  cells: Record<number, PmGridCell>;
  monthPlanCount: number;
  monthDoneCount: number;
  monthOverdueCount: number;
  monthPlanTargetsCount: number;
  monthPlannedCompletedCount: number;
  /** True HANYA jika mesin punya target rencana bulan ini DAN seluruh frekuensi target bulan ini telah selesai (`Done`) */
  allTargetsDone: boolean;
  /** True jika semua rencana bulan ini sebagian selesai (multi-frekuensi belum tuntas semua) */
  partialTargetsDone: boolean;
  frequencyProgress: PmFrequencyMonthlyProgress[];
  activeFrequencies: CanonicalPmFrequency[];
  hasActivePlan: boolean;
  riskLevel: PmRiskLevel;
}

export interface PmMonthlyMatrixResult {
  year: number;
  month: number;
  monthLabel: string;
  daysInMonth: number;
  days: PmDayHeader[];
  refDateIso: string;
  refDayInMonth: number | null;
  rows: PmMatrixMachineRow[];
  dailyTotalPlan: number[]; // length = daysInMonth (index 0 => day 1)
  dailyTotalDone: number[]; // length = daysInMonth (index 0 => day 1)
  grandTotalPlan: number;
  grandTotalDone: number;
  grandTotalOverdue: number;
  completedMachinesCount: number;
}

export interface PmCardMonthBar {
  month: number; // 1..12
  shortLabel: string; // J, F, M, ...
  monthName: string;
  planned: number;
  done: number;
  overdue: number;
  pct: number;
  tone: 'ok' | 'overdue' | 'partial' | 'empty';
}

export interface PmMachineCardData {
  asset: MasterAssetFull;
  roomDisplay: string;
  areaDisplay: string;
  isActivePm: boolean;
  statusLabel: 'Aktif' | 'Nonaktif' | 'Belum ada Plan';
  riskLevel: PmRiskLevel;
  lastPmDateIso: string | null;
  daysSinceLastPm: number | null;
  shortestIntervalDays: number | null;
  nextPlan: GeneratedPmPlanRow | null;
  year: number;
  yearStats: {
    done: number;
    planned: number;
    pct: number;
    overdue: number;
  };
  monthlyBars: PmCardMonthBar[];
  programs: Array<{
    plan: PmPlanRecord;
    effectiveFreq: CanonicalPmFrequency;
    scheduleRule: string;
    periodRange: string;
  }>;
  recentHistories: Array<{
    id: string;
    historyCode: string;
    tanggal: string;
    frekuensi: string;
    shift: number;
    teknisi: string;
    hasilBadge: 'OK' | 'NG';
    hasilRaw: string;
    noWo: string;
    catatan: string;
    isQuickMode: boolean;
    editedByName?: string;
    editedAt?: string | null;
    record: PmHistoryRecord;
  }>;
  annualPlans: GeneratedPmPlanRow[];
}

// ============================================================================
// Constants & Date Helpers (Timezone-safe UTC integer day-numbers)
// ============================================================================

export const MONTH_NAMES_ID = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
] as const;

export const MONTH_INITIALS_ID = [
  'J',
  'F',
  'M',
  'A',
  'M',
  'J',
  'J',
  'A',
  'S',
  'O',
  'N',
  'D',
] as const;

/** Index 0 = Senin ('S'), ..., 6 = Minggu ('M') */
const WEEKDAY_INITIALS_ID = ['S', 'S', 'R', 'K', 'J', 'S', 'M'] as const;
export const WEEKDAY_NAMES_ID = [
  'Senin',
  'Selasa',
  'Rabu',
  'Kamis',
  'Jumat',
  'Sabtu',
  'Minggu',
] as const;

const FREQ_INTERVAL_DAYS: Record<CanonicalPmFrequency, number> = PM_FREQUENCY_INTERVAL_DAYS;

const FREQ_SORT_RANK: Record<CanonicalPmFrequency, number> = PM_FREQUENCY_SORT_ORDER;

const DEFAULT_BIWEEKLY_ANCHOR_DN = toDn(2026, 1, 5); // Senin minggu pertama 2026
const INF_DN = 100_000_000;

export function toDn(year: number, month: number, day: number): number {
  return Math.floor(Date.UTC(year, month - 1, day) / 86_400_000);
}

export function fromDn(dn: number): { y: number; m: number; d: number } {
  const dt = new Date(dn * 86_400_000);
  return {
    y: dt.getUTCFullYear(),
    m: dt.getUTCMonth() + 1,
    d: dt.getUTCDate(),
  };
}

export function dnToIso(dn: number): string {
  if (!Number.isFinite(dn) || dn <= -INF_DN || dn >= INF_DN) return '';
  const { y, m, d } = fromDn(dn);
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function parseIsoToDn(iso?: string | null): number | null {
  if (!iso) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso).trim());
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dn = toDn(y, m, d);
  const check = fromDn(dn);
  return check.y === y && check.m === m && check.d === d ? dn : null;
}

/** 1 = Senin ... 7 = Minggu */
export function weekdayOfDn(dn: number): number {
  const w = new Date(dn * 86_400_000).getUTCDay();
  return w === 0 ? 7 : w;
}

function mondayOfDn(dn: number): number {
  return dn - weekdayOfDn(dn) + 1;
}

function endOfMonthDn(dn: number, plusMonths = 0): number {
  const { y, m } = fromDn(dn);
  return toDn(y, m + plusMonths + 1, 0);
}

function mod(a: number, n: number): number {
  return ((a % n) + n) % n;
}

export function getDaysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function formatShortDateId(iso?: string | null): string {
  const dn = parseIsoToDn(iso);
  if (dn === null) return '—';
  const { y, m, d } = fromDn(dn);
  const monShort = MONTH_NAMES_ID[m - 1].slice(0, 3);
  return `${String(d).padStart(2, '0')} ${monShort} ${y}`;
}

// ============================================================================
// Frequency & Schedule Rule Helpers
// ============================================================================

export function resolveEffectiveFrequency(
  frekuensi: string,
  catatan?: string | null
): CanonicalPmFrequency {
  return normalizePmFrequency(frekuensi, catatan);
}

type DayRule =
  | { kind: 'bebas' }
  | { kind: 'hari_kerja' }
  | { kind: 'akhir_pekan' }
  | { kind: 'weekday'; targetWd: number } // 1..7
  | { kind: 'day_of_month'; day: number };

function parseDayRule(hariPelaksanaan?: string | null): DayRule {
  const s = String(hariPelaksanaan || '').trim().toLowerCase();
  if (!s || s === 'bebas' || s === '-') return { kind: 'bebas' };
  if (s.includes('hari kerja') || s.includes('weekday')) return { kind: 'hari_kerja' };
  if (s.includes('akhir pekan') || s.includes('weekend')) return { kind: 'akhir_pekan' };
  if (s.includes('senin')) return { kind: 'weekday', targetWd: 1 };
  if (s.includes('selasa')) return { kind: 'weekday', targetWd: 2 };
  if (s.includes('rabu')) return { kind: 'weekday', targetWd: 3 };
  if (s.includes('kamis')) return { kind: 'weekday', targetWd: 4 };
  if (s.includes('jumat') || s.includes("jum'at")) return { kind: 'weekday', targetWd: 5 };
  if (s.includes('sabtu')) return { kind: 'weekday', targetWd: 6 };
  if (s.includes('minggu')) return { kind: 'weekday', targetWd: 7 };

  const tglMatch = /(?:tgl\.?\s*|tanggal\s*)?(\d{1,2})/i.exec(s);
  if (tglMatch) {
    const dom = Number(tglMatch[1]);
    if (dom >= 1 && dom <= 31) return { kind: 'day_of_month', day: dom };
  }
  return { kind: 'bebas' };
}

function shiftForward(rule: DayRule, dn: number): number {
  const wd = weekdayOfDn(dn);
  if (rule.kind === 'hari_kerja') return wd <= 5 ? 0 : 8 - wd;
  if (rule.kind === 'akhir_pekan') return wd >= 6 ? 0 : 6 - wd;
  if (rule.kind === 'weekday') return mod(rule.targetWd - wd, 7);
  return 0;
}

function shiftBackward(rule: DayRule, dn: number): number {
  const wd = weekdayOfDn(dn);
  if (rule.kind === 'hari_kerja') return wd <= 5 ? 0 : wd - 5;
  if (rule.kind === 'akhir_pekan') return wd >= 6 ? 0 : wd;
  if (rule.kind === 'weekday') return mod(wd - rule.targetWd, 7);
  return 0;
}

function computePlanDateInWindow(
  freq: CanonicalPmFrequency,
  rule: DayRule,
  winStart: number,
  scheduleEnd: number,
  lowerBound: number,
  upperBound: number,
  sortOrder: number,
  machinesPerDay: number
): number {
  if (freq === 'Harian') return lowerBound;

  if (rule.kind === 'day_of_month') {
    const { y, m } = fromDn(winStart);
    const maxDay = getDaysInMonth(y, m);
    const desired = toDn(y, m, Math.min(rule.day, maxDay));
    return Math.min(upperBound, Math.max(lowerBound, desired));
  }

  const per = machinesPerDay > 0 ? machinesPerDay : 3;
  const base = Math.floor(Math.max(0, sortOrder - 1) / per);
  const targetSpanDays = Math.max(1, scheduleEnd - winStart + 1);
  const offset =
    freq === 'Mingguan'
      ? mod(base, 7)
      : freq === '2 Mingguan'
        ? mod(base, 14)
        : mod(base, targetSpanDays);

  const baseDn = Math.min(upperBound, Math.max(lowerBound, winStart + offset));
  const fwd = shiftForward(rule, baseDn);
  const bwd = shiftBackward(rule, baseDn);
  if (baseDn + fwd <= upperBound) return baseDn + fwd;
  if (baseDn - bwd >= lowerBound) return baseDn - bwd;
  return baseDn;
}

interface GeneratedPlanWindow {
  /** Hari pertama jendela jadwal & pencocokan history */
  awal: number;
  /** Hari terakhir bulan aktif (batas agar tanggal rencana jatuh DI bulan aktif) */
  scheduleEnd: number;
  /** Hari terakhir siklus penuh (batas pencocokan history realisasi) */
  akhir: number;
}

function generateWindowsForYear(
  freq: CanonicalPmFrequency,
  year: number,
  mulaiEff: number,
  akhirEff: number,
  biweeklyAnchorDn = DEFAULT_BIWEEKLY_ANCHOR_DN
): GeneratedPlanWindow[] {
  const jan1 = toDn(year, 1, 1);
  const dec31 = toDn(year, 12, 31);
  const windows: GeneratedPlanWindow[] = [];

  if (freq === 'Harian') {
    const start = Math.max(jan1, mulaiEff);
    const end = Math.min(dec31, akhirEff);
    for (let d = start; d <= end; d++) {
      windows.push({ awal: d, scheduleEnd: d, akhir: d });
    }
    return windows;
  }

  if (freq === 'Mingguan') {
    const w1 = mondayOfDn(jan1);
    const nw = Math.floor((dec31 - w1) / 7) + 1;
    for (let idx = 0; idx < nw; idx++) {
      const awal = w1 + idx * 7;
      const akhir = awal + 6;
      if (akhir >= mulaiEff && awal <= akhirEff) {
        windows.push({ awal, scheduleEnd: akhir, akhir });
      }
    }
    return windows;
  }

  if (freq === '2 Mingguan') {
    const effectiveAnchor = mulaiEff > -INF_DN ? mondayOfDn(mulaiEff) : biweeklyAnchorDn;
    const bw1 = effectiveAnchor + 14 * Math.floor((jan1 - effectiveAnchor) / 14);
    const nb = Math.floor((dec31 - bw1) / 14) + 1;
    for (let idx = 0; idx < nb; idx++) {
      const awal = bw1 + idx * 14;
      const akhir = awal + 13;
      if (akhir >= mulaiEff && awal <= akhirEff) {
        windows.push({ awal, scheduleEnd: akhir, akhir });
      }
    }
    return windows;
  }

  // Frekuensi Bulanan & Kelipatan Bulan (Bulanan, 2 Bulanan, 3 Bulanan, 4 Bulanan, 6 Bulanan, Tahunan)
  // Rumus recurrence akurat berbasis tanggal/bulan mulai (anchor):
  // ((tahunTarget - tahunMulai) * 12 + (bulanTarget - bulanMulai)) % intervalBulan === 0
  const meta = PM_FREQUENCY_MAP[freq];
  const intervalMonths = meta.intervalMonths ?? 1;
  const hasExplicitStart = mulaiEff > -INF_DN;
  const startYmd = hasExplicitStart ? fromDn(mulaiEff) : null;
  const anchorYear = startYmd ? startYmd.y : year;
  const anchorMonth = startYmd ? startYmd.m : 1;

  for (let m = 1; m <= 12; m++) {
    if (
      !isTargetMonthActiveForPlan({
        frekuensi: freq,
        targetYear: year,
        targetMonth: m,
        anchorYear,
        anchorMonth,
        respectBeforeAnchor: hasExplicitStart,
      })
    ) {
      continue;
    }

    const awal = toDn(year, m, 1);
    const scheduleEnd = endOfMonthDn(awal, 0);
    const akhir = endOfMonthDn(awal, intervalMonths - 1);

    if (scheduleEnd >= mulaiEff && awal <= akhirEff) {
      windows.push({ awal, scheduleEnd, akhir });
    }
  }

  return windows;
}

// ============================================================================
// Category / Building Tabs & Asset Matching Helpers
// ============================================================================

function normKey(s?: string | null): string {
  return String(s || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

export function isCompressorAsset(asset: MasterAssetFull): boolean {
  const haystack = [
    asset.area_proses,
    asset.area_zone,
    asset.master_rooms?.room_name,
    asset.asset_name,
    asset.category,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return /kompresor|compresor|compressor/.test(haystack);
}

export function buildPmCategoryTabs(assets: MasterAssetFull[]): PmCategoryTabDef[] {
  const activeAssets = assets.filter((a) => a.status !== 'Disposed');

  const mesinLbi1 = activeAssets.filter((a) => a.lokasi === 'Mesin LBI 1');
  const mesinLbi2 = activeAssets.filter((a) => a.lokasi === 'Mesin LBI 2');
  const facLbi1 = activeAssets.filter((a) => a.lokasi === 'Fac & Utl LBI 1');
  const facLbi2 = activeAssets.filter((a) => a.lokasi === 'Fac & Utl LBI 2');
  const kompresor = activeAssets.filter((a) => isCompressorAsset(a));

  const tabs: PmCategoryTabDef[] = [
    { id: 'Mesin LBI 1', label: 'Mesin LBI 1', group: 'Mesin', count: mesinLbi1.length },
    { id: 'Mesin LBI 2', label: 'Mesin LBI 2', group: 'Mesin', count: mesinLbi2.length },
    { id: 'Ruang Kompresor', label: 'Ruang Kompresor', group: 'Fac & Util', count: kompresor.length },
    { id: 'Fac & Utl LBI 1', label: 'Fac & Util LBI 1', group: 'Fac & Util', count: facLbi1.length },
    { id: 'Fac & Utl LBI 2', label: 'Fac & Util LBI 2', group: 'Fac & Util', count: facLbi2.length },
  ];

  // Tambahkan lokasi kustom lainnya secara otomatis jika ada di Master Aset
  const known = new Set(['Mesin LBI 1', 'Mesin LBI 2', 'Fac & Utl LBI 1', 'Fac & Utl LBI 2']);
  const extraMap = new Map<string, number>();
  for (const a of activeAssets) {
    if (a.lokasi && !known.has(a.lokasi)) {
      extraMap.set(a.lokasi, (extraMap.get(a.lokasi) || 0) + 1);
    }
  }
  for (const [lok, count] of extraMap.entries()) {
    tabs.push({
      id: lok,
      label: lok,
      group: /mesin/i.test(lok) ? 'Mesin' : 'Fac & Util',
      count,
    });
  }

  return tabs;
}

export function filterAssetsByCategoryTab(
  assets: MasterAssetFull[],
  tabId: string
): MasterAssetFull[] {
  const activeAssets = assets.filter((a) => a.status !== 'Disposed');
  if (tabId === 'Ruang Kompresor') {
    return activeAssets.filter((a) => isCompressorAsset(a));
  }
  return activeAssets.filter((a) => a.lokasi === tabId);
}

export function getAssetSortOrder(asset: MasterAssetFull, fallbackIndex: number): number {
  const s = (asset as MasterAssetFull & { sort_order?: number | null }).sort_order;
  if (typeof s === 'number' && Number.isFinite(s) && s > 0) return s;
  if (typeof asset.no_urut_pm === 'number' && Number.isFinite(asset.no_urut_pm) && asset.no_urut_pm > 0) {
    return asset.no_urut_pm;
  }
  return fallbackIndex + 1;
}

export function sortAssetsForPm(assets: MasterAssetFull[]): MasterAssetFull[] {
  return [...assets].sort((a, b) => {
    const sa = (a as MasterAssetFull & { sort_order?: number | null }).sort_order ?? a.no_urut_pm ?? 999_999;
    const sb = (b as MasterAssetFull & { sort_order?: number | null }).sort_order ?? b.no_urut_pm ?? 999_999;
    if (sa !== sb) return sa - sb;
    return (a.asset_code || '').localeCompare(b.asset_code || '', 'id');
  });
}

function createAssetMatcher(assets: MasterAssetFull[]) {
  const byId = new Map<string, MasterAssetFull>();
  const byLocName = new Map<string, MasterAssetFull>();
  const byCode = new Map<string, MasterAssetFull>();
  const byNameOnly = new Map<string, MasterAssetFull>();

  for (const a of assets) {
    byId.set(a.id, a);
    byLocName.set(`${normKey(a.lokasi)}|${normKey(a.asset_name)}`, a);
    if (a.asset_code) byCode.set(normKey(a.asset_code), a);
    const nk = normKey(a.asset_name);
    if (nk && !byNameOnly.has(nk)) byNameOnly.set(nk, a);
  }

  return function resolveAsset(params: {
    asset_id?: string | null;
    lokasi?: string | null;
    mesin?: string | null;
  }): MasterAssetFull | null {
    if (params.asset_id && byId.has(params.asset_id)) {
      return byId.get(params.asset_id)!;
    }
    const loc = normKey(params.lokasi);
    const mes = normKey(params.mesin);
    if (!mes) return null;

    const exact = byLocName.get(`${loc}|${mes}`);
    if (exact) return exact;

    // Handle format "ASSET_CODE — Asset Name" yang dipakai di checksheet
    const dashParts = String(params.mesin || '').split(/\s+[—-]\s+/);
    if (dashParts.length >= 2) {
      const codeCandidate = normKey(dashParts[0]);
      const nameCandidate = normKey(dashParts.slice(1).join(' '));
      if (byCode.has(codeCandidate)) return byCode.get(codeCandidate)!;
      const byLocCand = byLocName.get(`${loc}|${nameCandidate}`);
      if (byLocCand) return byLocCand;
      if (byNameOnly.has(nameCandidate)) return byNameOnly.get(nameCandidate)!;
    }

    if (byCode.has(mes)) return byCode.get(mes)!;
    if (byNameOnly.has(mes)) return byNameOnly.get(mes)!;
    return null;
  };
}

// ============================================================================
// Core Annual Plan & History Resolution Engine
// ============================================================================

export interface ComputedPmDataset {
  year: number;
  refDateIso: string;
  refDn: number;
  plansByAssetId: Map<string, PmPlanRecord[]>;
  generatedRowsByAssetId: Map<string, GeneratedPmPlanRow[]>;
  historiesByAssetId: Map<string, PmHistoryRecord[]>;
  lastPmDnByAssetId: Map<string, number>;
}

export function computePmDataset(params: {
  assets: MasterAssetFull[];
  plans: PmPlanRecord[];
  histories: PmHistoryRecord[];
  revisions: PmScheduleRevision[];
  year: number;
  refDateIso: string;
  machinesPerDay?: number;
}): ComputedPmDataset {
  const { assets, plans, histories, revisions, year, refDateIso } = params;
  const refDn = parseIsoToDn(refDateIso) ?? toDn(year, 1, 1);
  const resolveAsset = createAssetMatcher(assets);

  // 1. Group active plans per asset + index planId -> assetId untuk fallback history/revisi
  const plansByAssetId = new Map<string, PmPlanRecord[]>();
  const assetIdByPlanId = new Map<string, string>();
  for (const plan of plans) {
    const resolved = resolveAsset({
      asset_id: plan.asset_id,
      lokasi: plan.lokasi,
      mesin: plan.mesin,
    });
    if (resolved) {
      assetIdByPlanId.set(plan.id, resolved.id);
    }
    if (!plan.is_active || !resolved) continue;
    const list = plansByAssetId.get(resolved.id) || [];
    list.push(plan);
    plansByAssetId.set(resolved.id, list);
  }

  // 2. Group valid non-draft histories per asset untuk pencocokan berbasis jendela anchor dinamis
  const historiesByAssetId = new Map<string, PmHistoryRecord[]>();
  const lastPmDnByAssetId = new Map<string, number>();
  const indexedHistoriesByAssetId = new Map<
    string,
    Array<{
      dn: number;
      masukDn: number;
      iso: string;
      effFreq: CanonicalPmFrequency;
      record: PmHistoryRecord;
    }>
  >();

  for (const h of histories) {
    if (h.status === 'DRAFT') continue;
    const hDn = parseIsoToDn(h.tanggal);
    if (hDn === null) continue;
    const effectiveAssetId =
      h.asset_id || (h.plan_id ? assetIdByPlanId.get(h.plan_id) || null : null);
    const asset = resolveAsset({
      asset_id: effectiveAssetId,
      lokasi: h.lokasi,
      mesin: h.mesin,
    });
    if (!asset) continue;

    const list = historiesByAssetId.get(asset.id) || [];
    list.push(h);
    historiesByAssetId.set(asset.id, list);

    if (hDn <= refDn) {
      const prev = lastPmDnByAssetId.get(asset.id) ?? 0;
      if (hDn > prev) lastPmDnByAssetId.set(asset.id, hDn);
    }

    const assetPlans = plansByAssetId.get(asset.id) || [];
    const distinctPlanFreqs = Array.from(
      new Set(assetPlans.map((p) => resolveEffectiveFrequency(p.frekuensi, p.catatan)))
    );
    const inputFreq = resolveEffectiveFrequency(h.frekuensi, h.catatan);
    const effFreq =
      distinctPlanFreqs.length === 1 ? distinctPlanFreqs[0] : inputFreq;

    const masukDn = parseIsoToDn(h.masuk_periode) ?? hDn;
    const indexedList = indexedHistoriesByAssetId.get(asset.id) || [];
    indexedList.push({
      dn: hDn,
      masukDn,
      iso: dnToIso(hDn),
      effFreq,
      record: h,
    });
    indexedHistoriesByAssetId.set(asset.id, indexedList);
  }

  for (const [, list] of indexedHistoriesByAssetId.entries()) {
    list.sort((a, b) => a.dn - b.dn);
  }

  // Urutkan riwayat terbaru di atas
  for (const [aid, list] of historiesByAssetId.entries()) {
    list.sort((a, b) => (b.tanggal || '').localeCompare(a.tanggal || ''));
    historiesByAssetId.set(aid, list);
  }

  // 3. Index approved revisions (terbaru di atas agar hasil geser terbaru selalu menang)
  const approvedRevisions = revisions
    .filter((r) => r.status_manual === 'Disetujui')
    .sort((a, b) =>
      String(b.tgl_persetujuan || b.diajukan_pada || '').localeCompare(
        String(a.tgl_persetujuan || a.diajukan_pada || '')
      )
    )
    .map((r) => {
      const effectiveAssetId =
        r.asset_id || (r.plan_id ? assetIdByPlanId.get(r.plan_id) || null : null);
      const asset = resolveAsset({
        asset_id: effectiveAssetId,
        lokasi: r.lokasi,
        mesin: r.mesin,
      });
      return {
        revision: r,
        assetId: asset?.id || null,
        freq: resolveEffectiveFrequency(r.frekuensi),
        dalamDn: parseIsoToDn(r.tgl_dalam_jendela),
        revisiDn: parseIsoToDn(r.tgl_revisi),
      };
    })
    .filter((x) => x.assetId && x.dalamDn !== null && x.revisiDn !== null);

  // Hitung mph dinamis per lokasi (sekitar 3–4 mesin/hari atau totalMesin/24 agar terdistribusi rapi dalam bulan)
  const assetCountByLoc = new Map<string, number>();
  for (const a of assets) {
    if (a.status === 'Disposed') continue;
    assetCountByLoc.set(a.lokasi, (assetCountByLoc.get(a.lokasi) || 0) + 1);
  }

  // 4. Generate all annual plan rows per asset
  const generatedRowsByAssetId = new Map<string, GeneratedPmPlanRow[]>();
  const sortedAssets = sortAssetsForPm(assets);
  const rankByLoc = new Map<string, number>();

  for (const asset of sortedAssets) {
    const locRank = (rankByLoc.get(asset.lokasi) || 0) + 1;
    rankByLoc.set(asset.lokasi, locRank);
    const sortOrd = getAssetSortOrder(asset, locRank - 1);

    const assetPlans = plansByAssetId.get(asset.id) || [];
    if (assetPlans.length === 0) {
      generatedRowsByAssetId.set(asset.id, []);
      continue;
    }

    const totalLoc = assetCountByLoc.get(asset.lokasi) || 1;
    const mph = params.machinesPerDay ?? Math.max(3, Math.ceil(totalLoc / 26));
    const nonaktifDn = parseIsoToDn(asset.tgl_nonaktif_pm);
    const rows: GeneratedPmPlanRow[] = [];
    const seenPlanKeys = new Set<string>();
    const assetHistPool = indexedHistoriesByAssetId.get(asset.id) || [];
    const usedHistByFreq = new Set<string>();

    for (const plan of assetPlans) {
      const freq = resolveEffectiveFrequency(plan.frekuensi, plan.catatan);
      const rule = parseDayRule(plan.hari_pelaksanaan);
      const mulaiEff = parseIsoToDn(plan.mulai_plan) ?? -INF_DN;
      let akhirEff = parseIsoToDn(plan.akhir_plan) ?? INF_DN;
      if (nonaktifDn !== null) {
        akhirEff = Math.min(akhirEff, nonaktifDn - 1);
      }

      const windows = generateWindowsForYear(freq, year, mulaiEff, akhirEff);
      for (const w of windows) {
        const planKey = `${asset.id}|${freq}|${w.awal}`;
        if (seenPlanKeys.has(planKey)) continue;
        seenPlanKeys.add(planKey);

        const lowerBound = Math.max(w.awal, mulaiEff);
        const scheduleUpperBound = Math.min(w.scheduleEnd, akhirEff);
        const upperBound = Math.max(lowerBound, scheduleUpperBound);
        const autoDn = computePlanDateInWindow(
          freq,
          rule,
          w.awal,
          w.scheduleEnd,
          lowerBound,
          upperBound,
          sortOrd,
          mph
        );

        // Cek apakah ada revisi jadwal yang disetujui pada jendela ini
        const revMatch = approvedRevisions.find(
          (rv) =>
            rv.assetId === asset.id &&
            rv.freq === freq &&
            rv.dalamDn !== null &&
            rv.dalamDn >= w.awal &&
            rv.dalamDn <= w.akhir
        );
        const finalDn = revMatch?.revisiDn ?? autoDn;
        const finalYmd = fromDn(finalDn);

        // Hanya masukkan rencana yang jatuh di tahun terpilih
        if (finalYmd.y !== year) continue;

        const matchedHist =
          assetHistPool.find((h) => {
            if (h.effFreq !== freq) return false;
            const useKey = `${freq}|${h.record.id}`;
            if (usedHistByFreq.has(useKey)) return false;
            return h.masukDn >= w.awal && h.masukDn <= w.akhir;
          }) || null;
        if (matchedHist) {
          usedHistByFreq.add(`${freq}|${matchedHist.record.id}`);
        }
        const isMonitored = asset.ikut_pm !== false && (nonaktifDn === null || finalDn < nonaktifDn);

        let status: PmPlanRowStatus;
        let isDone = false;
        let isOverdue = false;

        if (!isMonitored) {
          status = 'Tidak Dipantau';
        } else if (matchedHist) {
          status = 'Selesai';
          isDone = true;
        } else if (finalDn < refDn) {
          status = 'Overdue';
          isOverdue = true;
        } else {
          status = 'Terjadwal';
        }

        rows.push({
          planKey,
          planRecordId: plan.id,
          assetId: asset.id,
          assetCode: asset.asset_code,
          assetName: asset.asset_name,
          lokasi: asset.lokasi,
          frekuensi: freq,
          windowStartDn: w.awal,
          windowEndDn: w.akhir,
          windowStartIso: dnToIso(w.awal),
          windowEndIso: dnToIso(w.akhir),
          autoDateDn: autoDn,
          finalDateDn: finalDn,
          finalDateIso: dnToIso(finalDn),
          month: finalYmd.m,
          day: finalYmd.d,
          status,
          isDone,
          isOverdue,
          isMonitored,
          actualDateIso: matchedHist?.iso ?? null,
          matchedHistoryId: matchedHist?.record.id ?? null,
          revisionId: revMatch?.revision.id ?? null,
          revisionReason: revMatch?.revision.alasan ?? null,
          revisedFromIso: revMatch ? dnToIso(autoDn) : null,
          revisionUpdatedBy:
            revMatch?.revision.disetujui_oleh || revMatch?.revision.diajukan_oleh || null,
          revisionUpdatedAt:
            revMatch?.revision.tgl_persetujuan || revMatch?.revision.diajukan_pada || null,
          planRescheduleNote: plan.last_rescheduled_note || null,
        });
      }
    }

    rows.sort((a, b) => a.finalDateDn - b.finalDateDn || FREQ_SORT_RANK[a.frekuensi] - FREQ_SORT_RANK[b.frekuensi]);
    generatedRowsByAssetId.set(asset.id, rows);
  }

  return {
    year,
    refDateIso,
    refDn,
    plansByAssetId,
    generatedRowsByAssetId,
    historiesByAssetId,
    lastPmDnByAssetId,
  };
}

/**
 * Menghitung aturan hari baru (`hari_pelaksanaan`) — dan opsional `mulai_plan` untuk
 * paritas pekan `2 Mingguan` — saat Super Admin menggeser jadwal seri ke `targetIso`.
 */
export function computeSeriesRuleForTargetDate(params: {
  frekuensi: CanonicalPmFrequency;
  plan?: PmPlanRecord | null;
  targetIso: string;
  sortOrder?: number;
  machinesPerDay?: number;
}): {
  supportsSeries: boolean;
  newHariPelaksanaan: string;
  newMulaiPlan?: string | null;
  hasMulaiPlanChange: boolean;
  summaryLabel: string;
} {
  const { frekuensi, plan, targetIso, sortOrder = 1, machinesPerDay = 3 } = params;
  const targetDn = parseIsoToDn(targetIso);
  if (targetDn === null || frekuensi === 'Harian') {
    return {
      supportsSeries: false,
      newHariPelaksanaan: plan?.hari_pelaksanaan || 'Bebas',
      hasMulaiPlanChange: false,
      summaryLabel: 'Tidak berlaku untuk jadwal Harian',
    };
  }

  const targetYmd = fromDn(targetDn);
  const targetWd = weekdayOfDn(targetDn);
  const targetDayName = WEEKDAY_NAMES_ID[targetWd - 1];

  if (frekuensi === 'Mingguan') {
    return {
      supportsSeries: true,
      newHariPelaksanaan: targetDayName,
      hasMulaiPlanChange: false,
      summaryLabel: `Ubah seluruh jadwal Mingguan ke hari ${targetDayName}`,
    };
  }

  if (frekuensi === '2 Mingguan') {
    const rule: DayRule = { kind: 'weekday', targetWd };
    const testHitsTarget = (mulaiEff: number): boolean => {
      const wins = generateWindowsForYear('2 Mingguan', targetYmd.y, mulaiEff, INF_DN);
      for (const w of wins) {
        if (targetDn < w.awal || targetDn > w.akhir) continue;
        const lb = Math.max(w.awal, mulaiEff);
        const ub = Math.max(lb, w.scheduleEnd);
        const computed = computePlanDateInWindow(
          '2 Mingguan',
          rule,
          w.awal,
          w.scheduleEnd,
          lb,
          ub,
          sortOrder,
          machinesPerDay
        );
        if (computed === targetDn) return true;
      }
      return false;
    };

    const currentMulaiDn = parseIsoToDn(plan?.mulai_plan) ?? -INF_DN;
    if (testHitsTarget(currentMulaiDn)) {
      return {
        supportsSeries: true,
        newHariPelaksanaan: targetDayName,
        hasMulaiPlanChange: false,
        summaryLabel: `Ubah seluruh jadwal 2 Mingguan ke hari ${targetDayName}`,
      };
    }

    // Geser paritas pekan 2 Mingguan (±7 hari dari anchor awal, tetap mempertahankan histori tahun berjalan)
    const baseAnchor =
      currentMulaiDn > -INF_DN
        ? currentMulaiDn
        : toDn(targetYmd.y, 1, 1);
    const shiftedPlus = baseAnchor + 7;
    const shiftedMinus = baseAnchor - 7;
    let nextMulaiDn = shiftedPlus;
    if (testHitsTarget(shiftedMinus) && shiftedMinus <= targetDn) {
      nextMulaiDn = shiftedMinus;
    } else if (testHitsTarget(shiftedPlus) && shiftedPlus <= targetDn) {
      nextMulaiDn = shiftedPlus;
    } else {
      const targetMon = mondayOfDn(targetDn);
      const back52 = targetMon - 14 * 26;
      nextMulaiDn = testHitsTarget(back52) ? back52 : targetMon - 7 - 14 * 26;
    }

    return {
      supportsSeries: true,
      newHariPelaksanaan: targetDayName,
      newMulaiPlan: dnToIso(nextMulaiDn),
      hasMulaiPlanChange: true,
      summaryLabel: `Ubah seluruh jadwal 2 Mingguan ke hari ${targetDayName} (paritas pekan disesuaikan)`,
    };
  }

  // Bulanan, 2 Bulanan, 3 Bulanan, 4 Bulanan, 6 Bulanan, Tahunan
  const dayRuleLabel = `Tanggal ${targetYmd.d}`;
  return {
    supportsSeries: true,
    newHariPelaksanaan: dayRuleLabel,
    hasMulaiPlanChange: false,
    summaryLabel: `Ubah seluruh jadwal ${frekuensi} ke ${dayRuleLabel}`,
  };
}

// ============================================================================
// Risk Level Helper
// ============================================================================

function computeAssetRisk(
  asset: MasterAssetFull,
  dataset: ComputedPmDataset
): {
  riskLevel: PmRiskLevel;
  shortestIntervalDays: number | null;
  daysSinceLastPm: number | null;
  lastPmDateIso: string | null;
} {
  const assetPlans = dataset.plansByAssetId.get(asset.id) || [];
  const annualRows = dataset.generatedRowsByAssetId.get(asset.id) || [];
  const hasOverdue = annualRows.some((r) => r.isOverdue);

  const intervals = assetPlans.map((p) => FREQ_INTERVAL_DAYS[resolveEffectiveFrequency(p.frekuensi, p.catatan)]);
  const shortestIntervalDays = intervals.length > 0 ? Math.min(...intervals) : null;

  const lastDn = dataset.lastPmDnByAssetId.get(asset.id) ?? 0;
  const lastPmDateIso = lastDn > 0 ? dnToIso(lastDn) : null;
  const daysSinceLastPm = lastDn > 0 ? Math.max(0, dataset.refDn - lastDn) : null;

  if (asset.ikut_pm === false || assetPlans.length === 0) {
    return { riskLevel: '', shortestIntervalDays, daysSinceLastPm, lastPmDateIso };
  }

  if (hasOverdue) {
    return { riskLevel: 'Berisiko', shortestIntervalDays, daysSinceLastPm, lastPmDateIso };
  }

  if (daysSinceLastPm !== null && shortestIntervalDays !== null) {
    if (daysSinceLastPm > 1.5 * shortestIntervalDays) {
      return { riskLevel: 'Berisiko', shortestIntervalDays, daysSinceLastPm, lastPmDateIso };
    }
    if (daysSinceLastPm > shortestIntervalDays) {
      return { riskLevel: 'Perhatian', shortestIntervalDays, daysSinceLastPm, lastPmDateIso };
    }
  }

  return { riskLevel: 'Aman', shortestIntervalDays, daysSinceLastPm, lastPmDateIso };
}

// ============================================================================
// Monthly Matrix Builder (for Jadwal Bulanan Grid, Print & Export)
// ============================================================================

export function buildMonthlyPmMatrix(params: {
  dataset: ComputedPmDataset;
  categoryAssets: MasterAssetFull[];
  year: number;
  month: number; // 1..12
  displayMode: PmDisplayMode;
  customOrderIds?: string[] | null;
}): PmMonthlyMatrixResult {
  const { dataset, categoryAssets, year, month, displayMode, customOrderIds } = params;
  const daysInMonth = getDaysInMonth(year, month);
  const monthStartDn = toDn(year, month, 1);
  const monthEndDn = toDn(year, month, daysInMonth);
  const refYmd = fromDn(dataset.refDn);
  const refDayInMonth = refYmd.y === year && refYmd.m === month ? refYmd.d : null;

  const days: PmDayHeader[] = [];
  for (let d = 1; d <= daysInMonth; d++) {
    const dn = toDn(year, month, d);
    const wd = weekdayOfDn(dn);
    days.push({
      day: d,
      iso: dnToIso(dn),
      dn,
      weekday: wd,
      initial: WEEKDAY_INITIALS_ID[wd - 1],
      dayName: WEEKDAY_NAMES_ID[wd - 1],
      isWeekend: wd === 6 || wd === 7,
      isRefDate: refDayInMonth === d,
    });
  }

  // Sort assets according to customOrderIds (when reordering) or DB sort_order
  let orderedAssets: MasterAssetFull[];
  if (customOrderIds && customOrderIds.length > 0) {
    const byId = new Map(categoryAssets.map((a) => [a.id, a]));
    const placed = new Set<string>();
    orderedAssets = [];
    for (const id of customOrderIds) {
      const found = byId.get(id);
      if (found) {
        orderedAssets.push(found);
        placed.add(id);
      }
    }
    for (const a of sortAssetsForPm(categoryAssets)) {
      if (!placed.has(a.id)) orderedAssets.push(a);
    }
  } else {
    orderedAssets = sortAssetsForPm(categoryAssets);
  }

  const dailyTotalPlan = Array.from({ length: daysInMonth }, () => 0);
  const dailyTotalDone = Array.from({ length: daysInMonth }, () => 0);
  let grandTotalPlan = 0;
  let grandTotalDone = 0;
  let grandTotalOverdue = 0;
  let completedMachinesCount = 0;

  const rows: PmMatrixMachineRow[] = orderedAssets.map((asset, idx) => {
    const annualRows = dataset.generatedRowsByAssetId.get(asset.id) || [];
    const monthPlanRows = annualRows.filter(
      (r) => r.isMonitored && r.finalDateDn >= monthStartDn && r.finalDateDn <= monthEndDn
    );
    const assetHistories = (dataset.historiesByAssetId.get(asset.id) || []).filter((h) => {
      const dn = parseIsoToDn(h.tanggal);
      return dn !== null && dn >= monthStartDn && dn <= monthEndDn;
    });

    const cells: Record<number, PmGridCell> = {};
    const ensureCell = (day: number): PmGridCell => {
      if (!cells[day]) {
        cells[day] = {
          day,
          iso: dnToIso(toDn(year, month, day)),
          planCount: 0,
          doneCount: 0,
          overdueCount: 0,
          code: '',
          planRows: [],
          histories: [],
        };
      }
      return cells[day];
    };

    for (const r of monthPlanRows) {
      const cell = ensureCell(r.day);
      cell.planCount += 1;
      cell.planRows.push(r);
      if (r.isOverdue) {
        cell.overdueCount += 1;
      }
    }

    for (const h of assetHistories) {
      const dn = parseIsoToDn(h.tanggal);
      if (dn === null) continue;
      const d = fromDn(dn).d;
      const cell = ensureCell(d);
      cell.doneCount += 1;
      cell.histories.push(h);
    }

    let monthPlanCount = 0;
    let monthDoneCount = 0;
    let monthOverdueCount = 0;

    for (let d = 1; d <= daysInMonth; d++) {
      const c = cells[d];
      if (!c) continue;

      // Determine cell badge code based on displayMode
      if (displayMode === 'rencana') {
        c.code = c.planCount > 0 ? 'P' : '';
      } else if (c.planCount > 0 && c.doneCount > 0) {
        c.code = 'PD';
      } else if (c.planCount > 0) {
        c.code = c.overdueCount > 0 ? '!' : 'P';
      } else if (c.doneCount > 0) {
        c.code = 'D';
      } else {
        c.code = '';
      }

      // Daily totals & row grid totals (100% reconciled: P + PD + ! and D + PD)
      if (c.planCount > 0) {
        dailyTotalPlan[d - 1] += 1;
        monthPlanCount += 1;
        grandTotalPlan += 1;
      }
      if (c.doneCount > 0) {
        dailyTotalDone[d - 1] += 1;
        monthDoneCount += 1;
        grandTotalDone += 1;
      }
      if (c.overdueCount > 0) {
        monthOverdueCount += c.overdueCount;
        grandTotalOverdue += c.overdueCount;
      }
    }

    // Multi-frequency completion check for this month
    const freqBuckets = new Map<CanonicalPmFrequency, { planned: number; done: number; overdue: number }>();
    for (const r of monthPlanRows) {
      const b = freqBuckets.get(r.frekuensi) || { planned: 0, done: 0, overdue: 0 };
      b.planned += 1;
      if (r.isDone) b.done += 1;
      if (r.isOverdue) b.overdue += 1;
      freqBuckets.set(r.frekuensi, b);
    }

    const frequencyProgress: PmFrequencyMonthlyProgress[] = Array.from(freqBuckets.entries())
      .sort((a, b) => FREQ_SORT_RANK[a[0]] - FREQ_SORT_RANK[b[0]])
      .map(([frekuensi, stats]) => ({
        frekuensi,
        planned: stats.planned,
        done: stats.done,
        overdue: stats.overdue,
        allDone: stats.planned > 0 && stats.done >= stats.planned && stats.overdue === 0,
      }));

    const monthPlannedCompletedCount = monthPlanRows.filter((r) => r.isDone).length;
    const allTargetsDone =
      frequencyProgress.length > 0 && frequencyProgress.every((fp) => fp.allDone);
    const partialTargetsDone =
      !allTargetsDone && monthPlannedCompletedCount > 0;

    if (allTargetsDone) completedMachinesCount += 1;

    const activePlans = dataset.plansByAssetId.get(asset.id) || [];
    const activeFrequencies = Array.from(
      new Set(activePlans.map((p) => resolveEffectiveFrequency(p.frekuensi, p.catatan)))
    ).sort((a, b) => FREQ_SORT_RANK[a] - FREQ_SORT_RANK[b]);

    const { riskLevel } = computeAssetRisk(asset, dataset);

    const roomCode = asset.master_rooms?.room_code || (asset.room_code && asset.room_code !== 'RM00' ? asset.room_code : '');
    const roomName = asset.master_rooms?.room_name || '';
    const roomDisplay = roomCode && roomName
      ? `${roomCode} · ${roomName}`
      : roomCode || roomName || '';
    const areaDisplay = asset.area_proses || asset.area_zone || asset.gedung_area || '';

    return {
      asset,
      sortOrder: getAssetSortOrder(asset, idx),
      roomDisplay,
      areaDisplay,
      cells,
      monthPlanCount,
      monthDoneCount,
      monthOverdueCount,
      monthPlanTargetsCount: monthPlanRows.length,
      monthPlannedCompletedCount,
      allTargetsDone,
      partialTargetsDone,
      frequencyProgress,
      activeFrequencies,
      hasActivePlan: activePlans.length > 0,
      riskLevel,
    };
  });

  return {
    year,
    month,
    monthLabel: `${MONTH_NAMES_ID[month - 1]} ${year}`,
    daysInMonth,
    days,
    refDateIso: dataset.refDateIso,
    refDayInMonth,
    rows,
    dailyTotalPlan,
    dailyTotalDone,
    grandTotalPlan,
    grandTotalDone,
    grandTotalOverdue,
    completedMachinesCount,
  };
}

// ============================================================================
// Kartu PM Data Builder (for Machine Click Modal)
// ============================================================================

export function buildPmMachineCardData(
  asset: MasterAssetFull,
  dataset: ComputedPmDataset
): PmMachineCardData {
  const assetPlans = dataset.plansByAssetId.get(asset.id) || [];
  const annualPlans = dataset.generatedRowsByAssetId.get(asset.id) || [];
  const allHistories = dataset.historiesByAssetId.get(asset.id) || [];

  const nonaktifDn = parseIsoToDn(asset.tgl_nonaktif_pm);
  const isRetired = nonaktifDn !== null && nonaktifDn <= dataset.refDn;
  const statusLabel: 'Aktif' | 'Nonaktif' | 'Belum ada Plan' = isRetired || asset.ikut_pm === false
    ? 'Nonaktif'
    : assetPlans.length === 0
      ? 'Belum ada Plan'
      : 'Aktif';

  const { riskLevel, shortestIntervalDays, daysSinceLastPm, lastPmDateIso } = computeAssetRisk(
    asset,
    dataset
  );

  const monitoredPlans = annualPlans.filter((r) => r.isMonitored);
  const doneCount = monitoredPlans.filter((r) => r.isDone).length;
  const overdueCount = monitoredPlans.filter((r) => r.isOverdue).length;
  const plannedCount = monitoredPlans.length;
  const pct = plannedCount > 0 ? Math.round((doneCount / plannedCount) * 100) : 0;

  const monthlyBars: PmCardMonthBar[] = [];
  for (let m = 1; m <= 12; m++) {
    const mRows = monitoredPlans.filter((r) => r.month === m);
    const mPlanned = mRows.length;
    const mDone = mRows.filter((r) => r.isDone).length;
    const mOverdue = mRows.filter((r) => r.isOverdue).length;
    const mPct = mPlanned > 0 ? Math.round((mDone / mPlanned) * 100) : 0;
    let tone: PmCardMonthBar['tone'] = 'empty';
    if (mPlanned > 0) {
      if (mOverdue > 0) tone = 'overdue';
      else if (mDone >= mPlanned) tone = 'ok';
      else tone = 'partial';
    }
    monthlyBars.push({
      month: m,
      shortLabel: MONTH_INITIALS_ID[m - 1],
      monthName: MONTH_NAMES_ID[m - 1],
      planned: mPlanned,
      done: mDone,
      overdue: mOverdue,
      pct: mPct,
      tone,
    });
  }

  const nextPlan =
    monitoredPlans.find((r) => !r.isDone && r.finalDateDn >= dataset.refDn) ||
    monitoredPlans.find((r) => !r.isDone) ||
    null;

  const programs = assetPlans
    .map((plan) => {
      const effectiveFreq = resolveEffectiveFrequency(plan.frekuensi, plan.catatan);
      const startText = plan.mulai_plan ? formatShortDateId(plan.mulai_plan) : 'Sejak awal';
      const endText = plan.akhir_plan ? formatShortDateId(plan.akhir_plan) : 'Berjalan terus';
      return {
        plan,
        effectiveFreq,
        scheduleRule: plan.hari_pelaksanaan?.trim() || 'Bebas',
        periodRange: `${startText} – ${endText}`,
      };
    })
    .sort((a, b) => FREQ_SORT_RANK[a.effectiveFreq] - FREQ_SORT_RANK[b.effectiveFreq]);

  const recentHistories = allHistories.slice(0, 12).map((h) => {
    const teknisi = formatPmHistoryTechnicians(h, '—');
    const isNg = h.hasil !== 'Normal';
    return {
      id: h.id,
      historyCode: h.history_code,
      tanggal: h.tanggal,
      frekuensi: resolveEffectiveFrequency(h.frekuensi, h.catatan),
      shift: h.shift || 1,
      teknisi,
      hasilBadge: (isNg ? 'NG' : 'OK') as 'OK' | 'NG',
      hasilRaw: h.hasil,
      noWo: h.no_wo || '',
      catatan: h.catatan || '',
      isQuickMode: Boolean(h.is_quick_mode),
      editedByName: h.edited_by_name || '',
      editedAt: h.edited_at || null,
      record: h,
    };
  });

  const roomCode = asset.master_rooms?.room_code || (asset.room_code && asset.room_code !== 'RM00' ? asset.room_code : '');
  const roomName = asset.master_rooms?.room_name || '';
  const roomDisplay = roomCode && roomName
    ? `${roomCode} · ${roomName}`
    : roomCode || roomName || '—';
  const areaDisplay = asset.area_proses || asset.area_zone || asset.gedung_area || '—';

  return {
    asset,
    roomDisplay,
    areaDisplay,
    isActivePm: statusLabel === 'Aktif',
    statusLabel,
    riskLevel,
    lastPmDateIso,
    daysSinceLastPm,
    shortestIntervalDays,
    nextPlan,
    year: dataset.year,
    yearStats: {
      done: doneCount,
      planned: plannedCount,
      pct,
      overdue: overdueCount,
    },
    monthlyBars,
    programs,
    recentHistories,
    annualPlans,
  };
}

export function getPmCellBadgeClass(code: PmGridCell['code']): string {
  switch (code) {
    case 'P':
      return 'bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-400/50 hover:border-sky-500';
    case 'D':
      return 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-400/45';
    case 'PD':
      return 'bg-emerald-600 text-white border border-emerald-400/70 shadow-xs';
    case '!':
      return 'bg-rose-500/20 dark:bg-rose-500/25 text-rose-700 dark:text-rose-300 border border-rose-400/60 hover:border-rose-500';
    default:
      return '';
  }
}
