import { describe, expect, it } from "vitest";
import { createEmptyDocument } from "../../document/createDocument";
import type { FontDefinition } from "../../document/fonts";
import { textLayoutKey } from "../../document/textLayout";
import type { CanvasDocument, TextObject } from "../../../types/document";
import { executeCommand } from "../engine";
import { publicRegistry } from "../registry";
import { nearestWeight } from "../textFormatRules";
import type { EngineContext } from "../types";

function makeCtx(): EngineContext {
  let next = 0;
  return { createId: () => `obj-${++next}`, now: () => "2026-01-01T00:00:00.000Z" };
}

const meta = { operationId: "op-1", origin: "ui" as const };
const run = (document: CanvasDocument, operation: string, parameters: unknown, ctx = makeCtx()) =>
  executeCommand(document, operation, parameters, publicRegistry, meta, ctx);

/** rectangle obj-1, text obj-2 ("Hello", 700), text obj-3 ("World", 400, 32 px) */
function scene(): CanvasDocument {
  const ctx = makeCtx();
  let doc = run(createEmptyDocument(), "shape.create", { shape: "rectangle" }, ctx).document;
  doc = run(doc, "text.create", { text: "Hello", x: 100, y: 200, width: 400, rotation: 10 }, ctx).document;
  doc = run(doc, "text.create", { text: "World", fontWeight: 400, fontSize: 32 }, ctx).document;
  return doc;
}

const format = (doc: CanvasDocument, parameters: unknown) => run(doc, "text.change_format", parameters);
const textAt = (doc: CanvasDocument, index: number) => doc.objects[index] as TextObject;

