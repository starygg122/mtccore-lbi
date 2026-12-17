import type { MasterAssetFull } from '../hooks/useMasterDatabaseQueries';
import {
  normalizePmFrequencyLabel,
  type PmChecklistAnswer,
  type PmChecklistInputType,
  type PmChecklistTemplate,
  type PmFrequency,
  type PmPlanRecord,
} from '../hooks/useMaintenanceQueries';

export const STANDARD_PM_FREQUENCIES: readonly PmFrequency[] = [
  'Harian',
  'Mingguan',
  '2 Mingguan',
  'Bulanan',
  '2 Bulanan',
  '3 Bulanan',
  '6 Bulanan',
  'Tahunan',
];

export const PM_INPUT_TYPE_LABELS: Record<PmChecklistInputType, string> = {
  ok_ng: 'Pilihan OK / NG',
  ok_ng_nilai: 'Pilihan OK / NG + Nilai Ukur',
  angka: 'Angka Bebas / Nilai Ukur',
  teks: 'Teks Bebas',
};

export interface PmMachineTargetDescriptor {
  assetId?: string | null;
  assetCode?: string | null;
  machineName?: string | null;
  lokasi?: string | null;
  planCode?: string | null;
  mesinKunci?: string | null;
}

export function buildCanonicalMesinKunci(
  lokasi?: string | null,
  machineName?: string | null
): string {
  const lok = String(lokasi || '').trim().toLowerCase();
  const name = String(machineName || '').trim().toLowerCase();
  if (lok && name) return `${lok}|${name}`;
  return name;
}

export function doesTemplateMatchMachine(
  tpl: PmChecklistTemplate,
  target: PmMachineTargetDescriptor
): boolean {
  if (tpl.asset_id && target.assetId && tpl.asset_id === target.assetId) {
    return true;
  }

  const tplKey = String(tpl.mesin_kunci || '').trim().toLowerCase();
  if (!tplKey) return false;

  const candidates = new Set<string>();
  const composite = buildCanonicalMesinKunci(target.lokasi, target.machineName);
  if (composite) candidates.add(composite);

  for (const raw of [
    target.mesinKunci,
    target.machineName,
    target.assetCode,
    target.planCode,
  ]) {
    const clean = String(raw || '').trim().toLowerCase();
    if (clean) candidates.add(clean);
  }

  return candidates.has(tplKey);
}

/**
 * Mengambil HANYA daftar item checklist aktif yang cocok dengan Mesin/Aset
 * DAN sesuai dengan Frekuensi jadwal yang sedang dibuka.
 */
export function filterChecklistTemplatesForSchedule(
  templates: readonly PmChecklistTemplate[],
  target: PmMachineTargetDescriptor & { frekuensi: string }
): PmChecklistTemplate[] {
  const targetFreq = normalizePmFrequencyLabel(target.frekuensi);
  return templates
    .filter(
      (t) =>
        t.is_active &&
        normalizePmFrequencyLabel(t.frekuensi) === targetFreq &&
        doesTemplateMatchMachine(t, target)
    )
    .sort((a, b) => a.urutan - b.urutan || a.kode.localeCompare(b.kode, 'id'));
}

export function resolveEffectiveSchedulePhotoPolicy(params: {
  asset?: MasterAssetFull | null;
  plan?: PmPlanRecord | null;
  allPlans?: readonly PmPlanRecord[];
  frekuensi?: string;
}): {
  assetWajibFoto: boolean;
  planWajibFoto: boolean;
  globalWajibFoto: boolean;
} {
  const assetWajibFoto = params.asset ? params.asset.pm_wajib_foto !== false : true;

  let planWajibFoto = true;
  if (params.plan) {
    planWajibFoto = params.plan.wajib_foto !== false;
  } else if (params.asset && params.allPlans && params.frekuensi) {
    const normFreq = normalizePmFrequencyLabel(params.frekuensi);
    const matchingPlans = params.allPlans.filter(
      (p) =>
        p.is_active &&
        (p.asset_id === params.asset!.id ||
          (p.lokasi.trim().toLowerCase() === params.asset!.lokasi.trim().toLowerCase() &&
            p.mesin.trim().toLowerCase() === params.asset!.asset_name.trim().toLowerCase())) &&
        normalizePmFrequencyLabel(p.frekuensi, p.catatan) === normFreq
    );
    if (matchingPlans.length > 0) {
      planWajibFoto = matchingPlans.every((p) => p.wajib_foto !== false);
    }
  }

  return {
    assetWajibFoto,
    planWajibFoto,
    globalWajibFoto: assetWajibFoto && planWajibFoto,
  };
}

export function buildDefaultStandardChecklistAnswers(
  frekuensi: string,
  globalWajibFoto: boolean
): PmChecklistAnswer[] {
  const normFreq = normalizePmFrequencyLabel(frekuensi);
  return [
    {
      urutan: 1,
      template_id: null,
      kode: 'STD-01',
      pertanyaan: `Kondisi kebersihan & pelumasan mesin (${normFreq})`,
      parameter_standar: 'Bersih dari kotoran/debu, oli & grease tercukupi tanpa kebocoran',
      tipe: 'ok_ng',
      satuan: '',
      status: '',
      nilai: '',
      ada_temuan: false,
      catatan: '-',
      wajib_foto: globalWajibFoto,
      foto_path: '',
      foto_url: '',
    },
    {
      urutan: 2,
      template_id: null,
      kode: 'STD-02',
      pertanyaan: 'Getaran, suara abnormal & suhu motor / bearing',
      parameter_standar: 'Suara halus, getaran normal, suhu motor & bearing tidak overheat',
      tipe: 'ok_ng',
      satuan: '',
      status: '',
      nilai: '',
      ada_temuan: false,
      catatan: '-',
      wajib_foto: globalWajibFoto,
      foto_path: '',
      foto_url: '',
    },
    {
      urutan: 3,
      template_id: null,
      kode: 'STD-03',
      pertanyaan: 'Kekencangan baut, belt, rantai, kabel & safety guard',
      parameter_standar: 'Baut kencang, ketegangan belt/rantai sesuai, safety guard terpasang aman',
      tipe: 'ok_ng',
      satuan: '',
      status: '',
      nilai: '',
      ada_temuan: false,
      catatan: '-',
      wajib_foto: globalWajibFoto,
      foto_path: '',
      foto_url: '',
    },
  ];
}
