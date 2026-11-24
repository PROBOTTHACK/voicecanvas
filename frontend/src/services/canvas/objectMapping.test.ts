import { controlsUtils, Rect, type Canvas, type Control, type FabricObject, type TPointerEvent, type Transform } from "fabric";
import { describe, expect, it } from "vitest";
import { roundCoordinate } from "../../features/document/geometry";
import type { CircleObject, RectangleObject } from "../../types/document";
import { handleOrigin, resizedShapeBox } from "./gestures";
import { configureResizeControls, createFabricObject, RESIZE_CONTROL_KEYS } from "./objectMapping";

/*
 * Fabric control configuration, exercised through Fabric's OWN control
 * handlers (scalingEqually, scalingXOrSkewingY, changeWidth) with a transform
 * built the way Fabric's `_setupCurrentTransform` builds it. Textbox itself
 * needs a DOM to measure text, so the text-control tests drive the Textbox
 * control set (changeWidth + anchors) on a plain object: changeWidth only sets
 * `width`, and the wrapping/anchor logic under test is identical.
 */

const rectModel = (overrides: Partial<RectangleObject> = {}): RectangleObject => ({
  id: "rect-1",
  type: "rectangle",
  x: 200,
  y: 150,
  width: 300,
  height: 200,
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
  fill: "#6366F1",
  cornerRadius: 0,
  ...overrides,
});

const circleModel: CircleObject = {
  id: "circle-1",
  type: "circle",
  x: 400,
  y: 300,
  width: 160,
  height: 160,
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
  fill: "#22C55E",
};

interface Pt {
  x: number;
  y: number;
}

const EVENT = { shiftKey: false, altKey: false, ctrlKey: false, metaKey: false } as unknown as TPointerEvent;

/** Fabric's handlers read these canvas members (uniform scaling, zoom for padding, event firing). */
function attachStubCanvas(target: FabricObject): void {
  const stub = { uniformScaling: true, uniScaleKey: "shiftKey", getZoom: () => 1, fire: () => undefined };
  target.canvas = stub as unknown as Canvas;
}

/** Same as Fabric's `_getOriginFromCorner` (anchor point, then its legacy left/right/top/bottom override). */
function gestureOrigin(control: Control, key: string): { x: string | number; y: string | number } {
  const anchor = control.getTransformAnchorPoint();
  const origin: { x: string | number; y: string | number } = { x: anchor.x, y: anchor.y };
  if (["ml", "tl", "bl"].includes(key)) origin.x = "right";
  else if (["mr", "tr", "br"].includes(key)) origin.x = "left";
  if (["tl", "mt", "tr"].includes(key)) origin.y = "bottom";
  else if (["bl", "mb", "br"].includes(key)) origin.y = "top";
  return origin;
}

const rotateVec = (v: Pt, degrees: number): Pt => {
  const r = (degrees * Math.PI) / 180;
  return { x: v.x * Math.cos(r) - v.y * Math.sin(r), y: v.x * Math.sin(r) + v.y * Math.cos(r) };
};
const add = (a: Pt, b: Pt): Pt => ({ x: a.x + b.x, y: a.y + b.y });

/** Exact scene point of a handle (what Fabric draws and hit-tests, padding/offset 0). */
function handlePoint(target: FabricObject, key: string): Pt {
  const { originX, originY } = handleOrigin(target.controls[key]);
  const p = target.getPositionByOrigin(originX, originY);
  return { x: p.x, y: p.y };
}

/**
 * Presses `key` at `press` (scene px) like Fabric's mouse-down: builds the
 * transform, runs the control's mouse-down handler, and returns a `moveTo`
 * that runs the control's action handler as Fabric's mouse-move does.
 */
function pressHandle(target: FabricObject, key: string, press: Pt) {
  const control = target.controls[key];
  const origin = gestureOrigin(control, key);
  const transform = {
    target,
    corner: key,
    action: control.getActionName(EVENT, control, target),
    actionHandler: control.getActionHandler(EVENT, target, control)?.bind(control),
    actionPerformed: false,
    scaleX: target.scaleX,
    scaleY: target.scaleY,
    skewX: 0,
    skewY: 0,
    offsetX: press.x - target.left,
    offsetY: press.y - target.top,
    originX: origin.x,
    originY: origin.y,
    ex: press.x,
    ey: press.y,
    lastX: press.x,
    lastY: press.y,
    theta: (target.angle * Math.PI) / 180,
    width: target.width,
    height: target.height,
    shiftKey: false,
    altKey: false,
    original: {
      scaleX: target.scaleX,
      scaleY: target.scaleY,
      skewX: 0,
      skewY: 0,
      angle: target.angle,
      left: target.left,
      top: target.top,
      flipX: false,
      flipY: false,
      originX: origin.x,
      originY: origin.y,
    },
  } as unknown as Transform;
  control.getMouseDownHandler(EVENT, target, control)?.call(control, EVENT, transform, press.x, press.y);
  const anchor = target.getPositionByOrigin(transform.originX, transform.originY);
  return {
    anchor: { x: anchor.x, y: anchor.y },
    moveTo: (p: Pt) => transform.actionHandler!(EVENT, transform, p.x, p.y),
  };
}

