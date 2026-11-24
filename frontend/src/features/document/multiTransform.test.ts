import { describe, expect, it } from "vitest";
import type { CanvasObject, LineObject, RectangleObject, TextObject } from "../../types/document";
import { canStretch, mirrorObject, rotateObjectAbout, scaleObject } from "./multiTransform";
import { lineEndpoints } from "./shapeGeometry";

const base = { opacity: 1, visible: true, locked: false, fill: "#000000" };
const rect = (over: Partial<RectangleObject> = {}): RectangleObject => ({ ...base, id: "r", type: "rectangle", x: 100, y: 100, width: 200, height: 100, rotation: 0, cornerRadius: 0, ...over });
const text: TextObject = { ...base, id: "t", type: "text", x: 0, y: 0, width: 300, height: 60, rotation: 0, text: "Hi", fontFamily: "Inter", fontSize: 40, fontWeight: "400", letterSpacing: 2 };
const line: LineObject = { ...base, id: "l", type: "line", x: 0, y: 48, width: 100, height: 4, rotation: 30, stroke: "#000000", strokeWidth: 4 };
const center = (o: CanvasObject) => ({ x: o.x + o.width / 2, y: o.y + o.height / 2 });

describe("scaleObject", () => {
  it("uniform: position and size scale about the fixed point; stroke and rotation kept", () => {
    const r = rect({ rotation: 30, strokeWidth: 5, stroke: "#FF0000" });
    expect(scaleObject(r, 2, 2, { x: 100, y: 100 })).toMatchObject({ x: 100, y: 100, width: 400, height: 200, rotation: 30, strokeWidth: 5 });
    // fixed point elsewhere: the center moves away from it
    expect(center(scaleObject(r, 0.5, 0.5, { x: 0, y: 0 }))).toEqual({ x: 100, y: 75 });
  });

  it("stretch of an axis-aligned object", () => {
    expect(scaleObject(rect(), 2, 1, { x: 100, y: 100 })).toMatchObject({ x: 100, y: 100, width: 400, height: 100 });
  });

  it("stretch of a quarter-turned object scales its own height by sx", () => {
    // 90°: the object's width runs vertically on the page
    const r = rect({ rotation: 90 });
    const scaled = scaleObject(r, 2, 1, center(r));
    expect(scaled).toMatchObject({ width: 200, height: 200 });
    expect(center(scaled)).toEqual(center(r));
  });

  it("text: uniform scales font and letter spacing; a stretch only changes its width", () => {
    expect(scaleObject(text, 1.5, 1.5, { x: 0, y: 0 })).toMatchObject({ width: 450, fontSize: 60, letterSpacing: 3 });
    expect(scaleObject(text, 2, 1, { x: 0, y: 0 })).toMatchObject({ x: 0, y: 0, width: 600, height: 60, fontSize: 40 });
  });

  it("lines scale by their ends at any angle, keeping their thickness", () => {
    const ends = lineEndpoints(line);
    const scaled = scaleObject(line, 2, 3, { x: 0, y: 0 }) as LineObject;
    const after = lineEndpoints(scaled);
    expect(after.x1).toBeCloseTo(ends.x1 * 2, 1);
    expect(after.y2).toBeCloseTo(ends.y2 * 3, 1);
    expect(scaled.height).toBe(4);
  });

  it("corner radius is clamped to the new box", () => {
    expect(scaleObject(rect({ cornerRadius: 40 }), 0.5, 0.5, { x: 0, y: 0 })).toMatchObject({ height: 50, cornerRadius: 25 });
  });

  it("canStretch: only quarter turns (and lines)", () => {
    expect(canStretch([rect(), rect({ rotation: 270 }), line])).toBe(true);
    expect(canStretch([rect({ rotation: 45 })])).toBe(false);
  });
});

describe("rotateObjectAbout", () => {
  it("the center orbits the pivot and the rotation adds up (normalized)", () => {
    const r = rect({ rotation: 350 }); // center (200, 150)
    const rotated = rotateObjectAbout(r, 90, { x: 100, y: 150 });
    expect(center(rotated)).toEqual({ x: 100, y: 250 });
    expect(rotated.rotation).toBe(80);
    expect(rotated.width).toBe(200);
  });
});

describe("mirrorObject", () => {
  it("reflects the center, toggles the flip and negates the rotation", () => {
    const r = rect({ rotation: 30 }); // center (200, 150)
    const mirrored = mirrorObject(r, "horizontal", { x: 300, y: 0 });
    expect(mirrored).toMatchObject({ flipX: true, rotation: 330 });
    expect(center(mirrored)).toEqual({ x: 400, y: 150 });
    // mirroring twice is the identity
    expect(mirrorObject(mirrored, "horizontal", { x: 300, y: 0 })).toEqual(r);
    expect(mirrorObject(r, "vertical", { x: 0, y: 200 })).toMatchObject({ flipY: true, y: 200, rotation: 330 });
  });
});
