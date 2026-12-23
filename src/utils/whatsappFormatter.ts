import type {
  ActivityLogFr43,
  ActivityOutstandingRecord,
} from '../hooks/useActivityFr43Queries';
import type { WorkOrderV4 } from '../hooks/useMaintenanceQueries';
import type { MonitoringLogEnhanced } from '../hooks/useMonitoringQueries';
import { useShiftSessionStore } from '../store/useShiftSessionStore';
import type { DeepLinkOpenTarget } from '../stores/useTabStore';
import { formatTargetShiftLabel } from './outstandingShiftHelpers';

export const WA_COPIED_TOAST_MESSAGE = 'Ringkasan disalin, siap tempel di WhatsApp';

function cleanLine(value: string | null | undefined, fallback = '-'): string {
  const txt = String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  return txt || fallback;
}

function truncateSummary(value: string | null | undefined, maxLen = 220): string {
  const clean = cleanLine(value, '-');
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

function formatIsoToShortWib(iso?: string | null): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  try {
    return (
      d.toLocaleString('id-ID', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
        timeZone: 'Asia/Jakarta',
      }) + ' WIB'
    );
  } catch {
    return iso;
  }
}

export function buildDeepLinkUrl(
  open: DeepLinkOpenTarget,
  id: string,
  kind?: 'activity' | 'wo' | 'pm'
): string {
  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://mtccore.lbi';
  const params = new URLSearchParams();
  params.set('open', open);
  params.set('id', id);
  if (kind) {
    params.set('kind', kind);
  }
  return `${origin}/?${params.toString()}`;
}

export function formatActivityWhatsApp(activity: ActivityLogFr43): string {
  const mesinLabel = activity.is_non_machine
    ? 'Umum / Non-Mesin'
    : [activity.id_mesin, activity.nama_mesin].filter(Boolean).join(' - ') || '-';
  const areaLabel =
    [activity.bagian_dept, activity.room_name, activity.lokasi].filter(Boolean).join(' · ') || '-';
  const statusLabel =
    activity.completion_status === 'Temporary' && activity.temporary_sub_status
      ? `${activity.completion_status} (${activity.temporary_sub_status}) · ${activity.approval_status}`
      : `${activity.completion_status} · ${activity.approval_status}`;
  const ringkasan = truncateSummary(activity.detail_text || activity.issue_text || activity.planning_text);
  const pic = cleanLine(activity.pic_names || activity.created_by_name);
  const waktu = `${activity.tanggal || '-'} · Shift ${activity.shift} (${activity.waktu_mulai?.slice(0, 5) || '--:--'}–${activity.waktu_akhir?.slice(0, 5) || '--:--'}, ${activity.durasi_menit || 0} mnt)`;
  const link = buildDeepLinkUrl('activity', activity.id);

  return [
    `*ACTIVITY LOGBOOK MTC — ${activity.activity_code}*`,
    `• *Mesin / Objek:* ${mesinLabel}`,
    `• *Area:* ${areaLabel}`,
    `• *Status:* ${statusLabel}`,
    `• *Ringkasan:* ${ringkasan}`,
    `• *PIC:* ${pic}`,
    `• *Waktu:* ${waktu}`,
    `• *Link:* ${link}`,
  ].join('\n');
}

