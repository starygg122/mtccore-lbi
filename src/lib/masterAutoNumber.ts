export interface AutoNumberSparepartInput {
  id_item?: string | null;
  part_code: string;
}

export interface AutoNumberToolInput {
  id_item?: string | null;
  kode_alat: string;
}

export interface AutoNumberCategoryInput {
  kategori: string;
  kode_prefix: string;
  category_code?: string | null;
}

export interface AutoNumberBuildingInput {
  id: string;
  building_code: string;
  building_name: string;
}

export interface AutoNumberAreaInput {
  id: string;
  area_code: string;
  system_code?: string | null;
}

export interface AutoNumberRoomInput {
  id: string;
  room_code: string;
  parent_building_id?: string | null;
  area_id?: string | null;
  master_areas?: { gedung: string; building_id?: string | null } | null;
  master_buildings?: { id: string; building_name: string } | null;
}

export interface AutoNumberAssetInput {
  id: string;
  system_code?: string | null;
  equipment_prefix?: string | null;
  asset_code: string;
  asset_name?: string;
}

export interface SavedEquipmentPrefixOption {
  prefix: string;
  count: number;
  nextCode: string;
  sampleName: string;
}

export interface SparepartCompatibilityTarget {
  compatible_asset_ids?: string[] | null;
  compatible_building_ids?: string[] | null;
  compatible_room_ids?: string[] | null;
  area_mesin?: string | null;
}

export interface SparepartCompatibilityContext {
  assetId?: string | null;
  assetCode?: string | null;
  assetName?: string | null;
  buildingId?: string | null;
  buildingName?: string | null;
  roomId?: string | null;
  roomCode?: string | null;
  roomName?: string | null;
}

