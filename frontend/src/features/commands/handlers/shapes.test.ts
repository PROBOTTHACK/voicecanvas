import { describe, expect, it } from "vitest";
import { createEmptyDocument } from "../../document/createDocument";
import { lineEndpoints } from "../../document/shapeGeometry";
import type { CanvasDocument, LeafObject, LineObject, PathObject } from "../../../types/document";
import { findLeaf } from "../../document/tree";
import { executeCommand } from "../engine";
import { publicRegistry } from "../registry";
import type { EngineContext } from "../types";

function makeCtx(): EngineContext {
  let next = 0;
  return { createId: () => `obj-${++next}`, now: () => "2026-01-01T00:00:00.000Z" };
}
const meta = { operationId: "op-1", origin: "ui" as const };
const run = (document: CanvasDocument, operation: string, parameters: unknown, ctx = makeCtx()) =>
  executeCommand(document, operation, parameters, publicRegistry, meta, ctx);
const create = (parameters: object) => run(createEmptyDocument(), "shape.create", parameters);
const only = (doc: CanvasDocument) => doc.objects[0];

describe("shape.create: triangle, polygon, star", () => {
  it.each([
    [{ shape: "triangle" }, { type: "triangle", width: 240, height: 210, fill: "#F59E0B" }],
    [{ shape: "polygon" }, { type: "polygon", sides: 6, width: 220, height: 220 }],
    [{ shape: "polygon", sides: 3 }, { type: "polygon", sides: 3 }],
    [{ shape: "star" }, { type: "star", points: 5, innerRadius: 0.5 }],
    [{ shape: "star", points: 8, innerRadius: 0.3, width: 300, height: 200, rotation: 15 }, { type: "star", points: 8, innerRadius: 0.3, width: 300, rotation: 15 }],
    [{ shape: "triangle", stroke: "#000", strokeWidth: 3, strokeStyle: "dotted" }, { stroke: "#000000", strokeWidth: 3, strokeStyle: "dotted" }],
  ])("%j", (parameters, expected) => {
    const outcome = create(parameters);
    expect(outcome.result.status).toBe("success");
    expect(only(outcome.document)).toMatchObject(expected);
  });

  it("centers on the page by default", () => {
    expect(only(create({ shape: "triangle" }).document)).toMatchObject({ x: 420, y: 435 });
  });

  it.each([
    [{ shape: "polygon", sides: 2 }, "The number of sides must be at least 3."],
    [{ shape: "polygon", sides: 13 }, "The number of sides can't be more than 12."],
    [{ shape: "polygon", sides: 4.5 }, "The number of sides must be a whole number."],
    [{ shape: "star", points: 1 }, "The number of points must be at least 3."],
    [{ shape: "star", innerRadius: 0.95 }, "The inner radius can't be more than 0.9."],
    [{ shape: "triangle", sides: 5 }, "Only polygons have sides."],
    [{ shape: "polygon", points: 5 }, "Only stars have points."],
    [{ shape: "star", cornerRadius: 4 }, "Stars don't have a corner radius."],
    [{ shape: "triangle", x1: 0 }, "Only lines are set by end points."],
  ])("rejects %j", (parameters, message) => {
    expect(create(parameters).result).toMatchObject({ status: "rejected", message });
  });
});

