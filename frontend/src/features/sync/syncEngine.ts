import { DesignConflictError, DesignsError, type DesignsClient, type StoredDesign } from "../../services/designs/designsClient";
import type { ImagesClient } from "../../services/designs/imagesClient";
import type { CanvasDocument } from "../../types/document";
import { createId } from "../../utils/id";
import { MAX_NAME_LENGTH } from "../commands/handlers/rename";
import { bytesOf, sha256Hex, type ImageStore } from "../images/imageStore";
import { imageHashes, packProject, readStoredProject, writeStoredProject, type StoredProject } from "../persistence/packing";
import type { ProjectFile } from "../persistence/projectFile";
import { summaryOf, type DraftStorage, type SyncRecord, type SyncStore } from "../persistence/storage";
import { useSyncStatus, type DesignSyncState } from "./syncStatus";

/*
 * Keeps the drafts in this browser and the designs in one account in step
 * (P-4). The browser stays the working copy: the editor and autosave write to
 * IndexedDB as before, `syncingStorage` tells the engine, and the engine
 * uploads in the background, one design at a time. It downloads what changed
 * elsewhere when asked (`pull`: after sign-in, when Home shows, on focus).
 *
 * Nothing is lost on a conflict: when a save finds the design was changed
 * somewhere else first (409), the account's version is kept as a new design
 * "Name (conflicted copy)" and this browser's version is saved over the
 * original. The design open in the editor is never replaced or removed under
 * the person. Everything downloaded is validated like a file being opened
 * (`parseProject`).
 *
 * Images (P-5): designs are stored and uploaded packed (`persistence/packing.ts`),
 * each image a `sha256:` reference. Before a design is saved to the account, the
 * images the account lacks are uploaded, one at a time; after a design is
 * downloaded, the images this browser lacks are fetched (when that fails, opening
 * the design fetches them later).
 *
 * Pure of the DOM and of the editor: everything it needs is injected, so the
 * unit tests run it against an in-memory server.
 */

export interface SyncEngineOptions {
  client: DesignsClient;
  imagesClient: ImagesClient;
  /** The browser's own storage, holding the stored (packed) form (not the wrappers, so downloads aren't uploaded back). */
  storage: DraftStorage;
  /** Images by hash in this browser. */
  images: ImageStore;
  records: SyncStore;
  accountId: string;
  /** True while the design is open in the editor. */
  isOpen?: (id: string) => boolean;
  /** A draft was replaced by the account's version, or removed (deleted elsewhere). */
  onReplaced?: (id: string, removed: boolean) => Promise<unknown> | void;
  /** The list of drafts changed (refresh Home). */
  onChanged?: () => Promise<unknown> | void;
  /** The account answered 401: the session is gone. */
  onSignedOut?: () => void;
  /** Quiet time after a change before uploading (ms). */
  delay?: number;
  /** Waits before retrying while the account can't be reached (ms; the last one repeats). */
  backoff?: readonly number[];
}

export interface SyncEngine {
  /**
   * Notes which drafts are only in this browser, downloads, then uploads what is waiting.
   * `ownWrites`: drafts written while it wasn't known yet whether anyone was signed in
   * (e.g. a design created as the app opened): they belong to this account, not to the offer.
   */
  start(ownWrites?: Iterable<string>): Promise<void>;
  noteSaved(id: string): Promise<void>;
  noteThumbnail(id: string): Promise<void>;
  noteRemoved(id: string): Promise<void>;
  /** Downloads what changed in the account. */
  pull(): Promise<void>;
  /** Uploads everything waiting, now. */
  flush(): Promise<void>;
  /** Back online: retry right away. */
  retryNow(): void;
  /** Drafts only in this browser that wait for the upload offer. */
  localOnly(): string[];
  /** The upload offer accepted: those drafts go to the account. */
  uploadLocalDrafts(): Promise<void>;
  stop(): void;
}

