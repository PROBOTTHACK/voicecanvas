import { describe, expect, it } from "vitest";
import { DEFAULT_FONT_FAMILY } from "../document/fonts";
import { allObjects, findLeaf } from "../document/tree";
import { richDocument } from "./richDocument.fixture";
import { validateDocument } from "./validateDocument";

type Json = Record<string, unknown>;
const clone = () => JSON.parse(JSON.stringify(richDocument())) as Json & { objects: Json[] };
/** The JSON object for `id`, anywhere in the tree. */
function objectIn(doc: Json & { objects: Json[] }, id: string): Json {
  const stack = [...doc.objects];
  while (stack.length) {
    const object = stack.shift()!;
    if (object.id === id) return object;
    if (Array.isArray(object.children)) stack.push(...(object.children as Json[]));
  }
  throw new Error(id);
}
const message = (value: unknown) => {
  const result = validateDocument(value);
  return result.ok ? null : result.message;
};

describe("validateDocument", () => {
  it("accepts a valid design unchanged", () => {
    const doc = richDocument();
    expect(validateDocument(JSON.parse(JSON.stringify(doc)))).toEqual({ ok: true, value: doc });
  });

  it("document fields: required, typed, within limits", () => {
    expect(message(null)).toBe("This file isn't a valid VoiceCanvas project: it has no design in it.");
    const noName = clone();
    noName.name = "";
    expect(message(noName)).toBe("This file isn't a valid VoiceCanvas project: the design has an invalid name.");
    const huge = clone();
    huge.width = 100000;
    expect(message(huge)).toMatch(/the design has an invalid width/);
    const extra = clone();
    extra.secret = 1;
    expect(message(extra)).toMatch(/the design has an unknown setting "secret"/);
    const noObjects: Json = clone();
    delete noObjects.objects;
    expect(message(noObjects)).toMatch(/the design is missing its objects/);
  });

  it.each([
    ["obj-1", "width", -5, /\(rectangle\) has an invalid width/],
    ["obj-1", "cornerRadius", "8", /\(rectangle\) has an invalid cornerRadius/],
    ["obj-2", "fill", "red", /\(circle\) has an invalid fill/],
    ["obj-4", "sides", 2, /\(polygon\) has an invalid sides/],
    ["obj-5", "innerRadius", 0.95, /\(star\) has an invalid innerRadius/],
    ["obj-6", "strokeWidth", 0, /\(line\) has an invalid strokeWidth/],
    ["obj-7", "vertices", [[0, 2]], /\(path\) has an invalid vertices/],
    ["obj-8", "fontWeight", "heavy", /\(text\) has an invalid fontWeight/],
    ["obj-8", "textAlign", "middle", /\(text\) has an invalid textAlign/],
    ["obj-8", "text", "x".repeat(5001), /\(text\) has an invalid text/],
    ["obj-3", "opacity", 2, /\(triangle\) has an invalid opacity/],
    ["obj-3", "x", Number.NaN, /\(triangle\) has an invalid x/],
    ["obj-10", "visible", "yes", /\(group\) has an invalid visible/],
  ])("rejects %s with a bad %s", (id, key, value, expected) => {
    const doc = clone();
    objectIn(doc, id)[key] = value;
    expect(message(doc)).toMatch(expected);
  });

  it("rejects missing required fields, unknown fields and unknown types", () => {
    const missing = clone();
    delete objectIn(missing, "obj-6").stroke;
    expect(message(missing)).toMatch(/\(line\) is missing its stroke/);
    const extra = clone();
    objectIn(extra, "obj-3").onclick = "alert(1)";
    expect(message(extra)).toMatch(/\(triangle\) has an unknown setting "onclick"/);
    const unknown = clone();
    unknown.objects.push({ id: "x", type: "video" });
    expect(message(unknown)).toMatch(/object \d+ has an unknown type/);
    const notObject = clone();
    notObject.objects.push("nope" as unknown as Json);
    expect(message(notObject)).toMatch(/object \d+ isn't an object/);
  });

  it("IDs are unique across the tree; groups are never empty", () => {
    const dup = clone();
    objectIn(dup, "obj-3").id = "obj-1";
    expect(message(dup)).toMatch(/has the same ID as another object/);
    const empty = clone();
    objectIn(empty, "obj-9").children = [];
    expect(message(empty)).toMatch(/\(group\) has an invalid children/);
  });

  it("an unknown font falls back to the default font; nothing else changes", () => {
    const doc = clone();
    objectIn(doc, "obj-8").fontFamily = "Comic Sans MS";
    const result = validateDocument(doc);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(findLeaf(result.value, "obj-8")).toMatchObject({ fontFamily: DEFAULT_FONT_FAMILY, fontStyle: "italic" });
    expect(allObjects(result.value)).toHaveLength(allObjects(richDocument()).length);
  });
});
