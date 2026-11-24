import { useEditorStore } from "../../store/editorStore";
import { dispatchCommand } from "./dispatch";
import type { CommandResult } from "./types";

/**
 * Deletes the currently selected objects through the command engine (one
 * `object.delete`, origin "ui"). Shared by the Delete/Backspace shortcut and
 * the Properties panel button. Returns null when nothing is selected.
 */
export function deleteSelection(): CommandResult | null {
  const ids = useEditorStore.getState().selectedObjectIds;
  if (ids.length === 0) return null;
  return dispatchCommand({ command: { operation: "object.delete", parameters: { objectIds: [...ids] } }, origin: "ui" });
}
