import { describe, expect, it } from "vitest";
import { grabOffset, handleOrigin, moveDelta, resizedShapeBox, resizedTextBox, selectionScaleOf, withoutGrabOffset } from "./gestures";

describe("grab offset (resize handles)", () => {
  it("maps normalized control positions to numeric Fabric origins", () => {
    expect(handleOrigin({ x: 0.5, y: 0.5 })).toEqual({ originX: 1, originY: 1 }); // br
    expect(handleOrigin({ x: -0.5, y: 0 })).toEqual({ originX: 0, originY: 0.5 }); // ml
    expect(handleOrigin({ x: 0, y: -0.5 })).toEqual({ originX: 0.5, originY: 0 }); // mt
  });

  it("at the press point the handler sees exactly the handle point (drag-and-return is a no-op)", () => {
    const handle = { x: 250.37, y: 124.81 };
    const press = { x: 253, y: 122 }; // ~3 screen px off-centre, whole client pixels
    const offset = grabOffset(press, handle);
    const seen = withoutGrabOffset(press, offset);
    // Equal up to float noise (~1e-13), far below the 0.01 px model rounding.
    expect(seen.x).toBeCloseTo(handle.x, 9);
    expect(seen.y).toBeCloseTo(handle.y, 9);
  });

  it("is relative: every pointer move moves the handler's point by the same amount (small moves kept)", () => {
    const offset = grabOffset({ x: 103, y: 47 }, { x: 100, y: 50 });
    expect(withoutGrabOffset({ x: 103.5, y: 47 }, offset)).toEqual({ x: 100.5, y: 50 });
    expect(withoutGrabOffset({ x: 143, y: 17 }, offset)).toEqual({ x: 140, y: 20 });
  });

  it("is the identity for a press exactly on the handle", () => {
    const offset = grabOffset({ x: 10, y: 20 }, { x: 10, y: 20 });
    expect(offset).toEqual({ x: 0, y: 0 });
    expect(withoutGrabOffset({ x: 37.25, y: -4 }, offset)).toEqual({ x: 37.25, y: -4 });
  });
});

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

// --- Model-convention helpers (independent of the code under test) ---------

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

const rotateVec = (x: number, y: number, degrees: number) => {
  const r = (degrees * Math.PI) / 180;
  return { x: x * Math.cos(r) - y * Math.sin(r), y: x * Math.sin(r) + y * Math.cos(r) };
};

/** World position of a box point given in unit coordinates (-0.5..0.5), rotated about the box center. */
function worldPoint(box: Box, degrees: number, ux: number, uy: number) {
  const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const v = rotateVec(ux * box.width, uy * box.height, degrees);
  return { x: center.x + v.x, y: center.y + v.y };
}

/** Center a renderer shows when the point (ux, uy) stays at `anchor` and the box becomes width x height. */
function centerKeeping(anchor: { x: number; y: number }, width: number, height: number, degrees: number, ux: number, uy: number) {
  const v = rotateVec(-ux * width, -uy * height, degrees);
  return { x: anchor.x + v.x, y: anchor.y + v.y };
}

const expectPoint = (actual: { x: number; y: number }, expected: { x: number; y: number }) => {
  expect(actual.x).toBeCloseTo(expected.x, 9);
  expect(actual.y).toBeCloseTo(expected.y, 9);
};

describe("resizedShapeBox", () => {
  it("folds scale into size and derives the top-left from the center", () => {
    const box = resizedShapeBox({ center: { x: 200, y: 100 }, width: 100, height: 50, scaleX: 1.5, scaleY: 2 });
    expect(box).toEqual({ x: 125, y: 50, width: 150, height: 100 });
  });

  for (const degrees of [0, 30, 90, 211]) {
    it(`keeps the corner Fabric anchored at ${degrees}°`, () => {
      const model: Box = { x: 40, y: 70, width: 120, height: 80 };
      const anchor = worldPoint(model, degrees, -0.5, -0.5); // dragging br: tl stays
      const [scaleX, scaleY] = [1.75, 0.6];
      const [w, h] = [model.width * scaleX, model.height * scaleY];
      const center = centerKeeping(anchor, w, h, degrees, -0.5, -0.5);

      const result = resizedShapeBox({ center, width: model.width, height: model.height, scaleX, scaleY });
      expect(result.width).toBeCloseTo(w, 9);
      expect(result.height).toBeCloseTo(h, 9);
      expectPoint(worldPoint(result, degrees, -0.5, -0.5), anchor);
    });
  }

  it("clamps to the 1 px minimum about the center", () => {
    const box = resizedShapeBox({ center: { x: 10, y: 10 }, width: 100, height: 100, scaleX: 0.001, scaleY: 1 });
    expect(box).toEqual({ x: 9.5, y: -40, width: 1, height: 100 });
  });
});

