import { describe, expect, it } from "vitest";
import {
  clampPan,
  docToView,
  fitView,
  MAX_ZOOM,
  MIN_ZOOM,
  PAN_MARGIN,
  recenter,
  stepZoom,
  viewToDoc,
  wheelPan,
  wheelZoomFactor,
  zoomAt,
  zoomPercent,
  ZOOM_STEPS,
  type View,
} from "./viewport";

const DOC = { width: 1080, height: 1080 };

describe("fitView", () => {
  it("snaps the page to whole pixels, derives the zoom from that width, and centers it on whole pixels", () => {
    const view = fitView({ width: 1301, height: 683 }, DOC, 48)!; // available 587px tall
    expect(view.zoom).toBe(587 / 1080);
    expect(view.panX).toBe(Math.round((1301 - 587) / 2));
    expect(view.panY).toBe(48);
    expect(Number.isInteger(view.panX) && Number.isInteger(view.panY)).toBe(true);
  });

  it("zoom label and page size come from the same zoom", () => {
    const view = fitView({ width: 1200, height: 636 }, DOC, 48)!; // 540px -> exactly 50%
    expect(view.zoom).toBe(0.5);
    expect(zoomPercent(view.zoom)).toBe(50);
  });

  it("never upscales beyond 100%", () => {
    expect(fitView({ width: 4000, height: 4000 }, DOC, 48)).toEqual({ zoom: 1, panX: 1460, panY: 1460 });
  });

  it("returns null for containers too small to show the page", () => {
    expect(fitView({ width: 0, height: 0 }, DOC, 48)).toBeNull();
    expect(fitView({ width: 90, height: 500 }, DOC, 48)).toBeNull();
    expect(fitView({ width: 100.5, height: 500 }, DOC, 50)).toBeNull(); // < 1px
  });

  it("keeps the aspect ratio for non-square documents", () => {
    const view = fitView({ width: 1000, height: 1000 }, { width: 1920, height: 1080 }, 0)!;
    expect(view.zoom).toBe(1000 / 1920);
    expect(view.panX).toBe(0);
  });
});

describe("zoomAt", () => {
  const view: View = { zoom: 0.62, panX: 133.5, panY: -41.25 };

  it.each([
    [{ x: 400, y: 300 }, 1.75],
    [{ x: 0, y: 0 }, 0.1],
    [{ x: 913.37, y: 12.5 }, 8],
    [{ x: 250, y: 600 }, 0.3333],
  ])("keeps the document point under %j exactly in place (zoom %d)", (anchor, zoom) => {
    const before = viewToDoc(view, anchor);
    const next = zoomAt(view, zoom, anchor);
    const after = viewToDoc(next, anchor);
    expect(after.x).toBeCloseTo(before.x, 9);
    expect(after.y).toBeCloseTo(before.y, 9);
    expect(docToView(next, before).x).toBeCloseTo(anchor.x, 9);
  });

  it("clamps the zoom to the range (and still keeps the anchor fixed)", () => {
    expect(zoomAt(view, 100, { x: 10, y: 10 }).zoom).toBe(MAX_ZOOM);
    const tiny = zoomAt(view, 0.001, { x: 10, y: 10 });
    expect(tiny.zoom).toBe(MIN_ZOOM);
    expect(viewToDoc(tiny, { x: 10, y: 10 }).x).toBeCloseTo(viewToDoc(view, { x: 10, y: 10 }).x, 9);
  });
});

describe("stepZoom", () => {
  it("steps through the presets in both directions", () => {
    expect(stepZoom(1, 1)).toBe(1.25);
    expect(stepZoom(1, -1)).toBe(0.75);
    expect(stepZoom(0.62, 1)).toBe(0.67); // between presets: next preset up
    expect(stepZoom(0.62, -1)).toBe(0.5);
  });

  it("stops at the ends", () => {
    expect(stepZoom(MAX_ZOOM, 1)).toBe(MAX_ZOOM);
    expect(stepZoom(MIN_ZOOM, -1)).toBe(MIN_ZOOM);
    expect(ZOOM_STEPS[0]).toBe(MIN_ZOOM);
    expect(ZOOM_STEPS.at(-1)).toBe(MAX_ZOOM);
  });
});

describe("wheel", () => {
  it("zoom factor is smooth, direction-correct and symmetric", () => {
    expect(wheelZoomFactor(-100)).toBeGreaterThan(1);
    expect(wheelZoomFactor(100)).toBeLessThan(1);
    expect(wheelZoomFactor(-100) * wheelZoomFactor(100)).toBeCloseTo(1, 12);
    expect(wheelZoomFactor(-3, 1)).toBeCloseTo(wheelZoomFactor(-48), 12); // line mode
    expect(wheelZoomFactor(-100000)).toBeCloseTo(wheelZoomFactor(-200), 12); // capped per event
  });

  it("plain wheel pans vertically, Shift+wheel horizontally", () => {
    expect(wheelPan(0, 120, 0, false)).toEqual({ x: -0, y: -120 });
    expect(wheelPan(0, 120, 0, true)).toEqual({ x: -120, y: 0 }); // Windows: Shift+wheel arrives as deltaY
    expect(wheelPan(80, 0, 0, true)).toEqual({ x: -80, y: -0 }); // macOS: already horizontal
    expect(wheelPan(0, 3, 1, false)).toEqual({ x: -0, y: -48 });
  });
});

describe("clampPan", () => {
  const container = { width: 1000, height: 800 };

  it("leaves a view that shows the page unchanged", () => {
    const view = { zoom: 0.5, panX: 100, panY: 50 };
    expect(clampPan(view, container, DOC)).toEqual(view);
  });

  it("keeps at least PAN_MARGIN px of the page in view on each side", () => {
    const left = clampPan({ zoom: 1, panX: -5000, panY: 5000 }, container, DOC);
    expect(left.panX + 1080).toBe(PAN_MARGIN); // page's right edge PAN_MARGIN px into view
    expect(left.panY).toBe(800 - PAN_MARGIN); // page's top edge PAN_MARGIN px above the bottom
  });

  it("keeps the whole page in view when it is smaller than the margin", () => {
    const tiny = clampPan({ zoom: 0.01, panX: -100, panY: 2000 }, container, DOC); // page is 10.8px
    expect(tiny.panX).toBeCloseTo(0, 9);
    expect(tiny.panY + 10.8).toBeCloseTo(800, 9);
  });
});

describe("recenter", () => {
  it("keeps the document point at the center when the container resizes", () => {
    const view = { zoom: 1.75, panX: -300, panY: -120 };
    const next = recenter(view, { width: 1000, height: 800 }, { width: 700, height: 900 });
    const before = viewToDoc(view, { x: 500, y: 400 });
    const after = viewToDoc(next, { x: 350, y: 450 });
    expect(after.x).toBeCloseTo(before.x, 9);
    expect(after.y).toBeCloseTo(before.y, 9);
    expect(next.zoom).toBe(1.75);
  });
});
