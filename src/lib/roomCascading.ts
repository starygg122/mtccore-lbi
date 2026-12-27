import type {
  MasterAreaRecord,
  MasterBuildingRecord,
  MasterRoomRecord,
} from '../hooks/useActivityFr43Queries';
import type { AssetGedungArea, MasterAssetFull } from '../hooks/useMasterDatabaseQueries';
import {
  deriveBuildingShortCode,
  isStandardEqpCode,
  normalizeRoomCodeNoDash,
} from './masterAutoNumber';

export interface BuildingScopeMatcher {
  buildingId?: string | null;
  buildingCode?: string | null;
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
 * Ambil kode singkat gedung (mis. `LBI1`, `LBI2`, `LBI2S`, `UTL`, `OUT`) dari record Ruangan.
 */
export function getRoomBuildingShortCode(room: MasterRoomRecord | null | undefined): string {
  if (!room) return '';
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
 * Resolusi deterministik `building_id` milik sebuah `MasterAssetFull` untuk Mode Edit & Filter
 * tanpa pernah me-reset data ruangan lama saat initial render.
 */
export function resolveAssetBuildingId(
  asset: Pick<
    MasterAssetFull,
    'building_id' | 'room_id' | 'area_id' | 'building_code' | 'gedung_area' | 'lokasi' | 'divisi' | 'master_rooms'
  >,
  buildings: readonly MasterBuildingRecord[],
  rooms: readonly MasterRoomRecord[] = [],
  areas: readonly MasterAreaRecord[] = []
): string {
  // 1. Kolom eksplisit `building_id`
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

  // 4. Pencocokan nama gedung exact
  const byExactName = buildings.find(
    (b) => b.building_name.trim().toLowerCase() === assetGedung
  );
  if (byExactName) return byExactName.id;

  // 5. Pencocokan kode singkat + konteks LBI 1 / LBI 2 / Fac & Utl
  const sameShortCode = buildings.filter(
    (b) => deriveBuildingShortCode(b.building_name) === assetBldgCode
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

  // 6. Pencocokan fallback berdasar facility_group
  const byGroup = buildings.find((b) => {
    if (assetGedung.includes('seaweed')) return b.building_name.toLowerCase().includes('seaweed');
    if (assetGedung.startsWith('lbi 2')) return b.facility_group === 'LBI 2';
    if (assetGedung.startsWith('lbi 1')) return b.facility_group === 'LBI 1';
    return false;
  });

  return byGroup?.id || '';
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
