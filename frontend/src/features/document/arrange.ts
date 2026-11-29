import type { LeafObject } from "../../types/document";

/*
 * Arrangement math (pure, Fabric-free): layer order on the ID list (index 0 =
 * bottom) and align/distribute offsets on visual bounding boxes. Used by the
 * `layer.*` and `layout.*` commands (spatial math lives in the engine).
 */

export interface Bounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

type Box = Pick<LeafObject, "x" | "y" | "width" | "height" | "rotation">;

/**
 * Axis-aligned bounding box of an object as it appears: its box rotated about
 * the center (x/y is the top-left of the unrotated box). A flip mirrors about
 * the center, so it doesn't change the bounds.
 */
export function visualBounds(object: Box): Bounds {
  const radians = (object.rotation * Math.PI) / 180;
  const cos = Math.abs(Math.cos(radians));
  const sin = Math.abs(Math.sin(radians));
  const halfWidth = (object.width * cos + object.height * sin) / 2;
  const halfHeight = (object.width * sin + object.height * cos) / 2;
  const cx = object.x + object.width / 2;
  const cy = object.y + object.height / 2;
  return { left: cx - halfWidth, top: cy - halfHeight, right: cx + halfWidth, bottom: cy + halfHeight };
}

export function unionBounds(bounds: readonly Bounds[]): Bounds {
  return {
    left: Math.min(...bounds.map((b) => b.left)),
    top: Math.min(...bounds.map((b) => b.top)),
    right: Math.max(...bounds.map((b) => b.right)),
    bottom: Math.max(...bounds.map((b) => b.bottom)),
  };
}

// ---------------------------------------------------------------------------
// Layer order (arrays of IDs, bottom to top)
// ---------------------------------------------------------------------------

/** Targets to the top, keeping their relative order. */
export function bringToFront(order: readonly string[], targets: ReadonlySet<string>): string[] {
  return [...order.filter((id) => !targets.has(id)), ...order.filter((id) => targets.has(id))];
}

/** Targets to the bottom, keeping their relative order. */
export function sendToBack(order: readonly string[], targets: ReadonlySet<string>): string[] {
  return [...order.filter((id) => targets.has(id)), ...order.filter((id) => !targets.has(id))];
}

/**
 * Each target moves one step up, past the next non-target above it. Scanning
 * from the top keeps contiguous targets together (a block moves as one) and
 * leaves targets already at the top where they are.
 */
export function moveForward(order: readonly string[], targets: ReadonlySet<string>): string[] {
  const next = [...order];
  for (let i = next.length - 2; i >= 0; i--) {
    if (targets.has(next[i]) && !targets.has(next[i + 1])) [next[i], next[i + 1]] = [next[i + 1], next[i]];
  }
  return next;
}

/** Each target moves one step down, past the next non-target below it (mirror of `moveForward`). */
export function moveBackward(order: readonly string[], targets: ReadonlySet<string>): string[] {
  const next = [...order];
  for (let i = 1; i < next.length; i++) {
    if (targets.has(next[i]) && !targets.has(next[i - 1])) [next[i], next[i - 1]] = [next[i - 1], next[i]];
  }
  return next;
}

/** One object to the final position `index` (0 = bottom); the others keep their relative order. */
export function moveTo(order: readonly string[], id: string, index: number): string[] {
  const rest = order.filter((other) => other !== id);
  return [...rest.slice(0, index), id, ...rest.slice(index)];
}

// ---------------------------------------------------------------------------
// Align and distribute (translations only)
// ---------------------------------------------------------------------------

export type Alignment = "left" | "center" | "right" | "top" | "middle" | "bottom";
export const ALIGNMENTS: readonly Alignment[] = ["left", "center", "right", "top", "middle", "bottom"];
export type Axis = "horizontal" | "vertical";

export interface Offset {
  dx: number;
  dy: number;
}

/** How far each object moves so its visual bounds align with `reference` on one edge or center line. */
export function alignOffsets(objects: readonly Box[], alignment: Alignment, reference: Bounds): Offset[] {
  return alignBoundsOffsets(objects.map(visualBounds), alignment, reference);
}

/** `alignOffsets` on precomputed visual bounds (e.g. a group's). */
export function alignBoundsOffsets(bounds: readonly Bounds[], alignment: Alignment, reference: Bounds): Offset[] {
  return bounds.map((b) => {
    switch (alignment) {
      case "left":
        return { dx: reference.left - b.left, dy: 0 };
      case "center":
        return { dx: (reference.left + reference.right) / 2 - (b.left + b.right) / 2, dy: 0 };
      case "right":
        return { dx: reference.right - b.right, dy: 0 };
      case "top":
        return { dx: 0, dy: reference.top - b.top };
      case "middle":
        return { dx: 0, dy: (reference.top + reference.bottom) / 2 - (b.top + b.bottom) / 2 };
      case "bottom":
        return { dx: 0, dy: reference.bottom - b.bottom };
    }
  });
}

/**
 * Equal gaps between visual bounds along `axis`. Objects are ordered by their
 * leading edge (ties keep the given order); the first and the last stay where
 * they are, the others move so every gap is the same (gaps may be negative when
 * the objects overlap). Returns offsets in the given order.
 */
export function distributeOffsets(objects: readonly Box[], axis: Axis): Offset[] {
  return distributeBoundsOffsets(objects.map(visualBounds), axis);
}

/** `distributeOffsets` on precomputed visual bounds (e.g. a group's). */
export function distributeBoundsOffsets(bounds: readonly Bounds[], axis: Axis): Offset[] {
  const spans = bounds.map((b, index) => {
    return axis === "horizontal" ? { index, start: b.left, size: b.right - b.left } : { index, start: b.top, size: b.bottom - b.top };
  });
  const sorted = [...spans].sort((a, b) => a.start - b.start || a.index - b.index);
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  const totalSize = sorted.reduce((sum, span) => sum + span.size, 0);
  const gap = (last.start + last.size - first.start - totalSize) / (sorted.length - 1);

  const offsets: Offset[] = bounds.map(() => ({ dx: 0, dy: 0 }));
  let cursor = first.start;
  for (const span of sorted) {
    const delta = cursor - span.start;
    offsets[span.index] = axis === "horizontal" ? { dx: delta, dy: 0 } : { dx: 0, dy: delta };
    cursor += span.size + gap;
  }
  return offsets;
}

/**
 * Final index (for `moveTo`) when `dragged` is dropped above or below
 * `target` in the Layers panel, which lists layers topmost first: "above"
 * means a higher layer (just in front of the target), "below" a lower one.
 */
export function dropIndex(order: readonly string[], dragged: string, target: string, position: "above" | "below"): number {
  const rest = order.filter((id) => id !== dragged);
  const targetIndex = rest.indexOf(target);
  return position === "above" ? targetIndex + 1 : targetIndex;
}
