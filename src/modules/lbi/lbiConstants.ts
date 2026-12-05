import type { FlaticonName } from '../../components/ui/FlaticonIcon';

export type LbiAreaKey = 'lbi1' | 'lbi2_mandu' | 'lbi2_seaweed';

export type LbiLayerKey =
  | 'penerangan'
  | 'emg_lamp'
  | 'cctv'
  | 'panel_listrik'
  | 'ac_unit'
  | 'air_curtain';

export type LbiConditionStatus = 'normal' | 'warning' | 'broken' | 'off';

export type LbiConditionFilter = 'all' | 'normal' | 'warning' | 'broken';

export interface LbiLayerMeta {
  key: LbiLayerKey;
  label: string;
  shortLabel: string;
  icon: FlaticonName;
  accentHex: string;
  printAccentHex: string;
  description: string;
  itemTypes: { value: string; label: string }[];
  checklist: {
    id: string;
    label: string;
    type: 'ok' | 'number';
    unit?: string;
    fieldKey?: string;
  }[];
}

export const LBI_LAYERS: LbiLayerMeta[] = [
  {
    key: 'penerangan',
    label: 'Penerangan',
    shortLabel: 'Lampu',
    icon: 'bulb',
    accentHex: '#E8C670',
    printAccentHex: '#B45309',
    description: 'TL LED, Highbay Square, Downlight, Bulb & Floodlight',
    itemTypes: [
      { value: 'tl_h', label: 'TL Double Horizontal (2x18W/36W)' },
      { value: 'tl_v', label: 'TL Double Vertikal (2x18W/36W)' },
      { value: 'tl1_h', label: 'TL Single Horizontal (18W)' },
      { value: 'tl1_v', label: 'TL Single Vertikal (18W)' },
      { value: 'square', label: 'Highbay / Panel Square IP66' },
      { value: 'downlight', label: 'LED Downlight' },
      { value: 'bulb', label: 'LED Bulb' },
      { value: 'floodlight', label: 'Floodlight / Lampu Sorot' },
    ],
    checklist: [
      { id: 'c_pn1', label: 'Lampu menyala terang (tidak kedip / redup)', type: 'ok' },
      { id: 'c_pn2', label: 'Kap / cover bersih dan utuh', type: 'ok' },
    ],
  },
  {
    key: 'emg_lamp',
    label: 'EMG Lamp',
    shortLabel: 'EMG',
    icon: 'bolt',
    accentHex: '#34D399',
    printAccentHex: '#047857',
    description: 'Twin Spot, Exit Sign & Bulkhead (umur baterai & backup test)',
    itemTypes: [
      { value: 'emg_twin', label: 'Emergency Twin Spot' },
      { value: 'emg_exit', label: 'Emergency Exit Sign' },
      { value: 'emg_bulkhead', label: 'Emergency Bulkhead' },
    ],
    checklist: [
      { id: 'c_em1', label: 'Indikator charging menyala normal', type: 'ok' },
      { id: 'c_em2', label: 'Tombol test: lampu darurat menyala', type: 'ok' },
      {
        id: 'c_em3',
        label: 'Durasi nyala saat tes backup',
        type: 'number',
        unit: 'menit',
        fieldKey: 'lastTestMinutes',
      },
    ],
  },
  {
    key: 'cctv',
    label: 'CCTV',
    shortLabel: 'CCTV',
    icon: 'eye',
    accentHex: '#60A5FA',
    printAccentHex: '#1D4ED8',
    description: 'Dome, Bullet & PTZ (koneksi NVR & target jam operasi)',
    itemTypes: [
      { value: 'cctv_dome', label: 'CCTV Dome Indoor' },
      { value: 'cctv_bullet', label: 'CCTV Bullet Outdoor' },
      { value: 'cctv_ptz', label: 'CCTV PTZ Motorized' },
    ],
    checklist: [
      { id: 'c_cc1', label: 'Gambar tampil jelas & rekaman aktif di NVR', type: 'ok' },
      { id: 'c_cc2', label: 'Arah / posisi sudut kamera sesuai area pantau', type: 'ok' },
      { id: 'c_cc3', label: 'Housing & lensa bersih dari embun / debu', type: 'ok' },
    ],
  },
  {
    key: 'panel_listrik',
    label: 'Panel Box Listrik',
    shortLabel: 'Panel',
    icon: 'settings-sliders',
    accentHex: '#F59E0B',
    printAccentHex: '#C2410C',
    description: 'MDP, SDP, PP & Box Kontrol (beban A, voltase & thermography)',
    itemTypes: [
      { value: 'pnl_mdp', label: 'Main Distribution Panel (MDP)' },
      { value: 'pnl_sdp', label: 'Sub Distribution Panel (SDP)' },
      { value: 'pnl_pp', label: 'Power Panel (PP)' },
      { value: 'pnl_box', label: 'Control / Junction Box' },
    ],
    checklist: [
      { id: 'c_pl1', label: 'Lampu indikator fasa R-S-T normal', type: 'ok' },
      { id: 'c_pl2', label: 'Pintu panel tertutup, terkunci & bebas debu', type: 'ok' },
      { id: 'c_pl3', label: 'Beban arus terukur', type: 'number', unit: 'A', fieldKey: 'loadA' },
      {
        id: 'c_pl4',
        label: 'Suhu terminal tertinggi (thermography)',
        type: 'number',
        unit: '°C',
        fieldKey: 'maxTempC',
      },
    ],
  },
  {
    key: 'ac_unit',
    label: 'AC Unit',
    shortLabel: 'AC Unit',
    icon: 'thermometer-half',
    accentHex: '#38BDF8',
    printAccentHex: '#0369A1',
    description: 'AC Indoor, Outdoor & Standing (kapasitas, freon, PM & Kartu Mesin)',
    itemTypes: [
      { value: 'ac_indoor', label: 'AC Split Indoor' },
      { value: 'ac_outdoor', label: 'AC Condensing Outdoor' },
      { value: 'ac_standing', label: 'AC Floor Standing / Cassette' },
    ],
    checklist: [
      { id: 'c_ac1', label: 'Embusan dingin normal & tidak ada suara abnormal', type: 'ok' },
      { id: 'c_ac2', label: 'Filter indoor bersih & saluran drain tidak bocor', type: 'ok' },
      { id: 'c_ac3', label: 'Tekanan/kondisi pipa freon bebas bunga es', type: 'ok' },
    ],
  },
  {
    key: 'air_curtain',
    label: 'Air Curtain',
    shortLabel: 'Air Curtain',
    icon: 'layers',
    accentHex: '#A78BFA',
    printAccentHex: '#6D28D9',
    description: 'Air Curtain Pintu Area (kapasitas, jadwal PM & Kartu Mesin)',
    itemTypes: [
      { value: 'air_curtain', label: 'Air Curtain Standard / Industrial' },
    ],
    checklist: [
      { id: 'c_cur1', label: 'Kecepatan embusan merata di seluruh lebar pintu', type: 'ok' },
      { id: 'c_cur2', label: 'Sensor pintu / saklar blower berfungsi normal', type: 'ok' },
      { id: 'c_cur3', label: 'Kisi-kisi & motor bebas getaran berlebih', type: 'ok' },
    ],
  },
];

