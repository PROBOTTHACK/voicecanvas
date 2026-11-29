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

/** rectangle obj-1 at (10,20) 100x50, text obj-2 rotated 10° */
function scene(): CanvasDocument {
  const ctx = makeCtx();
  let doc = run(createEmptyDocument(), "shape.create", { shape: "rectangle", x: 10, y: 20, width: 100, height: 50 }, ctx).document;
  doc = run(doc, "text.create", { text: "Hi", x: 500, y: 600, rotation: 10 }, ctx).document;
  return doc;
}

const rotate = (doc: CanvasDocument, parameters: Record<string, unknown>) => run(doc, "object.rotate", parameters);

describe("object.rotate", () => {
  it("sets rotation only; x/y (unrotated top-left) and size are untouched", () => {
    const doc = scene();
    const outcome = rotate(doc, { objectId: "obj-1", rotation: 45.126 });
    expect(outcome.result).toMatchObject({ status: "success", targetIds: ["obj-1"], message: "Rotated the object." });
    expect(outcome.document.objects[0]).toEqual({ ...doc.objects[0], rotation: 45.13 });
    expect(outcome.document.objects[1]).toBe(doc.objects[1]);
  });

  it("normalizes to [0, 360) after rounding", () => {
    const cases: [number, number][] = [
      [-30, 330],
      [360, 0],
      [725, 5],
      [359.999, 0],
      [-0.001, 0],
    ];
    for (const [input, expected] of cases) {
      const outcome = rotate(scene(), { objectId: "obj-2", rotation: input });
      expect(flattenLeaves(outcome.document)[1].rotation).toBe(expected);
    }
  });

  it("is a no-op when the normalized angle is unchanged", () => {
    const doc = scene();
    const outcome = rotate(doc, { objectId: "obj-2", rotation: 370.004 });
    expect(outcome.result).toMatchObject({ status: "skipped", message: "Nothing rotated." });
    expect(outcome.document).toBe(doc);
  });

  it("rejects invalid input and locked objects", () => {
    const doc = scene();
    expect(rotate(doc, { rotation: 5 }).result).toMatchObject({ status: "rejected", message: "Select an object first." });
    expect(rotate(doc, { objectId: "x", rotation: 5 }).result).toMatchObject({
      status: "rejected",
      message: "I couldn't find that object. Select it again.",
    });
    expect(rotate(doc, { objectId: "obj-1", rotation: "5" }).result).toMatchObject({
      status: "rejected",
      message: "The rotation must be a number.",
    });
    expect(rotate(doc, { objectId: "obj-1", rotation: Infinity }).result.status).toBe("rejected");
    expect(rotate(doc, { objectId: "obj-1", rotation: 5, x: 1 }).result.status).toBe("rejected");
    const locked = { ...doc, objects: doc.objects.map((o) => ({ ...o, locked: true })) };
    expect(rotate(locked, { objectId: "obj-1", rotation: 5 }).result).toMatchObject({
      status: "rejected",
      message: "That object is locked.",
    });
  });
});
