import { useEditorStore } from "../../store/editorStore";
import type { CanvasDocument } from "../../types/document";

/*
 * Selection is editor state, not document state: changing it never creates a
 * history entry and never changes `documentRevision`. This module is the only
 * writer of `selectedObjectIds` outside the command dispatcher (which records
 * and restores selection alongside document edits).
 */

/**
 * Keeps only IDs of objects that exist in `document` and are visible, without
 * duplicates, in layer order (bottom to top). Hidden objects can't be selected
 * (canvas or Layers); hiding a selected object deselects it.
 */
export function normalizeSelection(document: CanvasDocument, ids: readonly string[]): string[] {
  const wanted = new Set(ids);
  return document.objects.filter((object) => wanted.has(object.id) && object.visible).map((object) => object.id);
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

/** Adds the object to the selection, or removes it if already selected. */
export function toggleSelection(id: string): void {
  const current = useEditorStore.getState().selectedObjectIds;
  setSelection(current.includes(id) ? current.filter((selected) => selected !== id) : [...current, id]);
}
