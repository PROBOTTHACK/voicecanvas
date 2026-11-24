import { beforeEach, describe, expect, it } from "vitest";
import { createInitialEditorState, useEditorStore } from "../../store/editorStore";
import { createInitialViewportState, useViewportStore } from "../../store/viewportStore";
import { dispatchCommand } from "../commands/dispatch";
import { viewToDoc } from "../../utils/viewport";
import { fitToScreen, panView, setContainerSize, zoomAtPoint, zoomStep, zoomToActualSize } from "./navigation";

const vp = () => useViewportStore.getState();

beforeEach(() => {
  useEditorStore.setState(createInitialEditorState(), true);
  useViewportStore.setState(createInitialViewportState(), true);
  setContainerSize({ width: 1000.7, height: 800.2 }); // measured sizes are floored
});

describe("viewport navigation", () => {
  it("starts fitted to whole-pixel container", () => {
    expect(vp().container).toEqual({ width: 1000, height: 800 });
    expect(vp().mode).toBe("fit");
    expect(vp().view).toEqual({ zoom: 704 / 1080, panX: 148, panY: 48 });
  });

  it("fit mode re-fits on resize; manual mode keeps zoom and center", () => {
    setContainerSize({ width: 1200, height: 900 });
    expect(vp().view!.zoom).toBe(804 / 1080);
    zoomStep(1);
    const zoom = vp().view!.zoom;
    const centerDoc = viewToDoc(vp().view!, { x: 600, y: 450 });
    setContainerSize({ width: 900, height: 700 });
    expect(vp().mode).toBe("manual");
    expect(vp().view!.zoom).toBe(zoom);
    const after = viewToDoc(vp().view!, { x: 450, y: 350 });
    expect(after.x).toBeCloseTo(centerDoc.x, 9);
    expect(after.y).toBeCloseTo(centerDoc.y, 9);
  });

  it("zoom steps go through the presets about the center; 100% and fit", () => {
    zoomStep(1);
    expect(vp().view!.zoom).toBe(0.67);
    zoomStep(1);
    expect(vp().view!.zoom).toBe(0.75);
    zoomToActualSize();
    expect(vp().view!.zoom).toBe(1);
    expect(vp().mode).toBe("manual");
    fitToScreen();
    expect(vp().mode).toBe("fit");
    expect(vp().view).toEqual({ zoom: 704 / 1080, panX: 148, panY: 48 });
  });

  it("zoom at a point over the page keeps that document point exactly under it", () => {
    const anchor = { x: 371.25, y: 402.5 };
    const before = viewToDoc(vp().view!, anchor);
    for (const factor of [1.3, 1.3, 2.4, 0.7, 3]) {
      zoomAtPoint(factor, anchor);
      const now = viewToDoc(vp().view!, anchor);
      expect(now.x).toBeCloseTo(before.x, 9);
      expect(now.y).toBeCloseTo(before.y, 9);
    }
  });

  it("panning moves the view and never loses the page", () => {
    const start = vp().view!;
    panView(40, -25);
    expect(vp().view).toMatchObject({ panX: start.panX + 40, panY: start.panY - 25 });
    panView(100000, 100000);
    expect(vp().view!.panX).toBe(1000 - 64);
    expect(vp().view!.panY).toBe(800 - 64);
  });

  it("never touches the document, its revision or the history", () => {
    dispatchCommand({ command: { operation: "shape.create", parameters: { shape: "rectangle" } }, origin: "ui" });
    const before = useEditorStore.getState();
    zoomStep(1);
    zoomAtPoint(2, { x: 10, y: 10 });
    panView(30, 30);
    zoomToActualSize();
    fitToScreen();
    setContainerSize({ width: 640, height: 480 });
    const after = useEditorStore.getState();
    expect(after.document).toBe(before.document);
    expect(after.documentRevision).toBe(before.documentRevision);
    expect(after.history).toBe(before.history);
    expect(after.selectedObjectIds).toBe(before.selectedObjectIds);
  });
});
