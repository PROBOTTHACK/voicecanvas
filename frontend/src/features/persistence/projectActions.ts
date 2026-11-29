import { create } from "zustand";
import { useEditorStore } from "../../store/editorStore";
import { loadDocument, markSaved } from "../commands/dispatch";
import { goToDesign } from "../app/location";
import { createDraft, saveDraft } from "./drafts";
import { openFile, saveFile, type ProjectFileHandle } from "./fileAccess";
import { parseProject, projectFileName, serializeProject } from "./projectFile";

/*
 * Project actions: Save / Save As / Open / New. Every design is a draft in
 * this browser (EX-16), so New and Open never discard anything: the previous
 * design stays on Home. Opening replaces the document through the
 * dispatcher's `loadDocument` (not an edit: history starts fresh) and keeps
 * the file's design ID, so reopening a file updates that draft. The file
 * handle (where Save writes again without asking) is UI state kept here for
 * the design it was picked for, never in the document or the drafts.
 */

let fileHandle: { documentId: string; handle: ProjectFileHandle } | null = null;

/** The last Save/Open problem, shown under the header (and on Home) until the next success (UI state). */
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
}
const browserFiles: ProjectFiles = { save: saveFile, open: openFile };

/** Ctrl/Cmd+S (writes back to the same file when possible), Ctrl/Cmd+Shift+S (always asks). */
export async function saveProject({ as = false }: { as?: boolean } = {}, files: ProjectFiles = browserFiles): Promise<ProjectActionResult> {
  const { document } = useEditorStore.getState();
  const current = !as && fileHandle?.documentId === document.id ? fileHandle.handle : null;
  try {
    const outcome = await files.save(serializeProject(document), projectFileName(document.name), current);
    if (outcome.kind === "cancelled") return { status: "cancelled" };
    fileHandle = outcome.handle ? { documentId: document.id, handle: outcome.handle } : null;
    // Saved exactly what was current when the save started.
    if (useEditorStore.getState().document === document) markSaved();
    return report({ status: "success" });
  } catch {
    return report({ status: "rejected", message: "The project couldn't be saved. Try Save As to pick another location." });
  }
}

/** Ctrl/Cmd+O, Home's Open file: pick a project file, validate it, open it as a draft (same design ID). */
export async function openProject(files: ProjectFiles = browserFiles): Promise<ProjectActionResult> {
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
  fileHandle = picked.handle ? { documentId: parsed.value.id, handle: picked.handle } : null;
  await saveDraft(parsed.value).catch(() => {});
  goToDesign(parsed.value.id);
  return report({ status: "success" });
}

/** A new empty design (a new draft; the current one stays on Home). */
export async function newProject(): Promise<ProjectActionResult> {
  const id = await createDraft();
  goToDesign(id);
  return report({ status: "success" });
}