describe("resizedTextBox", () => {
  const model: Box = { x: 100, y: 200, width: 300, height: 40 };

  it("at 0°: dragging the right handle keeps x/y; dragging the left keeps the right edge", () => {
    // Right handle: left edge (top-left corner) fixed, text re-wraps to 2 lines.
    const right = resizedTextBox({ center: { x: 100 + 90, y: 200 + 40 }, width: 180, height: 80, angle: 0 }, "left");
    expect(right).toEqual({ x: 100, y: 200, width: 180 });
    // Left handle: right edge fixed at 400.
    const left = resizedTextBox({ center: { x: 400 - 90, y: 200 + 40 }, width: 180, height: 80, angle: 0 }, "right");
    expect(left).toEqual({ x: 220, y: 200, width: 180 });
  });

  for (const degrees of [30, 90, 300]) {
    for (const anchor of ["left", "right"] as const) {
      it(`keeps the ${anchor} anchor edge fixed for text rotated ${degrees}°, with the re-wrapped height`, () => {
        const ux = anchor === "left" ? -0.5 : 0.5;
        const top = worldPoint(model, degrees, ux, -0.5);
        const [w, h] = [170, 120]; // narrower, more lines
        const center = centerKeeping(top, w, h, degrees, ux, -0.5);

        const result = resizedTextBox({ center, width: w, height: h, angle: degrees }, anchor);
        expect(result).not.toHaveProperty("height");
        expect(result.width).toBe(w);
        // With the measured height the renderer will sync, the whole anchor edge is where it was.
        const synced: Box = { ...result, height: h };
        expectPoint(worldPoint(synced, degrees, ux, -0.5), top);
        const down = rotateVec(0, h, degrees); // the edge runs "down" the rotated box from its top
        expectPoint(worldPoint(synced, degrees, ux, 0.5), { x: top.x + down.x, y: top.y + down.y });
      });
    }
  }

  it("grows back to the 20 px minimum away from the anchor edge", () => {
    const left = resizedTextBox({ center: { x: 105, y: 220 }, width: 10, height: 40, angle: 0 }, "left");
    expect(left).toEqual({ x: 100, y: 200, width: 20 });
    const right = resizedTextBox({ center: { x: 395, y: 220 }, width: 10, height: 40, angle: 0 }, "right");
    expect(right).toEqual({ x: 380, y: 200, width: 20 });

    // Rotated 90°: the anchor (left edge, now on top) stays put.
    const rotated: Box = { x: 0, y: 0, width: 10, height: 40 };
    const anchorTop = worldPoint(rotated, 90, -0.5, -0.5);
    const result = resizedTextBox({ center: { x: 5, y: 20 }, width: 10, height: 40, angle: 90 }, "left");
    expect(result.width).toBe(20);
    expectPoint(worldPoint({ ...result, height: 40 }, 90, -0.5, -0.5), anchorTop);
  });
});

describe("selectionScaleOf (multi-selection scale gesture)", () => {
  const start = { center: { x: 300, y: 250 }, scaleX: 1, scaleY: 1 };

  it("corner drag: factors and the opposite corner as the fixed point", () => {
    // box 100..500 x 100..400 scaled 1.5x about its top-left (100, 100)
    const end = { center: { x: 100 + 1.5 * 200, y: 100 + 1.5 * 150 }, scaleX: 1.5, scaleY: 1.5 };
    const result = selectionScaleOf(start, end);
    expect(result.sx).toBe(1.5);
    expect(result.sy).toBe(1.5);
    expect(result.originX).toBeCloseTo(100, 9);
    expect(result.originY).toBeCloseTo(100, 9);
  });

  it("edge drag: the unscaled axis keeps the start center", () => {
    // right edge: scaled 2x about the left edge x = 100
    const result = selectionScaleOf(start, { center: { x: 500, y: 250 }, scaleX: 2, scaleY: 1 });
    expect(result).toMatchObject({ sx: 2, sy: 1, originY: 250 });
    expect(result.originX).toBeCloseTo(100, 9);
  });

  it("relative to the start scale", () => {
    expect(selectionScaleOf({ ...start, scaleX: 2, scaleY: 2 }, { center: { x: 300, y: 250 }, scaleX: 3, scaleY: 3 })).toMatchObject({ sx: 1.5, sy: 1.5 });
  });
});
