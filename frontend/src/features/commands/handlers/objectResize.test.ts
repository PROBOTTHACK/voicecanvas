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

/** rectangle obj-1 (10,20 100x50, radius 20, rotated 30), circle obj-2, text obj-3 */
function scene(): CanvasDocument {
  const ctx = makeCtx();
  let doc = run(
    createEmptyDocument(),
    "shape.create",
    { shape: "rectangle", x: 10, y: 20, width: 100, height: 50, cornerRadius: 20, rotation: 30 },
    ctx,
  ).document;
  doc = run(doc, "shape.create", { shape: "circle", x: 300, y: 400, width: 80, height: 80 }, ctx).document;
  doc = run(doc, "text.create", { text: "Hello world", x: 500, y: 600, width: 300 }, ctx).document;
  return doc;
}

const resize = (doc: CanvasDocument, parameters: Record<string, unknown>) => run(doc, "object.resize", parameters);

describe("object.resize", () => {
  it("sets a rectangle's box, keeping rotation, ID, layer order and other objects", () => {
    const doc = scene();
    const outcome = resize(doc, { objectId: "obj-1", x: 5.004, y: 15.126, width: 180.555, height: 90 });
    expect(outcome.result).toMatchObject({ status: "success", targetIds: ["obj-1"], message: "Resized the rectangle." });
    expect(outcome.document.objects[0]).toEqual({ ...doc.objects[0], x: 5, y: 15.13, width: 180.56, height: 90 });
    expect(flattenLeaves(outcome.document)[0].rotation).toBe(30);
    expect(outcome.document.objects[1]).toBe(doc.objects[1]);
    expect(outcome.document.objects[2]).toBe(doc.objects[2]);
    expect(outcome.document.objects.map((o) => o.id)).toEqual(doc.objects.map((o) => o.id));
  });

  it("lets a circle become an ellipse", () => {
    const outcome = resize(scene(), { objectId: "obj-2", x: 300, y: 400, width: 120, height: 60 });
    expect(outcome.result).toMatchObject({ status: "success", message: "Resized the circle." });
    expect(outcome.document.objects[1]).toMatchObject({ type: "circle", width: 120, height: 60 });
  });

  it("clamps a rectangle's corner radius to half its smaller side", () => {
    const outcome = resize(scene(), { objectId: "obj-1", x: 10, y: 20, width: 100, height: 30 });
    expect(outcome.document.objects[0]).toMatchObject({ cornerRadius: 15 });
    const bigger = resize(scene(), { objectId: "obj-1", x: 10, y: 20, width: 300, height: 300 });
    expect(bigger.document.objects[0]).toMatchObject({ cornerRadius: 20 }); // never grows
  });

  it("resizes text by width only and keeps its measured height", () => {
    const doc = scene();
    const outcome = resize(doc, { objectId: "obj-3", x: 520, y: 600, width: 120 });
    expect(outcome.result).toMatchObject({ status: "success", message: "Resized the text box." });
    expect(outcome.document.objects[2]).toEqual({ ...doc.objects[2], x: 520, width: 120 });
  });

  it("rejects a height for text and requires a width or a height", () => {
    expect(resize(scene(), { objectId: "obj-3", x: 0, y: 0, width: 100, height: 40 }).result).toMatchObject({
      status: "rejected",
      message: "Text height follows its content; only its width can be changed.",
    });
    expect(resize(scene(), { objectId: "obj-1", x: 0, y: 0 }).result).toMatchObject({
      status: "rejected",
      message: "Tell me the rectangle's new size.",
    });
    expect(resize(scene(), { objectId: "obj-1", x: 0, width: 100 }).result).toMatchObject({
      status: "rejected",
      message: "Give both coordinates of the position, or neither.",
    });
  });

  it("an omitted side keeps its size; an omitted position keeps the center (V-5, for voice)", () => {
    const doc = scene(); // rectangle obj-1: 10,20 100x50, center (60, 45)
    const wider = resize(doc, { objectId: "obj-1", width: 300 });
    expect(wider.result).toMatchObject({ status: "success" });
    expect(wider.document.objects[0]).toMatchObject({ x: -90, y: 20, width: 300, height: 50, rotation: 30 });
    const taller = resize(doc, { objectId: "obj-1", height: 150 });
    expect(taller.document.objects[0]).toMatchObject({ x: 10, y: -30, width: 100, height: 150 });
    // A text keeps its top (its height follows its content) and its horizontal center.
    const text = resize(doc, { objectId: "obj-3", width: 100 });
    expect(text.document.objects[2]).toMatchObject({ x: 600, y: 600, width: 100 });
    // With a position, the box goes exactly there (UI behaviour unchanged).
    expect(resize(doc, { objectId: "obj-1", x: 0, y: 0, width: 100 }).document.objects[0]).toMatchObject({ x: 0, y: 0, width: 100, height: 50 });
  });

  it("enforces minimum and maximum sizes", () => {
    expect(resize(scene(), { objectId: "obj-3", x: 0, y: 0, width: 19.99 }).result).toMatchObject({
      status: "rejected",
      message: "The text box's width must be at least 20 px.",
    });
    expect(resize(scene(), { objectId: "obj-3", x: 0, y: 0, width: 20 }).result.status).toBe("success");
    expect(resize(scene(), { objectId: "obj-1", x: 0, y: 0, width: 100, height: 0.5 }).result).toMatchObject({
      status: "rejected",
      message: "The rectangle's height must be at least 1 px.",
    });
    expect(resize(scene(), { objectId: "obj-2", x: 0, y: 0, width: 10001, height: 5 }).result).toMatchObject({
      status: "rejected",
      message: "The circle's width can't be more than 10000 px.",
    });
  });

  it("rejects positions beyond the coordinate limit", () => {
    expect(resize(scene(), { objectId: "obj-1", x: 10001, y: 0, width: 10, height: 10 }).result).toMatchObject({
      status: "rejected",
      message: "The rectangle's x position can't be more than 10000 px.",
    });
  });

  it("is a no-op when nothing changes after rounding", () => {
    const doc = scene();
    const outcome = resize(doc, { objectId: "obj-1", x: 10.004, y: 19.996, width: 100, height: 50.001 });
    expect(outcome.result).toMatchObject({ status: "skipped", message: "Nothing changed." });
    expect(outcome.document).toBe(doc);
  });

  it("rejects invalid input and leaves the document unchanged", () => {
    const doc = scene();
    const cases: [Record<string, unknown>, string][] = [
      [{ x: 0, y: 0, width: 10, height: 10 }, "Select an object first."],
      [{ objectId: 7, x: 0, y: 0, width: 10, height: 10 }, "The object reference is invalid."],
      [{ objectId: "nope", x: 0, y: 0, width: 10, height: 10 }, "I couldn't find that object. Select it again."],
      [{ objectId: "obj-1", x: "1", y: 0, width: 10, height: 10 }, "The rectangle's x position must be a number."],
      [{ objectId: "obj-1", x: 0, y: 0, width: Number.NaN, height: 10 }, "The rectangle's width must be a number."],
    ];
    for (const [parameters, message] of cases) {
      const outcome = resize(doc, parameters);
      expect(outcome.result).toMatchObject({ status: "rejected", message });
      expect(outcome.document).toBe(doc);
    }
    expect(resize(doc, { objectId: "obj-1", x: 0, y: 0, width: 10, height: 10, rotation: 5 }).result.status).toBe("rejected");
  });

  it("rejects locked objects", () => {
    const doc = scene();
    const locked = { ...doc, objects: doc.objects.map((o) => (o.id === "obj-1" ? { ...o, locked: true } : o)) };
    expect(resize(locked, { objectId: "obj-1", x: 0, y: 0, width: 10, height: 10 }).result).toMatchObject({
      status: "rejected",
      message: "That object is locked.",
    });
  });
});