export function formatOutstandingActivityWhatsApp(
  out: ActivityOutstandingRecord,
  latestActivity?: ActivityLogFr43,
  handover?: { handover_code?: string; catatan?: string; created_by_name?: string }
): string {
  const title = cleanLine(
    latestActivity?.nama_mesin || out.title || handover?.handover_code || out.outstanding_code
  );
  const area =
    [out.bagian, latestActivity?.room_name, latestActivity?.lokasi].filter(Boolean).join(' · ') ||
    out.bagian ||
    '-';
  const statusParts = [
    out.status,
    out.temporary_sub_status,
    formatTargetShiftLabel(out.target_shift),
  ].filter(Boolean);
  const ringkasan = truncateSummary(
    latestActivity?.issue_text || out.description || handover?.catatan
  );
  const pic = cleanLine(
    latestActivity?.pic_names || out.escalated_by_name || handover?.created_by_name
  );
  const waktu = latestActivity
    ? `${latestActivity.tanggal} · Shift ${latestActivity.shift}`
    : formatIsoToShortWib(out.updated_at || out.created_at);
  const link = buildDeepLinkUrl('outstanding', out.id, 'activity');

  return [
    `*OUTSTANDING ACTIVITY — ${out.outstanding_code}*`,
    `• *Judul / Mesin:* ${title}`,
    `• *Area:* ${area}`,
    `• *Status:* ${statusParts.join(' · ')}`,
    `• *Ringkasan:* ${ringkasan}`,
    `• *PIC:* ${pic}`,
    `• *Waktu:* ${waktu}`,
    `• *Link:* ${link}`,
  ].join('\n');
}

export function formatOutstandingWoWhatsApp(wo: WorkOrderV4): string {
  const mesinLabel = wo.master_assets
    ? `${wo.master_assets.asset_code} - ${wo.master_assets.asset_name}`
    : cleanLine(wo.objek_non_mesin || wo.lokasi_wo || wo.departemen);
  const areaLabel = [wo.departemen, wo.lokasi_wo || wo.master_assets?.lokasi]
    .filter(Boolean)
    .join(' · ');
  const pic =
    wo.multi_pic && wo.multi_pic.length > 0
      ? wo.multi_pic.map((p) => p.nama).join(', ')
      : cleanLine(wo.technician?.full_name || wo.execution_team);
  const shiftInfo = wo.outstanding_shift
    ? `Outstanding Shift ${wo.outstanding_shift}`
    : formatTargetShiftLabel(wo.target_shift);
  const link = buildDeepLinkUrl('outstanding', wo.id, 'wo');

  return [
    `*OUTSTANDING WORK ORDER — ${wo.wo_number}*`,
    `• *Mesin / Objek:* ${mesinLabel}`,
    `• *Area:* ${areaLabel || '-'}`,
    `• *Status:* ${wo.status} · Prioritas ${wo.priority} · ${shiftInfo}`,
    `• *Ringkasan:* ${truncateSummary(wo.problem_description)}`,
    `• *PIC:* ${pic}`,
    `• *Waktu:* ${formatIsoToShortWib(wo.created_at)}`,
    `• *Link:* ${link}`,
  ].join('\n');
}

export function formatWorkOrderWhatsApp(wo: WorkOrderV4): string {
  const mesinLabel = wo.master_assets
    ? `${wo.master_assets.asset_code} - ${wo.master_assets.asset_name}`
    : cleanLine(wo.objek_non_mesin || wo.lokasi_wo || wo.departemen);
  const areaLabel = [wo.departemen, wo.lokasi_wo || wo.master_assets?.lokasi]
    .filter(Boolean)
    .join(' · ');
  const pic =
    wo.multi_pic && wo.multi_pic.length > 0
      ? wo.multi_pic.map((p) => p.nama).join(', ')
      : cleanLine(wo.technician?.full_name || wo.execution_team);
  const ringkasan = truncateSummary(
    wo.action_taken ? `${wo.problem_description} | Tindakan: ${wo.action_taken}` : wo.problem_description
  );
  const link = buildDeepLinkUrl('wo', wo.id);

  return [
    `*WORK ORDER MTC (FR.PMT.13) — ${wo.wo_number}*`,
    `• *Mesin / Objek:* ${mesinLabel}`,
    `• *Area:* ${areaLabel || '-'}`,
    `• *Status:* ${wo.status} · Prioritas ${wo.priority}`,
    `• *Ringkasan:* ${ringkasan}`,
    `• *PIC:* ${pic}`,
    `• *Waktu:* ${formatIsoToShortWib(wo.created_at)}`,
    `• *Link:* ${link}`,
  ].join('\n');
}