describe("text.change_format", () => {
  it.each([
    [{ fontSize: 40 }, { fontSize: 40 }],
    [{ fontWeight: 300 }, { fontWeight: "300" }],
    [{ fontWeight: "900" }, { fontWeight: "900" }],
    [{ fontStyle: "italic" }, { fontStyle: "italic" }],
    [{ underline: true }, { underline: true }],
    [{ linethrough: true }, { linethrough: true }],
    [{ textAlign: "justify" }, { textAlign: "justify" }],
    [{ textAlign: "center" }, { textAlign: "center" }],
    [{ lineHeight: 1.5 }, { lineHeight: 1.5 }],
    [{ letterSpacing: -2 }, { letterSpacing: -2 }],
    [{ fontFamily: "Inter Variable", fontSize: 12 }, { fontFamily: "Inter Variable", fontSize: 12 }],
  ])("sets %j and nothing else", (parameters, expected) => {
    const doc = scene();
    const outcome = format(doc, { objectIds: ["obj-2"], ...parameters });
    expect(outcome.result).toMatchObject({ status: "success", targetIds: ["obj-2"], message: "Updated the text formatting." });
    expect(textAt(outcome.document, 1)).toEqual({ ...textAt(doc, 1), ...expected });
    expect(outcome.document.objects[0]).toBe(doc.objects[0]);
    expect(outcome.document.objects[2]).toBe(doc.objects[2]);
  });

  it("formats several texts in one step; content, geometry and IDs untouched", () => {
    const doc = scene();
    const outcome = format(doc, { objectIds: ["obj-3", "obj-2"], fontWeight: 500, underline: true });
    expect(outcome.result).toMatchObject({ status: "success", targetIds: ["obj-2", "obj-3"], message: "Updated the formatting of 2 texts." });
    for (const index of [1, 2]) {
      const before = textAt(doc, index);
      const after = textAt(outcome.document, index);
      expect(after).toMatchObject({ fontWeight: "500", underline: true });
      expect([after.id, after.text, after.x, after.y, after.width, after.rotation, after.fill]).toEqual([before.id, before.text, before.x, before.y, before.width, before.rotation, before.fill]);
    }
  });

  it("stores decorations only when on (turning them off removes the property)", () => {
    const on = format(scene(), { objectIds: ["obj-2"], underline: true, linethrough: true }).document;
    const off = format(on, { objectIds: ["obj-2"], underline: false, linethrough: false }).document;
    expect(textAt(off, 1)).not.toHaveProperty("underline");
    expect(textAt(off, 1)).not.toHaveProperty("linethrough");
    expect(textAt(off, 1)).toEqual(textAt(scene(), 1));
  });

  it("layout-affecting fields change the layout key (re-measure); decorations and alignment don't", () => {
    const doc = scene();
    const key = textLayoutKey(textAt(doc, 1));
    for (const parameters of [{ fontSize: 30 }, { fontWeight: 300 }, { fontStyle: "italic" }, { lineHeight: 2 }, { letterSpacing: 4 }]) {
      expect(textLayoutKey(textAt(format(doc, { objectIds: ["obj-2"], ...parameters }).document, 1))).not.toBe(key);
    }
    for (const parameters of [{ underline: true }, { linethrough: true }, { textAlign: "justify" }]) {
      expect(textLayoutKey(textAt(format(doc, { objectIds: ["obj-2"], ...parameters }).document, 1))).toBe(key);
    }
  });

  it("no-op when every target already has the formatting; unchanged targets keep their reference", () => {
    const doc = scene();
    const same = format(doc, { objectIds: ["obj-2"], fontWeight: "700", textAlign: "left" });
    expect(same.result).toMatchObject({ status: "skipped", message: "The text already looks like that." });
    expect(same.document).toBe(doc);
    expect(format(doc, { objectIds: ["obj-2", "obj-3"], underline: false }).result).toMatchObject({ status: "skipped", message: "Those texts already look like that." });
    const partly = format(doc, { objectIds: ["obj-2", "obj-3"], fontWeight: 400 });
    expect(partly.result.status).toBe("success");
    expect(partly.document.objects[2]).toBe(doc.objects[2]); // already 400
  });

  it("formats locked text (locking blocks geometry and content, not styling)", () => {
    const doc = scene();
    const locked = { ...doc, objects: doc.objects.map((o) => (o.id === "obj-2" ? { ...o, locked: true } : o)) };
    const outcome = format(locked, { objectIds: ["obj-2"], fontStyle: "italic" });
    expect(outcome.result.status).toBe("success");
    expect(textAt(outcome.document, 1)).toMatchObject({ fontStyle: "italic", locked: true });
  });

  it.each([
    ["no objectIds", { fontSize: 20 }, "Select an object first."],
    ["unknown object", { objectIds: ["nope"], fontSize: 20 }, "I couldn't find that object. Select it again."],
    ["a shape", { objectIds: ["obj-1"], fontSize: 20 }, "Only text can be formatted."],
    ["a shape among texts", { objectIds: ["obj-2", "obj-1"], fontSize: 20 }, "Only text can be formatted; one of those objects isn't text."],
    ["no formatting field", { objectIds: ["obj-2"] }, "Tell me which text formatting to change."],
    ["unknown font", { objectIds: ["obj-2"], fontFamily: "Comic Sans MS" }, `The font "Comic Sans MS" isn't available yet.`],
    ["font size 0", { objectIds: ["obj-2"], fontSize: 0 }, "The font size must be at least 1 px."],
    ["font size too big", { objectIds: ["obj-2"], fontSize: 1001 }, "The font size can't be more than 1000 px."],
    ["weight 450", { objectIds: ["obj-2"], fontWeight: 450 }, "The font weight must be one of 100, 200, … 900."],
    ["weight 'bold'", { objectIds: ["obj-2"], fontWeight: "bold" }, "The font weight must be one of 100, 200, … 900."],
    ["style oblique", { objectIds: ["obj-2"], fontStyle: "oblique" }, "The font style must be one of: normal, italic."],
    ["underline 'yes'", { objectIds: ["obj-2"], underline: "yes" }, "Underline must be true or false."],
    ["strikethrough 1", { objectIds: ["obj-2"], linethrough: 1 }, "Strikethrough must be true or false."],
    ["align middle", { objectIds: ["obj-2"], textAlign: "middle" }, "The text alignment must be one of: left, center, right, justify."],
    ["line height 0.1", { objectIds: ["obj-2"], lineHeight: 0.1 }, "The line height must be at least 0.5."],
    ["letter spacing 5000", { objectIds: ["obj-2"], letterSpacing: 5000 }, "The letter spacing can't be more than 1000 px."],
    ["a string size", { objectIds: ["obj-2"], fontSize: "20" }, "The font size must be a number."],
  ])("rejects %s and leaves the document unchanged", (_name, parameters, message) => {
    const doc = scene();
    const outcome = format(doc, parameters);
    expect(outcome.result).toMatchObject({ status: "rejected", message });
    expect(outcome.document).toBe(doc);
  });

  it("rejects the whole command when one field is invalid (atomic)", () => {
    const doc = scene();
    expect(format(doc, { objectIds: ["obj-2"], fontSize: 40, lineHeight: 99 }).document).toBe(doc);
  });

  it("rejects unknown parameters", () => {
    expect(format(scene(), { objectIds: ["obj-2"], fontSize: 20, color: "#000000" }).result.status).toBe("rejected");
  });
});

