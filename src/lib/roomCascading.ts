import type {
  MasterAreaRecord,
  MasterBuildingRecord,
  MasterRoomRecord,
} from '../hooks/useActivityFr43Queries';
import type { AssetGedungArea, AssetLokasi } from '../hooks/useMasterDatabaseQueries';
import {
  deriveBuildingShortCode,
  getBuildingShortCode,
  isStandardEqpCode,
  normalizeRoomCodeNoDash,
} from './masterAutoNumber';

export interface BuildingScopeMatcher {
  buildingId?: string | null;
  buildingCode?: string | null;
}

export interface AssetLocationLike {
  building_id?: string | null;
  room_id?: string | null;
  area_id?: string | null;
  building_code?: string | null;
  room_code?: string | null;
  gedung_area?: string | null;
  lokasi?: string | null;
  divisi?: string | null;
  facility?: string | null;
  master_rooms?: {
    id?: string;
    room_code?: string;
    room_name?: string;
    parent_building_id?: string | null;
    building_code?: string | null;
  } | null;
}

/**
 * Ekstrak angka numerik dari kode ruangan (`RM01` -> 1, `RM10` -> 10, `RM-003` -> 3).
 * Mengembalikan `null` jika kode tidak mengikuti pola `RM<angka>`.
 */
export function extractRoomCodeNumber(rawCode: string | null | undefined): number | null {
  const clean = (rawCode || '').trim().toUpperCase();
  const match = clean.match(/^RM-?(\d+)$/);
  if (!match?.[1]) return null;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Comparator Natural Sort untuk kode ruangan RMXX:
 * RM01, RM02, RM03, ..., RM09, RM10 (bukan RM10 sebelum RM02).
 */
export function compareRoomCodesNatural(
  a: Pick<MasterRoomRecord, 'room_code' | 'room_name'>,
  b: Pick<MasterRoomRecord, 'room_code' | 'room_name'>
): number {
  const numA = extractRoomCodeNumber(a.room_code);
  const numB = extractRoomCodeNumber(b.room_code);

  if (numA !== null && numB !== null && numA !== numB) {
    return numA - numB;
  }
  if (numA !== null && numB === null) return -1;
  if (numA === null && numB !== null) return 1;

  const codeCmp = normalizeRoomCodeNoDash(a.room_code).localeCompare(
    normalizeRoomCodeNoDash(b.room_code),
    undefined,
    { numeric: true, sensitivity: 'base' }
  );
  if (codeCmp !== 0) return codeCmp;

  return (a.room_name || '').localeCompare(b.room_name || '', undefined, {
    numeric: true,
    sensitivity: 'base',
  });
}

/**
 * Natural sort non-mutatif untuk daftar ruangan.
 */
export function sortRoomsNatural<T extends Pick<MasterRoomRecord, 'room_code' | 'room_name'>>(
  rooms: readonly T[]
): T[] {
  return [...rooms].sort(compareRoomCodesNatural);
}

/**
 * Ambil `parent_building_id` (gedung_id) aktual dari sebuah record Master Ruangan.
 */
export function getRoomBuildingId(room: MasterRoomRecord | null | undefined): string | null {
  if (!room) return null;
  const id =
    room.parent_building_id ||
    room.master_buildings?.id ||
    room.master_areas?.building_id ||
    null;
  return id && id.trim() ? id.trim() : null;
}

/**
 * Ambil kode singkat gedung langsung dari `master_buildings.kode_singkat` (atau fallback `building_code`)
 * pada record Ruangan.
 */
export function getRoomBuildingShortCode(room: MasterRoomRecord | null | undefined): string {
  if (!room) return '';
  if (room.master_buildings?.kode_singkat && room.master_buildings.kode_singkat.trim()) {
    return room.master_buildings.kode_singkat.trim().toUpperCase().replace(/[^A-Z0-9]+/g, '');
  }
  if (room.building_code && room.building_code.trim()) {
    return room.building_code.trim().toUpperCase().replace(/[^A-Z0-9]+/g, '');
  }
  const bName = room.master_buildings?.building_name || room.master_areas?.gedung || '';
  return deriveBuildingShortCode(bName);
}

/**
 * Cek ketat apakah suatu Ruangan terdaftar pada Gedung tertentu.
 * - Jika `buildingId` tersedia: cocokkan KETAT berdasarkan `parent_building_id` (gedung_id)
 *   agar gedung berbeda yang berbagi kode singkat (mis. `UTL` / `LBI2`) tidak pernah bercampur.
 * - Jika hanya `buildingCode` tersedia (kompatibilitas pemanggil lama): cocokkan ketat berdasarkan
 *   kode singkat gedung, TANPA fallback ke gedung lain.
 * - Jika tidak ada Gedung yang dipilih -> selalu mengembalikan `false`.
 */
export function doesRoomBelongToBuilding(
  room: MasterRoomRecord | null | undefined,
  scope: BuildingScopeMatcher
): boolean {
  if (!room) return false;
  const targetId = (scope.buildingId || '').trim();
  const targetCode = (scope.buildingCode || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '');

  if (targetId && targetId !== 'all') {
    const roomBldgId = getRoomBuildingId(room);
    if (roomBldgId) {
      return roomBldgId === targetId;
    }
    // Hanya bila record ruangan legacy belum punya `parent_building_id`, fallback ke kode gedung
    if (targetCode) {
      return getRoomBuildingShortCode(room) === targetCode;
    }
    return false;
  }

  if (targetCode && targetCode !== 'ALL') {
    return getRoomBuildingShortCode(room) === targetCode;
  }

  return false;
}

/**
 * Filter ruangan secara KETAT berdasarkan Gedung terpilih + Natural Sort kode RMXX.
 * Jika Gedung belum dipilih (`buildingId` & `buildingCode` kosong), mengembalikan array kosong `[]`.
 */
export function filterAndSortRoomsByBuilding(
  rooms: readonly MasterRoomRecord[],
  scope: BuildingScopeMatcher & { includeInactive?: boolean }
): MasterRoomRecord[] {
  const hasBldgId = Boolean(scope.buildingId && scope.buildingId.trim() && scope.buildingId !== 'all');
  const hasBldgCode = Boolean(
    scope.buildingCode &&
      scope.buildingCode.trim() &&
      scope.buildingCode.trim().toLowerCase() !== 'all'
  );
  if (!hasBldgId && !hasBldgCode) return [];

  const matched = rooms.filter((r) => {
    if (!scope.includeInactive && r.is_active === false) return false;
    return doesRoomBelongToBuilding(r, scope);
  });

  return matched.sort(compareRoomCodesNatural);
}

/**
 * Menghasilkan label ringkas rentang kode ruangan hasil filter, mis. `RM01 – RM58` atau `RM01`.
 */
export function getRoomRangeLabel(sortedRooms: readonly Pick<MasterRoomRecord, 'room_code'>[]): string {
  if (sortedRooms.length === 0) return '';
  const first = normalizeRoomCodeNoDash(sortedRooms[0].room_code);
  if (sortedRooms.length === 1) return first;
  const last = normalizeRoomCodeNoDash(sortedRooms[sortedRooms.length - 1].room_code);
  return first === last ? first : `${first} – ${last}`;
}

/**
 * Peta nama gedung Master Gedung ke enum `AssetGedungArea` untuk kompatibilitas kolom legacy.
 */
export function deriveAssetGedungAreaFromBuilding(
  building: Pick<MasterBuildingRecord, 'building_name' | 'facility_group'> | null | undefined,
  fallback: AssetGedungArea = 'LBI 1'
): AssetGedungArea {
  if (!building) return fallback;
  const upper = (building.building_name || '').trim().toUpperCase();
  if (upper.includes('SEAWEED')) return 'LBI 2 - Seaweed';
  if (upper.includes('MANDU') || upper.includes('LBI 2') || upper.includes('LBI2') || building.facility_group === 'LBI 2') {
    return 'LBI 2 - Mandu';
  }
  if (upper.includes('LBI 1') || upper.includes('LBI1') || building.facility_group === 'LBI 1') {
    return 'LBI 1';
  }
  return fallback;
}

/**
 * Resolusi deterministik `building_id` (UUID) milik sebuah Aset/Mesin untuk Mode Edit & Filter
 * tanpa pernah me-reset data ruangan lama saat initial render dan tetap kompatibel
 * dengan data mesin lama yang belum memiliki `building_id`.
 */
export function resolveAssetBuildingId(
  asset: AssetLocationLike,
  buildings: readonly MasterBuildingRecord[],
  rooms: readonly MasterRoomRecord[] = [],
  areas: readonly MasterAreaRecord[] = []
): string {
  // 1. Primary Key UUID eksplisit `building_id` (relasi utama)
  if (asset.building_id && buildings.some((b) => b.id === asset.building_id)) {
    return asset.building_id;
  }

  // 2. Dari relasi ruangan (`master_rooms.parent_building_id`)
  const linkedRoomParentId = asset.master_rooms?.parent_building_id;
  if (linkedRoomParentId && buildings.some((b) => b.id === linkedRoomParentId)) {
    return linkedRoomParentId;
  }
  if (asset.room_id) {
    const roomObj = rooms.find((r) => r.id === asset.room_id);
    const roomBldgId = getRoomBuildingId(roomObj);
    if (roomBldgId && buildings.some((b) => b.id === roomBldgId)) {
      return roomBldgId;
    }
  }

  // 3. Dari relasi area (`master_areas.building_id`)
  if (asset.area_id) {
    const areaObj = areas.find((a) => a.id === asset.area_id);
    if (areaObj?.building_id && buildings.some((b) => b.id === areaObj.building_id)) {
      return areaObj.building_id;
    }
  }

  if (buildings.length === 0) return '';

  const assetGedung = (asset.gedung_area || '').trim().toLowerCase();
  const assetLokasi = (asset.lokasi || '').trim().toLowerCase();
  const assetBldgCode = (
    asset.building_code || deriveBuildingShortCode(asset.gedung_area, asset.divisi)
  )
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '');

  // 4. Pencocokan nama gedung exact (kompatibilitas data lama)
  const byExactName = buildings.find(
    (b) => b.building_name.trim().toLowerCase() === assetGedung
  );
  if (byExactName) return byExactName.id;

  // 5. Pencocokan `kode_singkat` dari DB + konteks LBI 1 / LBI 2 / Fac & Utl (fallback data lama)
  const sameShortCode = buildings.filter(
    (b) => getBuildingShortCode(b) === assetBldgCode
  );
  if (sameShortCode.length === 1) return sameShortCode[0].id;
  if (sameShortCode.length > 1) {
    const isFacUtl = assetLokasi.includes('fac') || asset.divisi === 'Facility' || asset.divisi === 'Utility';
    const isLbi1 = assetLokasi.includes('lbi 1') || assetGedung.startsWith('lbi 1');
    const isLbi2 = assetLokasi.includes('lbi 2') || assetGedung.startsWith('lbi 2');

    const refined = sameShortCode.find((b) => {
      const bn = b.building_name.toLowerCase();
      if (assetGedung.includes('seaweed') && bn.includes('seaweed')) return true;
      if (assetGedung.includes('mandu') && bn.includes('mandu')) return true;
      if (isFacUtl && isLbi2 && (bn.includes('fac') || bn.includes('utl')) && bn.includes('lbi 2')) return true;
      if (isFacUtl && isLbi1 && (bn.includes('fac') || bn.includes('utl')) && bn.includes('lbi 1')) return true;
      if (!isFacUtl && isLbi2 && bn.includes('mandu')) return true;
      if (!isFacUtl && isLbi1 && bn.includes('utama')) return true;
      return false;
    });
    if (refined) return refined.id;
    return sameShortCode[0].id;
  }

  // 6. Pencocokan fallback berdasar facility_group untuk data legacy tanpa building_id
  const byGroup = buildings.find((b) => {
    if (assetGedung.includes('seaweed')) return b.building_name.toLowerCase().includes('seaweed');
    if (assetGedung.startsWith('lbi 2') || asset.facility === 'LBI 2') return b.facility_group === 'LBI 2';
    if (assetGedung.startsWith('lbi 1') || asset.facility === 'LBI 1') return b.facility_group === 'LBI 1';
    return false;
  });

  return byGroup?.id || '';
}

