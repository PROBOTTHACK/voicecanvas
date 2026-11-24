import { describe, expect, it } from "vitest";
import type { CanvasObject } from "../../types/document";
import { lineBox, lineEndpoints, shapeOutline } from "./shapeGeometry";

const base = { id: "s", x: 0, y: 0, width: 100, height: 100, rotation: 0, opacity: 1, visible: true, locked: false, fill: "#000000" };
const bbox = (points: { x: number; y: number }[]) => ({
  minX: Math.min(...points.map((p) => p.x)),
  maxX: Math.max(...points.map((p) => p.x)),
  minY: Math.min(...points.map((p) => p.y)),
  maxY: Math.max(...points.map((p) => p.y)),
});

describe("shapeOutline", () => {
  it.each([
    ["triangle", { ...base, type: "triangle" }, 3],
    ["pentagon", { ...base, type: "polygon", sides: 5 }, 5],
    ["hexagon", { ...base, type: "polygon", sides: 6 }, 6],
    ["dodecagon", { ...base, type: "polygon", sides: 12 }, 12],
    ["5-point star", { ...base, type: "star", points: 5, innerRadius: 0.5 }, 10],
    ["3-point star", { ...base, type: "star", points: 3, innerRadius: 0.2 }, 6],
  ] as const)("%s fills its box exactly (bbox [0,1]x[0,1]) with the right number of points", (_name, object, count) => {
    const points = shapeOutline(object as CanvasObject)!;
    expect(points).toHaveLength(count);
    const b = bbox(points);
    expect([b.minX, b.maxX, b.minY, b.maxY].map((v) => Math.round(v * 1e9) / 1e9)).toEqual([0, 1, 0, 1]);
  });

  it("first point is the top center (apex) for triangle, polygon and star", () => {
    const shapes = [
      { ...base, type: "triangle" },
      { ...base, type: "polygon", sides: 5 },
      { ...base, type: "star", points: 5, innerRadius: 0.5 },
    ];
    for (const object of shapes) {
      const first = shapeOutline(object as CanvasObject)![0];
      expect(first.x).toBeCloseTo(0.5, 9);
      expect(first.y).toBeCloseTo(0, 9);
    }
  });

  it("a deeper star has its inner points closer to the center", () => {
    const deep = shapeOutline({ ...base, type: "star", points: 5, innerRadius: 0.2 } as CanvasObject)!;
    const shallow = shapeOutline({ ...base, type: "star", points: 5, innerRadius: 0.8 } as CanvasObject)!;
    const dist = (p: { x: number; y: number }) => Math.hypot(p.x - 0.5, p.y - 0.5);
    expect(dist(deep[1])).toBeLessThan(dist(shallow[1]));
  });

  it("is null for other types", () => {
    expect(shapeOutline({ ...base, type: "circle" } as CanvasObject)).toBeNull();
  });
});

describe("line geometry", () => {
  it("box from end points: length, angle, centered, thickness = height", () => {
    expect(lineBox({ x1: 100, y1: 200, x2: 400, y2: 200 }, 4)).toEqual({ x: 100, y: 198, width: 300, height: 4, rotation: 0 });
    expect(lineBox({ x1: 0, y1: 0, x2: 0, y2: 100 }, 2)).toEqual({ x: -50, y: 49, width: 100, height: 2, rotation: 90 });
    expect(lineBox({ x1: 400, y1: 200, x2: 100, y2: 200 }, 4)).toMatchObject({ rotation: 180, width: 300 });
    expect(lineBox({ x1: 0, y1: 0, x2: 100, y2: -100 }, 4).rotation).toBe(315);
  });

  it("end points round-trip through the box", () => {
    const ends = { x1: 120.5, y1: 80, x2: 380.25, y2: 333 };
    const back = lineEndpoints(lineBox(ends, 6));
    expect(back.x1).toBeCloseTo(ends.x1, 1);
    expect(back.y1).toBeCloseTo(ends.y1, 1);
    expect(back.x2).toBeCloseTo(ends.x2, 1);
    expect(back.y2).toBeCloseTo(ends.y2, 1);
  });
});