export const LBI_LAYER_MAP: Record<LbiLayerKey, LbiLayerMeta> = LBI_LAYERS.reduce(
  (acc, item) => {
    acc[item.key] = item;
    return acc;
  },
  {} as Record<LbiLayerKey, LbiLayerMeta>
);

export const CONDITION_META: Record<
  LbiConditionStatus,
  {
    label: string;
    tone: 'normal' | 'waspada' | 'kritis' | 'neutral';
    fillHex: string;
    strokeHex: string;
  }
> = {
  normal: {
    label: 'Normal',
    tone: 'normal',
    fillHex: '#10B981',
    strokeHex: '#6EE7B7',
  },
  warning: {
    label: 'Waspada (>=80%)',
    tone: 'waspada',
    fillHex: '#F59E0B',
    strokeHex: '#FCD34D',
  },
  broken: {
    label: 'Rusak',
    tone: 'kritis',
    fillHex: '#EF4444',
    strokeHex: '#FCA5A5',
  },
  off: {
    label: 'Nonaktif / OFF',
    tone: 'neutral',
    fillHex: '#52525B',
    strokeHex: '#A1A1AA',
  },
};

export function getLayerLabel(layerKey: string): string {
  if (layerKey === 'all') return 'Semua Layer';
  return LBI_LAYER_MAP[layerKey as LbiLayerKey]?.label ?? layerKey;
}

export function getItemTypeLabel(layerKey: LbiLayerKey, itemType: string): string {
  const found = LBI_LAYER_MAP[layerKey]?.itemTypes.find((t) => t.value === itemType);
  return found?.label ?? itemType;
}

export function getActionTypeLabel(actionType: string): string {
  switch (actionType) {
    case 'ganti_komponen':
      return 'Ganti Komponen';
    case 'ganti_baterai':
      return 'Ganti Baterai';
    case 'perbaikan':
      return 'Perbaikan';
    case 'reset_jam':
      return 'Reset Umur Pakai';
    default:
      return actionType;
  }
}

export function formatNumberId(val: number | null | undefined, digits = 0): string {
  const num = Number(val ?? 0);
  if (!Number.isFinite(num)) return '0';
  return new Intl.NumberFormat('id-ID', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(num);
}
