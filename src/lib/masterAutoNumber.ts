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
  kode_singkat?: string | null;
  building_name: string;
  is_active?: boolean;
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

export type EquipmentNumberingMode = 'manual' | 'auto';

export interface AutoNumberAssetInput {
  id: string;
  system_code?: string | null;
  equipment_prefix?: string | null;
  asset_code: string;
  asset_name?: string;
  numbering_mode?: EquipmentNumberingMode | null;
  procurement_period?: string | null;
  machine_abbr?: string | null;
  building_id?: string | null;
  room_id?: string | null;
  room_code?: string | null;
  building_code?: string | null;
  gedung_area?: string | null;
  divisi?: string | null;
}

export interface MachineInitialRule {
  id?: string;
  keyword_nama_mesin: string;
  inisial: string;
  keterangan?: string;
  is_active?: boolean;
}

export interface EquipmentBuildingOption {
  id: string;
  buildingCode: string;
  code: string;
  label: string;
  buildingName: string;
  gedungArea: string;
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

/**
 * Normalisasi kode ruangan ke format standar tanpa strip (`RM01`, `RM02`, ..., `RM10`).
 * Contoh: `RM-001` -> `RM01`, `RM-12` -> `RM12`, `""` -> `RM00`.
 */
export function normalizeRoomCodeNoDash(raw: string | null | undefined): string {
  const clean = (raw || '').trim().toUpperCase();
  if (!clean) return 'RM00';
  const m = clean.match(/^RM-?(\d+)$/);
  if (m && m[1]) {
    const trimmed = m[1].replace(/^0+/, '');
    if (!trimmed) return 'RM00';
    return `RM${trimmed.padStart(Math.max(2, trimmed.length), '0')}`;
  }
  const stripped = clean.replace(/[^A-Z0-9]+/g, '');
  return stripped ? stripped.slice(0, 10) : 'RM00';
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

  const usedNums: number[] = [];
  for (const r of scopedRooms) {
    const m = (r.room_code || '').trim().toUpperCase().match(/^RM-?(\d+)$/);
    if (m && m[1]) {
      const n = Number.parseInt(m[1], 10);
      if (Number.isFinite(n) && n >= 1) usedNums.push(n);
    }
  }

  const seq = findSmallestMissingSeq(usedNums);
  return `RM${String(seq).padStart(Math.max(2, String(seq).length), '0')}`;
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
 * 4B. Standar Baru ID Equipment / Mesin (7 Segmen):
 *     `EQP/XXX/YYYYMM/RMXX/SingkatanMesin-XX/ME/GEDUNG`
 *     - `AAA` (3 huruf inisial): cocokkan kata kunci di Master Inisial (prioritas keyword terpanjang);
 *       fallback 3 huruf kapital dari Nama Mesin bila belum ada di Master Inisial.
 *     - `-XX` (2 digit unit):
 *       1. Jika Nama Mesin mengandung angka (`Kompresor 2`, `AC Indoor 01`) -> `CMP-02`, `ACU-01`.
 *       2. Smart Auto-Suggest Nomor Kembar: jika di Gedung + Ruangan (`RMXX`) yang sama sudah ada
 *          unit dengan inisial `AAA` (mis. `ACU-01` & `ACU-02`), otomatis sarankan nomor berikutnya (`ACU-03`).
 *       3. Jika mesin hanya 1 unit & tidak mengandung angka (`Boiler`) -> hilangkan `-XX` -> `BOI`.
 */
export function extractMachineUnitNumber(machineName: string | null | undefined): string | null {
  const cleaned = (machineName || '')
    .replace(/[^A-Za-z0-9]+/g, ' ')
    .replace(/([A-Za-z])([0-9])/g, '$1 $2')
    .replace(/([0-9])([A-Za-z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return null;

  let lastNum: string | null = null;
  for (const tok of cleaned.split(' ')) {
    if (/^\d+$/.test(tok)) {
      lastNum = tok.replace(/^0+/, '') || '0';
    }
  }
  if (lastNum === null) return null;
  return lastNum.padStart(Math.max(2, lastNum.length), '0');
}

export function lookupMachineInitial(
  machineName: string | null | undefined,
  initials: MachineInitialRule[] = []
): { inisial: string; matchedKeyword: string | null; isFromMaster: boolean } {
  const raw = (machineName || '').trim();
  if (!raw) {
    return { inisial: '', matchedKeyword: null, isFromMaster: false };
  }

  const lower = raw.toLowerCase();
  const activeSorted = [...initials]
    .filter((item) => item.is_active !== false && item.keyword_nama_mesin?.trim() && /^[A-Z]{3}$/i.test(item.inisial?.trim() || ''))
    .sort((a, b) => b.keyword_nama_mesin.trim().length - a.keyword_nama_mesin.trim().length);

  for (const rule of activeSorted) {
    const kw = rule.keyword_nama_mesin.trim();
    if (lower.includes(kw.toLowerCase())) {
      return {
        inisial: rule.inisial.trim().toUpperCase(),
        matchedKeyword: kw,
        isFromMaster: true,
      };
    }
  }

  // Fallback deterministik 3 huruf kapital jika kata kunci belum terdaftar di Master Inisial
  const words = raw
    .replace(/[^A-Za-z]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.toUpperCase());

  if (words.length === 0) {
    return { inisial: 'EQP', matchedKeyword: null, isFromMaster: false };
  }

  let fallback = '';
  if (words.length === 1) {
    fallback = words[0].slice(0, 3);
  } else if (words.length === 2) {
    fallback = words[0].slice(0, 2) + words[1].slice(0, 1);
  } else {
    fallback = words[0][0] + words[1][0] + words[2][0];
  }

  return {
    inisial: fallback.slice(0, 3).padEnd(3, 'X'),
    matchedKeyword: null,
    isFromMaster: false,
  };
}

export function extractInitialPrefixFromAbbr(abbr: string | null | undefined): string {
  const clean = (abbr || '').trim().toUpperCase();
  const m = clean.match(/^([A-Z]{2,5})(?:-\d+)?$/);
  return m ? m[1] : clean.replace(/[^A-Z]/g, '').slice(0, 3);
}

export function resolveMachineAbbrV2(
  machineName: string | null | undefined,
  initials: MachineInitialRule[] = [],
  context?: {
    assets?: AutoNumberAssetInput[];
    buildingId?: string | null;
    roomId?: string | null;
    buildingCode?: string | null;
    roomCode?: string | null;
    excludeAssetId?: string;
    overrideInitial?: string;
  }
): {
  abbr: string;
  inisial: string;
  matchedKeyword: string | null;
  isFromMaster: boolean;
  unitNumber: string | null;
  isSmartDuplicateSuggested: boolean;
  existingSameRoomCount: number;
} {
  const lookup = lookupMachineInitial(machineName, initials);
  const effectiveInitial =
    context?.overrideInitial && /^[A-Z]{3}$/i.test(context.overrideInitial.trim())
      ? context.overrideInitial.trim().toUpperCase()
      : lookup.inisial;

  if (!effectiveInitial) {
    return {
      abbr: '',
      inisial: '',
      matchedKeyword: null,
      isFromMaster: false,
      unitNumber: null,
      isSmartDuplicateSuggested: false,
      existingSameRoomCount: 0,
    };
  }

  const explicitNum = extractMachineUnitNumber(machineName);
  const normBldgId = (context?.buildingId || '').trim();
  const normRoomId = (context?.roomId || '').trim();
  const normBldg = (context?.buildingCode || '').trim().toUpperCase().replace(/[^A-Z0-9]+/g, '');
  const normRoom = normalizeRoomCodeNoDash(context?.roomCode);

  const hasScope = Boolean(
    normRoomId || (normBldgId && normRoom !== 'RM00') || (normBldg && normRoom !== 'RM00')
  );

  const sameRoomMatches =
    context?.assets && hasScope
      ? context.assets.filter((a) => {
          if (context.excludeAssetId && a.id === context.excludeAssetId) return false;
          if (normRoomId) {
            if (a.room_id !== normRoomId) return false;
          } else if (normBldgId) {
            const aRoom = normalizeRoomCodeNoDash(a.room_code);
            if (a.building_id !== normBldgId || aRoom !== normRoom) return false;
          } else {
            const aBldg = (a.building_code || deriveBuildingShortCode(a.gedung_area, a.divisi))
              .trim()
              .toUpperCase()
              .replace(/[^A-Z0-9]+/g, '');
            const aRoom = normalizeRoomCodeNoDash(a.room_code);
            if (aBldg !== normBldg || aRoom !== normRoom) return false;
          }
          const aAbbr = (a.machine_abbr || '').trim().toUpperCase();
          return (
            aAbbr === effectiveInitial ||
            new RegExp(`^${escapeRegex(effectiveInitial)}-\\d+$`).test(aAbbr)
          );
        })
      : [];

  if (explicitNum !== null) {
    return {
      abbr: `${effectiveInitial}-${explicitNum}`,
      inisial: effectiveInitial,
      matchedKeyword: lookup.matchedKeyword,
      isFromMaster: lookup.isFromMaster,
      unitNumber: explicitNum,
      isSmartDuplicateSuggested: false,
      existingSameRoomCount: sameRoomMatches.length,
    };
  }

  // Smart Auto-Suggest Nomor Kembar di Gedung + Ruangan + Inisial yang sama
  if (sameRoomMatches.length > 0) {
    const usedUnits: number[] = [];
    const unitRe = new RegExp(`^${escapeRegex(effectiveInitial)}-(\\d+)$`);
    for (const m of sameRoomMatches) {
      const aAbbr = (m.machine_abbr || '').trim().toUpperCase();
      if (aAbbr === effectiveInitial) {
        usedUnits.push(1);
      } else {
        const match = aAbbr.match(unitRe);
        if (match?.[1]) {
          const parsed = Number.parseInt(match[1], 10);
          if (Number.isFinite(parsed) && parsed >= 1) usedUnits.push(parsed);
        }
      }
    }
    const nextUnit = findSmallestMissingSeq(usedUnits);
    const unitStr = String(nextUnit).padStart(Math.max(2, String(nextUnit).length), '0');
    return {
      abbr: `${effectiveInitial}-${unitStr}`,
      inisial: effectiveInitial,
      matchedKeyword: lookup.matchedKeyword,
      isFromMaster: lookup.isFromMaster,
      unitNumber: unitStr,
      isSmartDuplicateSuggested: true,
      existingSameRoomCount: sameRoomMatches.length,
    };
  }

  // Unit tunggal tanpa angka -> tanpa suffix -XX
  return {
    abbr: effectiveInitial,
    inisial: effectiveInitial,
    matchedKeyword: lookup.matchedKeyword,
    isFromMaster: lookup.isFromMaster,
    unitNumber: null,
    isSmartDuplicateSuggested: false,
    existingSameRoomCount: 0,
  };
}

/** Alias kompatibilitas untuk pemanggil sederhana tanpa context Master Inisial */
export function generateMachineAbbr(
  machineName: string | null | undefined,
  initials: MachineInitialRule[] = []
): string {
  return resolveMachineAbbrV2(machineName, initials).abbr;
}

export function normalizeMachineAbbr(raw: string | null | undefined): string {
  return (raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]+/g, '')
    .replace(/^-+|-+$/g, '');
}

export function deriveBuildingShortCode(
  gedungName: string | null | undefined,
  divisi?: string | null
): string {
  const raw = (gedungName || '').trim();
  const upper = raw.toUpperCase();
  if (!raw) {
    return (divisi || '').trim().toUpperCase() === 'UTILITY' ? 'UTL' : 'LBI1';
  }
  if (/^[A-Z0-9]{2,10}$/.test(upper) && !upper.startsWith('GDG')) {
    return upper;
  }
  if (upper.includes('SEAWEED')) return 'LBI2S';
  if (upper.includes('MANDU') || upper.startsWith('LBI 2') || upper.startsWith('LBI2')) {
    return 'LBI2';
  }
  if (upper.includes('NON-GEDUNG') || upper.includes('OUTDOOR') || upper.includes('LUAR')) {
    return 'OUT';
  }
  if (upper.includes('UTIL')) return 'UTL';
  if (upper.startsWith('LBI 1') || upper.startsWith('LBI1')) return 'LBI1';

  const alnum = raw.replace(/[^A-Za-z0-9]+/g, '').toUpperCase();
  return alnum ? alnum.slice(0, 8) : 'LBI1';
}

/**
 * Ambil kode singkat (segmen `/GEDUNG` pada ID Equipment) langsung dari field
 * `kode_singkat` milik Master Gedung di database; fallback deterministik hanya bila
 * baris lama belum memiliki `kode_singkat`.
 */
export function getBuildingShortCode(
  building: Pick<AutoNumberBuildingInput, 'kode_singkat' | 'building_name'> | null | undefined,
  divisi?: string | null
): string {
  if (!building) return deriveBuildingShortCode('', divisi);
  const raw = (building.kode_singkat || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '');
  if (raw) return raw.slice(0, 10);
  return deriveBuildingShortCode(building.building_name, divisi);
}

/**
 * Label tampilan dropdown Gedung standar berbasis database (Single Source of Truth):
 * `"[Kode Singkat] — [Nama Gedung] ([GDG-XX])"` agar tetap jelas dan unik meskipun
 * dua gedung berbagi `kode_singkat` yang mirip/sama (mis. LBI 2 - Mandu vs LBI 2 - Basement).
 */
export function formatBuildingDropdownLabel(
  building: Pick<AutoNumberBuildingInput, 'building_code' | 'kode_singkat' | 'building_name'>
): string {
  const shortCode = getBuildingShortCode(building);
  const gdg = (building.building_code || '').trim();
  if (gdg) {
    return `${shortCode} — ${building.building_name} (${gdg})`;
  }
  return `${shortCode} — ${building.building_name}`;
}

export function buildEquipmentBuildingOptions(
  buildings: AutoNumberBuildingInput[]
): EquipmentBuildingOption[] {
  // 100% dinamis dari Master Gedung aktif di database (tanpa daftar hardcoded)
  return buildings
    .filter((b) => b.is_active !== false && Boolean(b.id))
    .map((b) => {
      const code = getBuildingShortCode(b);
      return {
        id: b.id,
        buildingCode: b.building_code,
        code,
        buildingName: b.building_name,
        label: formatBuildingDropdownLabel(b),
        gedungArea: b.building_name,
      };
    });
}

export function formatProcurementPeriodFromMonthInput(monthVal: string | null | undefined): string {
  const clean = (monthVal || '').trim();
  const m = clean.match(/^(\d{4})-(\d{2})$/);
  if (m) return `${m[1]}${m[2]}`;
  if (/^\d{6}$/.test(clean)) return clean;
  return '000000';
}

export function parseMonthInputFromProcurementPeriod(period: string | null | undefined): string {
  const clean = (period || '').trim();
  if (!/^\d{6}$/.test(clean) || clean === '000000') return '';
  const yyyy = clean.slice(0, 4);
  const mm = clean.slice(4, 6);
  const mNum = Number.parseInt(mm, 10);
  if (mNum < 1 || mNum > 12) return '';
  return `${yyyy}-${mm}`;
}

export function extractEqpSequenceNumber(assetCode: string | null | undefined): number | null {
  const clean = (assetCode || '').trim().toUpperCase();
  const m = clean.match(/^EQP\/(\d+)\//);
  if (!m?.[1]) return null;
  const n = Number.parseInt(m[1], 10);
  return Number.isFinite(n) && n >= 1 ? n : null;
}

export function isStandardEqpCode(assetCode: string | null | undefined): boolean {
  return /^EQP\/\d{3,}\/\d{6}\/RM\d{2,}\/[A-Z0-9-]+\/ME\/[A-Z0-9]+$/i.test(
    (assetCode || '').trim()
  );
}

export function buildStandardEquipmentId(params: {
  seq: number;
  procurementPeriod?: string | null;
  roomCode?: string | null;
  machineAbbr?: string | null;
  buildingCode?: string | null;
}): string {
  const safeSeq = Math.max(1, Math.trunc(params.seq || 1));
  const seqStr = String(safeSeq).padStart(Math.max(3, String(safeSeq).length), '0');
  const rawPeriod = (params.procurementPeriod || '').trim();
  const period = /^\d{6}$/.test(rawPeriod) ? rawPeriod : '000000';
  const room = normalizeRoomCodeNoDash(params.roomCode);
  const abbr = normalizeMachineAbbr(params.machineAbbr) || 'EQP';
  const bldg =
    (params.buildingCode || '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '') || 'LBI1';
  return `EQP/${seqStr}/${period}/${room}/${abbr}/ME/${bldg}`;
}

export function calcNextEquipmentPreview(
  assets: AutoNumberAssetInput[],
  params: {
    machineName: string;
    machineAbbr?: string;
    procurementPeriod?: string;
    buildingId?: string | null;
    roomId?: string | null;
    roomCode?: string;
    buildingCode?: string;
    mode: EquipmentNumberingMode;
    initials?: MachineInitialRule[];
    excludeAssetId?: string;
    overrideSeq?: number;
  }
): {
  systemCode: string;
  seq: number;
  seqStr: string;
  roomCode: string;
  machineAbbr: string;
  matchedKeyword: string | null;
  isFromMasterInitial: boolean;
  isSmartDuplicateSuggested: boolean;
  existingSameRoomCount: number;
  assetCode: string;
} {
  const sysNums = extractSeqForPrefix(
    assets.map((a) => a.system_code),
    'AST'
  );
  const sysSeq = sysNums.length > 0 ? findSmallestMissingSeq(sysNums) : assets.length + 1;
  const systemCode = formatAutoCode('AST', sysSeq, 4);

  const pool = params.excludeAssetId
    ? assets.filter((a) => a.id !== params.excludeAssetId)
    : assets;

  const usedEqpNums: number[] = [];
  for (const a of pool) {
    const seqNum = extractEqpSequenceNumber(a.asset_code);
    if (seqNum !== null) usedEqpNums.push(seqNum);
  }

  const seq =
    typeof params.overrideSeq === 'number' && params.overrideSeq >= 1
      ? params.overrideSeq
      : findSmallestMissingSeq(usedEqpNums);
  const seqStr = String(seq).padStart(Math.max(3, String(seq).length), '0');
  const normRoom = normalizeRoomCodeNoDash(params.roomCode);

  const resolved = resolveMachineAbbrV2(params.machineName, params.initials || [], {
    assets,
    buildingId: params.buildingId,
    roomId: params.roomId,
    buildingCode: params.buildingCode,
    roomCode: normRoom,
    excludeAssetId: params.excludeAssetId,
  });

  const effectiveAbbr =
    params.mode === 'auto'
      ? resolved.abbr || 'EQP'
      : normalizeMachineAbbr(params.machineAbbr) || resolved.abbr || 'EQP';

  const assetCode = buildStandardEquipmentId({
    seq,
    procurementPeriod: params.procurementPeriod,
    roomCode: normRoom,
    machineAbbr: effectiveAbbr,
    buildingCode: params.buildingCode,
  });

  return {
    systemCode,
    seq,
    seqStr,
    roomCode: normRoom,
    machineAbbr: effectiveAbbr,
    matchedKeyword: resolved.matchedKeyword,
    isFromMasterInitial: resolved.isFromMaster,
    isSmartDuplicateSuggested: resolved.isSmartDuplicateSuggested,
    existingSameRoomCount: resolved.existingSameRoomCount,
    assetCode,
  };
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
