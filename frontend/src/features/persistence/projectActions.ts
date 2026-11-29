import { create } from "zustand";
import { useEditorStore, selectSaveStatus } from "../../store/editorStore";
import { loadDocument, markSaved } from "../commands/dispatch";
import { createEmptyDocument } from "../document/createDocument";
import { openFile, saveFile, type ProjectFileHandle } from "./fileAccess";
import { parseProject, projectFileName, serializeProject } from "./projectFile";
import type { ProjectStorage } from "./storage";

/*
 * Project actions: Save / Save As / Open / New, and the browser autosave.
 * Opening and New replace the document through the dispatcher's
 * `loadDocument` (not an edit: history starts fresh). The file handle (where
 * Save writes again without asking) is UI state kept here, never in the
 * document or the autosave.
 */

let fileHandle: ProjectFileHandle | null = null;

/** The last Save/Open problem, shown under the header until the next success (UI state). */
export const useProjectMessage = create<{ message: string | null }>()(() => ({ message: null }));
const report = (result: ProjectActionResult): ProjectActionResult => {
  if (result.status === "rejected") useProjectMessage.setState({ message: result.message });
  else if (result.status === "success") useProjectMessage.setState({ message: null });
  return result;
};
export const dismissProjectMessage = () => useProjectMessage.setState({ message: null });

export type ProjectActionResult = { status: "success" | "cancelled" } | { status: "rejected"; message: string };

/** File operations, swappable in unit tests. */
export interface ProjectFiles {
  save: typeof saveFile;
  open: typeof openFile;
  confirm: (message: string) => boolean;
}
const browserFiles: ProjectFiles = { save: saveFile, open: openFile, confirm: (message) => window.confirm(message) };

export const DISCARD_MESSAGE = "Discard unsaved changes? They're kept in this browser only until you start another project.";

/** True when the current project has changes that aren't in a project file. */
export function hasUnsavedChanges(): boolean {
  const state = useEditorStore.getState();
  const status = selectSaveStatus(state);
  return status === "unsaved" || (status === "never-saved" && (state.history.past.length > 0 || state.document.objects.length > 0));
}

/** Ctrl/Cmd+S (writes back to the same file when possible), Ctrl/Cmd+Shift+S (always asks). */
export async function saveProject({ as = false }: { as?: boolean } = {}, files: ProjectFiles = browserFiles): Promise<ProjectActionResult> {
  const { document } = useEditorStore.getState();
  try {
    const outcome = await files.save(serializeProject(document), projectFileName(document.name), as ? null : fileHandle);
    if (outcome.kind === "cancelled") return { status: "cancelled" };
    fileHandle = outcome.handle;
    // Saved exactly what was current when the save started.
    if (useEditorStore.getState().document === document) markSaved();
    return report({ status: "success" });
  } catch {
    return report({ status: "rejected", message: "The project couldn't be saved. Try Save As to pick another location." });
  }
}

/** Ctrl/Cmd+O: pick a project file, validate it, and replace the current project. */
export async function openProject(files: ProjectFiles = browserFiles): Promise<ProjectActionResult> {
  if (hasUnsavedChanges() && !files.confirm(DISCARD_MESSAGE)) return { status: "cancelled" };
  let picked;
  try {
    picked = await files.open();
  } catch {
    return report({ status: "rejected", message: "That file couldn't be read." });
  }
  if (picked.kind === "cancelled") return { status: "cancelled" };
  const parsed = parseProject(picked.text);
  if (!parsed.ok) return report({ status: "rejected", message: parsed.message });
  loadDocument(parsed.value, { saved: true });
  fileHandle = picked.handle;
  return report({ status: "success" });
}

/** New empty project (asks first when there are unsaved changes, unless `confirm` is false). */
export function newProject({ confirm = true }: { confirm?: boolean } = {}, files: ProjectFiles = browserFiles): ProjectActionResult {
  if (confirm && hasUnsavedChanges() && !files.confirm(DISCARD_MESSAGE)) return { status: "cancelled" };
  loadDocument(createEmptyDocument(), { saved: false });
  fileHandle = null;
  return report({ status: "success" });
}

/** Reopens the autosaved project (startup). A missing or unreadable autosave leaves the new empty project. */
export async function restoreAutosave(storage: ProjectStorage): Promise<boolean> {
  try {
    const text = await storage.load();
    if (text === null) return false;
    const parsed = parseProject(text);
    if (!parsed.ok) return false;
    loadDocument(parsed.value, { saved: false });
    return true;
  } catch {
    return false;
  }
}

export const AUTOSAVE_DELAY_MS = 800;

/**
 * Keeps the browser copy current: after each document change (debounced),
 * and right away when the page is hidden. Returns a stop function.
 */
export function startAutosave(storage: ProjectStorage, delay = AUTOSAVE_DELAY_MS): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pending = false;
  const flush = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    if (!pending) return;
    pending = false;
    void storage.save(serializeProject(useEditorStore.getState().document)).catch(() => {
      // Storage full or unavailable: the editor keeps working; the next change retries.
      pending = true;
    });
  };
  const unsubscribe = useEditorStore.subscribe((state, previous) => {
    if (state.document === previous.document) return;
    pending = true;
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(flush, delay);
  });
  const onHide = () => {
    if (document.visibilityState === "hidden") flush();
  };
  const hasDom = typeof document !== "undefined";
  if (hasDom) document.addEventListener("visibilitychange", onHide);
  return () => {
    flush();
    unsubscribe();
    if (hasDom) document.removeEventListener("visibilitychange", onHide);
  };
}
