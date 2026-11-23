import { useEffect } from "react";
import { redo, undo } from "../features/commands/dispatch";

export type HistoryShortcut = "undo" | "redo";

/** Minimal shape of a keyboard event this module reads (keeps the matcher pure/testable). */
export interface ShortcutKeyEvent {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  defaultPrevented: boolean;
  isComposing: boolean;
  target: EventTarget | null;
}

interface MaybeEditable {
  tagName?: unknown;
  isContentEditable?: unknown;
}

const TEXT_ENTRY_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT"]);

/** True for input/textarea/select and any contenteditable element (incl. descendants). */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (target === null || typeof target !== "object") return false;
  const element = target as MaybeEditable;
  if (element.isContentEditable === true) return true;
  return typeof element.tagName === "string" && TEXT_ENTRY_TAGS.has(element.tagName.toUpperCase());
}

/**
 * Maps a keydown to a history shortcut, or null.
 * - Ctrl/Cmd+Z            -> undo
 * - Ctrl/Cmd+Shift+Z      -> redo
 * - Ctrl+Y (Windows/Linux) -> redo
 * Ignored: Alt combos (incl. AltGr), text-entry/contenteditable targets,
 * IME composition, and events another control already handled.
 * Matches the typed character (`key`), so it follows the keyboard layout.
 */
export function historyShortcutFor(event: ShortcutKeyEvent): HistoryShortcut | null {
  if (event.defaultPrevented || event.isComposing || event.altKey) return null;
  if (isEditableTarget(event.target)) return null;

  const key = event.key.toLowerCase();
  if (key === "z" && (event.ctrlKey || event.metaKey)) return event.shiftKey ? "redo" : "undo";
  if (key === "y" && event.ctrlKey && !event.metaKey && !event.shiftKey) return "redo";
  return null;
}

/** Global Undo/Redo shortcuts. Routes through the dispatcher's undo()/redo(). */
export function useHistoryShortcuts(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const shortcut = historyShortcutFor(event);
      if (!shortcut) return;
      event.preventDefault();
      if (shortcut === "undo") undo();
      else redo();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}
