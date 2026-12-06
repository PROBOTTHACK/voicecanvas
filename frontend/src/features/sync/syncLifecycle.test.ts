import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createInitialAccountState, useAccountStore } from "../../store/accountStore";
import { createEmptyDocument } from "../document/createDocument";
import { memoryImageStore } from "../images/imageStore";
import { serializeProject } from "../persistence/projectFile";
import { memoryStorage, memorySyncStore, summaryOf, type DraftStorage } from "../persistence/storage";
import { fakeDesignsServer } from "./fakeDesigns.fixture";
import { activeSync, answerUploadOffer, offerKey, startSync, syncNotes } from "./syncLifecycle";
import { syncingStorage, type SyncNotes } from "./syncingStorage";
import { useSyncStatus } from "./syncStatus";

const KIM = { id: "u-1", email: "kim@example.com" };

const draft = (id: string) => {
  const document = { ...createEmptyDocument(), id };
  return { summary: summaryOf(document), text: serializeProject(document) };
};

function offersStore() {
  const values = new Map<string, string>();
  return { values, getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value) };
}

let stop: (() => void) | null = null;
beforeEach(() => useAccountStore.setState(createInitialAccountState(), true));
afterEach(() => {
  stop?.();
  stop = null;
});

function run(storage: DraftStorage = memoryStorage()) {
  const server = fakeDesignsServer();
  const offers = offersStore();
  stop = startSync({ storage, records: memorySyncStore(), images: memoryImageStore(), client: server.client, imagesClient: server.imagesClient, offers, delay: 60_000 });
  return { server, offers, storage };
}

const signIn = () => useAccountStore.setState({ status: "signed-in", account: KIM }, true);

describe("sync lifecycle", () => {
  it("does nothing signed out", () => {
    run();
    useAccountStore.setState({ status: "signed-out" }, true);
    expect(activeSync()).toBeNull();
    expect(useSyncStatus.getState().active).toBe(false);
  });

  it("signing in starts an engine and offers the drafts only in this browser; saving uploads them", async () => {
    const { server, offers } = run(memoryStorage([draft("a"), draft("b")]));
    signIn();
    await vi.waitFor(() => expect(useSyncStatus.getState().offer).toBe(2));
    expect(activeSync()).not.toBeNull();
    await answerUploadOffer(true);
    expect(useSyncStatus.getState().offer).toBe(0);
    expect(offers.values.get(offerKey(KIM.id))).toBe("done");
    await activeSync()!.flush();
    expect([...server.designs.keys()].sort()).toEqual(["a", "b"]);
  });

  it("'Not now' is remembered and the drafts stay in this browser", async () => {
    const { server, offers, storage } = run(memoryStorage([draft("a")]));
    signIn();
    await vi.waitFor(() => expect(useSyncStatus.getState().offer).toBe(1));
    await answerUploadOffer(false);
    expect(offers.values.get(offerKey(KIM.id))).toBe("declined");
    await activeSync()!.flush();
    expect(server.designs.size).toBe(0);
    expect((await storage.list()).map((d) => d.id)).toEqual(["a"]);

    // Signing in again doesn't ask again.
    useAccountStore.setState({ status: "signed-out" }, true);
    signIn();
    await vi.waitFor(() => expect(useSyncStatus.getState().active).toBe(true));
    expect(useSyncStatus.getState().offer).toBe(0);
  });

  it("a design written before the account check answered belongs to the account that signs in", async () => {
    const inner = memoryStorage([draft("old")]);
    const { server } = run(inner);
    const storage = syncingStorage(inner, syncNotes);
    const opened = draft("opened-at-startup");
    await storage.save(opened.summary, opened.text); // the app opening on #/new, still "unknown"
    signIn();
    await vi.waitFor(() => expect(useSyncStatus.getState().offer).toBe(1)); // only "old" is offered
    await activeSync()!.flush();
    expect([...server.designs.keys()]).toEqual(["opened-at-startup"]);
  });

  it("signed out after the check: early writes stay in this browser", async () => {
    const inner = memoryStorage();
    const { server } = run(inner);
    const storage = syncingStorage(inner, syncNotes);
    const opened = draft("x");
    await storage.save(opened.summary, opened.text);
    useAccountStore.setState({ status: "signed-out" }, true);
    signIn();
    await vi.waitFor(() => expect(useSyncStatus.getState().offer).toBe(1));
    expect(server.designs.size).toBe(0);
  });

  it("signing out stops syncing and keeps every draft in this browser", async () => {
    const { storage } = run(memoryStorage([draft("a")]));
    signIn();
    await vi.waitFor(() => expect(useSyncStatus.getState().active).toBe(true));
    useAccountStore.setState({ status: "signed-out" }, true);
    expect(activeSync()).toBeNull();
    expect(useSyncStatus.getState()).toMatchObject({ active: false, offer: 0, designs: {} });
    expect(await storage.list()).toHaveLength(1);
  });
});

describe("syncingStorage", () => {
  it("writes locally first, then tells the engine; signed out it is just the local storage", async () => {
    const inner = memoryStorage();
    const notes: string[] = [];
    let engine: SyncNotes | null = null;
    const storage = syncingStorage(inner, () => engine);
    const { summary, text } = draft("a");
    await storage.save(summary, text);
    expect(notes).toEqual([]);
    engine = {
      noteSaved: async (id) => void notes.push(`saved ${id}:${inner.files.has(id)}`),
      noteThumbnail: async (id) => void notes.push(`thumbnail ${id}`),
      noteRemoved: async (id) => void notes.push(`removed ${id}:${inner.files.has(id)}`),
    };
    await storage.save(summary, text);
    await storage.saveThumbnail("a", new Blob(["x"]));
    await storage.remove("a");
    expect(notes).toEqual(["saved a:true", "thumbnail a", "removed a:false"]);
  });

  it("a failing note never fails the local write", async () => {
    const inner = memoryStorage();
    const storage = syncingStorage(inner, () => ({
      noteSaved: async () => {
        throw new Error("boom");
      },
      noteThumbnail: async () => {},
      noteRemoved: async () => {},
    }));
    const { summary, text } = draft("a");
    await expect(storage.save(summary, text)).resolves.toBeUndefined();
    expect(inner.files.has("a")).toBe(true);
  });
});
