import type { CanvasDocument } from "../../types/document";
import type { ImageStore } from "../images/imageStore";
import { parseProject } from "./projectFile";

/*
 * Where the drafts live in this browser. Each draft is one design: a summary
 * for Home, the project file text, and a thumbnail. When someone is signed in,
 * `features/sync/` also keeps them in the account (P-4); this stays the
 * working copy.
 * The interface keeps the actions testable: IndexedDB in the app, memory in
 * unit tests.
 */

export interface DraftSummary {
  id: string;
  name: string;
  width: number;
  height: number;
  /** When the design was last edited (the document's `updatedAt`). */
  updatedAt: string;
}

export interface DraftStorage {
  list(): Promise<DraftSummary[]>;
  /** The draft's project file text, or null when there is none. */
  load(id: string): Promise<string | null>;
  save(summary: DraftSummary, text: string): Promise<void>;
  /** Removes the draft and its thumbnail. */
  remove(id: string): Promise<void>;
  thumbnail(id: string): Promise<Blob | null>;
  saveThumbnail(id: string, image: Blob): Promise<void>;
}

export const summaryOf = (document: CanvasDocument): DraftSummary => ({
  id: document.id,
  name: document.name,
  width: document.width,
  height: document.height,
  updatedAt: document.updatedAt,
});

/** The single autosaved project of the first storage version, as a draft; null when unreadable. */
export function legacyDraft(text: unknown): { summary: DraftSummary; text: string } | null {
  if (typeof text !== "string") return null;
  const parsed = parseProject(text);
  return parsed.ok ? { summary: summaryOf(parsed.value), text } : null;
}

export function memoryStorage(initial: readonly { summary: DraftSummary; text: string }[] = []): DraftStorage & {
  readonly files: Map<string, string>;
  readonly thumbnails: Map<string, Blob>;
} {
  const summaries = new Map(initial.map((draft) => [draft.summary.id, draft.summary]));
  const files = new Map(initial.map((draft) => [draft.summary.id, draft.text]));
  const thumbnails = new Map<string, Blob>();
  return {
    files,
    thumbnails,
    list: async () => [...summaries.values()],
    load: async (id) => files.get(id) ?? null,
    save: async (summary, text) => {
      summaries.set(summary.id, summary);
      files.set(summary.id, text);
    },
    remove: async (id) => {
      summaries.delete(id);
      files.delete(id);
      thumbnails.delete(id);
    },
    thumbnail: async (id) => thumbnails.get(id) ?? null,
    saveThumbnail: async (id, image) => {
      thumbnails.set(id, image);
    },
  };
}

/**
 * How a draft stands with an account (P-4). `revision` is the server revision
 * this browser last had (null: never saved to the account); `dirty` and
 * `thumbnailDirty` mean local changes not uploaded yet; `deleted` is a
 * tombstone kept until the server confirms the delete; `problem` is a message
 * that stopped the upload (too large, the design limit). A record for another
 * account doesn't count: for the signed-in account the draft is "only in this
 * browser".
 */
export interface SyncRecord {
  accountId: string;
  revision: number | null;
  dirty: boolean;
  thumbnailDirty: boolean;
  deleted: boolean;
  problem?: string;
}

export interface SyncStore {
  get(id: string): Promise<SyncRecord | null>;
  put(id: string, record: SyncRecord): Promise<void>;
  remove(id: string): Promise<void>;
  all(): Promise<[string, SyncRecord][]>;
}

export function memorySyncStore(): SyncStore & { readonly records: Map<string, SyncRecord> } {
  const records = new Map<string, SyncRecord>();
  return {
    records,
    get: async (id) => records.get(id) ?? null,
    put: async (id, record) => {
      records.set(id, record);
    },
    remove: async (id) => {
      records.delete(id);
    },
    all: async () => [...records.entries()],
  };
}

