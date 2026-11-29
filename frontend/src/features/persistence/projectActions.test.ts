import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createInitialEditorState, selectSaveStatus, useEditorStore } from "../../store/editorStore";
import { dispatchCommand, loadDocument, undo } from "../commands/dispatch";
import { setSelection } from "../selection/selection";
import type { OpenOutcome, ProjectFileHandle, SaveOutcome } from "./fileAccess";
import { configureDrafts, flushAutosave, openDraft, startAutosave } from "./drafts";
import { newProject, openProject, saveProject, useProjectMessage, type ProjectFiles } from "./projectActions";
import { parseProject, serializeProject } from "./projectFile";
import { richDocument } from "./richDocument.fixture";
import { memoryStorage, summaryOf } from "./storage";

const state = () => useEditorStore.getState();
const status = () => selectSaveStatus(state());
const createRect = () => dispatchCommand({ command: { operation: "shape.create", parameters: { shape: "rectangle" } }, origin: "ui" }).targetIds[0];

/** Fake file system: a file handle that records what was written, a picker that returns `toOpen`. */
function fakeFiles(toOpen: OpenOutcome = { kind: "cancelled" }) {
  const writes: { text: string; name: string; viaHandle: boolean }[] = [];
  const handle: ProjectFileHandle = { name: "picked.vcanvas", createWritable: async () => ({ write: async () => {}, close: async () => {} }), getFile: async () => new File([], "x") };
  const files: ProjectFiles = {
    save: async (text, name, current): Promise<SaveOutcome> => {
      writes.push({ text, name, viaHandle: current !== null });
      return { kind: "saved", handle };
    },
    open: async () => toOpen,
  };
  return { files, writes, handle };
}

