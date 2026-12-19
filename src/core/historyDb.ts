import type { HistoryEntry, HistoryMeta } from '../types/vault';

const DB_NAME = 'textvault_db';
const DB_VERSION = 1;
const STORE_NAME = 'history';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('createdAt', 'createdAt', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveHistoryEntry(entry: HistoryEntry): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(entry);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function listHistoryEntries(): Promise<HistoryEntry[]> {
  const db = await openDb();
  const items = await new Promise<HistoryEntry[]>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () => resolve(req.result as HistoryEntry[]);
    req.onerror = () => reject(req.error);
  });
  db.close();
  return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** List only lightweight metadata via cursor so multi-MB packageData blobs never stay in RAM. */
export async function listHistoryMeta(): Promise<HistoryMeta[]> {
  const db = await openDb();
  const items: HistoryMeta[] = [];
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) {
        resolve();
        return;
      }
      const val = cursor.value as HistoryEntry;
      // Strip packageData immediately so V8 can GC each heavy record before the next cursor step.
      const { packageData: _omit, ...meta } = val;
      void _omit;
      items.push(meta);
      cursor.continue();
    };
    req.onerror = () => reject(req.error);
  });
  db.close();
  return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Lazily load a single full HistoryEntry (including packageData) by id. */
export async function loadHistoryEntry(id: string): Promise<HistoryEntry | null> {
  const db = await openDb();
  const item = await new Promise<HistoryEntry | null>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(id);
    req.onsuccess = () => resolve((req.result as HistoryEntry | undefined) ?? null);
    req.onerror = () => reject(req.error);
  });
  db.close();
  return item;
}

/** Update metadata fields on a single entry without keeping all entries in memory. */
export async function updateHistoryMeta(
  id: string,
  patch: Partial<Pick<HistoryMeta, 'favorite' | 'filename' | 'tags'>>,
): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const getReq = store.get(id);
    getReq.onsuccess = () => {
      const existing = getReq.result as HistoryEntry | undefined;
      if (!existing) return;
      store.put({ ...existing, ...patch });
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function deleteHistoryEntry(id: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function clearAllHistory(): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}