export function escapeRegex(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Menghitung nomor urut positif terkecil (>= 1) yang belum terpakai (Gap-Filling / Tail-Recalculate):
 * - Data 1..5, No. 5 dihapus -> mengembalikan 5 (bukan 6).
 * - Data 1..5, No. 3 dihapus -> mengembalikan 3 (No. 4 & 5 tetap utuh).
 * - Data 1..5 utuh -> mengembalikan 6 (MAX + 1).
 */
export function findSmallestMissingSeq(numbers: Array<number | null | undefined>): number {
  const used = new Set<number>();
  for (const n of numbers) {
    if (typeof n === 'number' && Number.isInteger(n) && n >= 1) {
      used.add(n);
    }
  }
  let seq = 1;
  while (used.has(seq)) {
    seq += 1;
  }
  return seq;
}

export function formatAutoCode(prefix: string, seq: number, padDigits: number): string {
  const cleanPrefix = prefix.trim().toUpperCase();
  const safeSeq = Math.max(1, Math.trunc(seq || 1));
  const numStr = String(safeSeq);
  const width = Math.max(padDigits, numStr.length);
  return `${cleanPrefix}-${numStr.padStart(width, '0')}`;
}

/**
 * Auto-formatting untuk input manual (`Kode SKU`, `ID Equipment` / Prefix):
 * trim spasi berlebih dan konversi ke huruf kapital (`UPPERCASE`).
 */
export function normalizeUppercaseCode(raw: string | null | undefined): string {
  return (raw || '').trim().replace(/\s+/g, ' ').toUpperCase();
}

export function normalizePrefixToken(raw: string | null | undefined): string {
  return (raw || '')
    .trim()
    .toUpperCase()
    .replace(/[-\s]+$/g, '')
    .replace(/[^A-Z0-9_-]/g, '');
}

export function extractSeqForPrefix(
  values: Array<string | null | undefined>,
  prefix: string
): number[] {
  const clean = prefix.trim().toUpperCase();
  if (!clean) return [];
  const re = new RegExp(`^${escapeRegex(clean)}-(\\d+)$`, 'i');
  const out: number[] = [];
  for (const v of values) {
    if (!v) continue;
    const m = v.trim().match(re);
    if (m && m[1]) {
      const parsed = Number.parseInt(m[1], 10);
      if (Number.isFinite(parsed) && parsed >= 1) out.push(parsed);
    }
  }
  return out;
}

/**
 * 1A. Generator Real-Time Master Sparepart (`ITM-000001` & `[PREFIX]-001`)
 * Terpisah penuh dari Master Tools/Alat.
 */
export function calcNextSparepartCodes(
  spareparts: AutoNumberSparepartInput[],
  categories: AutoNumberCategoryInput[],
  categoryNameOrPrefix: string
): { idItem: string; partCode: string; prefix: string; seq: number } {
  const itemNums = extractSeqForPrefix(
    spareparts.map((s) => s.id_item),
    'ITM'
  );
  // Jika masih ada baris lama yang belum ber-id_item, pastikan minimal tidak menabrak
  const idSeq = findSmallestMissingSeq(
    itemNums.length > 0 ? itemNums : spareparts.map((_, idx) => idx + 1)
  );

  const q = (categoryNameOrPrefix || '').trim().toLowerCase();
  const matchedCat =
    categories.find((c) => c.kategori.trim().toLowerCase() === q) ||
    categories.find((c) => c.kode_prefix.trim().toLowerCase() === q);

  const rawLetters = (categoryNameOrPrefix || '').replace(/[^A-Za-z]/g, '').toUpperCase();
  const prefix = (matchedCat?.kode_prefix || rawLetters.slice(0, 3) || 'SP').trim().toUpperCase();

  const catNums = extractSeqForPrefix(
    spareparts.map((s) => s.part_code),
    prefix
  );
  const catSeq = findSmallestMissingSeq(catNums);

  return {
    idItem: formatAutoCode('ITM', idSeq, 6),
    partCode: formatAutoCode(prefix, catSeq, 3),
    prefix,
    seq: catSeq,
  };
}

/**
 * 1B. Generator Real-Time Master Tools / Alat (`TLS-000001` & `[PREFIX]-001`)
 * Independen dan terpisah penuh dari tabel Master Sparepart.
 */
export function calcNextToolCodes(
  tools: AutoNumberToolInput[],
  categories: AutoNumberCategoryInput[],
  categoryOrPrefix: string
): { idItem: string; kodeAlat: string; prefix: string; seq: number } {
  const explicitTlsNums = extractSeqForPrefix(
    tools.map((t) => t.id_item),
    'TLS'
  );
  const idSeq =
    explicitTlsNums.length > 0
      ? findSmallestMissingSeq(explicitTlsNums)
      : tools.length + 1;

  const q = (categoryOrPrefix || '').trim().toLowerCase();
  const matchedCat =
    categories.find((c) => c.kategori.trim().toLowerCase() === q) ||
    categories.find((c) => c.kode_prefix.trim().toLowerCase() === q);

  const prefix = (matchedCat?.kode_prefix || 'ALT').trim().toUpperCase();
  const toolNums = extractSeqForPrefix(
    tools.map((t) => t.kode_alat),
    prefix
  );
  const seq = findSmallestMissingSeq(toolNums);

  return {
    idItem: formatAutoCode('TLS', idSeq, 6),
    kodeAlat: formatAutoCode(prefix, seq, 3),
    prefix,
    seq,
  };
}

/**
 * 2. Master Gedung (`GDG-01`), Master Area (`ARE-01`), & Master Ruangan (`RM-001` Scoped per Gedung)
 */
export function calcNextBuildingCode(buildings: Array<{ building_code: string }>): string {
  const seq = findSmallestMissingSeq(
    extractSeqForPrefix(
      buildings.map((b) => b.building_code),
      'GDG'
    )
  );
  return formatAutoCode('GDG', seq, 2);
}

export function calcNextAreaCode(areas: AutoNumberAreaInput[]): string {
  const combined = [
    ...extractSeqForPrefix(
      areas.map((a) => a.system_code),
      'ARE'
    ),
    ...extractSeqForPrefix(
      areas.map((a) => a.area_code),
      'ARE'
    ),
  ];
  const seq =
    combined.length > 0 ? findSmallestMissingSeq(combined) : areas.length + 1;
  return formatAutoCode('ARE', seq, 2);
}

export function calcNextRoomCode(
  rooms: AutoNumberRoomInput[],
  parentBuildingId: string,
  fallbackBuildingName?: string
): string {
  if (!parentBuildingId && !fallbackBuildingName) return '';
  const scopedRooms = rooms.filter((r) => {
    if (parentBuildingId && r.parent_building_id) {
      return r.parent_building_id === parentBuildingId;
    }
    if (parentBuildingId && r.master_areas?.building_id) {
      return r.master_areas.building_id === parentBuildingId;
    }
    if (fallbackBuildingName) {
      const bName =
        r.master_buildings?.building_name || r.master_areas?.gedung || '';
      return bName.trim().toLowerCase() === fallbackBuildingName.trim().toLowerCase();
    }
    return false;
  });

  const seq = findSmallestMissingSeq(
    extractSeqForPrefix(
      scopedRooms.map((r) => r.room_code),
      'RM'
    )
  );
  return formatAutoCode('RM', seq, 3);
}

/**
 * 3. Master Teknisi (`TEK-001`), Master Kategori (`CAT-01`), Kategori Pekerjaan (`KPK-01`),
 *    Master Satuan (`UOM-01`), & Master Vendor (`VND-0001`)
 */
export function calcNextTechnicianCode(
  technicians: Array<{ tech_code?: string | null; legacy_tek_id?: string | null }>
): string {
  const explicit = extractSeqForPrefix(
    technicians.map((t) => t.tech_code),
    'TEK'
  );
  const seq =
    explicit.length > 0 ? findSmallestMissingSeq(explicit) : technicians.length + 1;
  return formatAutoCode('TEK', seq, 3);
}

export function calcNextSparepartCategoryCode(
  categories: AutoNumberCategoryInput[]
): string {
  const explicit = extractSeqForPrefix(
    categories.map((c) => c.category_code),
    'CAT'
  );
  const seq =
    explicit.length > 0 ? findSmallestMissingSeq(explicit) : categories.length + 1;
  return formatAutoCode('CAT', seq, 2);
}

export function calcNextAssetCategoryCode(
  categories: Array<{ category_code?: string | null }>
): string {
  const explicit = extractSeqForPrefix(
    categories.map((c) => c.category_code),
    'KPK'
  );
  const seq =
    explicit.length > 0 ? findSmallestMissingSeq(explicit) : categories.length + 1;
  return formatAutoCode('KPK', seq, 2);
}

export function calcNextUomCode(uoms: Array<{ uom_code?: string | null }>): string {
  const explicit = extractSeqForPrefix(
    uoms.map((u) => u.uom_code),
    'UOM'
  );
  const seq = explicit.length > 0 ? findSmallestMissingSeq(explicit) : uoms.length + 1;
  return formatAutoCode('UOM', seq, 2);
}

export function calcNextVendorCode(vendors: Array<{ vendor_code: string }>): string {
  const seq = findSmallestMissingSeq(
    extractSeqForPrefix(
      vendors.map((v) => v.vendor_code),
      'VND'
    )
  );
  return formatAutoCode('VND', seq, 4);
}

/**
 * 4. Master Equipment / Mesin (`AST-0001` + Prefix Manual/Tersimpan -> `ABF-01`, `ABF-02`, `CH-01`, `BLR-01`)
 */
export function parsePrefixFromAssetCode(assetCode: string | null | undefined): string {
  const clean = (assetCode || '').trim().toUpperCase();
  if (!clean) return '';
  const match = clean.match(/^(.+)-\d+$/);
  return match ? match[1] : clean;
}

export function calcNextAssetCodes(
  assets: AutoNumberAssetInput[],
  rawPrefix: string,
  excludeAssetId?: string
): { systemCode: string; assetCode: string; prefix: string; seq: number; pad: number } {
  const activePool = excludeAssetId
    ? assets.filter((a) => a.id !== excludeAssetId)
    : assets;

  const sysNums = extractSeqForPrefix(
    assets.map((a) => a.system_code),
    'AST'
  );
  const sysSeq = sysNums.length > 0 ? findSmallestMissingSeq(sysNums) : assets.length + 1;
  const systemCode = formatAutoCode('AST', sysSeq, 4);

  // Jika user tidak sengaja mengetik "ABF-01" di kolom prefix, ambil bagian huruf prefix "ABF"-nya saja
  const stripped = (rawPrefix || '').trim().toUpperCase().replace(/-\d+$/, '');
  const prefix = normalizePrefixToken(stripped);

  if (!prefix) {
    return { systemCode, assetCode: '', prefix: '', seq: 1, pad: 2 };
  }

  const re = new RegExp(`^${escapeRegex(prefix)}-(\\d+)$`, 'i');
  let detectedPad = 2;
  const usedNums: number[] = [];

  for (const a of activePool) {
    const m = (a.asset_code || '').trim().match(re);
    if (m && m[1]) {
      detectedPad = Math.max(detectedPad, Math.min(4, m[1].length));
      const n = Number.parseInt(m[1], 10);
      if (Number.isFinite(n) && n >= 1) usedNums.push(n);
    }
  }

  const seq = findSmallestMissingSeq(usedNums);
  const assetCode = formatAutoCode(prefix, seq, detectedPad);

  return { systemCode, assetCode, prefix, seq, pad: detectedPad };
}

export function extractSavedEquipmentPrefixes(
  assets: AutoNumberAssetInput[]
): SavedEquipmentPrefixOption[] {
  const map = new Map<string, { count: number; sampleName: string }>();

  for (const a of assets) {
    const p = normalizePrefixToken(a.equipment_prefix || parsePrefixFromAssetCode(a.asset_code));
    if (!p) continue;
    const prev = map.get(p);
    if (prev) {
      prev.count += 1;
    } else {
      map.set(p, { count: 1, sampleName: a.asset_name || a.asset_code });
    }
  }

  const out: SavedEquipmentPrefixOption[] = [];
  for (const [prefix, info] of map.entries()) {
    const next = calcNextAssetCodes(assets, prefix);
    out.push({
      prefix,
      count: info.count,
      nextCode: next.assetCode,
      sampleName: info.sampleName,
    });
  }

  return out.sort((a, b) => a.prefix.localeCompare(b.prefix));
}

/**
 * 5. Cek kecocokan Sparepart dengan Mesin / Gedung / Ruangan pada WO & Activity Log
 */
export function isSparepartCompatibleWithContext(
  sp: SparepartCompatibilityTarget,
  ctx: SparepartCompatibilityContext
): boolean {
  const assetIds = sp.compatible_asset_ids || [];
  const buildingIds = sp.compatible_building_ids || [];
  const roomIds = sp.compatible_room_ids || [];
  const rawAreaText = (sp.area_mesin || '').trim().toLowerCase();

  if (ctx.assetId && assetIds.includes(ctx.assetId)) return true;
  if (ctx.roomId && roomIds.includes(ctx.roomId)) return true;
  if (ctx.buildingId && buildingIds.includes(ctx.buildingId)) return true;

  if (!rawAreaText) return false;
  if (rawAreaText.includes('semua mesin') || rawAreaText.includes('all machine') || rawAreaText === 'umum') {
    return true;
  }

  if (ctx.assetCode && rawAreaText.includes(ctx.assetCode.trim().toLowerCase())) {
    return true;
  }
  if (ctx.roomCode && ctx.roomName) {
    const needle = `${ctx.roomCode} - ${ctx.roomName}`.toLowerCase();
    if (rawAreaText.includes(needle) || rawAreaText.includes(ctx.roomName.trim().toLowerCase())) {
      return true;
    }
  }
  if (ctx.buildingName && rawAreaText.includes(ctx.buildingName.trim().toLowerCase())) {
    return true;
  }

  return false;
}