describe("shape.create: line", () => {
  it("a default line is horizontal, 300 px, centered, 4 px dark", () => {
    const line = only(create({ shape: "line" }).document) as LineObject;
    expect(line).toMatchObject({ type: "line", width: 300, height: 4, strokeWidth: 4, rotation: 0, stroke: "#111111", x: 390, y: 538 });
  });

  it("from end points: length, angle, thickness = stroke width; ends round-trip", () => {
    const line = only(create({ shape: "line", x1: 100, y1: 100, x2: 400, y2: 500, strokeWidth: 6, stroke: "#E11D48" }).document) as LineObject;
    expect(line).toMatchObject({ width: 500, height: 6, strokeWidth: 6, stroke: "#E11D48" });
    expect(line.rotation).toBeCloseTo(53.13, 2);
    const ends = lineEndpoints(line);
    expect(ends.x1).toBeCloseTo(100, 1);
    expect(ends.y2).toBeCloseTo(500, 1);
  });

  it.each([
    [{ shape: "line", x1: 10, y1: 10, x2: 10, y2: 10 }, "A line needs two different end points."],
    [{ shape: "line", fill: "#ff0000" }, "A line has no fill; set its stroke color instead."],
    [{ shape: "line", width: 100 }, "A line is set by its end points (x1, y1, x2, y2)."],
    [{ shape: "line", height: 4 }, "A line's thickness is its stroke width."],
    [{ shape: "line", strokeWidth: 0.5 }, "The line's stroke width must be at least 1 px."],
    [{ shape: "line", cornerRadius: 3 }, "Lines don't have a corner radius."],
  ])("rejects %j", (parameters, message) => {
    expect(create(parameters).result).toMatchObject({ status: "rejected", message });
  });
});

/** triangle obj-1, polygon obj-2, star obj-3, line obj-4 (100,100)->(400,100), rectangle obj-5 */
function scene(): CanvasDocument {
  const ctx = makeCtx();
  let doc = run(createEmptyDocument(), "shape.create", { shape: "triangle", x: 10, y: 10 }, ctx).document;
  doc = run(doc, "shape.create", { shape: "polygon", x: 300, y: 10 }, ctx).document;
  doc = run(doc, "shape.create", { shape: "star", x: 600, y: 10 }, ctx).document;
  doc = run(doc, "shape.create", { shape: "line", x1: 100, y1: 600, x2: 400, y2: 600 }, ctx).document;
  doc = run(doc, "shape.create", { shape: "rectangle" }, ctx).document;
  return doc;
}
const get = (doc: CanvasDocument, id: string) => findLeaf(doc, id)!;
const lock = (doc: CanvasDocument, id: string) => ({ ...doc, objects: doc.objects.map((o) => (o.id === id ? { ...o, locked: true } : o)) });

describe("shape.update", () => {
  it("polygon sides and star points/depth, several at once, in one step", () => {
    const doc = scene();
    expect(get(run(doc, "shape.update", { objectIds: ["obj-2"], sides: 8 }).document, "obj-2")).toMatchObject({ sides: 8 });
    const star = run(doc, "shape.update", { objectIds: ["obj-3"], points: 7, innerRadius: 0.25 });
    expect(get(star.document, "obj-3")).toMatchObject({ points: 7, innerRadius: 0.25 });
  });

  it("allowed on locked shapes (styling); no-op when unchanged", () => {
    expect(run(lock(scene(), "obj-2"), "shape.update", { objectIds: ["obj-2"], sides: 4 }).result.status).toBe("success");
    expect(run(scene(), "shape.update", { objectIds: ["obj-2"], sides: 6 }).result.status).toBe("skipped");
  });

  it.each([
    [{ objectIds: ["obj-1"], sides: 5 }, "Only polygons and stars have these settings."],
    [{ objectIds: ["obj-3"], sides: 5 }, "Only polygons have sides."],
    [{ objectIds: ["obj-2"], points: 5 }, "Only stars have points and an inner radius."],
    [{ objectIds: ["obj-2", "obj-3"], sides: 5 }, "Only polygons have sides."],
    [{ objectIds: ["obj-2"] }, "Tell me what to change: sides, points or inner radius."],
    [{ objectIds: ["obj-2"], sides: 20 }, "The number of sides can't be more than 12."],
  ])("rejects %j", (parameters, message) => {
    expect(run(scene(), "shape.update", parameters).result).toMatchObject({ status: "rejected", message });
  });
});