const DB_NAME = "voicecanvas";
/** 1: one autosaved project. 2: drafts (EX-16). 3: sync records (P-4). 4: images by hash (P-5). */
const DB_VERSION = 4;
const SUMMARIES = "drafts";
const FILES = "draftFiles";
const THUMBNAILS = "thumbnails";
const SYNC = "sync";
const IMAGES = "images";
/** Version 1: one record, the current project. */
const LEGACY_STORE = "autosave";
const LEGACY_KEY = "current";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      const transaction = request.transaction!;
      for (const name of [SUMMARIES, FILES, THUMBNAILS, SYNC, IMAGES]) if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
      if (!db.objectStoreNames.contains(LEGACY_STORE)) return;
      // Version 1 -> 2: the autosaved project becomes the first draft.
      const read = transaction.objectStore(LEGACY_STORE).get(LEGACY_KEY);
      read.onsuccess = () => {
        const draft = legacyDraft(read.result);
        if (draft) {
          transaction.objectStore(SUMMARIES).put(draft.summary, draft.summary.id);
          transaction.objectStore(FILES).put(draft.text, draft.summary.id);
        }
        db.deleteObjectStore(LEGACY_STORE);
      };
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function run<T>(stores: string[], mode: IDBTransactionMode, body: (transaction: IDBTransaction) => IDBRequest<T> | void): Promise<T | undefined> {
  return openDb().then(
    (db) =>
      new Promise<T | undefined>((resolve, reject) => {
        const transaction = db.transaction(stores, mode);
        const request = body(transaction);
        transaction.oncomplete = () => {
          db.close();
          resolve(request ? request.result : undefined);
        };
        transaction.onerror = () => {
          db.close();
          reject(transaction.error);
        };
      }),
  );
}

/** The browser's IndexedDB. */
export const indexedDbStorage: DraftStorage = {
  list: async () => ((await run<unknown[]>([SUMMARIES], "readonly", (t) => t.objectStore(SUMMARIES).getAll())) ?? []) as DraftSummary[],
  load: async (id) => {
    const value = await run<unknown>([FILES], "readonly", (t) => t.objectStore(FILES).get(id));
    return typeof value === "string" ? value : null;
  },
  save: async (summary, text) => {
    await run([SUMMARIES, FILES], "readwrite", (t) => {
      t.objectStore(SUMMARIES).put(summary, summary.id);
      t.objectStore(FILES).put(text, summary.id);
    });
  },
  remove: async (id) => {
    await run([SUMMARIES, FILES, THUMBNAILS], "readwrite", (t) => {
      for (const name of [SUMMARIES, FILES, THUMBNAILS]) t.objectStore(name).delete(id);
    });
  },
  thumbnail: async (id) => {
    const value = await run<unknown>([THUMBNAILS], "readonly", (t) => t.objectStore(THUMBNAILS).get(id));
    return value instanceof Blob ? value : null;
  },
  saveThumbnail: async (id, image) => {
    await run([THUMBNAILS], "readwrite", (t) => {
      t.objectStore(THUMBNAILS).put(image, id);
    });
  },
};

const isSyncRecord = (value: unknown): value is SyncRecord =>
  typeof value === "object" && value !== null && typeof (value as SyncRecord).accountId === "string" && typeof (value as SyncRecord).dirty === "boolean";

/** Images by SHA-256 in the same IndexedDB database (P-5). */
export const indexedDbImageStore: ImageStore = {
  has: async (hash) => ((await run<number>([IMAGES], "readonly", (t) => t.objectStore(IMAGES).count(hash))) ?? 0) > 0,
  get: async (hash) => {
    const value = await run<unknown>([IMAGES], "readonly", (t) => t.objectStore(IMAGES).get(hash));
    return value instanceof Blob ? value : null;
  },
  put: async (hash, image) => {
    await run([IMAGES], "readwrite", (t) => {
      t.objectStore(IMAGES).put(image, hash);
    });
  },
};

/** Sync records in the same IndexedDB database. */
export const indexedDbSyncStore: SyncStore = {
  get: async (id) => {
    const value = await run<unknown>([SYNC], "readonly", (t) => t.objectStore(SYNC).get(id));
    return isSyncRecord(value) ? value : null;
  },
  put: async (id, record) => {
    await run([SYNC], "readwrite", (t) => {
      t.objectStore(SYNC).put(record, id);
    });
  },
  remove: async (id) => {
    await run([SYNC], "readwrite", (t) => {
      t.objectStore(SYNC).delete(id);
    });
  },
  all: async () => {
    const result: [string, SyncRecord][] = [];
    await run([SYNC], "readonly", (t) => {
      const cursor = t.objectStore(SYNC).openCursor();
      cursor.onsuccess = () => {
        const current = cursor.result;
        if (!current) return;
        if (isSyncRecord(current.value)) result.push([String(current.key), current.value]);
        current.continue();
      };
    });
    return result;
  },
};
