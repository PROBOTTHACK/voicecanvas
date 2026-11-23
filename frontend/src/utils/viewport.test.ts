import { describe, expect, it } from "vitest";
import { computeViewport, EMPTY_VIEWPORT, zoomPercent } from "./viewport";

const DOC = { width: 1080, height: 1080 };

describe("computeViewport", () => {
  it("snaps the canvas to whole pixels and derives scale from that width", () => {
    const vp = computeViewport({ width: 1301, height: 683 }, DOC, 48); // available 587px tall
    expect(Number.isInteger(vp.width)).toBe(true);
    expect(Number.isInteger(vp.height)).toBe(true);
    expect(vp.width).toBe(587);
    expect(vp.scale).toBe(587 / 1080);
    expect(vp.height).toBe(587);
  });

  it("zoom label is derived from the same scale that drives the canvas", () => {
    const vp = computeViewport({ width: 1200, height: 636 }, DOC, 48); // 540px -> exactly 50%
    expect(vp.width).toBe(540);
    expect(vp.scale).toBe(0.5);
    expect(zoomPercent(vp)).toBe(50);
    expect(zoomPercent(vp)).toBe(Math.round((vp.width / DOC.width) * 100));
  });

  it("never upscales beyond 100%", () => {
    expect(computeViewport({ width: 4000, height: 4000 }, DOC, 48)).toEqual({ scale: 1, width: 1080, height: 1080 });
  });

  it("returns an empty viewport for degenerate containers", () => {
    expect(computeViewport({ width: 0, height: 0 }, DOC, 48)).toEqual(EMPTY_VIEWPORT);
    expect(computeViewport({ width: 90, height: 500 }, DOC, 48)).toEqual(EMPTY_VIEWPORT);
    expect(computeViewport({ width: 100.5, height: 500 }, DOC, 50)).toEqual(EMPTY_VIEWPORT); // < 1px
  });

  it("keeps aspect ratio for non-square documents", () => {
    const vp = computeViewport({ width: 1000, height: 1000 }, { width: 1920, height: 1080 }, 0);
    expect(vp.width).toBe(1000);
    expect(vp.height).toBe(Math.round(1080 * (1000 / 1920)));
    expect(vp.scale).toBe(1000 / 1920);
  });
});