describe("text.change_format: switching between bundled fonts", () => {
  const withFormat = (parameters: object) => format(scene(), { objectIds: ["obj-2"], ...parameters }).document;

  it("keeps weight and style when the new font has them", () => {
    const doc = withFormat({ fontWeight: 700, fontStyle: "italic" });
    expect(textAt(format(doc, { objectIds: ["obj-2"], fontFamily: "Roboto Variable" }).document, 1)).toMatchObject({ fontFamily: "Roboto Variable", fontWeight: "700", fontStyle: "italic" });
  });

  it("falls back to the nearest weight the new font has (Lora: 400-700, Playfair: 400-900)", () => {
    const heavy = withFormat({ fontWeight: 900 });
    expect(textAt(format(heavy, { objectIds: ["obj-2"], fontFamily: "Lora Variable" }).document, 1).fontWeight).toBe("700");
    const thin = withFormat({ fontWeight: 100 });
    expect(textAt(format(thin, { objectIds: ["obj-2"], fontFamily: "Playfair Display Variable" }).document, 1).fontWeight).toBe("400");
    expect(textAt(format(thin, { objectIds: ["obj-2"], fontFamily: "Oswald Variable" }).document, 1).fontWeight).toBe("200");
  });

  it("falls back to upright for fonts without italic (Oswald, Caveat)", () => {
    const italic = withFormat({ fontStyle: "italic" });
    expect(textAt(format(italic, { objectIds: ["obj-2"], fontFamily: "Caveat Variable" }).document, 1)).toMatchObject({ fontFamily: "Caveat Variable", fontStyle: "normal" });
  });

  it("rejects an explicit weight or italic the font doesn't have", () => {
    const doc = scene();
    expect(format(doc, { objectIds: ["obj-2"], fontFamily: "Lora Variable", fontWeight: 900 }).result).toMatchObject({ status: "rejected", message: "Lora isn't available in weight 900." });
    expect(format(doc, { objectIds: ["obj-2"], fontFamily: "Oswald Variable", fontStyle: "italic" }).result).toMatchObject({
      status: "rejected",
      message: "Oswald isn't available in italic style yet.",
    });
    const oswald = format(doc, { objectIds: ["obj-2"], fontFamily: "Oswald Variable" }).document;
    expect(format(oswald, { objectIds: ["obj-2"], fontStyle: "italic" }).result.status).toBe("rejected");
  });

  it("text.create validates against the chosen font", () => {
    expect(run(createEmptyDocument(), "text.create", { fontFamily: "Caveat Variable", fontWeight: 300 }).result).toMatchObject({ status: "rejected", message: "Caveat isn't available in weight 300." });
    expect(run(createEmptyDocument(), "text.create", { fontFamily: "JetBrains Mono Variable", fontWeight: 800, fontStyle: "italic" }).result.status).toBe("success");
  });
});

describe("nearestWeight (font switch fallback)", () => {
  const font = (weights: FontDefinition["weights"]): FontDefinition => ({ family: "X", label: "X", weights, styles: ["normal"] });

  it("keeps an available weight", () => {
    expect(nearestWeight(font(["400", "700"]), "700")).toBe("700");
  });

  it("picks the closest available weight; ties go to the heavier one", () => {
    expect(nearestWeight(font(["400", "700"]), "600")).toBe("700");
    expect(nearestWeight(font(["400", "700"]), "500")).toBe("400");
    expect(nearestWeight(font(["300", "500"]), "400")).toBe("500"); // tie
    expect(nearestWeight(font(["400"]), "900")).toBe("400");
  });
});
