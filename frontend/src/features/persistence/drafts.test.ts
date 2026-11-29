import { beforeEach, describe, expect, it } from "vitest";
import { createInitialEditorState, useEditorStore } from "../../store/editorStore";
import { parseRoute, designHash } from "../app/location";
import { dispatchCommand } from "../commands/dispatch";
import { createDraft, configureDrafts, deleteDraft, duplicateDraft, refreshDrafts, relativeTime, renameDraft, startAutosave, useDrafts } from "./drafts";
import { parseProject, serializeProject } from "./projectFile";
import { richDocument } from "./richDocument.fixture";
import { legacyDraft, memoryStorage, summaryOf } from "./storage";

const state = () => useEditorStore.getState();

describe("addresses", () => {
  it("parses Home, a design and a new design; anything else is Home", () => {
    expect(parseRoute("")).toEqual({ screen: "home" });
    expect(parseRoute("#/")).toEqual({ screen: "home" });
    expect(parseRoute("#/new")).toEqual({ screen: "new" });
    expect(parseRoute(designHash("a b/c"))).toEqual({ screen: "editor", id: "a b/c" });
    expect(parseRoute("#/design/")).toEqual({ screen: "home" });
    expect(parseRoute("#/design/%E0%A4%A")).toEqual({ screen: "home" });
    expect(parseRoute("#/elsewhere")).toEqual({ screen: "home" });
  });
});

describe("draft storage", () => {
  it("the legacy autosave becomes a draft; unreadable text is dropped", () => {
    const doc = richDocument();
    const text = serializeProject(doc);
    expect(legacyDraft(text)).toEqual({ summary: summaryOf(doc), text });
    expect(legacyDraft("garbage")).toBeNull();
    expect(legacyDraft(undefined)).toBeNull();
  });

  it("memory storage keeps summaries, files and thumbnails; remove drops all three", async () => {
    const storage = memoryStorage();
    const doc = richDocument();
    await storage.save(summaryOf(doc), "text");
    await storage.saveThumbnail(doc.id, new Blob(["x"]));
    expect([await storage.list(), await storage.load(doc.id), (await storage.thumbnail(doc.id)) !== null]).toEqual([[summaryOf(doc)], "text", true]);
    await storage.remove(doc.id);
    expect([await storage.list(), await storage.load(doc.id), await storage.thumbnail(doc.id)]).toEqual([[], null, null]);
  });
});

describe("draft actions", () => {
  let storage: ReturnType<typeof memoryStorage>;
  beforeEach(() => {
    useEditorStore.setState(createInitialEditorState(), true);
    storage = memoryStorage();
    configureDrafts({ storage });
  });

  it("creates an empty design at a size, open and saved at once; the list is newest first", async () => {
    const id = await createDraft({ width: 794, height: 1123 });
    expect(state().document).toMatchObject({ id, width: 794, height: 1123, objects: [] });
    expect(state().history.past).toHaveLength(0);
    expect(parseProject(storage.files.get(id)!)).toEqual({ ok: true, value: state().document });
    const older = { ...richDocument(), updatedAt: "2000-01-01T00:00:00.000Z" };
    await storage.save(summaryOf(older), serializeProject(older));
    expect((await refreshDrafts()).map((draft) => draft.id)).toEqual([id, older.id]);
    expect(useDrafts.getState()).toMatchObject({ loaded: true, drafts: [{ id }, { id: older.id }] });
  });

  it("duplicates a draft under a new ID with the same content and its thumbnail", async () => {
    const doc = richDocument();
    await storage.save(summaryOf(doc), serializeProject(doc));
    await storage.saveThumbnail(doc.id, new Blob(["png"]));
    const copyId = (await duplicateDraft(doc.id, "2026-02-02T00:00:00.000Z"))!;
    expect(copyId).not.toBe(doc.id);
    const copy = parseProject(storage.files.get(copyId)!);
    expect(copy).toEqual({ ok: true, value: { ...doc, id: copyId, name: `${doc.name} (copy)`, createdAt: "2026-02-02T00:00:00.000Z", updatedAt: "2026-02-02T00:00:00.000Z" } });
    expect(storage.thumbnails.has(copyId)).toBe(true);
    expect(await duplicateDraft("missing")).toBeNull();
    const long = { ...doc, id: "long", name: "x".repeat(100) };
    await storage.save(summaryOf(long), serializeProject(long));
    const longCopy = parseProject(storage.files.get((await duplicateDraft("long"))!)!);
    expect(longCopy.ok && longCopy.value.name).toBe(`${"x".repeat(93)} (copy)`);
  });

  it("renames a stored draft (trimmed; empty refused); the design open in the editor is renamed as an edit", async () => {
    const doc = richDocument();
    await storage.save(summaryOf(doc), serializeProject(doc));
    expect(await renameDraft(doc.id, "  Summer  ", "2026-03-03T00:00:00.000Z")).toEqual({ status: "success" });
    const renamed = parseProject(storage.files.get(doc.id)!);
    expect(renamed.ok && [renamed.value.name, renamed.value.updatedAt]).toEqual(["Summer", "2026-03-03T00:00:00.000Z"]);
    expect(await renameDraft(doc.id, "   ")).toEqual({ status: "rejected", message: "The design's name can't be empty." });
    expect(await renameDraft("missing", "A")).toEqual({ status: "rejected", message: "That design couldn't be found." });

    const stop = startAutosave();
    const id = await createDraft();
    dispatchCommand({ command: { operation: "shape.create", parameters: { shape: "rectangle" } }, origin: "ui" });
    expect(await renameDraft(id, "Open one")).toEqual({ status: "success" });
    expect(state().document.name).toBe("Open one");
    expect(state().history.past.at(-1)?.operation).toBe("document.rename");
    const stored = parseProject(storage.files.get(id)!);
    expect(stored.ok && stored.value).toEqual(state().document);
    stop();
  });

  it("deletes a draft; deleting the open design lets go of it", async () => {
    const id = await createDraft();
    await deleteDraft(id);
    expect(storage.files.has(id)).toBe(false);
    expect(state().document.id).not.toBe(id);
    expect(useDrafts.getState().drafts).toEqual([]);
  });

  it("relative times", () => {
    const now = new Date("2026-11-29T12:00:00Z");
    expect(relativeTime("2026-11-29T11:59:30Z", now)).toBe("just now");
    expect(relativeTime("2026-11-29T11:55:00Z", now)).toBe("5 min ago");
    expect(relativeTime("2026-11-29T09:00:00Z", now)).toBe("3 h ago");
    expect(relativeTime("2026-11-28T09:00:00Z", now)).toBe("yesterday");
    expect(relativeTime("2026-11-02T12:00:00Z", now)).toBe("Nov 2");
    expect(relativeTime("2025-11-02T12:00:00Z", now)).toBe("Nov 2, 2025");
  });
});
