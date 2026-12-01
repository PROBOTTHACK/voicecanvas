import type { DraftStorage } from "../persistence/storage";

/** What the sync engine wants to hear about local writes. */
export interface SyncNotes {
  noteSaved(id: string): Promise<void>;
  noteThumbnail(id: string): Promise<void>;
  noteRemoved(id: string): Promise<void>;
}

/**
 * The drafts' storage with sync (P-4): every write goes to this browser first,
 * exactly as before, then the engine for the signed-in account (if any) is
 * told, and uploads in the background. Signed out, it is the inner storage.
 * A failed note never fails the local write.
 */
export function syncingStorage(inner: DraftStorage, notes: () => SyncNotes | null): DraftStorage {
  const tell = async (note: (engine: SyncNotes) => Promise<void>) => {
    const engine = notes();
    if (engine) await note(engine).catch(() => undefined);
  };
  return {
    list: () => inner.list(),
    load: (id) => inner.load(id),
    thumbnail: (id) => inner.thumbnail(id),
    async save(summary, text) {
      await inner.save(summary, text);
      await tell((engine) => engine.noteSaved(summary.id));
    },
    async remove(id) {
      await inner.remove(id);
      await tell((engine) => engine.noteRemoved(id));
    },
    async saveThumbnail(id, image) {
      await inner.saveThumbnail(id, image);
      await tell((engine) => engine.noteThumbnail(id));
    },
  };
}
