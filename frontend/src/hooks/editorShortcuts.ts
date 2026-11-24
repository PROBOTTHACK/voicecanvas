import { useEffect } from "react";
import { deleteSelection } from "../features/commands/deleteSelection";
import { toggleSelectedTextFormat, type TextFormatShortcut } from "../features/commands/textFormatActions";
import { clearSelection } from "../features/selection/selection";
import { isEditableTarget } from "./editableTarget";
import type { ShortcutKeyEvent } from "./historyShortcuts";

export type EditorShortcut = "clear-selection" | "delete-selection" | `text-${TextFormatShortcut}`;

const FORMAT_KEYS: Record<string, TextFormatShortcut> = { b: "bold", i: "italic", u: "underline" };
const FORMAT_OF_SHORTCUT: Partial<Record<EditorShortcut, TextFormatShortcut>> = {
  "text-bold": "bold",
  "text-italic": "italic",
  "text-underline": "underline",
};

/**
 * Maps a keydown to a non-history editor shortcut, or null.
 * - Escape           -> clear selection
 * - Delete/Backspace -> delete the selected objects
 * - Ctrl/Cmd+B, I, U -> toggle bold, italic, underline of the selected text
 * Ignored: other modifier combos, text-entry/contenteditable targets (so keys
 * keep editing text fields, including on-canvas text editing), IME
 * composition, and events another control already handled (e.g. a canvas
 * gesture that consumed the key).
 */
export function editorShortcutFor(event: ShortcutKeyEvent): EditorShortcut | null {
  if (event.defaultPrevented || event.isComposing) return null;
  if (isEditableTarget(event.target)) return null;
  if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey) {
    const format = FORMAT_KEYS[event.key.toLowerCase()];
    return format ? `text-${format}` : null;
  }
  if (event.ctrlKey || event.metaKey || event.altKey) return null;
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
      // Only when text is selected; otherwise the browser keeps its default for the key.
      const format = shortcut === null ? undefined : FORMAT_OF_SHORTCUT[shortcut];
      if (format && toggleSelectedTextFormat(format) !== null) event.preventDefault();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}
