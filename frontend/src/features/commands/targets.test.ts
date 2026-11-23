import { describe, expect, it } from "vitest";
import { createEmptyDocument } from "../document/createDocument";
import type { CanvasDocument, RectangleObject } from "../../types/document";
import { resolveTargets } from "./targets";

const rect = (id: string): RectangleObject => ({
  id,
  type: "rectangle",
  x: 0,
  y: 0,
  width: 10,
  height: 10,
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
  fill: "#000000",
  cornerRadius: 0,
});

const doc: CanvasDocument = { ...createEmptyDocument(), objects: [rect("a"), rect("b"), rect("c")] };

describe("resolveTargets", () => {
  it("returns targets in layer order regardless of request order", () => {
    const result = resolveTargets(doc, ["c", "a"]);
    expect(result.ok && result.value.map((o) => o.id)).toEqual(["a", "c"]);
  });

  it.each([
    [undefined, "Select an object first."],
    [[], "Select an object first."],
    [["a", ""], "The object reference is invalid."],
    [["a", "a"], "The same object was listed more than once."],
    [["a", "zzz"], "I couldn't find that object. Select it again."],
  ])("rejects %j", (ids, message) => {
    expect(resolveTargets(doc, ids)).toEqual({ ok: false, message });
  });
});
