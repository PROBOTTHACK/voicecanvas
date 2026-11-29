import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createInitialEditorState, selectSaveStatus, useEditorStore } from "../../store/editorStore";
import { dispatchCommand, undo } from "../commands/dispatch";
import { setSelection } from "../selection/selection";
import type { OpenOutcome, ProjectFileHandle, SaveOutcome } from "./fileAccess";
import { hasUnsavedChanges, newProject, openProject, restoreAutosave, saveProject, startAutosave, useProjectMessage, type ProjectFiles } from "./projectActions";
import { parseProject, serializeProject } from "./projectFile";
import { richDocument } from "./richDocument.fixture";
import { memoryStorage } from "./storage";

const state = () => useEditorStore.getState();
const status = () => selectSaveStatus(state());
const createRect = () => dispatchCommand({ command: { operation: "shape.create", parameters: { shape: "rectangle" } }, origin: "ui" }).targetIds[0];

/** Fake file system: a file handle that records what was written, a picker that returns `toOpen`. */
function fakeFiles(toOpen: OpenOutcome = { kind: "cancelled" }, confirm = true) {
  const writes: { text: string; name: string; viaHandle: boolean }[] = [];
  const handle: ProjectFileHandle = { name: "picked.vcanvas", createWritable: async () => ({ write: async () => {}, close: async () => {} }), getFile: async () => new File([], "x") };
  const files: ProjectFiles & { asked: number } = {
    asked: 0,
    save: async (text, name, current): Promise<SaveOutcome> => {
      writes.push({ text, name, viaHandle: current !== null });
      return { kind: "saved", handle };
    },
    open: async () => toOpen,
    confirm: () => {
      files.asked += 1;
      return confirm;
    },
  };
  return { files, writes, handle };
}

describe("project actions", () => {
  beforeEach(() => {
    useEditorStore.setState(createInitialEditorState(), true);
    useProjectMessage.setState({ message: null });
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

  it("status: an edit makes it unsaved; undo back to the save point reads saved", async () => {
    const { files } = fakeFiles();
    createRect();
    await saveProject({}, files);
    createRect();
    expect(status()).toBe("unsaved");
    expect(hasUnsavedChanges()).toBe(true);
    undo();
    expect(status()).toBe("saved");
    expect(hasUnsavedChanges()).toBe(false);
  });

  it("Open replaces the project: same document, fresh history and selection, saved", async () => {
    const doc = richDocument();
    const { files } = fakeFiles({ kind: "opened", text: serializeProject(doc), handle: null });
    setSelection([createRect()]);
    const result = await openProject(files);
    expect(result).toEqual({ status: "success" });
    expect(files.asked).toBe(1); // there were unsaved changes
    expect(state().document).toEqual(doc);
    expect(state().history.past).toHaveLength(0);
    expect(state().selectedObjectIds).toEqual([]);
    expect(status()).toBe("saved");
  });

  it("a broken file is refused with its message and changes nothing", async () => {
    const before = state().document;
    const { files } = fakeFiles({ kind: "opened", text: '{"format":"voicecanvas","version":1,"document":{}}', handle: null });
    const result = await openProject(files);
    expect(result).toMatchObject({ status: "rejected", message: expect.stringMatching(/^This file isn't a valid VoiceCanvas project/) });
    expect(useProjectMessage.getState().message).toMatch(/isn't a valid VoiceCanvas project/);
    expect(state().document).toBe(before);
  });

  it("New asks before discarding unsaved changes; declining keeps the project", () => {
    createRect();
    const declined = fakeFiles(undefined, false);
    expect(newProject({}, declined.files)).toEqual({ status: "cancelled" });
    expect(state().document.objects).toHaveLength(1);
    const accepted = fakeFiles(undefined, true);
    expect(newProject({}, accepted.files)).toEqual({ status: "success" });
    expect(state().document.objects).toHaveLength(0);
    expect(state().history.past).toHaveLength(0);
    // Nothing to lose: no question.
    const quiet = fakeFiles(undefined, false);
    expect(newProject({}, quiet.files)).toEqual({ status: "success" });
    expect(quiet.files.asked).toBe(0);
  });
});

describe("autosave", () => {
  beforeEach(() => {
    useEditorStore.setState(createInitialEditorState(), true);
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  it("stores the latest document after changes settle (debounced)", async () => {
    const storage = memoryStorage();
    const stop = startAutosave(storage, 800);
    createRect();
    vi.advanceTimersByTime(400);
    createRect();
    vi.advanceTimersByTime(799);
    expect(storage.current).toBeNull();
    vi.advanceTimersByTime(1);
    await vi.runAllTimersAsync();
    expect(parseProject(storage.current!)).toEqual({ ok: true, value: state().document });
    stop();
  });

  it("restores the autosaved project on startup; a broken autosave is ignored", async () => {
    const doc = richDocument();
    expect(await restoreAutosave(memoryStorage(serializeProject(doc)))).toBe(true);
    expect(state().document).toEqual(doc);
    expect(status()).toBe("never-saved");
    useEditorStore.setState(createInitialEditorState(), true);
    const before = state().document;
    expect(await restoreAutosave(memoryStorage("garbage"))).toBe(false);
    expect(await restoreAutosave(memoryStorage(null))).toBe(false);
    expect(state().document).toBe(before);
  });
});
