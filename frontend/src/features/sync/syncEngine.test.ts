import { afterEach, describe, expect, it, vi } from "vitest";
import type { CanvasDocument } from "../../types/document";
import { createEmptyDocument } from "../document/createDocument";
import { parseProject, serializeProject, type ProjectFile } from "../persistence/projectFile";
import { memoryStorage, memorySyncStore, summaryOf } from "../persistence/storage";
import { fakeDesignsServer } from "./fakeDesigns.fixture";
import { conflictName, createSyncEngine, type SyncEngine, type SyncEngineOptions } from "./syncEngine";
import { createInitialSyncStatus, useSyncStatus } from "./syncStatus";

const ACCOUNT = "a-1";
const running: SyncEngine[] = [];

afterEach(() => {
  for (const engine of running.splice(0)) engine.stop();
  useSyncStatus.setState(createInitialSyncStatus(), true);
  vi.useRealTimers();
});

function doc(id: string, name = "Poster", updatedAt = "2026-12-01T10:00:00.000Z"): CanvasDocument {
  return { ...createEmptyDocument(), id, name, createdAt: "2026-12-01T09:00:00.000Z", updatedAt };
}
const project = (document: CanvasDocument) => JSON.parse(serializeProject(document, "2026-12-01T10:00:00.000Z")) as ProjectFile;

function setup(overrides: Partial<SyncEngineOptions> = {}) {
  const server = fakeDesignsServer();
  const storage = memoryStorage();
  const records = memorySyncStore();
  const open = new Set<string>();
  const replaced: [string, boolean][] = [];
  const engine = createSyncEngine({
    client: server.client,
    storage,
    records,
    accountId: ACCOUNT,
    // Long quiet time: the tests upload with `flush`, timers never fire on their own.
    delay: 60_000,
    isOpen: (id) => open.has(id),
    onReplaced: (id, removed) => void replaced.push([id, removed]),
    ...overrides,
  });
  running.push(engine);
  const save = async (document: CanvasDocument) => {
    await storage.save(summaryOf(document), serializeProject(document));
    await engine.noteSaved(document.id);
  };
  const local = async (id: string) => {
    const text = await storage.load(id);
    if (text === null) return null;
    const parsed = parseProject(text);
    return parsed.ok ? parsed.value : null;
  };
  const state = (id: string) => useSyncStatus.getState().designs[id]?.state;
  return { server, storage, records, engine, open, replaced, save, local, state };
}

