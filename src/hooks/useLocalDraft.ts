import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useShiftSessionStore } from '../store/useShiftSessionStore';
import { useQueryCacheStore } from '../stores/useQueryCacheStore';
import { useTabStore } from '../stores/useTabStore';
import {
  idbClearAllDrafts,
  idbDeleteDraft,
  idbEstimateDraftsSize,
  idbGetDraft,
  idbListAllDrafts,
  idbPutDraft,
  type StoredDraftEnvelope,
} from '../lib/localDraftDb';

export const DRAFT_PREFIX = 'mtccore_draft_';
const IDB_POINTER_SENTINEL = '__mtccore_idb_ref__';
export const LOCAL_DRAFTS_CHANGED_EVENT = 'mtccore:local-drafts-changed';
export const LOCAL_DRAFT_RESTORED_EVENT = 'mtccore:local-draft-restored';
const DEFAULT_DRAFT_EXPIRY_DAYS = 14;
const UNDO_DRAFT_TTL_MS = 5000;

interface RestoredDraftEventDetail {
  key: string;
  data: unknown;
  savedAt: number;
}

let userDeleteIntentUntilMs = 0;

/**
 * Dipanggil oleh tombol "Reset / Hapus Draft" pada `LocalDraftBadge` tepat sebelum `onResetDraft()`
 * agar `clearDraft()` mengetahui penghapusan dipicu klik user (bukan auto-clear setelah submit form)
 * dan menampilkan Undo Toast 5 detik.
 */
export function markNextDraftClearAsUserDelete(): void {
  userDeleteIntentUntilMs = Date.now() + 500;
}

function consumeUserDeleteIntent(): boolean {
  if (Date.now() <= userDeleteIntentUntilMs) {
    userDeleteIntentUntilMs = 0;
    return true;
  }
  return false;
}

const KNOWN_FORM_KEYS = [
  'gudang_material_request',
  'master_machine_initial',
  'gudang_stock_opname',
  'serah_terima_shift',
  'tool_loan_add_tool',
  'gudang_rsv_create',
  'master_technician',
  'gudang_ro_receive',
  'gudang_po_create',
  'gudang_pr_inline',
  'master_sparepart',
  'tool_loan_borrow',
  'activity_logbook',
  'monitoring_suhu',
  'master_building',
  'work_order_new',
  'master_vendor',
  'master_asset',
  'master_room',
  'master_tool',
  'pm_checklist',
  'new_item_pr',
].sort((a, b) => b.length - a.length);

export function emitLocalDraftsChanged(): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent(LOCAL_DRAFTS_CHANGED_EVENT));
  } catch {
    // Ignore
  }
}

function emitLocalDraftRestored(detail: RestoredDraftEventDetail): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(
      new CustomEvent<RestoredDraftEventDetail>(LOCAL_DRAFT_RESTORED_EVENT, { detail })
    );
  } catch {
    // Ignore
  }
}

function sanitizeSegment(raw: string | null | undefined, fallback: string): string {
  const clean = (raw || '').trim().replace(/[^a-zA-Z0-9_-]+/g, '_');
  return clean || fallback;
}

/**
 * Format key wajib: `mtccore_draft_${userId}_${formKey}_${contextId || 'new'}`
 */
export function buildLocalDraftKey(
  userId: string | null | undefined,
  formKey: string,
  contextId?: string | null
): string {
  const safeUser = sanitizeSegment(userId, 'anon');
  const safeForm = sanitizeSegment(formKey, 'form');
  const safeCtx = sanitizeSegment(contextId, 'new');
  return `${DRAFT_PREFIX}${safeUser}_${safeForm}_${safeCtx}`;
}

interface RawLocalStorageDraftPointer {
  __ref?: string;
  savedAt?: number;
  updatedAt?: number;
  version?: number;
}

function readLocalStoragePointerMeta(key: string): {
  isIdbPointer: boolean;
  timestamp: number | null;
} | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredDraftEnvelope<unknown> & RawLocalStorageDraftPointer;
    if (!parsed || typeof parsed !== 'object') return null;
    const ts =
      typeof parsed.updatedAt === 'number'
        ? parsed.updatedAt
        : typeof parsed.savedAt === 'number'
        ? parsed.savedAt
        : null;
    if (parsed.__ref === IDB_POINTER_SENTINEL) {
      return { isIdbPointer: true, timestamp: ts };
    }
    if ('data' in parsed) {
      return { isIdbPointer: false, timestamp: ts };
    }
    return null;
  } catch {
    return null;
  }
}

