import { useEffect } from "react";
import { groupSelection, hideSelection, reorderSelection, toggleLockOfSelection, ungroupSelection, type LayerOrderOperation } from "../features/commands/arrangeActions";
import { deleteSelection } from "../features/commands/deleteSelection";
import { toggleSelectedTextFormat, type TextFormatShortcut } from "../features/commands/textFormatActions";
import { exitGroupOrClearSelection } from "../features/selection/selection";
import { setTool } from "../features/tools/tools";
import { useToolStore } from "../store/toolStore";
import { fitToScreen, zoomStep, zoomToActualSize } from "../features/viewport/navigation";
import { isCanvasTextEditing, isEditableTarget } from "./editableTarget";
import { openProject, saveProject } from "../features/persistence/projectActions";
import type { ShortcutKeyEvent } from "./historyShortcuts";
import { toggleExportPanel } from "../features/export/exportActions";

export type EditorShortcut =
  | "clear-selection"
  | "delete-selection"
  | `text-${TextFormatShortcut}`
  | "zoom-in"
  | "zoom-out"
  | "zoom-fit"
  | "zoom-100"
  | "layer-forward"
  | "layer-backward"
  | "layer-front"
  | "layer-back"
  | "toggle-lock"
  | "hide"
  | "group"
  | "ungroup"
  | "save"
  | "save-as"
  | "open"
  | "export"
  | "file-blocked"
  | "tool-select"
  | "tool-pencil";

const FORMAT_KEYS: Record<string, TextFormatShortcut> = { b: "bold", i: "italic", u: "underline" };
const FORMAT_OF_SHORTCUT: Partial<Record<EditorShortcut, TextFormatShortcut>> = {
  "text-bold": "bold",
  "text-italic": "italic",
  "text-underline": "underline",
};

const LAYER_OPERATIONS: Partial<Record<EditorShortcut, LayerOrderOperation>> = {
  "layer-forward": "layer.move_forward",
  "layer-backward": "layer.move_backward",
  "layer-front": "layer.bring_to_front",
  "layer-back": "layer.send_to_back",
};

const ZOOM_ACTIONS = {
  "zoom-in": () => zoomStep(1),
  "zoom-out": () => zoomStep(-1),
  "zoom-fit": fitToScreen,
  "zoom-100": zoomToActualSize,
} as const;

/**
 * Maps a keydown to a non-history editor shortcut, or null.
 * - Escape           -> leave the entered group (select it), else clear selection
 * - Delete/Backspace -> delete the selected objects
 * - Ctrl/Cmd+B, I, U -> toggle bold, italic, underline of the selected text
 * - Ctrl/Cmd+S / Ctrl/Cmd+Shift+S / Ctrl/Cmd+O -> save / save as / open the
 *   project (also from panel fields; never the browser's own dialogs)
 * - Ctrl/Cmd+Shift+E -> open / close the Export panel
 * - Ctrl/Cmd + = / − -> zoom in / out (instead of the browser's page zoom;
 *                       also while typing, since they never type anything)
 * - Shift+1 / Shift+0 -> zoom to fit / 100% (physical keys, any layout)
 * - Ctrl/Cmd + ] / [ -> move the selection forward / backward;
 *   with Shift: to the front / back (physical bracket keys, any layout)
 * - Ctrl/Cmd+Shift+L -> lock / unlock the selection
 * - Ctrl/Cmd+Shift+H -> hide the selection
 * - Ctrl/Cmd+G / Ctrl/Cmd+Shift+G -> group / ungroup the selection (physical G key, any layout)
 * - V / P            -> Select / Pencil tool (Escape also leaves the Pencil)
 * Ignored: other modifier combos, text-entry/contenteditable targets (so keys
 * keep editing text fields, including on-canvas text editing), IME
 * composition, and events another control already handled (e.g. a canvas
 * gesture that consumed the key).
 */
