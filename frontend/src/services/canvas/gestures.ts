import { roundCoordinate } from "../../features/document/geometry";

interface Position {
  left: number;
  top: number;
}

/**
 * Translation of a completed drag, in document pixels, rounded to 0.01 px.
 * Fabric `left/top` are scene coordinates (the viewport transform is already
 * inverted), so zoom never enters the result. Using the difference from the
 * gesture's original position is independent of the object's origin and of
 * its rendered size (text), and is identical for every member of a group.
 */
export function moveDelta(current: Position, original: Position): { dx: number; dy: number } {
  return {
    dx: roundCoordinate(current.left - original.left),
    dy: roundCoordinate(current.top - original.top),
  };
}
