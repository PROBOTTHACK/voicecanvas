import { dispatchCommand, dispatchInternal } from "../../features/commands/dispatch";
import { headOperationId } from "../../features/commands/history";
import type { CommandStatus, PublicCommand, TextSyncLayoutParams } from "../../features/commands/types";
import type { Bounds } from "../../features/document/arrange";
import { snapLines, type SnapLines } from "../../features/document/snapping";
import { findObject, flattenLeaves, objectBounds } from "../../features/document/tree";
import { enteredGroupOf, enterGroupAt, liftCanvasSelection, pressTargetAt, selectionLeafIds } from "../../features/selection/groupSelection";
import { setSelection } from "../../features/selection/selection";
import { useEditorStore, type EditorState } from "../../store/editorStore";
import { useToolStore } from "../../store/toolStore";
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
  return dispatchCommand({ command: liftMove(command), origin: "canvas" }).status;
}

/**
 * The canvas moves leaves; dragging a selected group is a move of the group
 * itself (one target, inherited locks checked on it). Any other command is
 * sent as the canvas produced it (scale/rotate use the leaves: a group has no
 * box of its own).
 */
function liftMove(command: PublicCommand): PublicCommand {
  if (command.operation !== "object.move") return command;
  const { document, selectedObjectIds } = useEditorStore.getState();
  const leaves = selectionLeafIds(document, selectedObjectIds);
  const moved = command.parameters.objectIds;
  const same = leaves.length === moved.length && leaves.every((id) => moved.includes(id));
  return same ? { ...command, parameters: { ...command.parameters, objectIds: [...selectedObjectIds] } } : command;
}

/**
 * User selection on the canvas (the leaves Fabric made active) -> store, at
 * the selection level (whole groups unless a group is entered). Returns the
 * leaves the canvas must show for the resulting selection (selection-only: no
 * history, no revision).
 */
export function selectFromCanvas(leafIds: string[]): string[] {
  const { document, selectedObjectIds } = useEditorStore.getState();
  setSelection(liftCanvasSelection(document, leafIds, selectedObjectIds));
  const state = useEditorStore.getState();
  return selectionLeafIds(state.document, state.selectedObjectIds);
}

/**
 * A press (no modifier) at `point` (document px), on `leafId` or on no
 * object: the leaves it selects when it grabs a group (pressing anywhere in
 * the group's box, gaps included), so the group is dragged in the same press.
 * Empty when it grabs a single object or nothing (Fabric's default then).
 */
export function pointerSelectionAt(point: { x: number; y: number }, leafId: string | null): string[] {
  const { document, selectedObjectIds } = useEditorStore.getState();
  const target = pressTargetAt(document, selectedObjectIds, point, leafId);
  const object = target === null ? undefined : findObject(document, target);
  return object && object.type === "group" ? flattenLeaves(object).map((leaf) => leaf.id) : [];
}

/** Double-click on `leafId`: enters the selected group under it. True when it did (the click is consumed). */
export function enterGroupFromCanvas(leafId: string): boolean {
  const { document, selectedObjectIds } = useEditorStore.getState();
  const next = enterGroupAt(document, leafId, selectedObjectIds);
  if (!next) return false;
  setSelection(next);
  return true;
}

/** What a gesture snaps with: the candidate lines and the moving box at its start (model bounds, document px). */
export interface SnapContext {
  lines: SnapLines;
  bounds: Bounds;
}

/**
 * Snapping for a gesture on `leafIds` (null when snapping is off): lines from
 * the page and the other visible objects at the selection's level, and the
 * moving objects' combined model bounds (strokes excluded, like every other
 * object's lines).
 */
export function snapContextFor(leafIds: readonly string[]): SnapContext | null {
  if (!useToolStore.getState().snapping || leafIds.length === 0) return null;
  const { document, selectedObjectIds } = useEditorStore.getState();
  const leaves = leafIds.map((id) => findObject(document, id)).filter((object) => object !== undefined);
  if (leaves.length === 0) return null;
  const bounds = leaves.map(objectBounds).reduce((a, b) => ({
    left: Math.min(a.left, b.left),
    top: Math.min(a.top, b.top),
    right: Math.max(a.right, b.right),
    bottom: Math.max(a.bottom, b.bottom),
  }));
  return { lines: snapLines(document, leafIds, enteredGroupOf(document, selectedObjectIds)), bounds };
}

/** The leaves the canvas highlights for the store's selection. */
export function canvasSelectionOf(state: EditorState): string[] {
  return selectionLeafIds(state.document, state.selectedObjectIds);
}

/** True when Fabric's selection must be (re)applied from the store. */
export function needsSelectionSync(state: EditorState, previous: EditorState, reconciled: boolean): boolean {
  return reconciled || state.selectedObjectIds !== previous.selectedObjectIds;
}
