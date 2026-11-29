import { create } from "zustand";
import { createHistory, headOperationId, type HistoryState } from "../features/commands/history";
import { createEmptyDocument } from "../features/document/createDocument";
import type { CanvasDocument } from "../types/document";

/**
 * Editor state. Holds plain data only — never Fabric instances.
 * `document`, `documentRevision`, `history` and `recentOperationIds` are written
 * exclusively by the command dispatcher (`features/commands/dispatch.ts`);
 * components read via the selectors below.
 */
export interface EditorState {
  document: CanvasDocument;
  /**
   * Monotonic counter bumped on every document change (commands, internal
   * sync, undo, redo). Lets delayed/derived results detect they are stale.
   */
  documentRevision: number;
  selectedObjectIds: string[];
  activeGroupId: string | null;
  lastCreatedObjectId: string | null;
  history: HistoryState;
  /** Recently applied operation IDs (duplicate-execution guard). */
  recentOperationIds: readonly string[];
  /**
   * History head when the project was last saved to (or opened from) a file;
   * `false` = never saved to a file. Compared with the current head for the
   * saved/unsaved status, so undoing back to the save point reads "Saved".
   */
  savedHead: string | null | false;
}

export function createInitialEditorState(): EditorState {
  return {
    document: createEmptyDocument(),
    documentRevision: 0,
    selectedObjectIds: [],
    activeGroupId: null,
    lastCreatedObjectId: null,
    history: createHistory(),
    recentOperationIds: [],
    savedHead: false,
  };
}

export const useEditorStore = create<EditorState>()(() => createInitialEditorState());

export const selectDocument = (state: EditorState) => state.document;
export const selectObjects = (state: EditorState) => state.document.objects;
export const selectSelectedIds = (state: EditorState) => state.selectedObjectIds;

export type SaveStatus = "saved" | "unsaved" | "never-saved";
/** Whether the project matches its last file save. */
export const selectSaveStatus = (state: EditorState): SaveStatus =>
  state.savedHead === false ? "never-saved" : state.savedHead === headOperationId(state.history) ? "saved" : "unsaved";

// History (read-only). Undo/redo themselves live in features/commands/dispatch.ts.
export const selectCanUndo = (state: EditorState) => state.history.past.length > 0;
export const selectCanRedo = (state: EditorState) => state.history.future.length > 0;
export const selectUndoLabel = (state: EditorState) => {
  const entry = state.history.past.at(-1);
  return entry ? `Undo: ${entry.description}` : "Nothing to undo";
};
export const selectRedoLabel = (state: EditorState) => {
  const entry = state.history.future[0];
  return entry ? `Redo: ${entry.description}` : "Nothing to redo";
};
