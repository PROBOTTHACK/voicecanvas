import { dispatchCommand, dispatchInternal } from "../../features/commands/dispatch";
import { headOperationId } from "../../features/commands/history";
import type { CommandStatus, PublicCommand, TextSyncLayoutParams } from "../../features/commands/types";
import { setSelection } from "../../features/selection/selection";
import type { EditorState } from "../../store/editorStore";
import type { RenderBasis } from "./FabricCanvasAdapter";

/** The store state a render corresponds to (revision + originating operation). */
export function renderBasisOf(state: EditorState): RenderBasis {
  return { revision: state.documentRevision, sourceOperationId: headOperationId(state.history) };
}

/** True when the adapter must re-render (and supersede pending measurements). */
export function needsReconcile(state: EditorState, previous: EditorState): boolean {
  return (
    state.document !== previous.document ||
    state.documentRevision !== previous.documentRevision ||
    headOperationId(state.history) !== headOperationId(previous.history)
  );
}

/** Sends renderer text measurements through the trusted internal command path. */
export function syncTextLayout(parameters: TextSyncLayoutParams): CommandStatus {
  return dispatchInternal({ command: { operation: "text.sync_layout", parameters }, origin: "canvas" }).status;
}

/**
 * A completed canvas gesture -> one public command with origin "canvas"
 * (parsed, permission-checked, validated and recorded like any other edit).
 */
export function commitCanvasGesture(command: PublicCommand): CommandStatus {
  return dispatchCommand({ command, origin: "canvas" }).status;
}

/** User selection on the canvas -> store (selection-only: no history, no revision). */
export function selectFromCanvas(ids: string[]): void {
  setSelection(ids);
}

/** True when Fabric's selection must be (re)applied from the store. */
export function needsSelectionSync(state: EditorState, previous: EditorState, reconciled: boolean): boolean {
  return reconciled || state.selectedObjectIds !== previous.selectedObjectIds;
}