function readLocalStorageSync<T>(key: string): StoredDraftEnvelope<T> | 'IDB_REF' | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredDraftEnvelope<T> & { __ref?: string };
    if (parsed && parsed.__ref === IDB_POINTER_SENTINEL) {
      return 'IDB_REF';
    }
    const ts = parsed?.updatedAt ?? parsed?.savedAt;
    if (parsed && typeof parsed === 'object' && 'data' in parsed && typeof ts === 'number') {
      return {
        ...parsed,
        savedAt: parsed.savedAt ?? ts,
        updatedAt: parsed.updatedAt ?? ts,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export async function loadLocalDraftDirect<T>(
  key: string,
  preferIndexedDb = false
): Promise<StoredDraftEnvelope<T> | null> {
  if (preferIndexedDb) {
    const fromIdb = await idbGetDraft<T>(key);
    if (fromIdb) return fromIdb;
  }

  const fromLs = readLocalStorageSync<T>(key);
  if (fromLs === 'IDB_REF') {
    return idbGetDraft<T>(key);
  }
  if (fromLs) return fromLs;

  if (!preferIndexedDb) {
    return idbGetDraft<T>(key);
  }
  return null;
}

export async function saveLocalDraftDirect<T>(
  key: string,
  data: T,
  preferIndexedDb = false
): Promise<number | null> {
  if (typeof window === 'undefined') return null;
  const nowTs = Date.now();

  if (preferIndexedDb) {
    const ok = await idbPutDraft(key, data, nowTs);
    if (ok) {
      try {
        window.localStorage.setItem(
          key,
          JSON.stringify({
            __ref: IDB_POINTER_SENTINEL,
            savedAt: nowTs,
            updatedAt: nowTs,
            version: 1,
          })
        );
      } catch {
        // Ignore localStorage quota error when payload is safely in IndexedDB
      }
      emitLocalDraftsChanged();
      return nowTs;
    }
  }

  try {
    const envelope: StoredDraftEnvelope<T> = {
      key,
      data,
      savedAt: nowTs,
      updatedAt: nowTs,
      version: 1,
    };
    window.localStorage.setItem(key, JSON.stringify(envelope));
    emitLocalDraftsChanged();
    return nowTs;
  } catch {
    // Fallback otomatis ke IndexedDB bila terkena limit 5MB localStorage (mis. foto base64)
    const ok = await idbPutDraft(key, data, nowTs);
    if (ok) {
      try {
        window.localStorage.setItem(
          key,
          JSON.stringify({
            __ref: IDB_POINTER_SENTINEL,
            savedAt: nowTs,
            updatedAt: nowTs,
            version: 1,
          })
        );
      } catch {
        // Ignore
      }
      emitLocalDraftsChanged();
      return nowTs;
    }
    return null;
  }
}

export async function clearLocalDraftDirect(key: string): Promise<void> {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(key);
    } catch {
      // Ignore
    }
  }
  await idbDeleteDraft(key);
  emitLocalDraftsChanged();
}

/**
 * Menghapus draft lokal (dari Banner Draft / Form) dengan penyimpanan snapshot sementara
 * di memori selama 5 detik + Undo Toast "Draft lokal dihapus" -> "Urungkan (Undo)".
 */
