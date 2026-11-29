import { useToolStore, type Tool } from "../../store/toolStore";
import { dispatchCommand } from "../commands/dispatch";
import type { CommandResult } from "../commands/types";
import { checkColor, checkNumber, LIMITS, type Check } from "../commands/validation";
import { PATH_MAX_POINTS, type Vertex } from "../document/pathGeometry";
import { roundCoordinate } from "../document/geometry";
import { clearSelection } from "../selection/selection";
import { useEditorStore } from "../../store/editorStore";

/*
 * Tools (Select / Pencil) and pencil settings. Switching tools and changing
 * pencil settings are UI state; only a finished stroke is a document edit
 * (one `shape.create`).
 */

/** Switches tool. Entering Pencil clears the selection (clicks draw, and the panel shows the pencil settings). */
export function setTool(tool: Tool): void {
  if (useToolStore.getState().tool === tool) return;
  if (tool === "pencil") clearSelection();
  useToolStore.setState({ tool });
}

/** Turns snapping on or off (UI state only). */
export function setSnapping(on: boolean): void {
  if (useToolStore.getState().snapping !== on) useToolStore.setState({ snapping: on });
}

/** A local (not command) field result, shaped like a command result for the Properties fields. */
type FieldResult = { status: "success" | "rejected"; message: string };
const fieldResult = (check: Check<unknown>): FieldResult => (check.ok ? { status: "success", message: "" } : { status: "rejected", message: check.message });

export function setPencilColor(value: string): FieldResult {
  const color = checkColor(value, "The pencil color");
  if (color.ok) useToolStore.setState((state) => ({ pencil: { ...state.pencil, stroke: color.value } }));
  return fieldResult(color);
}

export function setPencilWidth(value: number): FieldResult {
  const width = checkNumber(value, "The pencil width", { min: 1, max: LIMITS.maxStrokeWidth, unit: "px" });
  if (width.ok) useToolStore.setState((state) => ({ pencil: { ...state.pencil, strokeWidth: width.value } }));
  return fieldResult(width);
}

/** Evenly thins a stroke that is too long, always keeping its last point. */
function capPoints(points: readonly Vertex[]): Vertex[] {
  if (points.length <= PATH_MAX_POINTS) return [...points];
  const step = (points.length - 1) / (PATH_MAX_POINTS - 1);
  return Array.from({ length: PATH_MAX_POINTS }, (_, i) => points[Math.round(i * step)]);
}

/**
 * A finished pencil stroke (document px) -> one `shape.create` with the
 * pencil's color and width. The engine simplifies and boxes the points.
 */
export function commitStroke(points: readonly Vertex[]): CommandResult {
  const { pencil } = useToolStore.getState();
  const vertices = capPoints(points.length === 1 ? [points[0], points[0]] : points).map(([x, y]) => [roundCoordinate(x), roundCoordinate(y)] as Vertex);
  return dispatchCommand({
    command: { operation: "shape.create", parameters: { shape: "path", vertices, stroke: pencil.stroke, strokeWidth: pencil.strokeWidth } },
    origin: "ui",
  });
}

/**
 * Selecting something (Layers row, Select all, undo restoring a selection)
 * while the Pencil is active switches back to Select, so the selection is
 * visible and editable. Returns the unsubscribe function.
 */
export function returnToSelectOnSelection(): () => void {
  return useEditorStore.subscribe((state, previous) => {
    if (state.selectedObjectIds !== previous.selectedObjectIds && state.selectedObjectIds.length > 0 && useToolStore.getState().tool === "pencil") {
      useToolStore.setState({ tool: "select" });
    }
  });
}
