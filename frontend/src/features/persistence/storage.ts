/*
 * Where the autosaved project lives (this browser only; nothing is uploaded).
 * The interface keeps the actions testable: IndexedDB in the app, memory in
 * unit tests.
 */

export interface ProjectStorage {
  /** The autosaved project file text, or null when there is none. */
  load(): Promise<string | null>;
  save(text: string): Promise<void>;
  clear(): Promise<void>;
}

export function memoryStorage(initial: string | null = null): ProjectStorage & { readonly current: string | null } {
  let current = initial;
  return {
    get current() {
      return current;
    },
    load: async () => current,
    save: async (text) => {
      current = text;
    },
    clear: async () => {
      current = null;
    },
  };
}

const DB_NAME = "voicecanvas";
const STORE = "autosave";
const KEY = "current";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function run<T>(mode: IDBTransactionMode, body: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const transaction = db.transaction(STORE, mode);
        const request = body(transaction.objectStore(STORE));
        transaction.oncomplete = () => {
          db.close();
          resolve(request.result);
        };
        transaction.onerror = () => {
          db.close();
          reject(transaction.error);
        };
      }),
  );
}

/** The browser's IndexedDB (one record: the current project). */
export const indexedDbStorage: ProjectStorage = {
  load: async () => {
    const value = await run<unknown>("readonly", (store) => store.get(KEY));
    return typeof value === "string" ? value : null;
  },
  save: async (text) => {
    await run("readwrite", (store) => store.put(text, KEY));
  },
  clear: async () => {
    await run("readwrite", (store) => store.delete(KEY));
  },
};