export async function deleteLocalDraftWithUndo<T = unknown>(
  key: string,
  options?: {
    snapshotData?: T;
    preferIndexedDb?: boolean;
    onUndoRestore?: (restoredData: T, savedAt: number) => void;
  }
): Promise<void> {
  let snapshot: { data: T; useIdb: boolean } | null = null;

  if (options && 'snapshotData' in options && options.snapshotData !== undefined) {
    snapshot = {
      data: options.snapshotData,
      useIdb: Boolean(options.preferIndexedDb),
    };
  } else {
    const lsMeta = readLocalStoragePointerMeta(key);
    const loaded = await loadLocalDraftDirect<T>(key, Boolean(options?.preferIndexedDb || lsMeta?.isIdbPointer));
    if (loaded && loaded.data !== undefined && loaded.data !== null) {
      snapshot = {
        data: loaded.data,
        useIdb: Boolean(options?.preferIndexedDb || lsMeta?.isIdbPointer),
      };
    }
  }

  await clearLocalDraftDirect(key);

  if (!snapshot) {
    useShiftSessionStore.getState().showRealtimeToast('Draft lokal dihapus', 'info', 3000);
    return;
  }

  // Lepaskan referensi snapshot foto/blob dari memori setelah jendela Undo 5 detik lewat
  let heldSnapshot: { data: T; useIdb: boolean } | null = snapshot;
  const releaseTimer = window.setTimeout(() => {
    heldSnapshot = null;
  }, UNDO_DRAFT_TTL_MS + 600);

  useShiftSessionStore.getState().showRealtimeToast('Draft lokal dihapus', 'warning', UNDO_DRAFT_TTL_MS, {
    showProgress: true,
    action: {
      label: 'Urungkan (Undo)',
      onClick: async () => {
        window.clearTimeout(releaseTimer);
        if (!heldSnapshot) return;
        const { data: toRestore, useIdb } = heldSnapshot;
        heldSnapshot = null;
        const ts = await saveLocalDraftDirect(key, toRestore, useIdb);
        const effectiveTs = ts ?? Date.now();
        options?.onUndoRestore?.(toRestore, effectiveTs);
        emitLocalDraftRestored({ key, data: toRestore, savedAt: effectiveTs });
        useShiftSessionStore
          .getState()
          .showRealtimeToast('Draft lokal berhasil dikembalikan.', 'success', 2600);
      },
    },
  });
}

/**
 * Auto-Cleanup saat aplikasi start:
 * Menghapus otomatis seluruh draft lokal di `localStorage` dan blob/payload foto di `IndexedDB`
 * yang berumur > 14 hari (atau record `IndexedDB` yatim yang tidak lagi terhubung).
 */
export async function cleanupExpiredDrafts(
  maxAgeDays = DEFAULT_DRAFT_EXPIRY_DAYS
): Promise<{ removedCount: number }> {
  if (typeof window === 'undefined') return { removedCount: 0 };
  const cutoffMs = Date.now() - maxAgeDays * 24 * 60 * 60 * 1000;
  const recentGraceMs = Date.now() - 60_000;
  const removedKeys = new Set<string>();

  // 1. Periksa seluruh key draft di localStorage
  try {
    const lsDraftKeys: string[] = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i);
      if (k && (k.startsWith(DRAFT_PREFIX) || k.startsWith('mtccore_pm_input_draft_'))) {
        lsDraftKeys.push(k);
      }
    }

    for (const key of lsDraftKeys) {
      const meta = readLocalStoragePointerMeta(key);
      if (!meta) {
        // Data korup / bukan envelope valid -> bersihkan
        window.localStorage.removeItem(key);
        await idbDeleteDraft(key);
        removedKeys.add(key);
        continue;
      }
      if (meta.timestamp !== null && meta.timestamp < cutoffMs) {
        window.localStorage.removeItem(key);
        await idbDeleteDraft(key);
        removedKeys.add(key);
      }
    }
  } catch {
    // Ignore localStorage scan error
  }

  // 2. Periksa seluruh record draft/foto di IndexedDB (termasuk blob yatim / > 14 hari)
  try {
    const idbRows = await idbListAllDrafts();
    for (const row of idbRows) {
      const ts = row.updatedAt ?? row.savedAt ?? 0;
      const isExpired = ts > 0 && ts < cutoffMs;
      let hasLsEntry = true;
      try {
        hasLsEntry = window.localStorage.getItem(row.key) !== null;
      } catch {
        hasLsEntry = true;
      }
      const isOrphaned = !hasLsEntry && ts < recentGraceMs;

      if (isExpired || isOrphaned) {
        await idbDeleteDraft(row.key);
        try {
          window.localStorage.removeItem(row.key);
        } catch {
          // Ignore
        }
        removedKeys.add(row.key);
      }
    }
  } catch {
    // Ignore IDB scan error
  }

  if (removedKeys.size > 0) {
    emitLocalDraftsChanged();
  }
  return { removedCount: removedKeys.size };
}

