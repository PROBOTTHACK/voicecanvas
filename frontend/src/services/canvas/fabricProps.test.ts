import { describe, expect, it } from "vitest";
import type { CircleObject, RectangleObject, TextObject } from "../../types/document";
import { baseProps, centerFor, ellipseProps, fontSpec, rectProps, textboxProps } from "./fabricProps";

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

  it("VC-004b: draggable with accent border, no handles; scale/rotate/skew/flip locked", () => {
    for (const object of [rect, circle]) {
      expect(baseProps(object)).toMatchObject({
        selectable: true,
        evented: true,
        hasControls: false,
        lockMovementX: false,
        lockMovementY: false,
        hoverCursor: "move",
        lockScalingX: true,
        lockScalingY: true,
        lockRotation: true,
        lockSkewingX: true,
        lockSkewingY: true,
        lockScalingFlip: true,
        borderColor: "#6366F1",
      });
    }
  });

  it("a locked model object can be selected but not dragged", () => {
    expect(baseProps({ ...rect, locked: true })).toMatchObject({ selectable: true, lockMovementX: true, lockMovementY: true });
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

const text: TextObject = {
  id: "text-1",
  type: "text",
  x: 240,
  y: 500,
  width: 600,
  height: 74.24,
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
  fill: "#111111",
  text: "Add a heading",
  fontFamily: "Inter Variable",
  fontSize: 64,
  fontWeight: "700",
  fontStyle: "normal",
  textAlign: "left",
  lineHeight: 1.16,
  letterSpacing: 0,
};

describe("centerFor", () => {
  it("keeps the top-left fixed for any rendered size", () => {
    expect(centerFor(240, 500, 600, 72.3)).toEqual({ left: 540, top: 536.15 });
    expect(centerFor(240, 500, 900, 150)).toEqual({ left: 690, top: 575 });
  });
});

describe("textboxProps", () => {
  it("maps typography and leaves position to the adapter", () => {
    const props = textboxProps(text);
    expect(props).toMatchObject({
      width: 600,
      fontFamily: "Inter Variable",
      fontSize: 64,
      fontWeight: "700",
      fontStyle: "normal",
      textAlign: "left",
      lineHeight: 1.16,
      charSpacing: 0,
      fill: "#111111",
      originX: "center",
      originY: "center",
      splitByGrapheme: false,
    });
    expect(props).not.toHaveProperty("left");
    expect(props).not.toHaveProperty("top");
  });

  it("converts letter spacing (px) to Fabric charSpacing (1/1000 em)", () => {
    expect(textboxProps({ ...text, letterSpacing: 3.2 }).charSpacing).toBeCloseTo(50); // 3.2px / 64px * 1000
  });

  it("text is selectable but never editable on the canvas; transforms locked in VC-004a", () => {
    expect(textboxProps(text)).toMatchObject({ selectable: true, evented: true, editable: false, hasControls: false, lockMovementX: false });
  });

  it("defaults optional typography", () => {
    const { fontStyle: _s, textAlign: _a, lineHeight: _l, letterSpacing: _ls, ...bare } = text;
    expect(textboxProps(bare as TextObject)).toMatchObject({ fontStyle: "normal", textAlign: "left", lineHeight: 1.16, charSpacing: 0 });
  });
});

describe("fontSpec", () => {
  it("builds a CSS font shorthand for loading/checking", () => {
    expect(fontSpec(text)).toBe('normal 700 64px "Inter Variable"');
  });
});
