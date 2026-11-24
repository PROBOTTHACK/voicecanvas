import { describe, expect, it } from "vitest";
import type { CircleObject, RectangleObject, TextObject } from "../../types/document";
import {
  baseProps,
  centerFor,
  controlVisibility,
  ellipseProps,
  fontSpec,
  IDENTITY_TRANSFORM,
  rectProps,
  textboxProps,
} from "./fabricProps";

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

  it("VC-004c: draggable, resizable and rotatable via handles; skew/flip locked", () => {
    for (const object of [rect, circle]) {
      expect(baseProps(object)).toMatchObject({
        selectable: true,
        evented: true,
        hasControls: true,
        lockMovementX: false,
        lockMovementY: false,
        hoverCursor: "move",
        lockScalingX: false,
        lockScalingY: false,
        lockRotation: false,
        lockSkewingX: true,
        lockSkewingY: true,
        lockScalingFlip: true,
        borderColor: "#6366F1",
        cornerStrokeColor: "#6366F1",
        transparentCorners: false,
      });
    }
  });

  it("always writes the identity transform (no leftover scale, skew or flip)", () => {
    expect(IDENTITY_TRANSFORM).toEqual({ scaleX: 1, scaleY: 1, skewX: 0, skewY: 0, flipX: false, flipY: false });
    for (const object of [rect, circle, text]) expect(baseProps(object)).toMatchObject(IDENTITY_TRANSFORM);
    expect(textboxProps(text)).toMatchObject(IDENTITY_TRANSFORM);
  });

  it("applies the model's flip on top of the identity transform (scale/skew stay identity)", () => {
    expect(baseProps({ ...rect, flipX: true })).toMatchObject({ flipX: true, flipY: false, scaleX: 1, scaleY: 1 });
    expect(baseProps({ ...circle, flipY: true })).toMatchObject({ flipX: false, flipY: true });
    expect(textboxProps({ ...text, flipX: true, flipY: true })).toMatchObject({ flipX: true, flipY: true, scaleX: 1 });
  });

  it("maps stroke styles to dash patterns scaled by the stroke width", () => {
    expect(baseProps({ ...rect, stroke: "#000000", strokeWidth: 4 })).toMatchObject({ strokeDashArray: null, strokeLineCap: "butt" });
    expect(baseProps({ ...rect, stroke: "#000000", strokeWidth: 4, strokeStyle: "dashed" })).toMatchObject({ strokeDashArray: [12, 8], strokeLineCap: "butt" });
    expect(baseProps({ ...rect, stroke: "#000000", strokeWidth: 4, strokeStyle: "dotted" })).toMatchObject({ strokeDashArray: [0, 8], strokeLineCap: "round" });
    expect(baseProps(rect)).toMatchObject({ stroke: null, strokeWidth: 0, strokeDashArray: null });
  });

  it("a locked model object can be selected but not moved, resized or rotated", () => {
    expect(baseProps({ ...rect, locked: true })).toMatchObject({
      selectable: true,
      hasControls: false,
      lockMovementX: true,
      lockMovementY: true,
      lockScalingX: true,
      lockScalingY: true,
      lockRotation: true,
    });
    expect(textboxProps({ ...text, locked: true })).toMatchObject({ hasControls: false, lockScalingX: true, lockRotation: true });
  });
});

describe("controlVisibility", () => {
  it("shapes show all resize handles and rotation", () => {
    for (const type of ["rectangle", "circle"] as const) {
      expect(Object.values(controlVisibility(type)).every(Boolean)).toBe(true);
    }
  });

  it("text shows only the width handles and rotation", () => {
    expect(controlVisibility("text")).toEqual({
      tl: false,
      tr: false,
      bl: false,
      br: false,
      mt: false,
      mb: false,
      ml: true,
      mr: true,
      mtr: true,
    });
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

  it("maps italic, justify and text decorations (absent decorations render as off)", () => {
    expect(textboxProps(text)).toMatchObject({ underline: false, linethrough: false });
    expect(textboxProps({ ...text, fontStyle: "italic", textAlign: "justify", underline: true, linethrough: true })).toMatchObject({
      fontStyle: "italic",
      textAlign: "justify",
      underline: true,
      linethrough: true,
    });
  });

  it("converts letter spacing (px) to Fabric charSpacing (1/1000 em)", () => {
    expect(textboxProps({ ...text, letterSpacing: 3.2 }).charSpacing).toBeCloseTo(50); // 3.2px / 64px * 1000
  });

  it("text is selectable, not editable by Fabric's own click (the adapter starts editing sessions); width-only resize", () => {
    expect(textboxProps(text)).toMatchObject({
      selectable: true,
      evented: true,
      editable: false,
      hasControls: true,
      lockMovementX: false,
      lockScalingX: false,
      lockScalingY: true,
      lockRotation: false,
    });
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
