export interface PmChecklistRouteParams {
  machineId: string;
  planId?: string | null;
  date?: string | null;
  frek?: string | null;
  draftId?: string | null;
}

export interface ParsedPmChecklistRoute {
  active: boolean;
  machineId: string;
  planId: string;
  targetDate: string;
  frekuensi: string;
  draftId: string;
}

/**
 * Membangun URL route terpisah untuk membuka Checklist Lapangan PM di New Tab Browser.
 * Format: /pm/checklist-lapangan/:machineId?planId=:planId&date=:targetDate
 */
export function buildPmChecklistUrl(params: PmChecklistRouteParams): string {
  const safeMachineId = encodeURIComponent(params.machineId.trim() || 'manual');
  const query = new URLSearchParams();
  if (params.planId) query.set('planId', params.planId);
  if (params.date) query.set('date', params.date);
  if (params.frek) query.set('frek', params.frek);
  if (params.draftId) query.set('draftId', params.draftId);
  const qs = query.toString();
  return `/pm/checklist-lapangan/${safeMachineId}${qs ? `?${qs}` : ''}`;
}

/**
 * Membuka Checklist Lapangan PM di New Tab Browser (independen, paralel-safe).
 */
export function openPmChecklistInNewTab(params: PmChecklistRouteParams): void {
  if (typeof window === 'undefined') return;
  const url = buildPmChecklistUrl(params);
  window.open(url, '_blank', 'noopener,noreferrer');
}

/**
 * Membaca route awal browser apakah sedang mengakses halaman standalone Checklist Lapangan PM.
 */
export function readInitialPmChecklistRoute(): ParsedPmChecklistRoute {
  if (typeof window === 'undefined') {
    return { active: false, machineId: '', planId: '', targetDate: '', frekuensi: '', draftId: '' };
  }
  const match = /^\/pm\/checklist-lapangan\/([^/]+)\/?$/i.exec(window.location.pathname);
  if (!match) {
    return { active: false, machineId: '', planId: '', targetDate: '', frekuensi: '', draftId: '' };
  }
  const params = new URLSearchParams(window.location.search);
  let machineId = match[1];
  try {
    machineId = decodeURIComponent(match[1]);
  } catch {
    // keep raw segment
  }
  return {
    active: true,
    machineId,
    planId: params.get('planId') || '',
    targetDate: params.get('date') || '',
    frekuensi: params.get('frek') || '',
    draftId: params.get('draftId') || '',
  };
}