export interface LocalStorageDiagnostics {
  browserUsageBytes: number | null;
  browserQuotaBytes: number | null;
  localStorageBytes: number;
  indexedDbBytes: number;
  activeUserDraftCount: number;
  totalDeviceDraftCount: number;
  recentSearchKeyCount: number;
}

export async function inspectDeviceLocalStorage(
  userId?: string | null,
  username?: string | null
): Promise<LocalStorageDiagnostics> {
  let browserUsageBytes: number | null = null;
  let browserQuotaBytes: number | null = null;

  if (
    typeof navigator !== 'undefined' &&
    navigator.storage &&
    typeof navigator.storage.estimate === 'function'
  ) {
    try {
      const est = await navigator.storage.estimate();
      if (typeof est.usage === 'number') browserUsageBytes = est.usage;
      if (typeof est.quota === 'number') browserQuotaBytes = est.quota;
    } catch {
      // Ignore
    }
  }

  let localStorageBytes = 0;
  let recentSearchKeyCount = 0;
  const allDeviceDraftKeys = new Set<string>();

  if (typeof window !== 'undefined') {
    try {
      for (let i = 0; i < window.localStorage.length; i += 1) {
        const k = window.localStorage.key(i);
        if (!k) continue;
        const v = window.localStorage.getItem(k) || '';
        localStorageBytes += (k.length + v.length) * 2;
        if (k.startsWith(DRAFT_PREFIX)) {
          allDeviceDraftKeys.add(k);
        } else if (k.startsWith('mtccore_recent_')) {
          recentSearchKeyCount += 1;
        }
      }
    } catch {
      // Ignore
    }
  }

  const [idbEst, userDrafts, idbRows] = await Promise.all([
    idbEstimateDraftsSize(),
    listLocalDraftsForUser(userId, username),
    idbListAllDrafts(),
  ]);

  for (const row of idbRows) {
    if (row.key) allDeviceDraftKeys.add(row.key);
  }

  return {
    browserUsageBytes,
    browserQuotaBytes,
    localStorageBytes,
    indexedDbBytes: idbEst.totalBytes,
    activeUserDraftCount: userDrafts.length,
    totalDeviceDraftCount: allDeviceDraftKeys.size,
    recentSearchKeyCount,
  };
}

/**
 * Menghapus cache non-kritis & riwayat pencarian combobox (`mtccore_recent_*`)
 * TANPA menghapus draft aktif dan TANPA logout.
 */
export function clearNonCriticalCacheAndRecentSearch(): { clearedKeys: number } {
  let clearedKeys = 0;
  try {
    useQueryCacheStore.getState().clearAll();
  } catch {
    // Ignore
  }

  if (typeof window !== 'undefined') {
    try {
      const keysToRemove: string[] = [];
      for (let i = 0; i < window.localStorage.length; i += 1) {
        const k = window.localStorage.key(i);
        if (!k) continue;
        if (
          k.startsWith('mtccore_recent_') ||
          k.startsWith('mtccore_qcache_') ||
          k.startsWith('mtccore_search_history_')
        ) {
          keysToRemove.push(k);
        }
      }
      for (const k of keysToRemove) {
        window.localStorage.removeItem(k);
        clearedKeys += 1;
      }
    } catch {
      // Ignore
    }
  }

  return { clearedKeys };
}

/**
 * Menghapus seluruh draft lokal (teks `localStorage` & foto `IndexedDB`) di perangkat ini
 * TANPA logout sesi akun.
 */
export async function clearAllDeviceDrafts(): Promise<{ removedCount: number }> {
  const removedKeys = new Set<string>();
  if (typeof window !== 'undefined') {
    try {
      const keysToRemove: string[] = [];
      for (let i = 0; i < window.localStorage.length; i += 1) {
        const k = window.localStorage.key(i);
        if (k && (k.startsWith(DRAFT_PREFIX) || k.startsWith('mtccore_pm_input_draft_'))) {
          keysToRemove.push(k);
        }
      }
      for (const k of keysToRemove) {
        window.localStorage.removeItem(k);
        removedKeys.add(k);
      }
    } catch {
      // Ignore
    }
  }

  try {
    const idbRows = await idbListAllDrafts();
    for (const r of idbRows) {
      if (r.key) removedKeys.add(r.key);
    }
    await idbClearAllDrafts();
  } catch {
    // Ignore
  }

  emitLocalDraftsChanged();
  return { removedCount: removedKeys.size };
}

