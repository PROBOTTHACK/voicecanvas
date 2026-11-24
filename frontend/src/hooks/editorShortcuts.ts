import { useEffect } from "react";
import { deleteSelection } from "../features/commands/deleteSelection";
import { clearSelection } from "../features/selection/selection";
import { isEditableTarget } from "./editableTarget";
import type { ShortcutKeyEvent } from "./historyShortcuts";

export type EditorShortcut = "clear-selection" | "delete-selection";

/**
 * Maps a keydown to a non-history editor shortcut, or null.
 * - Escape           -> clear selection
 * - Delete/Backspace -> delete the selected objects
 * Ignored: modifier combos (Ctrl/Cmd/Alt), text-entry/contenteditable targets
 * (so Backspace keeps editing text fields), IME composition, and events
 * another control already handled (e.g. a canvas gesture that consumed the key).
 */
export function editorShortcutFor(event: ShortcutKeyEvent): EditorShortcut | null {
  if (event.defaultPrevented || event.isComposing) return null;
  if (event.ctrlKey || event.metaKey || event.altKey) return null;
  if (isEditableTarget(event.target)) return null;
  if (event.key === "Escape") return "clear-selection";
  if (event.key === "Delete" || event.key === "Backspace") return "delete-selection";
  return null;
}

/** Global editor shortcuts. Document edits go through the dispatcher (`deleteSelection`). */
export function useEditorShortcuts(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const shortcut = editorShortcutFor(event);
      if (shortcut === "clear-selection") clearSelection();
      if (shortcut === "delete-selection" && deleteSelection() !== null) event.preventDefault();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}
