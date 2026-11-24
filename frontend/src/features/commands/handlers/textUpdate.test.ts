import { describe, expect, it } from "vitest";
import { createEmptyDocument } from "../../document/createDocument";
import type { CanvasDocument, TextObject } from "../../../types/document";
import { executeCommand } from "../engine";
import { publicRegistry } from "../registry";
import type { EngineContext } from "../types";
import { LIMITS } from "../validation";

function makeCtx(): EngineContext {
  let next = 0;
  return { createId: () => `obj-${++next}`, now: () => "2026-01-01T00:00:00.000Z" };
}

const meta = { operationId: "op-1", origin: "canvas" as const };
const run = (document: CanvasDocument, operation: string, parameters: unknown, ctx = makeCtx()) =>
  executeCommand(document, operation, parameters, publicRegistry, meta, ctx);

/** rectangle obj-1, text obj-2, text obj-3 (bottom to top) */
function scene(): CanvasDocument {
  const ctx = makeCtx();
  let doc = run(createEmptyDocument(), "shape.create", { shape: "rectangle" }, ctx).document;
  doc = run(doc, "text.create", { text: "Hello", x: 100, y: 200, width: 400, fontSize: 40, rotation: 15 }, ctx).document;
  doc = run(doc, "text.create", { text: "Other" }, ctx).document;
  return doc;
}

const update = (doc: CanvasDocument, parameters: unknown) => run(doc, "text.update", parameters);

describe("text.update", () => {
  it("replaces the content; formatting, position, size, rotation and other objects untouched", () => {
    const doc = scene();
    const outcome = update(doc, { objectId: "obj-2", text: "Hello\nworld" });
    expect(outcome.result).toMatchObject({ status: "success", targetIds: ["obj-2"], message: "Updated the text." });
    expect(outcome.document.objects[1]).toEqual({ ...doc.objects[1], text: "Hello\nworld" });
    expect(outcome.document.objects[0]).toBe(doc.objects[0]);
    expect(outcome.document.objects[2]).toBe(doc.objects[2]);
    expect(outcome.document.objects.map((o) => o.id)).toEqual(["obj-1", "obj-2", "obj-3"]);
  });

  it("keeps whitespace and line breaks exactly as typed", () => {
    const text = "  Indented\n\nAfter an empty line  ";
    expect((update(scene(), { objectId: "obj-2", text }).document.objects[1] as TextObject).text).toBe(text);
  });

  it("same text = no-op (skipped, document unchanged)", () => {
    const doc = scene();
    const outcome = update(doc, { objectId: "obj-2", text: "Hello" });
    expect(outcome.result).toMatchObject({ status: "skipped", message: "The text is unchanged." });
    expect(outcome.document).toBe(doc);
  });

  it("accepts text at the length limit", () => {
    const text = "a".repeat(LIMITS.maxTextLength);
    expect(update(scene(), { objectId: "obj-2", text }).result.status).toBe("success");
  });

  it.each([
    ["no objectId", { text: "x" }, "Select a text first."],
    ["unknown object", { objectId: "nope", text: "x" }, "I couldn't find that object. Select it again."],
    ["not a text", { objectId: "obj-1", text: "x" }, "Only text objects have text to edit."],
    ["missing text", { objectId: "obj-2" }, "Tell me what the text should say."],
    ["empty text (deleted instead)", { objectId: "obj-2", text: "" }, "The text can't be empty."],
    ["blank text", { objectId: "obj-2", text: " \n " }, "The text can't be empty."],
    ["non-string text", { objectId: "obj-2", text: 42 }, "The text must be a string."],
    ["too long", { objectId: "obj-2", text: "a".repeat(LIMITS.maxTextLength + 1) }, `The text can't be longer than ${LIMITS.maxTextLength} characters.`],
  ])("rejects %s and leaves the document unchanged", (_name, parameters, message) => {
    const doc = scene();
    const outcome = update(doc, parameters);
    expect(outcome.result).toMatchObject({ status: "rejected", message });
    expect(outcome.document).toBe(doc);
  });

  it("rejects locked text (content editing is blocked; styling stays allowed)", () => {
    const doc = scene();
    const locked = { ...doc, objects: doc.objects.map((o) => (o.id === "obj-2" ? { ...o, locked: true } : o)) };
    expect(update(locked, { objectId: "obj-2", text: "x" }).result).toMatchObject({ status: "rejected", message: "That text is locked." });
    expect(run(locked, "object.change_fill", { objectIds: ["obj-2"], fill: "#FF0000" }).result.status).toBe("success");
  });

  it("rejects unknown parameters", () => {
    expect(update(scene(), { objectId: "obj-2", text: "x", fontSize: 12 }).result.status).toBe("rejected");
  });
});