export interface LocalDraftListItem {
  key: string;
  formKey: string;
  contextId: string;
  savedAt: number;
  updatedAt: number;
  data: Record<string, unknown>;
}

function parseFormAndContextFromSuffix(suffix: string): { formKey: string; contextId: string } {
  for (const fk of KNOWN_FORM_KEYS) {
    if (suffix === fk) return { formKey: fk, contextId: 'new' };
    if (suffix.startsWith(`${fk}_`)) {
      return { formKey: fk, contextId: suffix.slice(fk.length + 1) || 'new' };
    }
  }
  const idx = suffix.lastIndexOf('_');
  if (idx > 0) {
    return {
      formKey: suffix.slice(0, idx),
      contextId: suffix.slice(idx + 1) || 'new',
    };
  }
  return { formKey: suffix || 'form', contextId: 'new' };
}

/**
 * Mengambil seluruh draft lokal yang tersimpan di perangkat ini (IndexedDB & localStorage)
 * khusus untuk `userId` (dan fallback `username`) yang sedang login.
 */
export async function listLocalDraftsForUser(
  userId?: string | null,
  username?: string | null
): Promise<LocalDraftListItem[]> {
  if (typeof window === 'undefined') return [];
  const prefixes = Array.from(
    new Set(
      [userId, username]
        .filter((v): v is string => Boolean(v && v.trim()))
        .map((v) => `${DRAFT_PREFIX}${sanitizeSegment(v, 'anon')}_`)
    )
  );
  if (prefixes.length === 0) return [];

  const matchPrefix = (k: string): string | null => {
    for (const p of prefixes) {
      if (k.startsWith(p)) return p;
    }
    return null;
  };

  const merged = new Map<string, StoredDraftEnvelope<Record<string, unknown>>>();

  // 1. Baca semua draft dari IndexedDB
  try {
    const idbRows = await idbListAllDrafts<Record<string, unknown>>();
    for (const row of idbRows) {
      if (!row?.key || !matchPrefix(row.key)) continue;
      if (row.data && typeof row.data === 'object') {
        merged.set(row.key, row);
      }
    }
  } catch {
    // Ignore IDB errors
  }

  // 2. Baca draft yang ada di localStorage (hanya yang bukan IDB pointer kosong)
  try {
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i);
      if (!k || !matchPrefix(k)) continue;
      const ls = readLocalStorageSync<Record<string, unknown>>(k);
      if (!ls || ls === 'IDB_REF') continue;
      if (ls.data && typeof ls.data === 'object') {
        const existing = merged.get(k);
        const lsTs = ls.updatedAt ?? ls.savedAt;
        const exTs = existing ? existing.updatedAt ?? existing.savedAt : 0;
        if (!existing || lsTs > exTs) {
          merged.set(k, ls);
        }
      }
    }
  } catch {
    // Ignore localStorage access errors
  }

  const results: LocalDraftListItem[] = [];
  for (const [key, env] of merged.entries()) {
    const pref = matchPrefix(key);
    if (!pref) continue;
    const suffix = key.slice(pref.length);
    const parsed = parseFormAndContextFromSuffix(suffix);
    const ts = env.updatedAt ?? env.savedAt;
    results.push({
      key,
      formKey: env.formKey || parsed.formKey,
      contextId: env.contextId || parsed.contextId,
      savedAt: ts,
      updatedAt: ts,
      data: env.data || {},
    });
  }

  results.sort((a, b) => b.updatedAt - a.updatedAt);
  return results;
}

export interface LocalDraftStatus {
  draftKey: string;
  hasDraft: boolean;
  lastSavedAt: number | null;
  isRestoring: boolean;
  clearDraft: (options?: { withUndo?: boolean }) => void;
  saveNow: () => Promise<void>;
}

