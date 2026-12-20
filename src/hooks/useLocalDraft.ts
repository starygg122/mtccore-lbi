import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTabStore } from '../stores/useTabStore';
import {
  idbDeleteDraft,
  idbGetDraft,
  idbPutDraft,
  type StoredDraftEnvelope,
} from '../lib/localDraftDb';

const DRAFT_PREFIX = 'mtccore_draft_';
const IDB_POINTER_SENTINEL = '__mtccore_idb_ref__';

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

function readLocalStorageSync<T>(key: string): StoredDraftEnvelope<T> | 'IDB_REF' | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredDraftEnvelope<T> & { __ref?: string };
    if (parsed && parsed.__ref === IDB_POINTER_SENTINEL) {
      return 'IDB_REF';
    }
    if (parsed && typeof parsed === 'object' && 'data' in parsed && typeof parsed.savedAt === 'number') {
      return parsed;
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
  const savedAt = Date.now();

  if (preferIndexedDb) {
    const ok = await idbPutDraft(key, data, savedAt);
    if (ok) {
      try {
        window.localStorage.setItem(
          key,
          JSON.stringify({ __ref: IDB_POINTER_SENTINEL, savedAt, version: 1 })
        );
      } catch {
        // Ignore localStorage quota error when payload is safely in IndexedDB
      }
      return savedAt;
    }
  }

  try {
    const envelope: StoredDraftEnvelope<T> = {
      key,
      data,
      savedAt,
      version: 1,
    };
    window.localStorage.setItem(key, JSON.stringify(envelope));
    return savedAt;
  } catch {
    // Fallback otomatis ke IndexedDB bila terkena limit 5MB localStorage (mis. foto base64)
    const ok = await idbPutDraft(key, data, savedAt);
    if (ok) {
      try {
        window.localStorage.setItem(
          key,
          JSON.stringify({ __ref: IDB_POINTER_SENTINEL, savedAt, version: 1 })
        );
      } catch {
        // Ignore
      }
      return savedAt;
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
}

export interface LocalDraftStatus {
  draftKey: string;
  hasDraft: boolean;
  lastSavedAt: number | null;
  isRestoring: boolean;
  clearDraft: () => void;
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
          skipNextSaveRef.current = true;
          onRestoreRef.current(loaded.data, loaded.savedAt);
          setHasDraft(true);
          setLastSavedAt(loaded.savedAt);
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

  const clearDraft = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    skipNextSaveRef.current = true;
    setHasDraft(false);
    setLastSavedAt(null);
    void clearLocalDraftDirect(draftKey);
  }, [draftKey]);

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