describe("line.set_endpoints", () => {
  it("sets the ends: the engine derives length, angle and center; thickness unchanged", () => {
    const outcome = run(scene(), "line.set_endpoints", { objectId: "obj-4", x1: 100, y1: 600, x2: 100, y2: 900 });
    expect(outcome.result.status).toBe("success");
    const line = get(outcome.document, "obj-4") as LineObject;
    expect(line).toMatchObject({ width: 300, height: 4, rotation: 90 });
    const ends = lineEndpoints(line);
    expect([ends.x1, ends.y1, ends.x2, ends.y2].map((v) => Math.round(v * 100) / 100)).toEqual([100, 600, 100, 900]);
  });

  it("no-op for the same ends; locked rejected; not a line rejected; zero length rejected", () => {
    expect(run(scene(), "line.set_endpoints", { objectId: "obj-4", x1: 100, y1: 600, x2: 400, y2: 600 }).result.status).toBe("skipped");
    expect(run(lock(scene(), "obj-4"), "line.set_endpoints", { objectId: "obj-4", x1: 0, y1: 0, x2: 50, y2: 50 }).result).toMatchObject({ status: "rejected", message: "That object is locked." });
    expect(run(scene(), "line.set_endpoints", { objectId: "obj-1", x1: 0, y1: 0, x2: 50, y2: 50 }).result).toMatchObject({ status: "rejected", message: "Only lines have end points." });
    expect(run(scene(), "line.set_endpoints", { objectId: "obj-4", x1: 5, y1: 5, x2: 5, y2: 5 }).result).toMatchObject({ status: "rejected", message: "A line needs two different end points." });
  });
});

describe("existing commands on the new shapes", () => {
  it("resize, rotate, flip, move, fill and stroke work on triangle/polygon/star", () => {
    let doc = scene();
    for (const id of ["obj-1", "obj-2", "obj-3"]) {
      doc = run(doc, "object.resize", { objectId: id, x: 20, y: 30, width: 150, height: 90 }).document;
      doc = run(doc, "object.rotate", { objectId: id, rotation: 33 }).document;
      doc = run(doc, "object.flip", { objectIds: [id], axis: "horizontal" }).document;
      doc = run(doc, "object.change_fill", { objectIds: [id], fill: "#123456" }).document;
      doc = run(doc, "object.change_stroke", { objectIds: [id], stroke: "#000000", strokeWidth: 3 }).document;
      expect(get(doc, id)).toMatchObject({ x: 20, y: 30, width: 150, height: 90, rotation: 33, flipX: true, fill: "#123456", stroke: "#000000", strokeWidth: 3 });
    }
  });

  it("a line: length-only resize, stroke width sets its thickness, stroke can't be removed, no fill", () => {
    const doc = scene();
    const resized = run(doc, "object.resize", { objectId: "obj-4", x: 100, y: 598, width: 200 });
    expect(get(resized.document, "obj-4")).toMatchObject({ width: 200, height: 4 });
    expect(run(doc, "object.resize", { objectId: "obj-4", x: 100, y: 598, width: 200, height: 10 }).result).toMatchObject({
      status: "rejected",
      message: "A line's thickness is its stroke width; only its length can be changed.",
    });
    const thick = run(doc, "object.change_stroke", { objectIds: ["obj-4"], strokeWidth: 12, strokeStyle: "dashed" });
    expect(get(thick.document, "obj-4")).toMatchObject({ strokeWidth: 12, height: 12, strokeStyle: "dashed" });
    expect(run(doc, "object.change_stroke", { objectIds: ["obj-4"], stroke: null }).result).toMatchObject({ status: "rejected", message: "A line always has a stroke; delete the line instead." });
    expect(run(doc, "object.change_stroke", { objectIds: ["obj-4"], strokeWidth: 0 }).result).toMatchObject({ status: "rejected", message: "A line's stroke width must be at least 1 px." });
    expect(run(doc, "object.change_fill", { objectIds: ["obj-4"], fill: "#FF0000" }).result).toMatchObject({ status: "rejected", message: "Lines and drawings have no fill; change their stroke color instead." });
  });

  it("align and distribute include the new shapes (visual bounds)", () => {
    const doc = scene();
    const aligned = run(doc, "layout.align", { objectIds: ["obj-1", "obj-2", "obj-3", "obj-4"], align: "left" });
    expect(aligned.result.status).toBe("success");
    const lefts = ["obj-1", "obj-2", "obj-3"].map((id) => (get(aligned.document, id) as LeafObject).x);
    expect(new Set(lefts).size).toBe(1);
  });

  it("corner radius stays rectangle-only", () => {
    expect(run(scene(), "object.change_corner_radius", { objectIds: ["obj-1"], cornerRadius: 5 }).result.status).toBe("rejected");
  });
});