/** The rounded model box the adapter would commit for a shape (`resizedShapeBox`). */
function shapeBox(target: FabricObject) {
  const box = resizedShapeBox({
    center: target.getCenterPoint(),
    width: target.width,
    height: target.height,
    scaleX: target.scaleX,
    scaleY: target.scaleY,
  });
  return { x: roundCoordinate(box.x), y: roundCoordinate(box.y), width: roundCoordinate(box.width), height: roundCoordinate(box.height) };
}

function shape(model: RectangleObject | CircleObject): FabricObject {
  const target = createFabricObject(model)!;
  attachStubCanvas(target);
  return target;
}

const expectPoint = (actual: Pt, expected: Pt) => {
  expect(actual.x).toBeCloseTo(expected.x, 9);
  expect(actual.y).toBeCloseTo(expected.y, 9);
};

/** ~3 screen px off-centre inside the handle (zoom 1 here; the browser suite covers 69% / 45%). */
const OFF_CENTRE = { x: 3, y: -2.5 };

describe("resize control configuration", () => {
  it("shapes: every resize handle preserves the grab offset; rotation and anchors stay Fabric's", () => {
    const target = shape(rectModel());
    for (const key of RESIZE_CONTROL_KEYS) {
      expect(target.controls[key].mouseDownHandler, key).toBeTypeOf("function");
    }
    expect(target.controls.br.actionHandler).not.toBe(controlsUtils.scalingEqually);
    expect(target.controls.mr.actionHandler).not.toBe(controlsUtils.scalingXOrSkewingY);
    expect(target.controls.mtr.actionHandler).toBe(controlsUtils.rotationWithSnapping);
    expect(target.controls.mtr.mouseDownHandler).toBeUndefined();
    expect(target.controls.ml.transformAnchorPoint).toBeUndefined();
  });

  it("text: width handles keep Fabric's `resizing` action, anchor the opposite TOP corner, and preserve the grab offset", () => {
    const controls = controlsUtils.createTextboxDefaultControls();
    configureResizeControls(controls, "text");
    expect(controls.ml.actionName).toBe("resizing");
    expect(controls.mr.actionName).toBe("resizing");
    expect(controls.ml.transformAnchorPoint).toEqual({ x: "right", y: "top" });
    expect(controls.mr.transformAnchorPoint).toEqual({ x: "left", y: "top" });
    expect(controls.ml.actionHandler).not.toBe(controlsUtils.changeWidth);
    expect(controls.ml.mouseDownHandler).toBeTypeOf("function");
    expect(controls.mtr.actionHandler).toBe(controlsUtils.rotationWithSnapping);
  });

  it("is per instance and idempotent (no shared or double-wrapped handlers)", () => {
    const a = shape(rectModel());
    const b = shape(rectModel({ id: "rect-2" }));
    expect(a.controls.br).not.toBe(b.controls.br);
    expect(controlsUtils.createObjectDefaultControls().br.mouseDownHandler).toBeUndefined();
    const wrapped = a.controls.br.actionHandler;
    configureResizeControls(a.controls, "rectangle");
    expect(a.controls.br.actionHandler).toBe(wrapped);
  });
});

