import { roundCoordinate } from "./geometry";

/*
 * Freehand path geometry (pure, Fabric-free). A drawn stroke arrives as
 * document-px points; the engine simplifies them (Ramer-Douglas-Peucker, fixed
 * tolerance, so the same input always gives the same result) and stores them
 * relative to their bounding box, so resizing the box stretches the drawing.
 */

export type Vertex = [number, number];

/** Simplification tolerance (document px): points closer than this to the simplified line are dropped. */
export const PATH_SIMPLIFY_TOLERANCE = 0.5;
export const PATH_MAX_POINTS = 5000;

/** Perpendicular distance from `p` to the segment a-b. */
function distanceToSegment(p: Vertex, a: Vertex, b: Vertex): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq === 0) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lengthSq));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/** Ramer-Douglas-Peucker: keeps the end points and every point farther than `tolerance` from the simplified line. Iterative (no recursion limit). */
export function simplifyPath(points: readonly Vertex[], tolerance = PATH_SIMPLIFY_TOLERANCE): Vertex[] {
  if (points.length <= 2) return points.map((p) => [p[0], p[1]]);
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [first, last] = stack.pop()!;
    let farthest = -1;
    let farthestDistance = tolerance;
    for (let i = first + 1; i < last; i++) {
      const distance = distanceToSegment(points[i], points[first], points[last]);
      if (distance > farthestDistance) {
        farthest = i;
        farthestDistance = distance;
      }
    }
    if (farthest !== -1) {
      keep[farthest] = 1;
      stack.push([first, farthest], [farthest, last]);
    }
  }
  return points.filter((_, i) => keep[i] === 1).map((p) => [p[0], p[1]]);
}

export interface PathBox {
  x: number;
  y: number;
  width: number;
  height: number;
  /** Points relative to the box: [0, 1] on each axis (0.5 on a zero-size axis). */
  vertices: Vertex[];
}

/** Box size used on an axis where the stroke has no extent (a dot, or a straight horizontal/vertical stroke). */
const MIN_EXTENT = 1;

/**
 * The stroke's bounding box (document px, rounded like every box) and its
 * points relative to it. A zero-size axis gets a 1 px extent centered on the
 * stroke and relative coordinate 0.5, so a click without movement is a dot.
 */
export function pathBox(points: readonly Vertex[]): PathBox {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const axis = (values: number[]) => {
    const min = Math.min(...values);
    const span = Math.max(...values) - min;
    return span > 0 ? { start: min, size: span } : { start: min - MIN_EXTENT / 2, size: MIN_EXTENT };
  };
  const ax = axis(xs);
  const ay = axis(ys);
  const relative = (value: number, a: { start: number; size: number }) => Math.round(((value - a.start) / a.size) * 10000) / 10000;
  return {
    x: roundCoordinate(ax.start),
    y: roundCoordinate(ay.start),
    width: roundCoordinate(ax.size),
    height: roundCoordinate(ay.size),
    vertices: points.map((p) => [relative(p[0], ax), relative(p[1], ay)]),
  };
}
