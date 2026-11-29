import { flattenLeaves } from "../../document/tree";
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

const meta = { operationId: "op-1", origin: "canvas" as const };
const run = (document: CanvasDocument, operation: string, parameters: unknown, ctx = makeCtx()) =>
  executeCommand(document, operation, parameters, publicRegistry, meta, ctx);

/** rectangle obj-1 (10,20), circle obj-2 (300,400), text obj-3 (500.25,600.75) */
function scene(): CanvasDocument {
  const ctx = makeCtx();
  let doc = run(createEmptyDocument(), "shape.create", { shape: "rectangle", x: 10, y: 20, width: 100, height: 50 }, ctx).document;
  doc = run(doc, "shape.create", { shape: "circle", x: 300, y: 400 }, ctx).document;
  doc = run(doc, "text.create", { text: "Hi", x: 500.25, y: 600.75 }, ctx).document;
  return doc;
}

describe("object.move", () => {
  it("moves a single object by the delta, touching only x/y", () => {
    const doc = scene();
    const outcome = run(doc, "object.move", { objectIds: ["obj-1"], dx: 12.5, dy: -7 });
    expect(outcome.result).toMatchObject({ status: "success", targetIds: ["obj-1"], message: "Moved the object." });
    expect(outcome.document.objects[0]).toEqual({ ...doc.objects[0], x: 22.5, y: 13 });
    expect(outcome.document.objects[1]).toBe(doc.objects[1]); // others untouched
    expect(outcome.document.objects[2]).toBe(doc.objects[2]);
    expect(outcome.document.objects.map((o) => o.id)).toEqual(doc.objects.map((o) => o.id)); // layer order
  });

  it("moves several objects by the same delta, preserving relative positions exactly", () => {
    const doc = scene();
    const outcome = run(doc, "object.move", { objectIds: ["obj-3", "obj-1", "obj-2"], dx: 33.33, dy: 44.44 });
    expect(outcome.result).toMatchObject({ status: "success", targetIds: ["obj-1", "obj-2", "obj-3"], message: "Moved 3 objects." });
    const [a, b, c] = flattenLeaves(outcome.document);
    const [a0, b0, c0] = flattenLeaves(doc);
    const fix = (n: number) => Number(n.toFixed(6));
    expect([a.x - a0.x, b.x - b0.x, c.x - c0.x].map(fix)).toEqual([33.33, 33.33, 33.33]);
    expect([a.y - a0.y, b.y - b0.y, c.y - c0.y].map(fix)).toEqual([44.44, 44.44, 44.44]);
    expect(fix(c.x - a.x)).toBe(fix(c0.x - a0.x));
    expect(fix(c.y - b.y)).toBe(fix(c0.y - b0.y));
    expect(c).toMatchObject({ x: 533.58, y: 645.19, width: c0.width, height: c0.height, rotation: c0.rotation });
  });

  it("rounds to 0.01 px and treats a zero delta as a no-op", () => {
    const doc = scene();
    expect(flattenLeaves(run(doc, "object.move", { objectIds: ["obj-1"], dx: 1.234567, dy: 0 }).document)[0].x).toBe(11.23);
    const noop = run(doc, "object.move", { objectIds: ["obj-1"], dx: 0.004, dy: -0.004 });
    expect(noop.result.status).toBe("skipped");
    expect(noop.document).toBe(doc);
  });

  it.each([
    [{ objectIds: [], dx: 1, dy: 1 }, "Select an object first."],
    [{ objectIds: "obj-1", dx: 1, dy: 1 }, "Select an object first."],
    [{ objectIds: [5], dx: 1, dy: 1 }, "The object reference is invalid."],
    [{ objectIds: ["obj-1", "obj-1"], dx: 1, dy: 1 }, "The same object was listed more than once."],
    [{ objectIds: ["ghost"], dx: 1, dy: 1 }, "I couldn't find that object. Select it again."],
    [{ objectIds: ["obj-1", "ghost"], dx: 1, dy: 1 }, "I couldn't find that object. Select it again."],
    [{ objectIds: ["obj-1"], dx: "5", dy: 1 }, "The horizontal move must be a number."],
    [{ objectIds: ["obj-1"], dx: 1, dy: Number.NaN }, "The vertical move must be a number."],
    [{ objectIds: ["obj-1"], dx: 50000, dy: 0 }, "The horizontal move can't be more than 20000 px."],
    [{ objectIds: ["obj-1"], dx: 9995, dy: 0 }, /too far off the canvas/],
    [{ objectIds: ["obj-1"], dx: 1, dy: 1, x: 5 }, `"x" isn't a supported setting for this action.`],
  ])("rejects %j and leaves the document unchanged", (parameters, message) => {
    const doc = scene();
    const outcome = run(doc, "object.move", parameters);
    expect(outcome.result.status).toBe("rejected");
    expect(outcome.result.message).toMatch(message);
    expect(outcome.document).toBe(doc);
  });

  it("is atomic: if any target would leave the limits, nothing moves", () => {
    const doc = scene();
    const outcome = run(doc, "object.move", { objectIds: ["obj-1", "obj-3"], dx: 9600, dy: 0 }); // obj-3 -> 10100.25
    expect(outcome.result.status).toBe("rejected");
    expect(outcome.document).toBe(doc);
  });

  it("refuses to move locked objects", () => {
    const doc = scene();
    const locked = { ...doc, objects: doc.objects.map((o) => (o.id === "obj-2" ? { ...o, locked: true } : o)) };
    const outcome = run(locked, "object.move", { objectIds: ["obj-1", "obj-2"], dx: 5, dy: 5 });
    expect(outcome.result).toMatchObject({ status: "rejected", message: "That object is locked." });
    expect(outcome.document).toBe(locked);
  });
});
