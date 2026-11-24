import { DEFAULT_STROKE } from "../document/defaults";
import { useEditorStore } from "../../store/editorStore";
import type { CanvasObject, StrokeStyle } from "../../types/document";
import { dispatchCommand } from "./dispatch";
import type { CommandResult, PublicCommand } from "./types";

/*
 * Properties-panel actions on objects. Each is one command from the editor UI.
 * Geometry fields are absolute ("X = 120") but map onto the existing commands:
 * position -> relative `object.move`, size -> `object.resize` (top-left kept),
 * rotation -> `object.rotate`. They read the object from the store at commit
 * time, so a value typed before an undo still lands where it was typed.
 */

const run = (command: PublicCommand): CommandResult => dispatchCommand({ command, origin: "ui" });

function current(objectId: string): CanvasObject | undefined {
  return useEditorStore.getState().document.objects.find((object) => object.id === objectId);
}

/** The command that puts one object's unrotated top-left at (x, y); null fields keep their value. */
export function positionCommand(object: CanvasObject, target: { x?: number; y?: number }): PublicCommand {
  return {
    operation: "object.move",
    parameters: { objectIds: [object.id], dx: (target.x ?? object.x) - object.x, dy: (target.y ?? object.y) - object.y },
  };
}

/** The command that sets one object's size with its top-left fixed (text and lines: width only). */
export function sizeCommand(object: CanvasObject, target: { width?: number; height?: number }): PublicCommand {
  const width = target.width ?? object.width;
  if (object.type === "text" || object.type === "line") return { operation: "object.resize", parameters: { objectId: object.id, x: object.x, y: object.y, width } };
  return { operation: "object.resize", parameters: { objectId: object.id, x: object.x, y: object.y, width, height: target.height ?? object.height } };
}

export function setObjectPosition(objectId: string, target: { x?: number; y?: number }): CommandResult {
  const object = current(objectId);
  // A missing object is still sent, so the engine reports it like any other command.
  return run(object ? positionCommand(object, target) : { operation: "object.move", parameters: { objectIds: [objectId], dx: 0, dy: 0 } });
}

export function setObjectSize(objectId: string, target: { width?: number; height?: number }): CommandResult {
  const object = current(objectId);
  return run(object ? sizeCommand(object, target) : { operation: "object.resize", parameters: { objectId, x: 0, y: 0, width: 1 } });
}

export const setObjectRotation = (objectId: string, rotation: number) => run({ operation: "object.rotate", parameters: { objectId, rotation } });

/** Opacity from the panel's percentage (0-100). */
export const setOpacityPercent = (objectIds: readonly string[], percent: number) =>
  run({ operation: "object.change_opacity", parameters: { objectIds: [...objectIds], opacity: percent / 100 } });

export const setCornerRadius = (objectIds: readonly string[], cornerRadius: number) =>
  run({ operation: "object.change_corner_radius", parameters: { objectIds: [...objectIds], cornerRadius } });

export const flipObjects = (objectIds: readonly string[], axis: "horizontal" | "vertical") =>
  run({ operation: "object.flip", parameters: { objectIds: [...objectIds], axis } });

/** Stroke changes; `stroke: null` removes it. */
export const changeStroke = (objectIds: readonly string[], change: { stroke?: string | null; strokeWidth?: number; strokeStyle?: StrokeStyle }) =>
  run({ operation: "object.change_stroke", parameters: { objectIds: [...objectIds], ...change } });

/** Adds the default stroke (or `color`) to the shapes that have none. */
export const addStroke = (objectIds: readonly string[], color: string = DEFAULT_STROKE.color) => changeStroke(objectIds, { stroke: color });