describe("grab offset with Fabric's own resize handlers", () => {
  it("baseline: Fabric's unwrapped handler jumps by the grab offset, so drag-and-return is NOT a no-op", () => {
    const target = new Rect({ originX: "center", originY: "center", left: 350, top: 250, width: 300, height: 200, strokeWidth: 0 });
    attachStubCanvas(target);
    const press = add(handlePoint(target, "mr"), OFF_CENTRE);
    const gesture = pressHandle(target, "mr", press);
    gesture.moveTo(add(press, { x: 40, y: 0 }));
    gesture.moveTo(press);
    expect(target.width * target.scaleX).toBeCloseTo(303, 9); // jumped by the 3 px offset
  });

  for (const angle of [0, 30, 135]) {
    for (const key of ["br", "tl", "mr", "ml", "mb", "mt"]) {
      it(`${key} at ${angle}°: pressed off-centre, away and back -> exact original box (no-op)`, () => {
        const target = shape(rectModel({ rotation: angle }));
        const before = shapeBox(target);
        const press = add(handlePoint(target, key), OFF_CENTRE);
        const gesture = pressHandle(target, key, press);
        gesture.moveTo(add(press, { x: 37, y: 23 }));
        gesture.moveTo(add(press, { x: -12, y: 41 }));
        gesture.moveTo(press);
        expect(shapeBox(target)).toEqual(before);
        expect(target.scaleX).toBeCloseTo(1, 12);
        expect(target.scaleY).toBeCloseTo(1, 12);
      });
    }
  }

  for (const angle of [0, 30]) {
    it(`mr at ${angle}°: the first 1 px move resizes by 1 px (no jump), anchor edge fixed`, () => {
      const target = shape(rectModel({ rotation: angle }));
      const press = add(handlePoint(target, "mr"), OFF_CENTRE);
      const gesture = pressHandle(target, "mr", press);
      gesture.moveTo(add(press, rotateVec({ x: 1, y: 0 }, angle)));
      expect(target.width * target.scaleX).toBeCloseTo(301, 9);
      expectPoint(target.getPositionByOrigin("left", 0.5), gesture.anchor);
    });

    it(`br at ${angle}°: a genuine resize started off-centre grows by the pointer delta; opposite corner fixed`, () => {
      const target = shape(rectModel({ rotation: angle }));
      const press = add(handlePoint(target, "br"), OFF_CENTRE);
      const gesture = pressHandle(target, "br", press);
      // Along the diagonal in the object's frame: proportional scaling by (300+60)/300.
      gesture.moveTo(add(press, rotateVec({ x: 60, y: 40 }, angle)));
      expect(target.width * target.scaleX).toBeCloseTo(360, 9);
      expect(target.height * target.scaleY).toBeCloseTo(240, 9);
      expectPoint(target.getPositionByOrigin("left", "top"), gesture.anchor);
    });
  }

  it("stroked shapes: Fabric's strokeUniform scaling leaves a residual bounded by strokeWidth/size per 1 px step (known limitation)", () => {
    // Fabric divides by the CURRENT stroked size, so its scale depends on the path,
    // even with the pointer exactly back on the handle. Not caused by the grab offset.
    const target = shape(rectModel({ stroke: "#111111", strokeWidth: 2 }));
    const press = add(handlePoint(target, "mr"), OFF_CENTRE);
    const gesture = pressHandle(target, "mr", press);
    for (let d = 1; d <= 40; d++) gesture.moveTo(add(press, { x: d, y: 0 }));
    for (let d = 39; d >= 0; d--) gesture.moveTo(add(press, { x: d, y: 0 }));
    const residual = Math.abs(target.width * target.scaleX - 300);
    expect(residual).toBeGreaterThan(0);
    expect(residual).toBeLessThanOrEqual(2 / 300);
  });

  it("small legitimate resizes survive (0.25 px)", () => {
    const target = shape(rectModel());
    const press = add(handlePoint(target, "mb"), OFF_CENTRE);
    const gesture = pressHandle(target, "mb", press);
    gesture.moveTo(add(press, { x: 0, y: 0.25 }));
    expect(shapeBox(target).height).toBe(200.25);
  });

  it("circle (ellipse): side handle off-centre makes an ellipse; away and back is a no-op", () => {
    const target = shape(circleModel);
    const before = shapeBox(target);
    const press = add(handlePoint(target, "mr"), OFF_CENTRE);
    const gesture = pressHandle(target, "mr", press);
    gesture.moveTo(add(press, { x: 50, y: 0 }));
    expect(shapeBox(target)).toEqual({ ...before, width: 210 });
    gesture.moveTo(press);
    expect(shapeBox(target)).toEqual(before);
  });

  for (const angle of [0, 25]) {
    for (const key of ["ml", "mr"]) {
      it(`text width handle ${key} at ${angle}°: off-centre, no jump, genuine resize, return is a no-op, top anchor fixed`, () => {
        const target = new Rect({ originX: "center", originY: "center", left: 500, top: 400, width: 300, height: 120, angle, strokeWidth: 0 });
        target.controls = controlsUtils.createTextboxDefaultControls();
        configureResizeControls(target.controls, "text");
        attachStubCanvas(target);
        const outward = rotateVec({ x: key === "mr" ? 1 : -1, y: 0 }, angle);
        const press = add(handlePoint(target, key), OFF_CENTRE);
        const gesture = pressHandle(target, key, press);
        const anchorCorner = (): Pt => target.getPositionByOrigin(key === "mr" ? "left" : "right", "top");
        expectPoint(anchorCorner(), gesture.anchor);

        gesture.moveTo(add(press, { x: outward.x * 30, y: outward.y * 30 }));
        expect(target.width).toBeCloseTo(330, 9);
        expect(target.scaleX).toBe(1); // width-only: never scales
        expectPoint(anchorCorner(), gesture.anchor);

        gesture.moveTo(press);
        expect(roundCoordinate(target.width)).toBe(300);
        expectPoint(anchorCorner(), gesture.anchor);
      });
    }
  }
});
