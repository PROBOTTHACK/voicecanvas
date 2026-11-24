import type { CanvasObject } from "../../types/document";
import { normalizeRotation, roundCoordinate } from "./geometry";
import { lineBox, lineEndpoints } from "./shapeGeometry";

/*
 * Transforming several objects as one (pure, Fabric-free): scale about a fixed
 * point, rotate about a pivot, mirror across an axis. Each object keeps its own
 * kind of geometry (top-left of the unrotated box + size + rotation about the
 * center), so a transform moves its center and changes its size/rotation.
 * The model has no skew, so a stretch (sx != sy) is exact only for objects
 * rotated by a multiple of 90° (and for lines, which are scaled by their
 * ends); `canStretch` tells the caller.
 */

export type Point = { x: number; y: number };

/** Rotation after rounding/normalizing to [0, 360). */
function cleanRotation(degrees: number): number {
  const r = roundCoordinate(normalizeRotation(roundCoordinate(degrees)));
  return r === 360 ? 0 : r;
}

const centerOf = (o: CanvasObject): Point => ({ x: o.x + o.width / 2, y: o.y + o.height / 2 });

/** True when the object is rotated by a multiple of 90° (its box stays axis-aligned). */
export const isQuarterTurn = (rotation: number) => Math.abs(rotation / 90 - Math.round(rotation / 90)) < 1e-9;

/** Whether every object can be stretched on one axis without skewing. */
export function canStretch(objects: readonly CanvasObject[]): boolean {
  return objects.every((o) => o.type === "line" || isQuarterTurn(o.rotation));
}

/** Box with the given center and size (rounded). */
function boxAround(center: Point, width: number, height: number) {
  return {
    x: roundCoordinate(center.x - width / 2),
    y: roundCoordinate(center.y - height / 2),
    width: roundCoordinate(width),
    height: roundCoordinate(height),
  };
}

/**
 * Scales one object about the fixed point `origin` by sx/sy (both > 0).
 * Uniform (sx = sy): any rotation; text scales its font size and letter
 * spacing too. Stretch: only for quarter turns (see `canStretch`); the
 * object's own width/height scale by the factor along their direction, and
 * text keeps its font (only its width changes). Lines scale by their ends and
 * keep their thickness. Stroke widths and corner radii keep their size
 * (corner radii are clamped to the new box, as on resize). Text height is
 * scaled as an estimate; the renderer re-measures it (`text.sync_layout`).
 */
export function scaleObject(o: CanvasObject, sx: number, sy: number, origin: Point): CanvasObject {
  const map = (p: Point): Point => ({ x: origin.x + (p.x - origin.x) * sx, y: origin.y + (p.y - origin.y) * sy });
  if (o.type === "line") {
    const ends = lineEndpoints(o);
    const a = map({ x: ends.x1, y: ends.y1 });
    const b = map({ x: ends.x2, y: ends.y2 });
    return { ...o, ...lineBox({ x1: a.x, y1: a.y, x2: b.x, y2: b.y }, o.height) };
  }
  const uniform = sx === sy;
  // Along the object's own axes: a quarter turn swaps which factor applies to width/height.
  const swapped = !uniform && Math.round(o.rotation / 90) % 2 !== 0;
  const kx = uniform ? sx : swapped ? sy : sx;
  const ky = uniform ? sy : swapped ? sx : sy;
  const box = boxAround(map(centerOf(o)), o.width * kx, o.height * ky);
  switch (o.type) {
    case "text":
      return uniform
        ? {
            ...o,
            ...box,
            fontSize: roundCoordinate(o.fontSize * sx),
            ...(o.letterSpacing !== undefined ? { letterSpacing: roundCoordinate(o.letterSpacing * sx) } : {}),
          }
        : { ...o, ...box, height: o.height, y: roundCoordinate(map(centerOf(o)).y - o.height / 2) };
    case "rectangle":
      return { ...o, ...box, cornerRadius: Math.min(o.cornerRadius, Math.min(box.width, box.height) / 2) };
    default:
      return { ...o, ...box };
  }
}

/** Rotates one object by `degrees` (clockwise) about `pivot`: its center moves around the pivot and its own rotation adds up. */
export function rotateObjectAbout(o: CanvasObject, degrees: number, pivot: Point): CanvasObject {
  const radians = (degrees * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const c = centerOf(o);
  const dx = c.x - pivot.x;
  const dy = c.y - pivot.y;
  const center = { x: pivot.x + dx * cos - dy * sin, y: pivot.y + dx * sin + dy * cos };
  return { ...o, x: roundCoordinate(center.x - o.width / 2), y: roundCoordinate(center.y - o.height / 2), rotation: cleanRotation(o.rotation + degrees) };
}

/**
 * Mirrors one object across the vertical (horizontal flip) or horizontal
 * (vertical flip) line through `axisAt`: its center is reflected, its flip
 * toggles and its rotation is negated, which is the exact mirror image of the
 * rotated object.
 */
export function mirrorObject(o: CanvasObject, axis: "horizontal" | "vertical", axisAt: Point): CanvasObject {
  const c = centerOf(o);
  const center = axis === "horizontal" ? { x: 2 * axisAt.x - c.x, y: c.y } : { x: c.x, y: 2 * axisAt.y - c.y };
  const key = axis === "horizontal" ? "flipX" : "flipY";
  const { [key]: wasFlipped, ...rest } = o;
  return {
    ...rest,
    ...(wasFlipped ? {} : { [key]: true }),
    x: roundCoordinate(center.x - o.width / 2),
    y: roundCoordinate(center.y - o.height / 2),
    rotation: cleanRotation(-o.rotation),
  } as CanvasObject;
}
