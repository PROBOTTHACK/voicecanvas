import { useEditorStore } from "../../store/editorStore";
import type { CanvasDocument, CanvasObject } from "../../types/document";
import { exitGroupSelection } from "./groupSelection";

/*
 * Selection is editor state, not document state: changing it never creates a
 * history entry and never changes `documentRevision`. This module is the only
 * writer of `selectedObjectIds` outside the command dispatcher (which records
 * and restores selection alongside document edits).
 */

/**
 * Keeps only IDs of objects that exist in `document` and are visible
 * (themselves and every group containing them), without duplicates, in tree
 * order (parents first, bottom to top). A group and one of its descendants are
 * never selected together: the group wins. Hidden objects can't be selected
 * (canvas or Layers); hiding a selected object deselects it.
 */
export function normalizeSelection(document: CanvasDocument, ids: readonly string[]): string[] {
  const wanted = new Set(ids);
  const out: string[] = [];
  const visit = (objects: readonly CanvasObject[]) => {
    for (const object of objects) {
      if (!object.visible) continue; // hidden: neither it nor anything inside can be selected
      if (wanted.has(object.id)) {
        out.push(object.id); // its descendants are covered by it
        continue;
      }
      if (object.type === "group") visit(object.children);
    }
  };
  visit(document.objects);
  return out;
}

export function selectionsEqual(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

/** Replaces the selection. Unknown IDs are ignored; no-op when unchanged. */
export function setSelection(ids: readonly string[]): void {
  const state = useEditorStore.getState();
  const next = normalizeSelection(state.document, ids);
  if (!selectionsEqual(next, state.selectedObjectIds)) useEditorStore.setState({ selectedObjectIds: next });
}

export function clearSelection(): void {
  setSelection([]);
}

/** Escape: from inside a group, select that group (one level up); otherwise clear the selection. */
export function exitGroupOrClearSelection(): void {
  const { document, selectedObjectIds } = useEditorStore.getState();
  setSelection(exitGroupSelection(document, selectedObjectIds) ?? []);
}

/** Adds the object to the selection, or removes it if already selected. */
export function toggleSelection(id: string): void {
  const current = useEditorStore.getState().selectedObjectIds;
  setSelection(current.includes(id) ? current.filter((selected) => selected !== id) : [...current, id]);
}