/**
 * Cek ketat apakah sebuah Aset/Mesin termasuk dalam Gedung (`buildingId` UUID) tertentu.
 */
export function doesAssetBelongToBuilding(
  asset: AssetLocationLike,
  buildingId: string,
  buildings: readonly MasterBuildingRecord[],
  rooms: readonly MasterRoomRecord[] = [],
  areas: readonly MasterAreaRecord[] = []
): boolean {
  const targetId = (buildingId || '').trim();
  if (!targetId || targetId === 'all') return true;
  return resolveAssetBuildingId(asset, buildings, rooms, areas) === targetId;
}

/**
 * Cek ketat apakah sebuah Aset/Mesin termasuk dalam Ruangan/Area (`roomId` UUID) tertentu.
 */
export function doesAssetBelongToRoom(
  asset: AssetLocationLike,
  roomId: string,
  buildings: readonly MasterBuildingRecord[],
  rooms: readonly MasterRoomRecord[] = [],
  areas: readonly MasterAreaRecord[] = []
): boolean {
  const targetRoomId = (roomId || '').trim();
  if (!targetRoomId || targetRoomId === 'all') return true;
  if (asset.room_id === targetRoomId || asset.master_rooms?.id === targetRoomId) {
    return true;
  }
  const targetRoom = rooms.find((r) => r.id === targetRoomId);
  if (!targetRoom) return false;
  const targetCode = normalizeRoomCodeNoDash(targetRoom.room_code);
  const assetRoomCode = normalizeRoomCodeNoDash(asset.master_rooms?.room_code || asset.room_code);
  if (!targetCode || targetCode === 'RM00' || assetRoomCode !== targetCode) {
    return false;
  }
  const targetBldgId = getRoomBuildingId(targetRoom);
  if (!targetBldgId) return false;
  return resolveAssetBuildingId(asset, buildings, rooms, areas) === targetBldgId;
}

