import { roundCoordinate } from "../../features/document/geometry";
import { LIMITS } from "../../features/commands/validation";

/*
 * Pure conversions from a finished Fabric gesture to document geometry
 * (Fabric-free, unit-tested). All inputs are Fabric scene values, which are
 * document pixels: the viewport transform (zoom) is already inverted.
 *
 * Model convention: x/y is the top-left of the UNROTATED box; rotation is
 * about the box center. So from a rendered center c and size w x h:
 *   x = c.x - w / 2, y = c.y - h / 2
 * holds for any rotation and any anchor Fabric kept fixed during the gesture.
 */

interface Position {
  left: number;
  top: number;
}

interface Point {
  x: number;
  y: number;
}

/**
 * Translation of a completed drag, in document pixels, rounded to 0.01 px.
 * Using the difference from the gesture's original position is independent of
 * the object's origin and of its rendered size (text), and is identical for
 * every member of a group.
 */
export function moveDelta(current: Position, original: Position): { dx: number; dy: number } {
  return {
    dx: roundCoordinate(current.left - original.left),
    dy: roundCoordinate(current.top - original.top),
  };
}

/**
 * Fabric origin (0..1, numeric form) of a handle placed at normalized control
 * position (-0.5..0.5). `getPositionByOrigin` at this origin is the exact
 * handle point that Fabric's resize handlers treat as "no change".
 */
export function handleOrigin(control: Point): { originX: number; originY: number } {
  return { originX: control.x + 0.5, originY: control.y + 0.5 };
}

/** Where inside a resize handle the pointer was pressed, relative to the handle's exact point (scene px). */
export function grabOffset(press: Point, handle: Point): Point {
  return { x: press.x - handle.x, y: press.y - handle.y };
}

/**
 * The pointer as Fabric's (pointer-absolute) resize handlers should see it:
 * shifted by the grab offset, so the grabbed handle follows the pointer
 * relatively instead of jumping onto it. At the press point this is exactly
 * the handle point, so returning there reproduces the original size.
 */
export function withoutGrabOffset(pointer: Point, offset: Point): Point {
  return { x: pointer.x - offset.x, y: pointer.y - offset.y };
}

/** Top-left of the unrotated box whose center is `center`. */
function topLeft(center: Point, width: number, height: number): Point {
  return { x: center.x - width / 2, y: center.y - height / 2 };
}

/** Rotates a local (object-frame) vector by `degrees` clockwise (y grows downward). */
function rotate(vector: Point, degrees: number): Point {
  const radians = (degrees * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return { x: vector.x * cos - vector.y * sin, y: vector.x * sin + vector.y * cos };
}

export interface ScaledShapeState {
  /** Absolute center (`getCenterPoint()`). */
  center: Point;
  /** Unscaled Fabric size (stroke excluded; it is centered on the edge). */
  width: number;
  height: number;
  scaleX: number;
  scaleY: number;
}

/**
 * Rectangle/circle after a scale gesture: Fabric's scale is folded into the
 * size (so no scale is left on the object) and the top-left is derived from
 * the rendered center. Sizes are clamped to the minimum about the center.
 */
export function resizedShapeBox(state: ScaledShapeState): { x: number; y: number; width: number; height: number } {
  const width = Math.max(LIMITS.minObjectSize, state.width * Math.abs(state.scaleX));
  const height = Math.max(LIMITS.minObjectSize, state.height * Math.abs(state.scaleY));
  return { ...topLeft(state.center, width, height), width, height };
}

/** Which vertical edge of a text box stayed fixed during a width resize. */
export type AnchorSide = "left" | "right" | "center";

export interface ResizedTextState {
  /** Absolute center (`getCenterPoint()`). */
  center: Point;
  /** Rendered Textbox size after the gesture (Fabric already re-wrapped it). */
  width: number;
  height: number;
  /** Rotation in degrees (unchanged by the gesture). */
  angle: number;
}

/**
 * Text after a width resize. Fabric kept the anchor edge fixed and re-wrapped
 * the text, so its rendered center and size describe what the user saw; the
 * renderer positions text from its rendered size, so this x/y keeps the anchor
 * edge exactly in place (also when rotated) now and after the measured height
 * is synced. Height itself is NOT returned: it stays owned by measurement.
 * Below the minimum width the box grows back to it away from the anchor edge.
 */
export function resizedTextBox(state: ResizedTextState, anchor: AnchorSide): { x: number; y: number; width: number } {
  let { center } = state;
  let { width } = state;
  if (width < LIMITS.minTextWidth) {
    // Positive k: the left edge is the anchor, so growth goes to the right.
    const k = anchor === "left" ? 1 : anchor === "right" ? -1 : 0;
    const shift = rotate({ x: (k * (LIMITS.minTextWidth - width)) / 2, y: 0 }, state.angle);
    center = { x: center.x + shift.x, y: center.y + shift.y };
    width = LIMITS.minTextWidth;
  }
  return { ...topLeft(center, width, state.height), width };
}

export interface SelectionPose {
  /** Center of the selection box (document px). */
  center: { x: number; y: number };
  scaleX: number;
  scaleY: number;
}

/**
 * A multi-selection scale gesture as `selection.scale` parameters: the scale
 * factors and the point that stayed fixed. Fabric scales the selection about
 * the handle opposite the dragged one; rather than depending on which origin
 * it used, the fixed point is solved from the start and end poses (per axis:
 * end = s * start + t, fixed = t / (1 - s)). On an axis that didn't scale any
 * point is fixed, so the start center is used.
 */
export function selectionScaleOf(start: SelectionPose, end: SelectionPose): { sx: number; sy: number; originX: number; originY: number } {
  const sx = end.scaleX / start.scaleX;
  const sy = end.scaleY / start.scaleY;
  const fixed = (s: number, from: number, to: number) => (Math.abs(1 - s) < 1e-9 ? from : (to - s * from) / (1 - s));
  return { sx, sy, originX: fixed(sx, start.center.x, end.center.x), originY: fixed(sy, start.center.y, end.center.y) };
}