export const SYNC_DELAY_MS = 2000;
export const SYNC_BACKOFF_MS: readonly number[] = [2000, 5000, 15000, 60000];
const MAX_STEPS = 100;

const CONFLICT_SUFFIX = " (conflicted copy)";
export const conflictName = (name: string): string =>
  name.length + CONFLICT_SUFFIX.length <= MAX_NAME_LENGTH ? `${name}${CONFLICT_SUFFIX}` : `${name.slice(0, MAX_NAME_LENGTH - CONFLICT_SUFFIX.length).trimEnd()}${CONFLICT_SUFFIX}`;

export const UNREADABLE = "This design couldn't be read, so it wasn't saved to your account.";
export const IMAGES_MISSING_HERE = "Some images in this design are missing from this browser, so it wasn't saved to your account.";

type Failure = { kind: "transient" } | { kind: "signed-out" } | { kind: "problem"; message: string };

/** Network down, rate limit and server errors are retried; 401 ends the session; anything else is a problem with this design. */
function classify(error: unknown): Failure {
  if (error instanceof DesignsError) {
    if (error.status === 401) return { kind: "signed-out" };
    if (error.status === 0 || error.status === 429 || error.status >= 500) return { kind: "transient" };
    return { kind: "problem", message: error.message };
  }
  return { kind: "transient" };
}

const savedAtOf = (project: unknown): string | undefined =>
  typeof project === "object" && project !== null && typeof (project as { savedAt?: unknown }).savedAt === "string" ? (project as { savedAt: string }).savedAt : undefined;