export interface UseLocalDraftSyncOptions<T> {
  formKey: string;
  contextId?: string | null;
  /** Override userId (default: currentUser.id || currentUser.username) */
  userId?: string | null;
  /** Current form state object to auto-save */
  data: T;
  /** Called when a saved local draft is found on mount / key change */
  onRestore: (restored: T, savedAt: number) => void;
  /** Enable/disable auto-save & auto-restore (default true) */
  enabled?: boolean;
  /** Debounce delay in ms (default 300ms) */
  debounceMs?: number;
  /** Use IndexedDB as primary store (recommended for forms with photos/files/blobs) */
  useIndexedDb?: boolean;
  /** Return true when `data` contains meaningful user input worth saving */
  isDirty?: (data: T) => boolean;
}

/**
 * Reusable hook to attach debounced local-only auto-save & auto-restore
 * to any existing form (supports both localStorage and IndexedDB for photos/files).
 */
export function useLocalDraftSync<T>(options: UseLocalDraftSyncOptions<T>): LocalDraftStatus {
  const {
    formKey,
    contextId = 'new',
    userId: explicitUserId,
    data,
    onRestore,
    enabled = true,
    debounceMs = 300,
    useIndexedDb = false,
    isDirty,
  } = options;

  const currentUser = useTabStore((s) => s.currentUser);
  const resolvedUserId = explicitUserId ?? currentUser?.id ?? currentUser?.username ?? 'anon';
  const draftKey = useMemo(
    () => buildLocalDraftKey(resolvedUserId, formKey, contextId),
    [resolvedUserId, formKey, contextId]
  );

  const [hasDraft, setHasDraft] = useState(false);
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
  const [isRestoring, setIsRestoring] = useState(false);

  const dataRef = useRef<T>(data);
  const onRestoreRef = useRef(onRestore);
  const isDirtyRef = useRef(isDirty);

  useEffect(() => {
    dataRef.current = data;
    onRestoreRef.current = onRestore;
    isDirtyRef.current = isDirty;
  });

  // Prevent auto-save from overwriting an existing draft before initial hydration completes
  const hydratedKeyRef = useRef<string | null>(null);
  const skipNextSaveRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Hydrate when draftKey or enabled changes
  useEffect(() => {
    if (!enabled) {
      hydratedKeyRef.current = null;
      return;
    }

    let cancelled = false;
    hydratedKeyRef.current = null;

    const hydrate = async () => {
      setIsRestoring(true);
      try {
        const loaded = await loadLocalDraftDirect<T>(draftKey, useIndexedDb);
        if (cancelled) return;
        if (loaded && loaded.data !== undefined && loaded.data !== null) {
          const ts = loaded.updatedAt ?? loaded.savedAt;
          skipNextSaveRef.current = true;
          onRestoreRef.current(loaded.data, ts);
          setHasDraft(true);
          setLastSavedAt(ts);
        } else {
          setHasDraft(false);
          setLastSavedAt(null);
        }
      } finally {
        if (!cancelled) {
          hydratedKeyRef.current = draftKey;
          setIsRestoring(false);
        }
      }
    };

    void hydrate();

    return () => {
      cancelled = true;
    };
  }, [draftKey, enabled, useIndexedDb]);

  // Listen to Undo restoration or cross-component clearAllDeviceDrafts
  useEffect(() => {
    if (typeof window === 'undefined' || !enabled) return;

    const onDraftRestored = (ev: Event) => {
      const custom = ev as CustomEvent<RestoredDraftEventDetail>;
      if (!custom.detail || custom.detail.key !== draftKey) return;
      skipNextSaveRef.current = true;
      onRestoreRef.current(custom.detail.data as T, custom.detail.savedAt);
      setHasDraft(true);
      setLastSavedAt(custom.detail.savedAt);
    };

    const onDraftsChanged = () => {
      const lsMeta = readLocalStoragePointerMeta(draftKey);
      if (!lsMeta) {
        void idbGetDraft<T>(draftKey).then((idbRec) => {
          if (!idbRec) {
            setHasDraft(false);
            setLastSavedAt(null);
          }
        });
      }
    };

    window.addEventListener(LOCAL_DRAFT_RESTORED_EVENT, onDraftRestored);
    window.addEventListener(LOCAL_DRAFTS_CHANGED_EVENT, onDraftsChanged);
    return () => {
      window.removeEventListener(LOCAL_DRAFT_RESTORED_EVENT, onDraftRestored);
      window.removeEventListener(LOCAL_DRAFTS_CHANGED_EVENT, onDraftsChanged);
    };
  }, [draftKey, enabled]);

  // Debounced auto-save whenever data changes
  useEffect(() => {
    if (!enabled) return;
    if (hydratedKeyRef.current !== draftKey) return;

    if (skipNextSaveRef.current) {
      skipNextSaveRef.current = false;
      return;
    }

    const dirtyCheck = isDirtyRef.current;
    if (dirtyCheck && !dirtyCheck(data)) {
      return;
    }

    if (timerRef.current) {
      clearTimeout(timerRef.current);
    }

    timerRef.current = setTimeout(() => {
      void saveLocalDraftDirect(draftKey, dataRef.current, useIndexedDb).then((ts) => {
        if (ts) {
          setHasDraft(true);
          setLastSavedAt(ts);
        }
      });
    }, debounceMs);

    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [data, draftKey, enabled, debounceMs, useIndexedDb]);

  const clearDraft = useCallback(
    (clearOpts?: { withUndo?: boolean }) => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      const shouldUndo = Boolean(clearOpts?.withUndo || consumeUserDeleteIntent());
      const snapshotBeforeClear = dataRef.current;

      skipNextSaveRef.current = true;
      setHasDraft(false);
      setLastSavedAt(null);

      if (shouldUndo) {
        void deleteLocalDraftWithUndo<T>(draftKey, {
          snapshotData: snapshotBeforeClear,
          preferIndexedDb: useIndexedDb,
          onUndoRestore: (restored, ts) => {
            skipNextSaveRef.current = true;
            onRestoreRef.current(restored, ts);
            setHasDraft(true);
            setLastSavedAt(ts);
          },
        });
      } else {
        void clearLocalDraftDirect(draftKey);
      }
    },
    [draftKey, useIndexedDb]
  );

  const saveNow = useCallback(async () => {
    if (!enabled) return;
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const dirtyCheck = isDirtyRef.current;
    if (dirtyCheck && !dirtyCheck(dataRef.current)) return;
    const ts = await saveLocalDraftDirect(draftKey, dataRef.current, useIndexedDb);
    if (ts) {
      setHasDraft(true);
      setLastSavedAt(ts);
    }
  }, [draftKey, enabled, useIndexedDb]);

  return {
    draftKey,
    hasDraft,
    lastSavedAt,
    isRestoring,
    clearDraft,
    saveNow,
  };
}