export function formatMonitoringBatchWhatsApp(
  log: MonitoringLogEnhanced,
  counts?: { total: number; bahaya: number; waspada: number; off?: number }
): string {
  const details = log.monitoring_log_details || [];
  let total = counts?.total ?? details.length;
  let bahaya = counts?.bahaya ?? 0;
  let waspada = counts?.waspada ?? 0;
  let off = counts?.off ?? 0;

  if (!counts) {
    details.forEach((d) => {
      if (d.status_isian === 'Bahaya' || d.is_out_of_range) bahaya += 1;
      else if (d.status_isian === 'Waspada') waspada += 1;
      else if (d.status_isian === 'OFF') off += 1;
    });
    total = details.length;
  }

  const statusSummary =
    bahaya > 0
      ? `${bahaya} Bahaya, ${waspada} Waspada (${total} titik)`
      : waspada > 0
      ? `${waspada} Waspada (${total} titik)`
      : `Semua Normal (${total} titik${off > 0 ? `, ${off} OFF` : ''})`;

  const picNames = [log.pic_suhu_name, log.pic_energi_name]
    .filter((v, i, arr): v is string => Boolean(v && v.trim()) && arr.indexOf(v) === i)
    .join(', ');
  const pic = cleanLine(picNames || log.submitted_by);
  const batchTitle = log.batch_code || log.id.slice(0, 8);
  const link = buildDeepLinkUrl('monitoring', log.id);

  return [
    `*MONITORING SUHU & ENERGI — ${batchTitle}*`,
    `• *Sesi:* ${log.log_date} · Shift ${log.shift} (${log.mode || 'Normal'})`,
    `• *Area:* Area Dalam & Area Luar LBI (${log.source_type || 'Input Monitoring Web'})`,
    `• *Status:* ${statusSummary}`,
    `• *Ringkasan:* ${log.alasan_koreksi ? truncateSummary(log.alasan_koreksi) : `Batch pengecekan ${total} titik monitoring`}`,
    `• *PIC:* ${pic}`,
    `• *Waktu:* ${formatIsoToShortWib(log.monitoring_submitted_at || log.submitted_at)}`,
    `• *Link:* ${link}`,
  ].join('\n');
}

export function formatMonitoringPointWhatsApp(params: {
  logId: string;
  itemName: string;
  groupName?: string;
  valueLabel: string;
  statusLabel: string;
  catatan?: string;
  picName?: string;
  logDate?: string;
  shift?: number;
}): string {
  const link = buildDeepLinkUrl('monitoring', params.logId);
  return [
    `*MONITORING SUHU & ENERGI — ${cleanLine(params.itemName)}*`,
    `• *Titik / Mesin:* ${cleanLine(params.itemName)}`,
    `• *Area:* ${cleanLine(params.groupName)}`,
    `• *Status:* ${cleanLine(params.statusLabel)} (${cleanLine(params.valueLabel)})`,
    `• *Ringkasan:* ${truncateSummary(params.catatan || `Pembacaan aktual ${params.valueLabel}`)}`,
    `• *PIC:* ${cleanLine(params.picName)}`,
    `• *Waktu:* ${params.logDate || '-'}${params.shift ? ` · Shift ${params.shift}` : ''}`,
    `• *Link:* ${link}`,
  ].join('\n');
}

export async function copyWhatsAppSummary(text: string): Promise<boolean> {
  if (!text) return false;
  let copied = false;

  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
    } catch {
      copied = false;
    }
  }

  if (!copied && typeof document !== 'undefined') {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', 'true');
      ta.style.position = 'fixed';
      ta.style.top = '-9999px';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      copied = document.execCommand('copy');
      document.body.removeChild(ta);
    } catch {
      copied = false;
    }
  }

  if (copied) {
    useShiftSessionStore.getState().showRealtimeToast(WA_COPIED_TOAST_MESSAGE, 'success', 2800);
  } else {
    useShiftSessionStore
      .getState()
      .showRealtimeToast('Gagal menyalin ringkasan ke clipboard perangkat.', 'danger', 3000);
  }

  return copied;
}