describe("uploads", () => {
  it("creates a new design, then updates it with its revision", async () => {
    const { server, engine, save, state, records } = setup();
    await engine.start();
    await save(doc("d1"));
    expect(state("d1")).toBe("pending");
    await engine.flush();
    expect(server.designs.get("d1")?.revision).toBe(1);
    expect(state("d1")).toBe("synced");

    await save(doc("d1", "Poster v2", "2026-12-01T11:00:00.000Z"));
    await engine.flush();
    expect(server.calls).toContain("update d1 @1");
    expect(server.designs.get("d1")).toMatchObject({ revision: 2, project: { document: { name: "Poster v2" } } });
    expect(records.records.get("d1")).toMatchObject({ accountId: ACCOUNT, revision: 2, dirty: false });
  });

  it("uploads the thumbnail after the design", async () => {
    const { server, storage, engine, save } = setup();
    await engine.start();
    await save(doc("d1"));
    const png = new Blob(["png"], { type: "image/png" });
    await storage.saveThumbnail("d1", png);
    await engine.noteThumbnail("d1");
    await engine.flush();
    expect(server.calls.filter((call) => call.startsWith("create") || call.startsWith("putThumbnail"))).toEqual(["create d1", "putThumbnail d1"]);
    expect(server.designs.get("d1")?.thumbnail).toBe(png);
  });

  it("a conflict keeps the account's version as a conflicted copy and saves this one over the original", async () => {
    const { server, storage, engine, save, local } = setup();
    await engine.start();
    await save(doc("d1"));
    await engine.flush();
    server.editElsewhere("d1", (p) => ({ ...p, document: { ...p.document, name: "Changed elsewhere" } }));
    await save(doc("d1", "Changed here", "2026-12-01T12:00:00.000Z"));
    await engine.flush();

    // Nothing lost: this browser's version is the original, the other one a copy; both are in the account.
    expect(server.designs.get("d1")).toMatchObject({ revision: 3, project: { document: { name: "Changed here" } } });
    const drafts = await storage.list();
    expect(drafts.map((draft) => draft.name).sort()).toEqual(["Changed elsewhere (conflicted copy)", "Changed here"]);
    const copyId = drafts.find((draft) => draft.id !== "d1")!.id;
    expect((await local(copyId))?.name).toBe("Changed elsewhere (conflicted copy)");
    expect(server.designs.get(copyId)?.project.document.name).toBe("Changed elsewhere (conflicted copy)");
    expect(server.calls).toContain("update d1 @1");
    expect(server.calls).toContain("update d1 @2");
  });

  it("deleting a saved design removes it from the account; already gone counts as done", async () => {
    const { server, storage, engine, save, records } = setup();
    await engine.start();
    await save(doc("d1"));
    await save(doc("d2"));
    await engine.flush();
    await storage.remove("d1");
    await engine.noteRemoved("d1");
    server.designs.delete("d2");
    await storage.remove("d2");
    await engine.noteRemoved("d2");
    await engine.flush();
    expect(server.designs.has("d1")).toBe(false);
    expect(records.records.size).toBe(0);
  });

  it("a design never uploaded is just forgotten when deleted", async () => {
    const { server, storage, engine, save, records } = setup();
    await engine.start();
    await save(doc("d1"));
    await storage.remove("d1");
    await engine.noteRemoved("d1");
    await engine.flush();
    expect(server.calls.some((call) => call.includes("d1"))).toBe(false);
    expect(records.records.size).toBe(0);
  });
});

describe("downloads", () => {
  it("downloads designs this browser doesn't have, thumbnail included", async () => {
    const { server, engine, local, state, storage } = setup();
    server.put(project(doc("d1", "From the account")), 4);
    server.designs.get("d1")!.thumbnail = new Blob(["thumb"], { type: "image/png" });
    await engine.start();
    expect((await local("d1"))?.name).toBe("From the account");
    expect(await storage.thumbnail("d1")).not.toBeNull();
    expect(state("d1")).toBe("synced");
    expect(server.calls.some((call) => call.startsWith("create") || call.startsWith("update"))).toBe(false);
  });

  it("replaces an unchanged copy when the account has a newer revision, but never the open design", async () => {
    const { server, engine, save, local, open, replaced } = setup();
    await engine.start();
    await save(doc("d1"));
    await engine.flush();
    server.editElsewhere("d1", (p) => ({ ...p, document: { ...p.document, name: "Newer" } }));
    open.add("d1");
    await engine.pull();
    expect((await local("d1"))?.name).toBe("Poster");
    open.delete("d1");
    await engine.pull();
    expect((await local("d1"))?.name).toBe("Newer");
    expect(replaced).toEqual([["d1", false]]);
  });

  it("deleted elsewhere: removed here when unchanged, saved again when changed here", async () => {
    const { server, engine, save, local } = setup();
    await engine.start();
    await save(doc("d1"));
    await save(doc("d2"));
    await engine.flush();
    server.designs.clear();
    await save(doc("d2", "Edited", "2026-12-01T12:00:00.000Z")); // d2 changed here, not yet uploaded
    await engine.pull();
    expect(await local("d1")).toBeNull();
    await engine.flush();
    expect(server.designs.get("d2")?.project.document.name).toBe("Edited");
    expect(server.calls.filter((call) => call === "create d2")).toHaveLength(2);
  });

  it("skips a stored design that isn't valid", async () => {
    const { server, engine, local } = setup();
    const bad = project(doc("d1"));
    (bad.document as unknown as { width: number }).width = -5;
    server.put(bad);
    await engine.start();
    expect(await local("d1")).toBeNull();
  });
});