export function createSyncEngine(options: SyncEngineOptions): SyncEngine {
  const { client, imagesClient, storage, images, records, accountId } = options;
  const delay = options.delay ?? SYNC_DELAY_MS;
  const backoff = options.backoff ?? SYNC_BACKOFF_MS;
  const isOpen = options.isOpen ?? (() => false);

  let stopped = false;
  let offline = false;
  let attempt = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  /** Drafts only in this browser when the engine started: they wait for the upload offer. */
  const heldBack = new Set<string>();
  /**
   * Drafts written while `start` decides what is held back: they were written with this
   * account signed in, so they belong to it (like `ownWrites`), even when `start` read the
   * drafts before the note's record.
   */
  let starting = true;
  const notedWhileStarting = new Set<string>();
  /** Saved again since its upload started (the upload then leaves it dirty). */
  const edited = new Set<string>();
  const thumbnailEdited = new Set<string>();

  const mine = (record: SyncRecord | null | undefined): SyncRecord | null => (record && record.accountId === accountId ? record : null);
  const fresh = (): SyncRecord => ({ accountId, revision: null, dirty: true, thumbnailDirty: false, deleted: false });

  // Record changes are read-modify-write, one at a time, so an upload finishing never overwrites a newer note.
  let recordChain: Promise<void> = Promise.resolve();
  function change(id: string, update: (current: SyncRecord | null) => SyncRecord | null): Promise<void> {
    const next = recordChain.then(async () => {
      const current = mine(await records.get(id));
      const updated = update(current);
      if (updated === current) return;
      if (updated) await records.put(id, updated);
      else if (current) await records.remove(id);
    });
    recordChain = next.catch(() => undefined);
    return next;
  }

  // Network work (uploads, downloads) runs one piece at a time.
  let workChain: Promise<void> = Promise.resolve();
  function exclusive(work: () => Promise<void>): Promise<void> {
    const next = workChain.then(work);
    workChain = next.catch(() => undefined);
    return next;
  }

  function schedule(ms = delay): void {
    if (stopped) return;
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      void process();
    }, ms);
  }

  async function publish(): Promise<void> {
    if (stopped) return;
    let drafts;
    let all;
    try {
      [drafts, all] = await Promise.all([storage.list(), records.all()]);
    } catch {
      return;
    }
    if (stopped) return;
    const byId = new Map(all);
    const designs: Record<string, DesignSyncState> = {};
    for (const draft of drafts) {
      const record = mine(byId.get(draft.id));
      if (!record) designs[draft.id] = { state: "local" };
      else if (record.problem) designs[draft.id] = { state: "problem", message: record.problem };
      else if (record.dirty || record.revision === null) designs[draft.id] = { state: offline ? "offline" : "pending" };
      else designs[draft.id] = { state: "synced" };
    }
    useSyncStatus.setState({ active: true, offline, designs });
  }

  // --- Downloads -----------------------------------------------------------

  /** The account's design, validated like a file being opened (its images aren't loaded); null when invalid. */
  const readDownloaded = (stored: StoredDesign): StoredProject | null => readStoredProject(JSON.stringify(stored.project));

  /** Fetches the images of a downloaded design that this browser lacks. Best effort: opening the design tries again. */
  async function fetchImages(refs: Map<string, string>): Promise<void> {
    for (const hash of new Set(refs.values())) {
      if (stopped) return;
      try {
        if (await images.has(hash)) continue;
        const image = await imagesClient.download(hash);
        if (!image || (await sha256Hex(await bytesOf(image))) !== hash) continue;
        await images.put(hash, image);
      } catch {
        return; // offline or refused: later
      }
    }
  }

  /** Writes the account's version as this browser's draft; false when it isn't a valid design. */
  async function writeDownloaded(id: string, stored: StoredDesign): Promise<boolean> {
    const read = readDownloaded(stored);
    if (!read || read.document.id !== id) return false;
    await storage.save(summaryOf(read.document), writeStoredProject(read, savedAtOf(stored.project)));
    await fetchImages(read.refs);
    if (stored.summary.hasThumbnail) {
      const image = await client.thumbnail(id);
      if (image) await storage.saveThumbnail(id, image);
    }
    edited.delete(id);
    thumbnailEdited.delete(id);
    heldBack.delete(id);
    await change(id, () => ({ accountId, revision: stored.summary.revision, dirty: false, thumbnailDirty: false, deleted: false }));
    await options.onReplaced?.(id, false);
    return true;
  }

  async function download(id: string): Promise<boolean> {
    const stored = await client.get(id);
    return stored ? writeDownloaded(id, stored) : false;
  }

  /** The account's current version, kept beside this browser's as "Name (conflicted copy)". Its revision, or null when it's gone. */
  async function keepAccountCopy(id: string): Promise<number | null> {
    const stored = await client.get(id);
    if (!stored) return null;
    const read = readDownloaded(stored);
    if (read) {
      const copy: CanvasDocument = { ...read.document, id: createId(), name: conflictName(read.document.name) };
      await storage.save(summaryOf(copy), writeStoredProject({ document: copy, refs: read.refs }));
      await fetchImages(read.refs);
      if (stored.summary.hasThumbnail) {
        const image = await client.thumbnail(id);
        if (image) await storage.saveThumbnail(copy.id, image);
      }
      await change(copy.id, () => ({ ...fresh(), thumbnailDirty: stored.summary.hasThumbnail }));
      await options.onChanged?.();
    }
    return stored.summary.revision;
  }

  // --- Uploads -------------------------------------------------------------

  const uploaded = (id: string, revision: number) => change(id, (current) => current && { ...current, revision, dirty: edited.has(id), problem: undefined });

  async function upload(id: string, record: SyncRecord): Promise<void> {
    edited.delete(id);
    const text = await storage.load(id);
    if (text === null) {
      // The draft went away meanwhile; a removal note follows (or came) for a saved one.
      await change(id, (current) => (current && current.revision === null ? null : current && { ...current, dirty: false }));
      return;
    }
    const read = readStoredProject(text);
    if (!read) {
      await change(id, (current) => current && { ...current, problem: UNREADABLE });
      return;
    }
    // A draft from before P-5 still embeds its images: upload it packed.
    const packed = await packProject(text, images);
    await uploadImages(packed);
    // The packed form (version 4): the server checks it as an envelope only.
    const project = JSON.parse(packed) as ProjectFile;
    try {
      const summary = record.revision === null ? await client.create(id, project) : await client.update(id, project, record.revision);
      await uploaded(id, summary.revision);
    } catch (error) {
      if (!(error instanceof DesignConflictError)) throw error;
      if (record.revision === null) await linkExisting(id, read.document);
      else {
        // Saved somewhere else first: keep that version as a copy, then save this one over the original.
        const current = await keepAccountCopy(id);
        await change(id, (latest) => latest && { ...latest, revision: current, dirty: true });
      }
    }
  }

  /** Uploads the design's images the account doesn't have yet, before the design itself. */
  async function uploadImages(packed: string): Promise<void> {
    const hashes = imageHashes(packed);
    if (hashes.length === 0) return;
    for (const hash of await imagesClient.missing(hashes)) {
      if (stopped) return;
      const image = await images.get(hash);
      if (!image) throw new DesignsError(IMAGES_MISSING_HERE, 422);
      await imagesClient.upload(hash, image);
    }
  }

  /** A create found the id already in the account (the same design, e.g. after switching accounts): the newer edit wins. */
  async function linkExisting(id: string, local: CanvasDocument): Promise<void> {
    const stored = await client.get(id);
    if (!stored) return; // deleted meanwhile: the create is retried
    if (stored.summary.updatedAt > local.updatedAt && !isOpen(id)) await writeDownloaded(id, stored);
    else if (stored.summary.updatedAt === local.updatedAt) await uploaded(id, stored.summary.revision);
    else await change(id, (current) => current && { ...current, revision: stored.summary.revision, dirty: true });
  }

  async function uploadThumbnail(id: string, record: SyncRecord): Promise<void> {
    if (record.revision === null) {
      await change(id, (current) => current && { ...current, dirty: true });
      return;
    }
    thumbnailEdited.delete(id);
    const image = await storage.thumbnail(id);
    try {
      if (image) await client.putThumbnail(id, image);
    } catch (error) {
      // A refused thumbnail (too large, design gone) isn't worth stopping for; the next one may do.
      if (classify(error).kind !== "problem") throw error;
    }
    await change(id, (current) => current && { ...current, thumbnailDirty: thumbnailEdited.has(id) });
  }

  async function removeRemote(id: string): Promise<void> {
    try {
      await client.remove(id);
    } catch (error) {
      if (!(error instanceof DesignsError && error.status === 404)) throw error;
    }
    await change(id, (current) => (current?.deleted ? null : current));
  }

  async function step(id: string, record: SyncRecord): Promise<void> {
    try {
      if (record.deleted) await removeRemote(id);
      else if (record.dirty) await upload(id, record);
      else await uploadThumbnail(id, record);
    } catch (error) {
      const failure = classify(error);
      if (failure.kind !== "problem") throw error;
      await change(id, (current) => current && { ...current, problem: failure.message });
    }
  }

  function failed(error: unknown): void {
    const failure = classify(error);
    if (failure.kind === "signed-out") {
      options.onSignedOut?.();
      return;
    }
    offline = true;
    schedule(backoff[Math.min(attempt, backoff.length - 1)]);
    attempt += 1;
  }

  function process(): Promise<void> {
    return exclusive(async () => {
      if (stopped) return;
      try {
        let steps = 0;
        for (; steps < MAX_STEPS && !stopped; steps++) {
          const next = (await records.all()).find(([, record]) => record.accountId === accountId && !record.problem && (record.dirty || record.thumbnailDirty || record.deleted));
          if (!next) break;
          await step(next[0], next[1]);
        }
        if (steps === MAX_STEPS) schedule();
        attempt = 0;
        offline = false;
      } catch (error) {
        failed(error);
      } finally {
        await publish();
      }
    });
  }

  function pull(): Promise<void> {
    return exclusive(async () => {
      if (stopped) return;
      let changed = false;
      try {
        const remote = await client.list();
        const local = new Map((await storage.list()).map((draft) => [draft.id, draft]));
        const all = new Map(await records.all());
        for (const summary of remote) {
          const id = summary.id;
          const record = mine(all.get(id));
          const here = local.get(id);
          if (record?.deleted || isOpen(id)) continue;
          if (!here) {
            changed = (await download(id)) || changed;
          } else if (!record || record.revision === null) {
            // The same design, not linked to this account here yet: the newer edit wins.
            heldBack.delete(id);
            if (summary.updatedAt > here.updatedAt) changed = (await download(id)) || changed;
            else await change(id, (current) => ({ ...(current ?? fresh()), revision: summary.revision, dirty: summary.updatedAt !== here.updatedAt, deleted: false }));
          } else if (summary.revision > record.revision && !record.dirty) {
            changed = (await download(id)) || changed;
          }
          // Newer in the account but changed here too: the upload meets a 409 and keeps both.
        }
        const remoteIds = new Set(remote.map((summary) => summary.id));
        for (const [id, stored] of all) {
          const record = mine(stored);
          if (!record || record.revision === null || record.deleted || remoteIds.has(id)) continue;
          if (record.dirty) {
            // Deleted elsewhere but changed here: save it again as a new design.
            await change(id, (current) => current && { ...current, revision: null });
          } else if (!isOpen(id)) {
            await storage.remove(id);
            await change(id, () => null);
            await options.onReplaced?.(id, true);
            changed = true;
          }
        }
        offline = false;
      } catch (error) {
        const failure = classify(error);
        if (failure.kind === "signed-out") options.onSignedOut?.();
        else offline = failure.kind === "transient";
      } finally {
        if (changed) await options.onChanged?.();
        await publish();
      }
      schedule();
    });
  }

  return {
    async start(ownWrites = []) {
      const all = new Map(await records.all());
      for (const draft of await storage.list()) if (!mine(all.get(draft.id))) heldBack.add(draft.id);
      for (const id of ownWrites) notedWhileStarting.add(id);
      // A live Set: notes arriving during this loop are visited too.
      for (const id of notedWhileStarting) {
        if (!heldBack.delete(id)) continue;
        await change(id, (current) => current ?? { ...fresh(), thumbnailDirty: true });
      }
      starting = false;
      notedWhileStarting.clear();
      await pull();
      await process();
    },
    async noteSaved(id) {
      if (stopped) return;
      if (starting) notedWhileStarting.add(id);
      if (heldBack.has(id)) return;
      edited.add(id);
      await change(id, (current) => (current ? { ...current, dirty: true, deleted: false, problem: undefined } : fresh()));
      await publish();
      schedule();
    },
    async noteThumbnail(id) {
      if (stopped) return;
      if (starting) notedWhileStarting.add(id);
      if (heldBack.has(id)) return;
      thumbnailEdited.add(id);
      await change(id, (current) => (current ? { ...current, thumbnailDirty: true } : { ...fresh(), thumbnailDirty: true }));
      schedule();
    },
    async noteRemoved(id) {
      if (stopped) return;
      heldBack.delete(id);
      edited.delete(id);
      await change(id, (current) => (current && current.revision !== null ? { ...current, deleted: true, dirty: false, thumbnailDirty: false, problem: undefined } : null));
      await publish();
      schedule();
    },
    pull,
    flush() {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      return process();
    },
    retryNow() {
      attempt = 0;
      schedule(0);
    },
    localOnly: () => [...heldBack],
    async uploadLocalDrafts() {
      const ids = [...heldBack];
      heldBack.clear();
      for (const id of ids) await change(id, () => ({ ...fresh(), thumbnailDirty: true }));
      await publish();
      schedule(0);
    },
    stop() {
      stopped = true;
      if (timer !== null) clearTimeout(timer);
      timer = null;
    },
  };
}
