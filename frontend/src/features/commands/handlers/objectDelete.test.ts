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
const run = (document: CanvasDocument, operation: string, parameters: unknown, ctx = makeCtx()) =>
  executeCommand(document, operation, parameters, publicRegistry, meta, ctx);

/** rectangle obj-1, circle obj-2, text obj-3, rectangle obj-4 (bottom to top) */
function scene(): CanvasDocument {
  const ctx = makeCtx();
  let doc = run(createEmptyDocument(), "shape.create", { shape: "rectangle", x: 10, y: 20, width: 100, height: 50 }, ctx).document;
  doc = run(doc, "shape.create", { shape: "circle", x: 300, y: 400 }, ctx).document;
  doc = run(doc, "text.create", { text: "Hi", x: 500, y: 600 }, ctx).document;
  doc = run(doc, "shape.create", { shape: "rectangle", x: 700, y: 700 }, ctx).document;
  return doc;
}

const ids = (doc: CanvasDocument) => doc.objects.map((o) => o.id);
const del = (doc: CanvasDocument, parameters: unknown) => run(doc, "object.delete", parameters);

describe("object.delete", () => {
  it("deletes one object; the others keep their IDs, properties and layer order", () => {
    const doc = scene();
    const outcome = del(doc, { objectIds: ["obj-2"] });
    expect(outcome.result).toMatchObject({ status: "success", targetIds: ["obj-2"], message: "Deleted the object." });
    expect(ids(outcome.document)).toEqual(["obj-1", "obj-3", "obj-4"]);
    expect(outcome.document.objects[0]).toBe(doc.objects[0]);
    expect(outcome.document.objects[1]).toBe(doc.objects[2]);
    expect(outcome.document.objects[2]).toBe(doc.objects[3]);
  });

  it("deletes several objects (shapes and text) in one step, targets reported in layer order", () => {
    const doc = scene();
    const outcome = del(doc, { objectIds: ["obj-4", "obj-3", "obj-1"] });
    expect(outcome.result).toMatchObject({ status: "success", targetIds: ["obj-1", "obj-3", "obj-4"], message: "Deleted 3 objects." });
    expect(ids(outcome.document)).toEqual(["obj-2"]);
  });

  it("can delete everything", () => {
    const outcome = del(scene(), { objectIds: ["obj-1", "obj-2", "obj-3", "obj-4"] });
    expect(outcome.result.status).toBe("success");
    expect(outcome.document.objects).toEqual([]);
  });

  it("does not touch the document background or metadata", () => {
    const doc = scene();
    const { objects: _a, ...rest } = doc;
    const { objects: _b, ...after } = del(doc, { objectIds: ["obj-1"] }).document;
    expect(after).toEqual(rest);
  });

  it.each([
    ["no objectIds", {}, "Select an object first."],
    ["empty list", { objectIds: [] }, "Select an object first."],
    ["unknown ID", { objectIds: ["obj-1", "nope"] }, "I couldn't find that object. Select it again."],
    ["duplicate ID", { objectIds: ["obj-1", "obj-1"] }, "The same object was listed more than once."],
    ["non-string ID", { objectIds: [42] }, "The object reference is invalid."],
  ])("rejects %s and leaves the document unchanged", (_name, parameters, message) => {
    const doc = scene();
    const outcome = del(doc, parameters);
    expect(outcome.result).toMatchObject({ status: "rejected", message });
    expect(outcome.document).toBe(doc);
  });

  it("rejects unknown parameters", () => {
    const doc = scene();
    expect(del(doc, { objectIds: ["obj-1"], force: true }).result.status).toBe("rejected");
  });

  it("rejects the whole command if any target is locked (atomic)", () => {
    const doc = scene();
    const locked = { ...doc, objects: doc.objects.map((o) => (o.id === "obj-3" ? { ...o, locked: true } : o)) };
    const single = del(locked, { objectIds: ["obj-3"] });
    expect(single.result).toMatchObject({ status: "rejected", message: "That object is locked." });
    const several = del(locked, { objectIds: ["obj-1", "obj-3"] });
    expect(several.result).toMatchObject({ status: "rejected", message: "One of those objects is locked, so nothing was deleted." });
    expect(several.document).toBe(locked);
  });
});
