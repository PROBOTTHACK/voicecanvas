import type { CanvasObject, LineObject } from "../../types/document";
import { normalizeRotation, roundCoordinate } from "./geometry";

/*
 * Shape geometry (pure, Fabric-free): the outline points of triangles,
 * polygons and stars, and line end points <-> box. The renderer only draws
 * what these return.
 */

export interface Point {
  x: number;
  y: number;
}

export const POLYGON_SIDES = { min: 3, max: 12 } as const;
export const STAR_POINTS = { min: 3, max: 12 } as const;
export const STAR_INNER_RADIUS = { min: 0.1, max: 0.9 } as const;

/** Scales points so their bounding box is exactly [0, 1] x [0, 1] (the shape fills its box). */
function normalize(points: readonly Point[]): Point[] {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const spanX = Math.max(...xs) - minX;
  const spanY = Math.max(...ys) - minY;
  return points.map((p) => ({ x: (p.x - minX) / spanX, y: (p.y - minY) / spanY }));
}

/** `count` points on a circle, the first straight up, clockwise (y grows downward). */
function ring(count: number, radius: (index: number) => number): Point[] {
  return Array.from({ length: count }, (_, i) => {
    const angle = -Math.PI / 2 + (i * 2 * Math.PI) / count;
    return { x: radius(i) * Math.cos(angle), y: radius(i) * Math.sin(angle) };
  });
}

/**
 * Outline of a triangle/polygon/star in box units ([0, 1] on both axes, the
 * box filled exactly), or null for other types. Multiply by width/height.
 */
export function shapeOutline(object: CanvasObject): Point[] | null {
  switch (object.type) {
    case "triangle":
      return [
        { x: 0.5, y: 0 },
        { x: 1, y: 1 },
        { x: 0, y: 1 },
      ];
    case "polygon":
      return normalize(ring(object.sides, () => 1));
    case "star":
      return normalize(ring(object.points * 2, (i) => (i % 2 === 0 ? 1 : object.innerRadius)));
    default:
      return null;
  }
}

export interface LineEndpoints {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/** A line's end points (document px): the box center minus/plus half its length along its angle. */
export function lineEndpoints(line: Pick<LineObject, "x" | "y" | "width" | "height" | "rotation">): LineEndpoints {
  const cx = line.x + line.width / 2;
  const cy = line.y + line.height / 2;
  const radians = (line.rotation * Math.PI) / 180;
  const hx = (Math.cos(radians) * line.width) / 2;
  const hy = (Math.sin(radians) * line.width) / 2;
  return { x1: cx - hx, y1: cy - hy, x2: cx + hx, y2: cy + hy };
}

/**
 * The box of a line from (x1, y1) to (x2, y2) with the given thickness:
 * length = distance, rotation = direction from the first to the second point,
 * centered on their midpoint. Rounded like every other box (0.01 px / 0.01°).
 */
export function lineBox(ends: LineEndpoints, thickness: number): { x: number; y: number; width: number; height: number; rotation: number } {
  const dx = ends.x2 - ends.x1;
  const dy = ends.y2 - ends.y1;
  const length = Math.hypot(dx, dy);
  const cx = (ends.x1 + ends.x2) / 2;
  const cy = (ends.y1 + ends.y2) / 2;
  const rotation = roundCoordinate(normalizeRotation(roundCoordinate((Math.atan2(dy, dx) * 180) / Math.PI)));
  return {
    x: roundCoordinate(cx - length / 2),
    y: roundCoordinate(cy - thickness / 2),
    width: roundCoordinate(length),
    height: thickness,
    rotation: rotation === 360 ? 0 : rotation,
  };
}
