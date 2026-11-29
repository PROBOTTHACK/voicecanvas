/*
 * Placing an image (pure): its size fitted inside a box with its proportions
 * kept, and its top-left for a given center. Rounded to 0.01 px like every
 * other coordinate.
 */
import { roundCoordinate } from "../document/geometry";

export interface Size {
  width: number;
  height: number;
}

/** Fraction of the page an inserted image may cover (each way). */
export const INSERT_FIT = 0.6;

/** `natural` scaled down (never up) to fit inside `box`, proportions kept. At least 1 px each way. */
export function fitWithin(natural: Size, box: Size): Size {
  const scale = Math.min(1, box.width / natural.width, box.height / natural.height);
  return {
    width: Math.max(1, roundCoordinate(natural.width * scale)),
    height: Math.max(1, roundCoordinate(natural.height * scale)),
  };
}

/** Top-left of a `size` box centered on (cx, cy). */
export function topLeftFor(size: Size, cx: number, cy: number): { x: number; y: number } {
  return { x: roundCoordinate(cx - size.width / 2), y: roundCoordinate(cy - size.height / 2) };
}
