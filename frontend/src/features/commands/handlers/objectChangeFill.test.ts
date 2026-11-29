import { describe, expect, it } from "vitest";
import { createEmptyDocument } from "../../document/createDocument";
import { textLayoutKey } from "../../document/textLayout";
import type { CanvasDocument, TextObject } from "../../../types/document";
import { flattenLeaves } from "../../document/tree";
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
  let doc = run(createEmptyDocument(), "shape.create", { shape: "rectangle", x: 10, y: 20, width: 100, height: 50, fill: "#111111" }, ctx).document;
  doc = run(doc, "shape.create", { shape: "circle", x: 300, y: 400, fill: "#222222" }, ctx).document;
  doc = run(doc, "text.create", { text: "Hi", x: 500, y: 600, fill: "#333333" }, ctx).document;
  doc = run(doc, "shape.create", { shape: "rectangle", x: 700, y: 700, fill: "#444444" }, ctx).document;
  return doc;
}

const fills = (doc: CanvasDocument) => flattenLeaves(doc).map((o) => o.fill);
const fill = (doc: CanvasDocument, parameters: unknown) => run(doc, "object.change_fill", parameters);
const lock = (doc: CanvasDocument, ...lockedIds: string[]) => ({
  ...doc,
  objects: doc.objects.map((o) => (lockedIds.includes(o.id) ? { ...o, locked: true } : o)),
});

describe("object.change_fill", () => {
  it("recolors one object; everything else is untouched (same references, IDs, order)", () => {
    const doc = scene();
    const outcome = fill(doc, { objectIds: ["obj-2"], fill: "#FF0000" });
    expect(outcome.result).toMatchObject({ status: "success", targetIds: ["obj-2"], message: "Changed the fill to #FF0000." });
    expect(fills(outcome.document)).toEqual(["#111111", "#FF0000", "#333333", "#444444"]);
    expect(outcome.document.objects[1]).toEqual({ ...doc.objects[1], fill: "#FF0000" });
    expect(outcome.document.objects[0]).toBe(doc.objects[0]);
    expect(outcome.document.objects[2]).toBe(doc.objects[2]);
    expect(outcome.document.objects[3]).toBe(doc.objects[3]);
  });

  it("recolors several objects (shapes and text) in one step, targets in layer order", () => {
    const outcome = fill(scene(), { objectIds: ["obj-4", "obj-3", "obj-1"], fill: "#00ff00" });
    expect(outcome.result).toMatchObject({
      status: "success",
      targetIds: ["obj-1", "obj-3", "obj-4"],
      message: "Changed the fill of 3 objects to #00FF00.",
    });
    expect(fills(outcome.document)).toEqual(["#00FF00", "#222222", "#00FF00", "#00FF00"]);
  });

  it("normalizes #RGB to uppercase #RRGGBB", () => {
    expect(fills(fill(scene(), { objectIds: ["obj-1"], fill: "#abc" }).document)[0]).toBe("#AABBCC");
  });

  it("recoloring text keeps its geometry and layout key (no re-measurement)", () => {
    const doc = scene();
    const before = doc.objects[2] as TextObject;
    const after = fill(doc, { objectIds: ["obj-3"], fill: "#FF0000" }).document.objects[2] as TextObject;
    expect(after).toEqual({ ...before, fill: "#FF0000" });
    expect(textLayoutKey(after)).toBe(textLayoutKey(before));
  });

  it("does not touch the background or other document fields", () => {
    const doc = scene();
    const { objects: _a, ...rest } = doc;
    const { objects: _b, ...after } = fill(doc, { objectIds: ["obj-1"], fill: "#FF0000" }).document;
    expect(after).toEqual(rest);
  });

  it("skips when every target already has that color (case-insensitive)", () => {
    const doc = fill(scene(), { objectIds: ["obj-1", "obj-2"], fill: "#ABCDEF" }).document;
    const single = fill(doc, { objectIds: ["obj-1"], fill: "#abcdef" });
    expect(single.result).toMatchObject({ status: "skipped", message: "The fill is already #ABCDEF." });
    expect(single.document).toBe(doc);
    const both = fill(doc, { objectIds: ["obj-1", "obj-2"], fill: "#ABCDEF" });
    expect(both.result).toMatchObject({ status: "skipped", message: "Those objects are already #ABCDEF." });
  });

  it("applies when only some targets already have that color", () => {
    const doc = fill(scene(), { objectIds: ["obj-1"], fill: "#ABCDEF" }).document;
    const outcome = fill(doc, { objectIds: ["obj-1", "obj-2"], fill: "#ABCDEF" });
    expect(outcome.result.status).toBe("success");
    expect(fills(outcome.document).slice(0, 2)).toEqual(["#ABCDEF", "#ABCDEF"]);
  });

  it("recolors locked objects (locking blocks geometry and delete, not styling)", () => {
    const doc = lock(scene(), "obj-1", "obj-3");
    const single = fill(doc, { objectIds: ["obj-3"], fill: "#FF0000" });
    expect(single.result.status).toBe("success");
    expect(single.document.objects[2]).toMatchObject({ fill: "#FF0000", locked: true });
    const mixed = fill(doc, { objectIds: ["obj-1", "obj-2"], fill: "#00FF00" });
    expect(mixed.result.status).toBe("success");
    expect(fills(mixed.document).slice(0, 2)).toEqual(["#00FF00", "#00FF00"]);
  });

  it("locking still blocks move, resize, rotate and delete", () => {
    const doc = lock(scene(), "obj-1");
    expect(run(doc, "object.move", { objectIds: ["obj-1"], dx: 5, dy: 5 }).result.status).toBe("rejected");
    expect(run(doc, "object.resize", { objectId: "obj-1", x: 0, y: 0, width: 50, height: 50 }).result.status).toBe("rejected");
    expect(run(doc, "object.rotate", { objectId: "obj-1", rotation: 45 }).result.status).toBe("rejected");
    expect(run(doc, "object.delete", { objectIds: ["obj-1"] }).result.status).toBe("rejected");
  });

  it.each([
    ["no objectIds", { fill: "#FF0000" }, "Select an object first."],
    ["empty list", { objectIds: [], fill: "#FF0000" }, "Select an object first."],
    ["unknown ID", { objectIds: ["obj-1", "nope"], fill: "#FF0000" }, "I couldn't find that object. Select it again."],
    ["duplicate ID", { objectIds: ["obj-1", "obj-1"], fill: "#FF0000" }, "The same object was listed more than once."],
    ["missing color", { objectIds: ["obj-1"] }, "Tell me which fill color to use."],
    ["named color", { objectIds: ["obj-1"], fill: "blue" }, "The fill color must be a hex color like #FF0000."],
    ["bad hex", { objectIds: ["obj-1"], fill: "#12345" }, "The fill color must be a hex color like #FF0000."],
    ["non-string color", { objectIds: ["obj-1"], fill: 255 }, "The fill color must be a hex color like #FF0000."],
  ])("rejects %s and leaves the document unchanged", (_name, parameters, message) => {
    const doc = scene();
    const outcome = fill(doc, parameters);
    expect(outcome.result).toMatchObject({ status: "rejected", message });
    expect(outcome.document).toBe(doc);
  });

  it("rejects unknown parameters", () => {
    expect(fill(scene(), { objectIds: ["obj-1"], fill: "#FF0000", stroke: "#000000" }).result.status).toBe("rejected");
  });
});