/**
 * Sinkronkan segmen `RMXX` (segmen ke-4) dan/atau `GEDUNG` (segmen ke-7) pada string
 * ID Equipment format standar `EQP/XXX/YYYYMM/RMXX/SingkatanMesin-XX/ME/GEDUNG`.
 * Jika `assetCode` bukan format standar EQP (mis. kode legacy `PM-005`), dibiarkan utuh.
 */
export function syncEqpCodeSegments(
  assetCode: string,
  updates: { roomCode?: string; buildingCode?: string }
): string {
  const trimmed = (assetCode || '').trim().toUpperCase();
  if (!trimmed || !isStandardEqpCode(trimmed)) return assetCode;

  const parts = trimmed.split('/');
  if (parts.length !== 7) return assetCode;

  if (updates.roomCode !== undefined) {
    parts[3] = normalizeRoomCodeNoDash(updates.roomCode);
  }
  if (updates.buildingCode !== undefined && updates.buildingCode.trim()) {
    parts[6] = updates.buildingCode
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '');
  }

  return parts.join('/');
}

/**
 * 4 Grup Utama PM yang valid (100% dinamis dari Master Mesin: Gedung LBI 1/2 + Divisi).
 */
export const PM_CANONICAL_GROUPS: ReadonlyArray<{
  id: AssetLokasi;
  label: string;
  group: 'Mesin' | 'Fac & Util';
}> = [
  { id: 'Mesin LBI 1', label: 'Mesin LBI 1', group: 'Mesin' },
  { id: 'Mesin LBI 2', label: 'Mesin LBI 2', group: 'Mesin' },
  { id: 'Fac & Utl LBI 1', label: 'Fac & Util LBI 1', group: 'Fac & Util' },
  { id: 'Fac & Utl LBI 2', label: 'Fac & Util LBI 2', group: 'Fac & Util' },
];