describe("project actions", () => {
  let storage: ReturnType<typeof memoryStorage>;
  beforeEach(() => {
    useEditorStore.setState(createInitialEditorState(), true);
    useProjectMessage.setState({ message: null });
    storage = memoryStorage();
    configureDrafts({ storage });
  });

  it("Save writes the project; the second Save goes to the same file; Save As asks again", async () => {
    const { files, writes } = fakeFiles();
    createRect();
    dispatchCommand({ command: { operation: "document.rename", parameters: { name: "Poster" } }, origin: "ui" });
    expect(status()).toBe("never-saved");
    expect(await saveProject({}, files)).toEqual({ status: "success" });
    expect(writes[0]).toMatchObject({ name: "Poster.vcanvas", viaHandle: false });
    expect(parseProject(writes[0].text)).toEqual({ ok: true, value: state().document });
    expect(status()).toBe("saved");
    await saveProject({}, files);
    expect(writes[1].viaHandle).toBe(true);
    await saveProject({ as: true }, files);
    expect(writes[2].viaHandle).toBe(false);
  });

  it("the file handle belongs to its design: another design's Save asks for a file", async () => {
    const { files, writes } = fakeFiles();
    createRect();
    await saveProject({}, files);
    loadDocument(richDocument(), { saved: false });
    await saveProject({}, files);
    expect(writes.map((write) => write.viaHandle)).toEqual([false, false]);
  });

  it("status: an edit makes it unsaved; undo back to the save point reads saved", async () => {
    const { files } = fakeFiles();
    createRect();
    await saveProject({}, files);
    createRect();
    expect(status()).toBe("unsaved");
    undo();
    expect(status()).toBe("saved");
  });

  it("Open replaces the project without asking: same document (same ID), fresh history and selection, saved, kept as its draft", async () => {
    const doc = richDocument();
    const { files } = fakeFiles({ kind: "opened", text: serializeProject(doc), handle: null });
    setSelection([createRect()]);
    const result = await openProject(files);
    expect(result).toEqual({ status: "success" });
    expect(state().document).toEqual(doc);
    expect(state().history.past).toHaveLength(0);
    expect(state().selectedObjectIds).toEqual([]);
    expect(status()).toBe("saved");
    expect(parseProject(storage.files.get(doc.id)!)).toEqual({ ok: true, value: doc });
  });

  it("a broken file is refused with its message and changes nothing", async () => {
    const before = state().document;
    const { files } = fakeFiles({ kind: "opened", text: '{"format":"voicecanvas","version":1,"document":{}}', handle: null });
    const result = await openProject(files);
    expect(result).toMatchObject({ status: "rejected", message: expect.stringMatching(/^This file isn't a valid VoiceCanvas project/) });
    expect(useProjectMessage.getState().message).toMatch(/isn't a valid VoiceCanvas project/);
    expect(state().document).toBe(before);
    expect(storage.files.size).toBe(0);
  });

  it("New starts an empty design without asking; the previous one stays as a draft", async () => {
    const stop = startAutosave();
    createRect();
    const previous = state().document;
    expect(await newProject()).toEqual({ status: "success" });
    expect(state().document.objects).toHaveLength(0);
    expect(state().history.past).toHaveLength(0);
    await flushAutosave();
    expect(parseProject(storage.files.get(previous.id)!)).toEqual({ ok: true, value: previous });
    expect(storage.files.has(state().document.id)).toBe(true);
    stop();
  });
});

describe("autosave", () => {
  let storage: ReturnType<typeof memoryStorage>;
  const thumbnail = vi.fn(async () => new Blob(["png"], { type: "image/png" }));
  beforeEach(() => {
    useEditorStore.setState(createInitialEditorState(), true);
    storage = memoryStorage();
    thumbnail.mockClear();
    configureDrafts({ storage, thumbnail });
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  it("stores the latest document under its own ID after changes settle (debounced), then its thumbnail", async () => {
    const stop = startAutosave({ delay: 800, thumbnailDelay: 2000 });
    createRect();
    vi.advanceTimersByTime(400);
    createRect();
    vi.advanceTimersByTime(799);
    expect(storage.files.size).toBe(0);
    vi.advanceTimersByTime(1);
    await vi.advanceTimersByTimeAsync(0);
    const { document } = state();
    expect(parseProject(storage.files.get(document.id)!)).toEqual({ ok: true, value: document });
    expect(await storage.list()).toEqual([summaryOf(document)]);
    expect(thumbnail).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1200);
    expect(thumbnail).toHaveBeenCalledWith(document);
    expect(storage.thumbnails.has(document.id)).toBe(true);
    stop();
  });

  it("opening a draft isn't an edit: its file isn't rewritten, only its thumbnail refreshed; flushAutosave writes at once", async () => {
    const doc = richDocument();
    storage = memoryStorage([{ summary: summaryOf(doc), text: serializeProject(doc, "2026-01-01T00:00:00.000Z") }]);
    configureDrafts({ storage, thumbnail });
    const stop = startAutosave();
    const saved = storage.files.get(doc.id);
    expect(await openDraft(doc.id)).toBe(true);
    await vi.advanceTimersByTimeAsync(5000);
    expect(storage.files.get(doc.id)).toBe(saved);
    expect(thumbnail).toHaveBeenCalledTimes(1);
    createRect();
    await flushAutosave();
    expect(parseProject(storage.files.get(doc.id)!)).toEqual({ ok: true, value: state().document });
    stop();
  });

  it("opens a stored draft; a missing or broken one changes nothing", async () => {
    const doc = richDocument();
    storage = memoryStorage([{ summary: summaryOf(doc), text: serializeProject(doc) }]);
    configureDrafts({ storage });
    expect(await openDraft(doc.id)).toBe(true);
    expect(state().document).toEqual(doc);
    expect(status()).toBe("never-saved");
    useEditorStore.setState(createInitialEditorState(), true);
    const before = state().document;
    await storage.save({ ...summaryOf(doc), id: "broken" }, "garbage");
    expect(await openDraft("broken")).toBe(false);
    expect(await openDraft("missing")).toBe(false);
    expect(state().document).toBe(before);
  });
});
