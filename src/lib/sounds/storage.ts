import type { SoundAnalysis, SoundType } from '../types';

export interface StoredSound {
  id: string;
  name: string;
  blob: Blob;
  analysis: SoundAnalysis;
  typeOverride: SoundType | null;
  volumeDb: number;
}

const STORE = 'sounds';

/** Runs one request against the browser's local database. */
async function run<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('mondo-mix', 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE, { keyPath: 'id' });
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const request = action(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export const loadSounds = () => run<StoredSound[]>('readonly', (s) => s.getAll() as IDBRequest<StoredSound[]>);
export const saveSound = async (sound: StoredSound) => void (await run('readwrite', (s) => s.put(sound)));
export const deleteSound = async (id: string) => void (await run('readwrite', (s) => s.delete(id)));