/**
 * Format label tampilan grup PM agar konsisten (`Fac & Utl LBI 1` -> `Fac & Util LBI 1`).
 */
export function formatPmGroupDisplayLabel(groupId: string | null | undefined): string {
  const clean = (groupId || '').trim();
  const found = PM_CANONICAL_GROUPS.find((g) => g.id === clean);
  return found ? found.label : clean || '—';
}

/**
 * Tentukan fasilitas induk (`LBI 1` vs `LBI 2`) secara deterministik dari data Master Gedung.
 * Gedung ber-`facility_group = 'Non-Gedung'` tanpa kata `LBI 2` masuk ke cakupan `LBI 1`
 * sehingga tidak pernah ada gedung aktif yang terbuang dari 4 grup utama.
 */
export function resolveBuildingFacility(
  building:
    | Pick<MasterBuildingRecord, 'building_name' | 'facility_group' | 'kode_singkat'>
    | null
    | undefined
): 'LBI 1' | 'LBI 2' {
  if (!building) return 'LBI 1';
  const name = (building.building_name || '').trim().toLowerCase();
  const shortCode = (building.kode_singkat || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '');
  if (
    building.facility_group === 'LBI 2' ||
    /lbi\s*2/.test(name) ||
    name.includes('mandu') ||
    name.includes('seaweed') ||
    shortCode.startsWith('LBI2')
  ) {
    return 'LBI 2';
  }
  return 'LBI 1';
}

