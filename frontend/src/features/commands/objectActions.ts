import { unionBounds } from "../document/arrange";
import { DEFAULT_STROKE } from "../document/defaults";
import { canStretch } from "../document/multiTransform";
import { findLeaf, findObject, flattenLeaves, objectBounds } from "../document/tree";
import { useEditorStore } from "../../store/editorStore";
import type { CanvasObject, LeafObject, StrokeStyle } from "../../types/document";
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

function current(objectId: string): LeafObject | undefined {
  return findLeaf(useEditorStore.getState().document, objectId);
}

/** The command that puts one object's unrotated top-left at (x, y); null fields keep their value. */
export function positionCommand(object: LeafObject, target: { x?: number; y?: number }): PublicCommand {
  return {
    operation: "object.move",
    parameters: { objectIds: [object.id], dx: (target.x ?? object.x) - object.x, dy: (target.y ?? object.y) - object.y },
  };
}

/** The command that sets one object's size with its top-left fixed (text and lines: width only). */
export function sizeCommand(object: LeafObject, target: { width?: number; height?: number }): PublicCommand {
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

/** One object flips in place; several are mirrored as one across their combined center. */
export const flipObjects = (objectIds: readonly string[], axis: "horizontal" | "vertical") =>
  run(
    objectIds.length > 1
      ? { operation: "selection.flip", parameters: { objectIds: [...objectIds], axis } }
      : { operation: "object.flip", parameters: { objectIds: [...objectIds], axis } },
  );

/** The combined visual (rotated) bounding box of several objects. */
export function selectionBox(objects: readonly CanvasObject[]): { x: number; y: number; width: number; height: number } {
  const b = unionBounds(objects.map(objectBounds));
  return { x: b.left, y: b.top, width: b.right - b.left, height: b.bottom - b.top };
}

function currentAll(objectIds: readonly string[]): CanvasObject[] {
  const document = useEditorStore.getState().document;
  return objectIds.map((id) => findObject(document, id)).filter((object) => object !== undefined);
}

/** Moves several objects so their combined box's top-left lands at (x, y). */
export function setSelectionPosition(objectIds: readonly string[], target: { x?: number; y?: number }): CommandResult {
  const box = selectionBox(currentAll(objectIds));
  return run({ operation: "object.move", parameters: { objectIds: [...objectIds], dx: (target.x ?? box.x) - box.x, dy: (target.y ?? box.y) - box.y } });
}

/**
 * Scales several objects so their combined box gets the given size, top-left
 * fixed. When an object is rotated at an angle (no one-way stretch possible),
 * setting one side scales proportionally.
 */
export function setSelectionSize(objectIds: readonly string[], target: { width?: number; height?: number }): CommandResult {
  const objects = currentAll(objectIds);
  const box = selectionBox(objects);
  let sx = target.width !== undefined ? target.width / box.width : 1;
  let sy = target.height !== undefined ? target.height / box.height : 1;
  if (!canStretch(flattenLeaves(objects))) {
    if (target.width === undefined) sx = sy;
    else sy = sx;
  }
  return run({ operation: "selection.scale", parameters: { objectIds: [...objectIds], sx, sy, originX: box.x, originY: box.y } });
}

/** Stroke changes; `stroke: null` removes it. */
export const changeStroke = (objectIds: readonly string[], change: { stroke?: string | null; strokeWidth?: number; strokeStyle?: StrokeStyle }) =>
  run({ operation: "object.change_stroke", parameters: { objectIds: [...objectIds], ...change } });

/** Adds the default stroke (or `color`) to the shapes that have none. */
export const addStroke = (objectIds: readonly string[], color: string = DEFAULT_STROKE.color) => changeStroke(objectIds, { stroke: color });