describe("drafts only in this browser", () => {
  it("wait for the upload offer; accepting uploads them", async () => {
    const { server, storage, engine, save, state } = setup();
    await storage.save(summaryOf(doc("old")), serializeProject(doc("old")));
    await engine.start();
    expect(engine.localOnly()).toEqual(["old"]);
    expect(state("old")).toBe("local");
    await save(doc("old", "Edited")); // still held back
    await engine.flush();
    expect(server.designs.has("old")).toBe(false);
    await engine.uploadLocalDrafts();
    await engine.flush();
    expect(server.designs.get("old")?.project.document.name).toBe("Edited");
    expect(state("old")).toBe("synced");
  });

  it("another account's record doesn't count; the same design in this account links by the newer edit", async () => {
    const { server, storage, records, engine, local, state } = setup();
    for (const [id, updatedAt] of [["older-here", "2026-12-01T08:00:00.000Z"], ["newer-here", "2026-12-01T12:00:00.000Z"]] as const) {
      await storage.save(summaryOf(doc(id, `${id} (here)`, updatedAt)), serializeProject(doc(id, `${id} (here)`, updatedAt)));
      await records.put(id, { accountId: "someone-else", revision: 7, dirty: false, thumbnailDirty: false, deleted: false });
      server.put(project(doc(id, `${id} (account)`, "2026-12-01T10:00:00.000Z")), 3);
    }
    await engine.start();
    expect(engine.localOnly()).toEqual([]);
    expect((await local("older-here"))?.name).toBe("older-here (account)");
    expect(server.designs.get("newer-here")).toMatchObject({ revision: 4, project: { document: { name: "newer-here (here)" } } });
    expect(state("newer-here")).toBe("synced");
  });
});

describe("failures", () => {
  it("offline: waits and retries with backoff, then saves", async () => {
    vi.useFakeTimers();
    const { server, engine, save, state } = setup({ backoff: [1000, 5000] });
    await engine.start();
    await save(doc("d1"));
    server.fail(0, 0);
    await engine.flush();
    expect(state("d1")).toBe("offline");
    expect(useSyncStatus.getState().offline).toBe(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(state("d1")).toBe("offline");
    await vi.advanceTimersByTimeAsync(5000);
    expect(state("d1")).toBe("synced");
    expect(server.designs.has("d1")).toBe(true);
  });

  it("a 401 means the session is gone", async () => {
    const onSignedOut = vi.fn();
    const { server, engine, save } = setup({ onSignedOut });
    await engine.start();
    await save(doc("d1"));
    server.fail(401);
    await engine.flush();
    expect(onSignedOut).toHaveBeenCalledOnce();
  });

  it("a refused design shows the server's message, isn't retried, and is tried again after the next edit", async () => {
    const { server, engine, save, state } = setup();
    await engine.start();
    await save(doc("d1"));
    server.fail(413);
    await engine.flush();
    expect(useSyncStatus.getState().designs.d1).toEqual({ state: "problem", message: "Refused with 413." });
    await engine.flush();
    expect(server.calls.filter((call) => call === "create d1")).toHaveLength(1);
    await save(doc("d1", "Smaller"));
    await engine.flush();
    expect(state("d1")).toBe("synced");
  });

  it("signed-out failures during a download are reported too", async () => {
    const onSignedOut = vi.fn();
    const { server, engine } = setup({ onSignedOut });
    server.fail(401);
    await engine.start();
    expect(onSignedOut).toHaveBeenCalled();
  });
});

it("conflicted copy names stay within the name limit", () => {
  expect(conflictName("Poster")).toBe("Poster (conflicted copy)");
  const long = conflictName("x".repeat(100));
  expect(long.length).toBe(100);
  expect(long.endsWith(" (conflicted copy)")).toBe(true);
});

it("a stopped engine does nothing", async () => {
  const { server, engine, save } = setup();
  await engine.start();
  engine.stop();
  await save(doc("d1"));
  await engine.flush();
  expect(server.designs.size).toBe(0);
});