/**
 * Resolusi 100% dinamis Grup PM sebuah Aset/Mesin ke tepat 1 dari 4 grup utama:
 * - `Mesin LBI 1`
 * - `Mesin LBI 2`
 * - `Fac & Utl LBI 1`
 * - `Fac & Utl LBI 2`
 *
 * Selalu mengikuti data terbaru Master Mesin (`building_id` -> Master Gedung `LBI 1`/`LBI 2`
 * dan `divisi`: `Mesin Produksi` vs `Facility`/`Utility`). Tidak pernah memaksa grup
 * `Ruang Kompresor`.
 */
export function resolveAssetPmGroup(
  asset: AssetLocationLike,
  buildings: readonly MasterBuildingRecord[] = [],
  rooms: readonly MasterRoomRecord[] = [],
  areas: readonly MasterAreaRecord[] = []
): AssetLokasi {
  let facility: 'LBI 1' | 'LBI 2' | null = null;

  if (buildings.length > 0) {
    const bldgId = resolveAssetBuildingId(asset, buildings, rooms, areas);
    if (bldgId) {
      const matched = buildings.find((b) => b.id === bldgId);
      if (matched) {
        facility = resolveBuildingFacility(matched);
      }
    }
  }

  if (!facility) {
    const fac = (asset.facility || '').trim().toUpperCase();
    const gdg = (asset.gedung_area || '').trim().toLowerCase();
    const lok = (asset.lokasi || '').trim().toLowerCase();
    const bCode = (asset.building_code || '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '');

    if (
      fac === 'LBI 2' ||
      /lbi\s*2/.test(gdg) ||
      gdg.includes('mandu') ||
      gdg.includes('seaweed') ||
      /lbi\s*2/.test(lok) ||
      bCode.startsWith('LBI2')
    ) {
      facility = 'LBI 2';
    } else {
      facility = 'LBI 1';
    }
  }

  const div = (asset.divisi || '').trim().toLowerCase();
  const isFacUtil =
    div === 'facility' ||
    div === 'utility' ||
    (!div && /fac|utl|util/i.test(asset.lokasi || ''));

  if (isFacUtil) {
    return facility === 'LBI 2' ? 'Fac & Utl LBI 2' : 'Fac & Utl LBI 1';
  }
  return facility === 'LBI 2' ? 'Mesin LBI 2' : 'Mesin LBI 1';
}

/**
 * Cek apakah sebuah Gedung dari Master Gedung relevan dengan Grup PM aktif
 * (`Mesin LBI 1` / `Fac & Utl LBI 1` -> gedung-gedung LBI 1;
 *  `Mesin LBI 2` / `Fac & Utl LBI 2` -> gedung-gedung LBI 2).
 */
export function doesBuildingBelongToPmGroup(
  building:
    | Pick<MasterBuildingRecord, 'building_name' | 'facility_group' | 'kode_singkat'>
    | null
    | undefined,
  pmGroupId: string
): boolean {
  if (!building) return false;
  const norm = (pmGroupId || '').trim().toLowerCase();
  if (!norm || norm === 'all') return true;
  const targetFacility: 'LBI 1' | 'LBI 2' = /lbi\s*2/.test(norm) ? 'LBI 2' : 'LBI 1';
  return resolveBuildingFacility(building) === targetFacility;
}

// ============================================================================
// Audit Kelengkapan Lokasi Aset & Format Sub-Label Lokasi Aktual (SSOT)
// ============================================================================

export interface AssetLocationAudit {
  isIncomplete: boolean;
  missingBuilding: boolean;
  missingRoom: boolean;
  isRm00: boolean;
  reasons: string[];
}

/**
 * Audit ketat apakah sebuah Aset/Mesin memiliki lokasi ter-plot lengkap:
 * - Punya `building_id` valid (terdaftar di Master Gedung aktif)
 * - Punya `room_id` valid (terdaftar di Master Ruangan/Area)
 * - Kode ruangan BUKAN kosong dan BUKAN `RM00`
 */
export function getAssetLocationAudit(
  asset: AssetLocationLike | null | undefined,
  buildings: readonly MasterBuildingRecord[] = [],
  rooms: readonly MasterRoomRecord[] = []
): AssetLocationAudit {
  if (!asset) {
    return {
      isIncomplete: true,
      missingBuilding: true,
      missingRoom: true,
      isRm00: true,
      reasons: ['Data mesin tidak ditemukan'],
    };
  }

  const rawBuildingId =
    (asset.building_id && asset.building_id.trim()) ||
    (asset.master_rooms?.parent_building_id && asset.master_rooms.parent_building_id.trim()) ||
    '';

  const hasValidBuilding =
    Boolean(rawBuildingId) &&
    (buildings.length === 0 ||
      buildings.some((b) => b.id === rawBuildingId && b.is_active !== false));
  const missingBuilding = !hasValidBuilding;

  const rawRoomId =
    (asset.room_id && asset.room_id.trim()) ||
    (asset.master_rooms?.id && asset.master_rooms.id.trim()) ||
    '';
  const matchedRoom = rawRoomId ? rooms.find((r) => r.id === rawRoomId) || null : null;
  const hasValidRoom =
    Boolean(rawRoomId) && (rooms.length === 0 || Boolean(matchedRoom));
  const missingRoom = !hasValidRoom;

  const rawRoomCode =
    matchedRoom?.room_code ||
    asset.master_rooms?.room_code ||
    asset.room_code ||
    '';
  const normalizedRoomCode = normalizeRoomCodeNoDash(rawRoomCode);
  const isRm00 = !rawRoomCode.trim() || normalizedRoomCode === 'RM00';
  const roomBuildingId = getRoomBuildingId(matchedRoom);
  const roomBuildingMismatch = Boolean(
    hasValidBuilding &&
      hasValidRoom &&
      roomBuildingId &&
      roomBuildingId !== rawBuildingId
  );

  const reasons: string[] = [];
  if (missingBuilding) reasons.push('Belum ada gedung');
  if (missingRoom) reasons.push('Ruangan kosong');
  if (isRm00 && !missingRoom) reasons.push('Kode RM00');
  else if (isRm00 && missingRoom) reasons.push('RM00');
  if (roomBuildingMismatch) reasons.push('Ruangan beda gedung');

  return {
    isIncomplete: missingBuilding || missingRoom || isRm00 || roomBuildingMismatch,
    missingBuilding,
    missingRoom,
    isRm00,
    reasons,
  };
}

export function isAssetLocationIncomplete(
  asset: AssetLocationLike | null | undefined,
  buildings: readonly MasterBuildingRecord[] = [],
  rooms: readonly MasterRoomRecord[] = []
): boolean {
  return getAssetLocationAudit(asset, buildings, rooms).isIncomplete;
}

export interface AssetLocationDisplay {
  buildingId: string;
  buildingName: string;
  buildingShortCode: string;
  buildingSortOrder: number;
  roomId: string | null;
  roomCode: string;
  roomName: string;
  hasValidRoom: boolean;
  /** Format lengkap: "[Nama Gedung] · [Kode RMXX] - [Nama Ruangan]" */
  fullLabel: string;
  /** Format ringkas mode Padat: "[Kode Singkat Gedung] · [Kode RMXX]" */
  compactLabel: string;
  /** Kunci grup ruangan unik untuk grouping per ruangan */
  roomGroupKey: string;
  /** Judul grup ruangan: "RM03 - Ruang Sparepart" atau "Belum Ada Ruangan (RM00)" */
  roomGroupTitle: string;
  isIncomplete: boolean;
}

/**
 * Resolusi label lokasi aktual sebuah Aset/Mesin langsung dari Master Gedung & Master Ruangan/Area
 * untuk tampilan sub-label Jadwal Bulanan PM, mode Padat, & pengelompokan Per Ruangan.
 */
export function resolveAssetLocationDisplay(
  asset: AssetLocationLike,
  buildings: readonly MasterBuildingRecord[] = [],
  rooms: readonly MasterRoomRecord[] = [],
  areas: readonly MasterAreaRecord[] = []
): AssetLocationDisplay {
  const bldgId = resolveAssetBuildingId(asset, buildings, rooms, areas);
  const bldgObj = bldgId ? buildings.find((b) => b.id === bldgId) || null : null;

  const rawRoomId =
    (asset.room_id && asset.room_id.trim()) ||
    (asset.master_rooms?.id && asset.master_rooms.id.trim()) ||
    null;
  const roomObj = rawRoomId ? rooms.find((r) => r.id === rawRoomId) || null : null;

  const rawRoomCode =
    roomObj?.room_code ||
    asset.master_rooms?.room_code ||
    asset.room_code ||
    '';
  const normalizedRoomCode = normalizeRoomCodeNoDash(rawRoomCode);
  const roomCode = rawRoomCode.trim() ? normalizedRoomCode : 'RM00';
  const roomName = (
    roomObj?.room_name ||
    asset.master_rooms?.room_name ||
    ''
  ).trim();
  const hasValidRoom = roomCode !== 'RM00' && Boolean(rawRoomId || roomName);

  const buildingName = (
    bldgObj?.building_name ||
    asset.gedung_area ||
    ''
  ).trim();
  const buildingShortCode = bldgObj
    ? getBuildingShortCode(bldgObj, asset.divisi || undefined)
    : (asset.building_code || '').trim().toUpperCase() ||
      deriveBuildingShortCode(buildingName, asset.divisi || undefined);

  const roomPartFull =
    roomCode !== 'RM00'
      ? roomName
        ? `${roomCode} - ${roomName}`
        : roomCode
      : roomName
        ? `RM00 - ${roomName}`
        : 'Belum ada ruangan (RM00)';

  const fullLabel = buildingName
    ? `${buildingName} · ${roomPartFull}`
    : roomPartFull;

  const compactLabel =
    buildingShortCode && roomCode !== 'RM00'
      ? `${buildingShortCode} · ${roomCode}`
      : buildingShortCode
        ? `${buildingShortCode} · RM00`
        : roomCode;

  const roomGroupKey = hasValidRoom
    ? `${bldgId || buildingShortCode || 'NO_BLDG'}|${rawRoomId || roomCode}`
    : '__UNASSIGNED_ROOM__';

  const roomGroupTitle = hasValidRoom
    ? roomName
      ? `${roomCode} - ${roomName}`
      : roomCode
    : 'Belum Ada Ruangan (RM00)';

  const audit = getAssetLocationAudit(asset, buildings, rooms);

  return {
    buildingId: bldgId,
    buildingName,
    buildingShortCode,
    buildingSortOrder: bldgObj?.sort_order ?? 9999,
    roomId: rawRoomId,
    roomCode,
    roomName,
    hasValidRoom,
    fullLabel,
    compactLabel,
    roomGroupKey,
    roomGroupTitle,
    isIncomplete: audit.isIncomplete,
  };
}