export function editorShortcutFor(event: ShortcutKeyEvent): EditorShortcut | null {
  if (event.defaultPrevented || event.isComposing) return null;
  if ((event.ctrlKey || event.metaKey) && !event.altKey) {
    if (event.key === "=" || event.key === "+") return "zoom-in";
    if (event.key === "-" || event.key === "_") return "zoom-out";
    if (event.code === "KeyE" && event.shiftKey) return isCanvasTextEditing(event.target) ? "file-blocked" : "export";
    if ((event.code === "KeyS" || (event.code === "KeyO" && !event.shiftKey)) && !event.altKey) {
      // Never the browser's Save page / Open file. Not while typing on-canvas
      // text (its edit isn't committed yet): then the key only does nothing.
      if (isCanvasTextEditing(event.target)) return "file-blocked";
      if (event.code === "KeyO") return "open";
      return event.shiftKey ? "save-as" : "save";
    }
  }
  if (isEditableTarget(event.target)) return null;
  if (event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) {
    if (event.code === "Digit1") return "zoom-fit";
    if (event.code === "Digit0") return "zoom-100";
  }
  if ((event.ctrlKey || event.metaKey) && !event.altKey) {
    if (event.code === "BracketRight") return event.shiftKey ? "layer-front" : "layer-forward";
    if (event.code === "BracketLeft") return event.shiftKey ? "layer-back" : "layer-backward";
    if (event.shiftKey && event.key.toLowerCase() === "l") return "toggle-lock";
    if (event.shiftKey && event.key.toLowerCase() === "h") return "hide";
    if (event.code === "KeyG") return event.shiftKey ? "ungroup" : "group";
  }
  if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey) {
    const format = FORMAT_KEYS[event.key.toLowerCase()];
    return format ? `text-${format}` : null;
  }
  if (event.ctrlKey || event.metaKey || event.altKey) return null;
  if (event.key === "Escape") return useToolStore.getState().tool === "pencil" ? "tool-select" : "clear-selection";
  if (!event.shiftKey && event.key.toLowerCase() === "v") return "tool-select";
  if (!event.shiftKey && event.key.toLowerCase() === "p") return "tool-pencil";
  if (event.key === "Delete" || event.key === "Backspace") return "delete-selection";
  return null;
}

/** Global editor shortcuts. Document edits go through the dispatcher (`deleteSelection`). */
export function useEditorShortcuts(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const shortcut = editorShortcutFor(event);
      if (shortcut === "clear-selection") exitGroupOrClearSelection();
      if (shortcut === "save" || shortcut === "save-as" || shortcut === "open" || shortcut === "file-blocked") {
        event.preventDefault();
        if (shortcut === "save" || shortcut === "save-as") void saveProject({ as: shortcut === "save-as" });
        if (shortcut === "open") void openProject();
        return;
      }
      if (shortcut === "export") {
        event.preventDefault();
        toggleExportPanel();
        return;
      }
      if (shortcut === "tool-select" || shortcut === "tool-pencil") {
        // Ignored mid-gesture (a mouse button held), so a drag never changes meaning halfway.
        if (!pointerHeld) setTool(shortcut === "tool-pencil" ? "pencil" : "select");
        return;
      }
      if (shortcut === "delete-selection" && deleteSelection() !== null) event.preventDefault();
      // Only when text is selected; otherwise the browser keeps its default for the key.
      if (shortcut !== null && shortcut in ZOOM_ACTIONS) {
        event.preventDefault(); // never the browser's page zoom / typed character
        ZOOM_ACTIONS[shortcut as keyof typeof ZOOM_ACTIONS]();
        return;
      }
      const format = shortcut === null ? undefined : FORMAT_OF_SHORTCUT[shortcut];
      if (format && toggleSelectedTextFormat(format) !== null) event.preventDefault();
      // Arrangement: only with a selection; otherwise the browser keeps its default.
      const layer = shortcut === null ? undefined : LAYER_OPERATIONS[shortcut];
      if (layer && reorderSelection(layer) !== null) event.preventDefault();
      if (shortcut === "toggle-lock" && toggleLockOfSelection() !== null) event.preventDefault();
      if (shortcut === "group" && groupSelection() !== null) event.preventDefault();
      if (shortcut === "ungroup" && ungroupSelection() !== null) event.preventDefault();
      if (shortcut === "hide" && hideSelection() !== null) event.preventDefault();
    };
    let pointerHeld = false;
    const onPointerDown = () => (pointerHeld = true);
    const onPointerUp = () => (pointerHeld = false);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("pointerup", onPointerUp, true);
    window.addEventListener("blur", onPointerUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("pointerup", onPointerUp, true);
      window.removeEventListener("blur", onPointerUp);
    };
  }, []);
}
