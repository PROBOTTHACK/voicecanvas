import { describe, expect, it } from "vitest";
import type { CircleObject, RectangleObject } from "../../types/document";
import { baseProps, ellipseProps, rectProps } from "./fabricProps";

const rect: RectangleObject = {
  id: "rect-1",
  type: "rectangle",
  x: 390,
  y: 440,
  width: 300,
  height: 200,
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
  fill: "#6366F1",
  cornerRadius: 0,
};

const circle: CircleObject = {
  id: "circle-1",
  type: "circle",
  x: 440,
  y: 440,
  width: 200,
  height: 200,
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
  fill: "#22C55E",
};

describe("baseProps", () => {
  it("converts model top-left to an explicit center origin", () => {
    expect(baseProps(rect)).toMatchObject({ originX: "center", originY: "center", left: 540, top: 540 });
  });

  it("maps rotation to angle without moving the center", () => {
    expect(baseProps({ ...rect, rotation: 45 })).toMatchObject({ angle: 45, left: 540, top: 540 });
  });

  it("passes opacity, visibility and fill through", () => {
    expect(baseProps({ ...rect, opacity: 0.4, visible: false, fill: "#000000" })).toMatchObject({
      opacity: 0.4,
      visible: false,
      fill: "#000000",
    });
  });

  it("has no stroke when the model has no stroke color", () => {
    expect(baseProps(rect)).toMatchObject({ stroke: null, strokeWidth: 0 });
  });

  it("defaults stroke width to 1 when only a stroke color is set", () => {
    expect(baseProps({ ...rect, stroke: "#FF0000" })).toMatchObject({ stroke: "#FF0000", strokeWidth: 1, strokeUniform: true });
  });

  it("uses the model stroke width when set", () => {
    expect(baseProps({ ...rect, stroke: "#FF0000", strokeWidth: 6 })).toMatchObject({ strokeWidth: 6 });
  });

  it("keeps objects non-selectable and non-evented until VC-004", () => {
    expect(baseProps(rect)).toMatchObject({ selectable: false, evented: false });
    expect(baseProps(circle)).toMatchObject({ selectable: false, evented: false });
  });
});

describe("rectProps", () => {
  it("maps size and corner radius", () => {
    expect(rectProps({ ...rect, cornerRadius: 16 })).toMatchObject({ width: 300, height: 200, rx: 16, ry: 16 });
  });
});

describe("ellipseProps", () => {
  it("maps width/height to radii", () => {
    expect(ellipseProps(circle)).toMatchObject({ rx: 100, ry: 100, left: 540, top: 540 });
  });

  it("supports non-uniform sizes", () => {
    expect(ellipseProps({ ...circle, width: 300, height: 120 })).toMatchObject({ rx: 150, ry: 60 });
  });
});
