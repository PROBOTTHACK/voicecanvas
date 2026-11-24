import { Ellipse, Point, Rect, Textbox } from "fabric";
import { describe, expect, it } from "vitest";
import type { CanvasObject, LineObject, PathObject, StarObject } from "../../types/document";
import { lineShapeProps, pathShapeProps, polyShapeProps } from "./fabricProps";
import { createFabricObject, updateFabricObject } from "./objectMapping";
import { draggedLine, LINE_HIT_PADDING, LineShape, PathShape, PolyShape } from "./shapes";

const base = { x: 100, y: 50, width: 200, height: 120, rotation: 30, opacity: 0.8, visible: true, locked: false, fill: "#EAB308" };
const star: StarObject = { ...base, id: "s", type: "star", points: 5, innerRadius: 0.4 };
const line: LineObject = { ...base, id: "l", type: "line", height: 6, stroke: "#E11D48", strokeWidth: 6, strokeStyle: "dotted" };

describe("polyShapeProps", () => {
  it("the model box, its outline in box units, and the usual paint/transform props", () => {
    const props = polyShapeProps(star);
    expect(props).toMatchObject({ width: 200, height: 120, left: 200, top: 110, angle: 30, opacity: 0.8, fill: "#EAB308", strokeLineJoin: "round", scaleX: 1, flipX: false });
    expect(props.outline).toHaveLength(10);
  });
});

describe("lineShapeProps", () => {
  it("length x thickness box, drawn color and dash, no Fabric stroke or fill, never scaled", () => {
    const props = lineShapeProps(line, LINE_HIT_PADDING);
    expect(props).toMatchObject({
      width: 200,
      height: 6,
      left: 200,
      top: 53,
      angle: 30,
      fill: null,
      stroke: null,
      strokeWidth: 0,
      lineColor: "#E11D48",
      lineDash: [0, 12],
      lineCap: "round",
      padding: LINE_HIT_PADDING,
      lockScalingX: true,
      lockScalingY: true,
    });
  });
});

describe("draggedLine (line end handles)", () => {
  const fixed = new Point(100, 100);

  it("dragging the end: the start stays, length and angle follow the pointer", () => {
    const next = draggedLine(fixed, new Point(400, 500), "end", false);
    expect(next.length).toBeCloseTo(500, 9);
    expect(next.angle).toBeCloseTo(53.13, 2);
    expect(next.center.x).toBeCloseTo(250, 9);
    expect(next.center.y).toBeCloseTo(300, 9);
  });

  it("dragging the start keeps the line pointing from start to end", () => {
    const next = draggedLine(new Point(400, 100), new Point(100, 100), "start", false);
    expect(next.angle).toBeCloseTo(0, 9); // start at 100, end fixed at 400
    expect(next.length).toBeCloseTo(300, 9);
  });

  it("Shift snaps to 15° steps and keeps the fixed end", () => {
    const next = draggedLine(fixed, new Point(400, 190), "end", true); // ~16.7° -> 15°
    expect(next.angle).toBe(15);
    const radians = (15 * Math.PI) / 180;
    const startX = next.center.x - (Math.cos(radians) * next.length) / 2;
    const startY = next.center.y - (Math.sin(radians) * next.length) / 2;
    expect(startX).toBeCloseTo(100, 9);
    expect(startY).toBeCloseTo(100, 9);
  });

  it("never shorter than 1 px", () => {
    expect(draggedLine(fixed, new Point(100, 100), "end", false).length).toBe(1);
  });
});

describe("renderer table", () => {
  const box = { ...base, id: "x", rotation: 0, opacity: 1 };
  const objects: [CanvasObject, unknown][] = [
    [{ ...box, type: "rectangle", cornerRadius: 0 }, Rect],
    [{ ...box, type: "circle" }, Ellipse],
    [{ ...box, type: "triangle" }, PolyShape],
    [{ ...box, type: "polygon", sides: 6 }, PolyShape],
    [{ ...box, type: "star", points: 5, innerRadius: 0.5 }, PolyShape],
    [{ ...box, type: "line", height: 4, stroke: "#000000", strokeWidth: 4 }, LineShape],
  ];

  it.each(objects)("creates and updates %o with the right Fabric class", (object, cls) => {
    const fabric = createFabricObject(object)!;
    expect(fabric).toBeInstanceOf(cls as typeof Rect);
    expect(updateFabricObject(fabric, { ...object, width: 333 } as CanvasObject)).toBe(true);
    expect(fabric.width).toBe(333);
  });

  it("a class mismatch asks the adapter to replace the object", () => {
    const fabric = createFabricObject({ ...box, type: "triangle" })!;
    expect(updateFabricObject(fabric, { ...box, type: "circle" })).toBe(false);
    expect(fabric).not.toBeInstanceOf(Textbox);
  });

  it("lines get only their two end handles", () => {
    const fabric = createFabricObject({ ...box, type: "line", height: 4, stroke: "#000000", strokeWidth: 4 })!;
    expect(Object.keys(fabric.controls).sort()).toEqual(["p1", "p2"]);
  });
});

describe("pathShapeProps", () => {
  const drawing: PathObject = {
    ...base,
    id: "p",
    type: "path",
    fill: "transparent",
    stroke: "#2563EB",
    strokeWidth: 5,
    vertices: [
      [0, 0],
      [1, 0.5],
      [0.2, 1],
    ],
  };

  it("the box, its points, the drawn stroke (no Fabric stroke/fill), pixel hit-testing", () => {
    expect(pathShapeProps(drawing, LINE_HIT_PADDING)).toMatchObject({
      width: 200,
      height: 120,
      left: 200,
      top: 110,
      angle: 30,
      fill: null,
      stroke: null,
      strokeWidth: 0,
      vertices: drawing.vertices,
      lineColor: "#2563EB",
      lineDash: null,
      lineCap: "round",
      drawWidth: 5,
      perPixelTargetFind: true,
      objectCaching: false,
    });
    expect(pathShapeProps({ ...drawing, strokeStyle: "dashed" }, LINE_HIT_PADDING)).toMatchObject({ lineCap: "butt", lineDash: [15, 10] });
  });

  it("maps to a PathShape and updates in place", () => {
    const shape = createFabricObject(drawing)!;
    expect(shape).toBeInstanceOf(PathShape);
    expect(updateFabricObject(shape, { ...drawing, width: 300, stroke: "#000000" })).toBe(true);
    expect(shape).toMatchObject({ width: 300, lineColor: "#000000" });
  });
});
