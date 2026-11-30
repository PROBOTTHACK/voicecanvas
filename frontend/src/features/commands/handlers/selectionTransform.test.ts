import { describe, expect, it } from "vitest";
import { createEmptyDocument } from "../../document/createDocument";
import type { CanvasDocument } from "../../../types/document";
import { executeCommand } from "../engine";
import { publicRegistry } from "../registry";
import type { EngineContext } from "../types";

function makeCtx(): EngineContext {
  let next = 0;
  return { createId: () => `obj-${++next}`, now: () => "2026-01-01T00:00:00.000Z" };
}
const meta = { operationId: "op-1", origin: "ui" as const };
const run = (document: CanvasDocument, operation: string, parameters: unknown, ctx = makeCtx()) => executeCommand(document, operation, parameters, publicRegistry, meta, ctx);

/** Two rectangles: A (100,100 200x100) and B (400,300 100x100). */
function scene(): CanvasDocument {
  const ctx = makeCtx();
  let doc = createEmptyDocument();
  doc = run(doc, "shape.create", { shape: "rectangle", x: 100, y: 100, width: 200, height: 100 }, ctx).document;
  doc = run(doc, "shape.create", { shape: "rectangle", x: 400, y: 300, width: 100, height: 100 }, ctx).document;
  return doc;
}
const byId = (doc: CanvasDocument, id: string) => doc.objects.find((o) => o.id === id)!;
const ids = ["obj-1", "obj-2"];

describe("selection.scale", () => {
  it("without an origin, scales about the center of the targets (V-5, for voice)", () => {
    // A (100,100 200x100) alone: center (200, 150) stays put.
    const one = run(scene(), "selection.scale", { objectIds: ["obj-1"], sx: 2 });
    expect(one.result.status).toBe("success");
    expect(byId(one.document, "obj-1")).toMatchObject({ x: 0, y: 50, width: 400, height: 200 });
    // A and B together: the union (100,100)-(500,400) has center (300, 250).
    const both = run(scene(), "selection.scale", { objectIds: ids, sx: 0.5 });
    expect(byId(both.document, "obj-1")).toMatchObject({ x: 200, y: 175, width: 100, height: 50 });
    expect(byId(both.document, "obj-2")).toMatchObject({ x: 350, y: 275, width: 50, height: 50 });
  });

  it("scales positions and sizes about the fixed point, one step for all", () => {
    const outcome = run(scene(), "selection.scale", { objectIds: ids, sx: 2, sy: 2, originX: 100, originY: 100 });
    expect(outcome.result).toMatchObject({ status: "success", message: "Resized 2 objects." });
    expect(byId(outcome.document, "obj-1")).toMatchObject({ x: 100, y: 100, width: 400, height: 200 });
    expect(byId(outcome.document, "obj-2")).toMatchObject({ x: 700, y: 500, width: 200, height: 200 });
  });

  it("sy defaults to sx; factor 1 is a no-op", () => {
    expect(byId(run(scene(), "selection.scale", { objectIds: ids, sx: 0.5, originX: 0, originY: 0 }).document, "obj-2")).toMatchObject({ x: 200, y: 150, width: 50, height: 50 });
    expect(run(scene(), "selection.scale", { objectIds: ids, sx: 1, sy: 1, originX: 0, originY: 0 }).result.status).toBe("skipped");
  });

  it("a stretch with an object rotated at an angle is rejected; quarter turns are fine", () => {
    const rotated = run(scene(), "object.rotate", { objectId: "obj-2", rotation: 45 }).document;
    expect(run(rotated, "selection.scale", { objectIds: ids, sx: 2, sy: 1, originX: 0, originY: 0 }).result).toMatchObject({
      status: "rejected",
      message: "Objects rotated at an angle can only be scaled proportionally.",
    });
    expect(run(rotated, "selection.scale", { objectIds: ids, sx: 2, sy: 2, originX: 0, originY: 0 }).result.status).toBe("success");
    const quarter = run(scene(), "object.rotate", { objectId: "obj-2", rotation: 90 }).document;
    expect(run(quarter, "selection.scale", { objectIds: ids, sx: 2, sy: 1, originX: 0, originY: 0 }).result.status).toBe("success");
  });

  it.each([
    [{ objectIds: ids, sx: 0, originX: 0, originY: 0 }, "The horizontal scale must be at least 0.001."],
    [{ objectIds: ids, sx: 2, originX: 0 }, "Give both coordinates of the scale origin, or neither."],
    [{ objectIds: ids, sx: 0.001, originX: 0, originY: 0 }, "The rectangle's width must be at least 1 px."],
    [{ objectIds: ids, sx: 100, originX: 0, originY: 0 }, "The rectangle's width can't be more than 10000 px."],
  ])("%j -> %s", (parameters, message) => {
    const doc = scene();
    const outcome = run(doc, "selection.scale", parameters);
    expect(outcome.result).toMatchObject({ status: "rejected", message });
    expect(outcome.document).toBe(doc);
  });

  it("a locked target rejects the whole command", () => {
    const locked = run(scene(), "object.set_locked", { objectIds: ["obj-1"], locked: true }).document;
    expect(run(locked, "selection.scale", { objectIds: ids, sx: 2, originX: 0, originY: 0 }).result).toMatchObject({ status: "rejected", message: "One of those objects is locked, so nothing changed." });
  });
});

describe("selection.rotate", () => {
  it("rotates about the combined center by default", () => {
    // bounds 100..500 x 100..400 -> center (300, 250)
    const outcome = run(scene(), "selection.rotate", { objectIds: ids, angle: 180 });
    expect(outcome.result).toMatchObject({ status: "success", message: "Rotated 2 objects." });
    expect(byId(outcome.document, "obj-1")).toMatchObject({ x: 300, y: 300, rotation: 180 });
    expect(byId(outcome.document, "obj-2")).toMatchObject({ x: 100, y: 100, rotation: 180 });
  });

  it("about a given point; both coordinates or neither", () => {
    expect(byId(run(scene(), "selection.rotate", { objectIds: ["obj-2"], angle: 90, cx: 450, cy: 350 }).document, "obj-2")).toMatchObject({ x: 400, y: 300, rotation: 90 });
    expect(run(scene(), "selection.rotate", { objectIds: ids, angle: 90, cx: 1 }).result).toMatchObject({ status: "rejected", message: "Give both coordinates of the rotation center, or neither." });
    expect(run(scene(), "selection.rotate", { objectIds: ids, angle: 0 }).result.status).toBe("skipped");
  });
});

describe("selection.flip", () => {
  it("mirrors the objects across their combined center", () => {
    const outcome = run(scene(), "selection.flip", { objectIds: ids, axis: "horizontal" });
    expect(outcome.result).toMatchObject({ status: "success", message: "Flipped 2 objects horizontally." });
    // center x = 300: A (100..300) -> (300..500); B (400..500) -> (100..200)
    expect(byId(outcome.document, "obj-1")).toMatchObject({ x: 300, flipX: true });
    expect(byId(outcome.document, "obj-2")).toMatchObject({ x: 100, flipX: true });
    expect(run(scene(), "selection.flip", { objectIds: ids }).result).toMatchObject({ status: "rejected", message: "Tell me whether to flip horizontally or vertically." });
  });
});
