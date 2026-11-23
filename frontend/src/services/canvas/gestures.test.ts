import { describe, expect, it } from "vitest";
import { moveDelta } from "./gestures";

describe("moveDelta", () => {
  it("is the difference from the original position", () => {
    expect(moveDelta({ left: 640, top: 520 }, { left: 540, top: 540 })).toEqual({ dx: 100, dy: -20 });
  });

  it("rounds to 0.01 px", () => {
    expect(moveDelta({ left: 100.123456, top: 50.005001 }, { left: 0, top: 0 })).toEqual({ dx: 100.12, dy: 50.01 });
  });

  it("returns zero (not -0) for a drag that returns to the start", () => {
    const delta = moveDelta({ left: 540.0001, top: 539.9999 }, { left: 540, top: 540 });
    expect(delta).toEqual({ dx: 0, dy: 0 });
    expect(Object.is(delta.dy, -0)).toBe(false);
  });
});