export interface UseLocalDraftOptions<T> {
  formKey: string;
  contextId?: string | null;
  userId?: string | null;
  initialValue: T;
  enabled?: boolean;
  debounceMs?: number;
  useIndexedDb?: boolean;
  isDirty?: (data: T) => boolean;
}

/**
 * Stateful variant of `useLocalDraft` that manages state directly like `useState`
 * with automatic local restore, 300ms debounced save, and `resetDraft()`.
 */
export function useLocalDraft<T>(options: UseLocalDraftOptions<T>) {
  const {
    formKey,
    contextId = 'new',
    userId,
    initialValue,
    enabled = true,
    debounceMs = 300,
    useIndexedDb = false,
    isDirty,
  } = options;

  const [value, setValue] = useState<T>(initialValue);
  const initialRef = useRef<T>(initialValue);
  useEffect(() => {
    initialRef.current = initialValue;
  }, [initialValue]);

  const handleRestore = useCallback((restored: T) => {
    setValue(restored);
  }, []);

  const status = useLocalDraftSync<T>({
    formKey,
    contextId,
    userId,
    data: value,
    onRestore: handleRestore,
    enabled,
    debounceMs,
    useIndexedDb,
    isDirty,
  });

  const resetDraft = useCallback(
    (nextValue?: T) => {
      status.clearDraft();
      setValue(nextValue !== undefined ? nextValue : initialRef.current);
    },
    [status]
  );

  return {
    value,
    setValue,
    ...status,
    resetDraft,
  };
}