describe("shape.create: path (freehand drawing)", () => {
  const stroke = [
    [100, 200],
    [140, 210], // on the segment to (300, 250): dropped
    [180, 220], // likewise
    [300, 250],
    [200, 400],
  ];

  it("simplifies, boxes and stores the points relative to the box", () => {
    const outcome = create({ shape: "path", vertices: stroke, stroke: "#2563eb", strokeWidth: 3 });
    expect(outcome.result.status).toBe("success");
    expect(only(outcome.document)).toMatchObject({
      type: "path",
      x: 100,
      y: 200,
      width: 200,
      height: 200,
      rotation: 0,
      fill: "transparent",
      stroke: "#2563EB",
      strokeWidth: 3,
      vertices: [
        [0, 0],
        [1, 0.25],
        [0.5, 1],
      ],
    });
  });

  it("defaults: dark 4 px stroke; dashed kept", () => {
    expect(only(create({ shape: "path", vertices: stroke }).document)).toMatchObject({ stroke: "#111111", strokeWidth: 4 });
    expect(only(create({ shape: "path", vertices: stroke, strokeStyle: "dashed" }).document)).toMatchObject({ strokeStyle: "dashed" });
  });

  it.each([
    [{ shape: "path" }, "A drawing needs its drawn points."],
    [{ shape: "path", vertices: [[1, 2]] }, "A drawing needs at least two points."],
    [{ shape: "path", vertices: "1,2 3,4" }, "A drawing needs at least two points."],
    [{ shape: "path", vertices: [[1, 2], [3]] }, "Each drawn point must be an [x, y] pair."],
    [{ shape: "path", vertices: [[1, 2], [3, Number.NaN]] }, "A drawn point's y must be a number."],
    [{ shape: "path", vertices: Array.from({ length: 5001 }, (_, i) => [i, 0]) }, "A drawing can't have more than 5000 points."],
    [{ shape: "path", vertices: stroke, x: 5 }, "A drawing is set by its drawn points."],
    [{ shape: "path", vertices: stroke, fill: "#FF0000" }, "A drawing has no fill; set its stroke color instead."],
    [{ shape: "path", vertices: stroke, strokeWidth: 0 }, "The drawing's stroke width must be at least 1 px."],
    [{ shape: "rectangle", vertices: stroke }, "Only drawings are set by drawn points."],
  ])("%j -> %s", (parameters, message) => {
    expect(create(parameters).result).toMatchObject({ status: "rejected", message });
  });

  it("stroke can't be removed, no fill; resize stretches; stroke width doesn't change the box", () => {
    const doc = create({ shape: "path", vertices: stroke }).document;
    const vertices = (only(doc) as PathObject).vertices;
    expect(run(doc, "object.change_stroke", { objectIds: ["obj-1"], stroke: null }).result).toMatchObject({
      status: "rejected",
      message: "A drawing always has a stroke; delete the drawing instead.",
    });
    expect(run(doc, "object.change_fill", { objectIds: ["obj-1"], fill: "#FF0000" }).result).toMatchObject({
      status: "rejected",
      message: "Lines and drawings have no fill; change their stroke color instead.",
    });
    const resized = run(doc, "object.resize", { objectId: "obj-1", x: 100, y: 200, width: 400, height: 100 });
    expect(only(resized.document)).toMatchObject({ width: 400, height: 100, vertices });
    const widened = run(doc, "object.change_stroke", { objectIds: ["obj-1"], strokeWidth: 9 });
    expect(only(widened.document)).toMatchObject({ strokeWidth: 9, height: 200 });
  });
});
