import { create } from 'zustand';
import type { QueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { deriveBuildingShortCode } from '../lib/masterAutoNumber';
import { compareRoomCodesNatural } from '../lib/roomCascading';
import type {
  MasterBuildingRecord,
  MasterRoomRecord,
  RoomLocationType,
} from '../hooks/useActivityFr43Queries';
import type { MasterAssetFull } from '../hooks/useMasterDatabaseQueries';

function pickSingle<T>(val: T | T[] | null | undefined): T | null {
  if (!val) return null;
  return Array.isArray(val) ? (val[0] ?? null) : val;
}

function normalizeBuildingRow(row: Partial<MasterBuildingRecord> & { id: string }): MasterBuildingRecord {
  const buildingName = (row.building_name || '').trim();
  const rawShort = (row.kode_singkat || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '');
  const kodeSingkat = rawShort || deriveBuildingShortCode(buildingName);
  return {
    id: row.id,
    building_code: (row.building_code || '').trim(),
    kode_singkat: kodeSingkat,
    building_name: buildingName,
    facility_group:
      row.facility_group === 'LBI 2' || row.facility_group === 'Non-Gedung'
        ? row.facility_group
        : 'LBI 1',
    description: row.description || '',
    sort_order: typeof row.sort_order === 'number' ? row.sort_order : 0,
    is_active: row.is_active !== false,
  };
}

function sortBuildingsList(list: MasterBuildingRecord[]): MasterBuildingRecord[] {
  return [...list].sort((a, b) => {
    const sortDiff = (a.sort_order ?? 0) - (b.sort_order ?? 0);
    if (sortDiff !== 0) return sortDiff;
    return (a.building_code || '').localeCompare(b.building_code || '', undefined, {
      numeric: true,
      sensitivity: 'base',
    });
  });
}

function hydrateRoomWithBuilding(
  room: MasterRoomRecord,
  buildings: readonly MasterBuildingRecord[]
): MasterRoomRecord {
  const parentId = room.parent_building_id || room.master_buildings?.id || room.master_areas?.building_id || null;
  const matchedBldg = parentId ? buildings.find((b) => b.id === parentId) || null : null;
  return {
    ...room,
    location_type: room.location_type === 'Area' ? 'Area' : 'Ruangan',
    parent_building_id: parentId,
    building_code:
      matchedBldg?.kode_singkat ||
      room.building_code ||
      (matchedBldg ? deriveBuildingShortCode(matchedBldg.building_name) : null),
    master_buildings: matchedBldg
      ? {
          id: matchedBldg.id,
          building_code: matchedBldg.building_code,
          kode_singkat: matchedBldg.kode_singkat,
          building_name: matchedBldg.building_name,
        }
      : room.master_buildings || null,
  };
}

export async function fetchMasterBuildingsDirect(): Promise<MasterBuildingRecord[]> {
  let { data, error } = await supabase
    .from('master_buildings')
    .select(
      'id, building_code, kode_singkat, building_name, facility_group, description, sort_order, is_active'
    )
    .order('sort_order', { ascending: true })
    .order('building_code', { ascending: true });

  if (error && error.code === '42703') {
    const fb = await supabase
      .from('master_buildings')
      .select('id, building_code, building_name, facility_group, description, sort_order, is_active')
      .order('sort_order', { ascending: true })
      .order('building_code', { ascending: true });
    data = fb.data as typeof data;
    error = fb.error;
  }

  if (error) throw error;
  const normalized = ((data || []) as Array<Partial<MasterBuildingRecord> & { id: string }>).map(
    normalizeBuildingRow
  );
  return sortBuildingsList(normalized);
}

export async function fetchMasterRoomsDirect(
  areaId?: string | null
): Promise<MasterRoomRecord[]> {
  let q = supabase
    .from('master_rooms')
    .select(
      `id, room_code, room_name, location_type, parent_building_id, building_code, area_id, is_active,
       master_buildings ( id, building_code, kode_singkat, building_name ),
       master_areas ( area_code, gedung, area_name, building_id )`
    )
    .order('room_code', { ascending: true });
  if (areaId) q = q.eq('area_id', areaId);

  let { data, error } = await q;
  if (error && (error.code === '42703' || error.code === 'PGRST200')) {
    let fbQ = supabase
      .from('master_rooms')
      .select(
        `id, room_code, room_name, location_type, parent_building_id, building_code, area_id, is_active,
         master_buildings ( id, building_code, building_name ),
         master_areas ( area_code, gedung, area_name, building_id )`
      )
      .order('room_code', { ascending: true });
    if (areaId) fbQ = fbQ.eq('area_id', areaId);
    const fb = await fbQ;
    data = fb.data as typeof data;
    error = fb.error;
  }
  if (error) throw error;

  const normalized = (data || []).map((r) => {
    const mb = pickSingle(
      (
        r as {
          master_buildings?:
            | MasterRoomRecord['master_buildings']
            | MasterRoomRecord['master_buildings'][];
        }
      ).master_buildings
    );
    const ma = pickSingle(
      r.master_areas as
        | { area_code: string; gedung: string; area_name: string; building_id?: string | null }
        | { area_code: string; gedung: string; area_name: string; building_id?: string | null }[]
        | null
    );
    return {
      ...r,
      location_type:
        (r as { location_type?: RoomLocationType }).location_type === 'Area'
          ? 'Area'
          : 'Ruangan',
      master_buildings: mb
        ? {
            ...mb,
            kode_singkat:
              (mb.kode_singkat || '').trim().toUpperCase() ||
              deriveBuildingShortCode(mb.building_name),
          }
        : null,
      master_areas: ma,
    };
  }) as MasterRoomRecord[];

  return normalized.sort(compareRoomCodesNatural);
}

let latestLocationSyncSeq = 0;

interface MasterLocationState {
  buildings: MasterBuildingRecord[];
  rooms: MasterRoomRecord[];
  assets: MasterAssetFull[];
  buildingsLoaded: boolean;
  roomsLoaded: boolean;
  assetsLoaded: boolean;
  lastSyncedAt: number;
  setBuildings: (rows: MasterBuildingRecord[]) => void;
  setRooms: (rows: MasterRoomRecord[]) => void;
  setAssets: (rows: MasterAssetFull[]) => void;
  upsertBuilding: (row: Partial<MasterBuildingRecord> & { id: string }) => void;
  removeBuilding: (id: string) => void;
  upsertRoom: (row: MasterRoomRecord) => void;
  removeRoom: (id: string) => void;
  syncFromServer: (queryClient?: QueryClient) => Promise<void>;
  clear: () => void;
}

/**
 * Shared Master Location & Asset Store (Single Source of Truth lintas tab Keep-Alive).
 * Setiap perubahan di tab "3. Gedung", "4. Ruangan / Area", atau "5. Alat / Mesin"
 * (maupun event Supabase Realtime) langsung memperbarui store ini secara instan tanpa fetch berulang.
 */
export const useMasterLocationStore = create<MasterLocationState>((set, get) => ({
  buildings: [],
  rooms: [],
  assets: [],
  buildingsLoaded: false,
  roomsLoaded: false,
  assetsLoaded: false,
  lastSyncedAt: 0,

  setBuildings: (rows) => {
    const normalized = sortBuildingsList(rows.map(normalizeBuildingRow));
    set((state) => ({
      buildings: normalized,
      rooms: state.roomsLoaded
        ? state.rooms.map((r) => hydrateRoomWithBuilding(r, normalized))
        : state.rooms,
      buildingsLoaded: true,
      lastSyncedAt: Date.now(),
    }));
  },

  setRooms: (rows) => {
    const currentBuildings = get().buildings;
    const hydrated = rows
      .map((r) => hydrateRoomWithBuilding(r, currentBuildings))
      .sort(compareRoomCodesNatural);
    set({
      rooms: hydrated,
      roomsLoaded: true,
      lastSyncedAt: Date.now(),
    });
  },

  setAssets: (rows) => {
    set({
      assets: rows,
      assetsLoaded: true,
      lastSyncedAt: Date.now(),
    });
  },

  upsertBuilding: (rawRow) => {
    latestLocationSyncSeq += 1;
    const normalized = normalizeBuildingRow(rawRow);
    set((state) => {
      const exists = state.buildings.some((b) => b.id === normalized.id);
      const nextBuildings = sortBuildingsList(
        exists
          ? state.buildings.map((b) => (b.id === normalized.id ? normalized : b))
          : [...state.buildings, normalized]
      );
      const nextRooms = state.rooms.map((r) =>
        r.parent_building_id === normalized.id ? hydrateRoomWithBuilding(r, nextBuildings) : r
      );
      return {
        buildings: nextBuildings,
        rooms: nextRooms,
        buildingsLoaded: true,
        lastSyncedAt: Date.now(),
      };
    });
  },

  removeBuilding: (id) => {
    latestLocationSyncSeq += 1;
    set((state) => ({
      buildings: state.buildings.filter((b) => b.id !== id),
      lastSyncedAt: Date.now(),
    }));
  },

  upsertRoom: (rawRoom) => {
    latestLocationSyncSeq += 1;
    set((state) => {
      const hydrated = hydrateRoomWithBuilding(rawRoom, state.buildings);
      const exists = state.rooms.some((r) => r.id === hydrated.id);
      const nextRooms = (
        exists
          ? state.rooms.map((r) => (r.id === hydrated.id ? hydrated : r))
          : [...state.rooms, hydrated]
      ).sort(compareRoomCodesNatural);
      return {
        rooms: nextRooms,
        roomsLoaded: true,
        lastSyncedAt: Date.now(),
      };
    });
  },

  removeRoom: (id) => {
    latestLocationSyncSeq += 1;
    set((state) => ({
      rooms: state.rooms.filter((r) => r.id !== id),
      lastSyncedAt: Date.now(),
    }));
  },

  syncFromServer: async (queryClient) => {
    const reqSeq = ++latestLocationSyncSeq;
    try {
      const [freshBuildings, freshRooms] = await Promise.all([
        fetchMasterBuildingsDirect(),
        fetchMasterRoomsDirect(),
      ]);
      // Tolak respons out-of-order jika sudah ada mutasi/sync lebih baru
      if (reqSeq !== latestLocationSyncSeq) return;
      const hydratedRooms = freshRooms
        .map((r) => hydrateRoomWithBuilding(r, freshBuildings))
        .sort(compareRoomCodesNatural);

      set({
        buildings: freshBuildings,
        rooms: hydratedRooms,
        buildingsLoaded: true,
        roomsLoaded: true,
        lastSyncedAt: Date.now(),
      });

      if (queryClient) {
        queryClient.setQueryData(['master_buildings'], freshBuildings);
        queryClient.setQueryData(['master_rooms', 'all'], hydratedRooms);
      }
    } catch {
      // Biarkan TanStack Query retry / handle error pada query aktif
    }
  },

  clear: () => {
    latestLocationSyncSeq += 1;
    set({
      buildings: [],
      rooms: [],
      assets: [],
      buildingsLoaded: false,
      roomsLoaded: false,
      assetsLoaded: false,
      lastSyncedAt: 0,
    });
  },
}));
