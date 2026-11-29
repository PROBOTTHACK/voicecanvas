import type { CanvasDocument, CanvasObject } from "../../types/document";
import type { Bounds } from "./arrange";
import { findObject, flattenLeaves, objectBounds } from "./tree";

/*
 * Snapping (pure, Fabric-free). While a gesture is in progress the canvas
 * nudges the moving box onto nearby lines: the page's edges and center, and
 * the edges and centers of the other visible objects at the same level (a
 * group counts as one box). Only the gesture's final position is committed,
 * as one ordinary command, so the engine still validates everything and
 * nothing about snapping is stored in the document.
 */

/** Candidate lines in document px: vertical lines at `x`, horizontal lines at `y`. */
export interface SnapLines {
  x: number[];
  y: number[];
}

/** The guides to draw for an active snap (same shape as the candidates). */
export type SnapGuides = SnapLines;

/** Snap distance in screen px; divide by the zoom for document px. */
export const SNAP_THRESHOLD_PX = 6;

const EPSILON = 1e-6;

const sortedUnique = (values: number[]) => [...new Set(values)].sort((a, b) => a - b);

/**
 * Candidate lines for moving the objects whose leaves are `movingLeafIds`:
 * the page, plus every visible object of `levelParentId`'s list (the root when
 * null) that contains none of the moving leaves.
 */
export function snapLines(document: CanvasDocument, movingLeafIds: readonly string[], levelParentId: string | null): SnapLines {
  const x = [0, document.width / 2, document.width];
  const y = [0, document.height / 2, document.height];
  const parent = levelParentId === null ? null : findObject(document, levelParentId);
  const level: readonly CanvasObject[] = parent && parent.type === "group" ? parent.children : document.objects;
  const moving = new Set(movingLeafIds);
  for (const object of level) {
    if (!object.visible) continue;
    if (flattenLeaves(object).some((leaf) => moving.has(leaf.id))) continue;
    const b = objectBounds(object);
    x.push(b.left, (b.left + b.right) / 2, b.right);
    y.push(b.top, (b.top + b.bottom) / 2, b.bottom);
  }
  return { x: sortedUnique(x), y: sortedUnique(y) };
}

/**
 * The smallest offset that puts one of `values` on one of `lines`, within
 * `threshold`; null when none is close enough. Ties keep the first value
 * (leading edge, then center, then trailing edge) and the lower line.
 */
export function snapOffset(values: readonly number[], lines: readonly number[], threshold: number): number | null {
  let best: number | null = null;
  for (const value of values) {
    for (const line of lines) {
      const offset = line - value;
      if (Math.abs(offset) <= threshold + EPSILON && (best === null || Math.abs(offset) < Math.abs(best) - EPSILON)) best = offset;
    }
  }
  return best;
}

/** Lines among `lines` that one of `values` lies on (the guides to draw). */
function touching(values: readonly number[], lines: readonly number[]): number[] {
  return lines.filter((line) => values.some((value) => Math.abs(value - line) <= EPSILON * 1000));
}

/**
 * Snaps a moving box: each axis independently, using its leading edge,
 * center and trailing edge. Returns the offset to apply and the guides for
 * every line the snapped box touches.
 */
export function snapMove(bounds: Bounds, lines: SnapLines, threshold: number): { dx: number; dy: number; guides: SnapGuides } {
  const xs = [bounds.left, (bounds.left + bounds.right) / 2, bounds.right];
  const ys = [bounds.top, (bounds.top + bounds.bottom) / 2, bounds.bottom];
  const ox = snapOffset(xs, lines.x, threshold);
  const oy = snapOffset(ys, lines.y, threshold);
  const dx = ox ?? 0;
  const dy = oy ?? 0;
  return {
    dx,
    dy,
    guides: {
      x: ox === null ? [] : touching(xs.map((v) => v + dx), lines.x),
      y: oy === null ? [] : touching(ys.map((v) => v + dy), lines.y),
    },
  };
}

/** Snaps one moving edge coordinate (resize): the snapped value and its guide, or the value unchanged. */
export function snapEdge(value: number, lines: readonly number[], threshold: number): { value: number; guide: number | null } {
  const offset = snapOffset([value], lines, threshold);
  return offset === null ? { value, guide: null } : { value: value + offset, guide: value + offset };
}
