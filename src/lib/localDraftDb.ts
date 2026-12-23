/**
 * IndexedDB storage helper for MTCCore LBI Local Drafts.
 * Used for forms with photos/files/blobs/large payloads so drafts never hit
 * the 5MB localStorage quota and stay strictly on the local browser/device.
 */

const DB_NAME = 'mtccore_local_drafts_v1';
const DB_VERSION = 1;
const STORE_NAME = 'drafts';

export interface StoredDraftEnvelope<T = unknown> {
  key: string;
  data: T;
  savedAt: number;
  updatedAt?: number;
  version: number;
  formKey?: string;
  contextId?: string;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDraftDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        dbPromise = null;
        resolve(null);
      };
      req.onblocked = () => {
        dbPromise = null;
        resolve(null);
      };
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });

  return dbPromise;
}

export async function idbPutDraft<T>(
  key: string,
  data: T,
  savedAt = Date.now()
): Promise<boolean> {
  const db = await openDraftDb();
  if (!db) return false;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const record: StoredDraftEnvelope<T> = {
        key,
        data,
        savedAt,
        updatedAt: savedAt,
        version: 1,
      };
      store.put(record);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function idbGetDraft<T>(key: string): Promise<StoredDraftEnvelope<T> | null> {
  const db = await openDraftDb();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => {
        const res = req.result as StoredDraftEnvelope<T> | undefined;
        resolve(res && typeof res === 'object' && 'data' in res ? res : null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function idbDeleteDraft(key: string): Promise<boolean> {
  const db = await openDraftDb();
  if (!db) return false;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.delete(key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function idbClearAllDrafts(): Promise<boolean> {
  const db = await openDraftDb();
  if (!db) return false;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.clear();
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function idbListAllDrafts<T = unknown>(): Promise<StoredDraftEnvelope<T>[]> {
  const db = await openDraftDb();
  if (!db) return [];

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const rows = Array.isArray(req.result) ? req.result : [];
        resolve(
          rows.filter(
            (r): r is StoredDraftEnvelope<T> =>
              Boolean(r) &&
              typeof r === 'object' &&
              typeof (r as StoredDraftEnvelope<T>).key === 'string' &&
              'data' in r &&
              typeof ((r as StoredDraftEnvelope<T>).updatedAt ?? (r as StoredDraftEnvelope<T>).savedAt) ===
                'number'
          )
        );
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

function estimateValueBytes(val: unknown, seen = new WeakSet<object>()): number {
  if (val === null || val === undefined) return 0;
  if (typeof val === 'string') return val.length * 2;
  if (typeof val === 'number' || typeof val === 'boolean') return 8;
  if (typeof Blob !== 'undefined' && val instanceof Blob) return val.size;
  if (typeof ArrayBuffer !== 'undefined' && val instanceof ArrayBuffer) return val.byteLength;
  if (ArrayBuffer.isView(val)) return val.byteLength;
  if (typeof val === 'object') {
    if (seen.has(val)) return 0;
    seen.add(val);
    if (Array.isArray(val)) {
      let sum = 0;
      for (const item of val) sum += estimateValueBytes(item, seen);
      return sum;
    }
    let sum = 0;
    for (const [k, v] of Object.entries(val)) {
      sum += k.length * 2 + estimateValueBytes(v, seen);
    }
    return sum;
  }
  return 0;
}

export async function idbEstimateDraftsSize(): Promise<{ count: number; totalBytes: number }> {
  const rows = await idbListAllDrafts();
  let totalBytes = 0;
  for (const row of rows) {
    totalBytes += estimateValueBytes(row);
  }
  return { count: rows.length, totalBytes };
}
