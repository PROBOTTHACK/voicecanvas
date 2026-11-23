import { useEffect } from "react";
import { clearSelection } from "../features/selection/selection";
import { isEditableTarget } from "./editableTarget";
import type { ShortcutKeyEvent } from "./historyShortcuts";

export type EditorShortcut = "clear-selection";

/**
 * Maps a keydown to a non-history editor shortcut, or null.
 * - Escape -> clear selection
 * Ignored: modifier combos (Ctrl/Cmd/Alt), text-entry/contenteditable targets,
 * IME composition, and events another control already handled (e.g. a canvas
 * gesture that consumed Escape to cancel itself). Delete/Backspace arrive in VC-004d.
 */
export function editorShortcutFor(event: ShortcutKeyEvent): EditorShortcut | null {
  if (event.defaultPrevented || event.isComposing) return null;
  if (event.ctrlKey || event.metaKey || event.altKey) return null;
  if (isEditableTarget(event.target)) return null;
  if (event.key === "Escape") return "clear-selection";
  return null;
}

/** Global editor shortcuts (selection). Document edits still go through the dispatcher. */
export function useEditorShortcuts(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const shortcut = editorShortcutFor(event);
      if (shortcut === "clear-selection") clearSelection();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}
