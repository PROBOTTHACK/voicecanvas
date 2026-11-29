import { describe, expect, it } from "vitest";
import { createEmptyDocument } from "../../document/createDocument";
import type { CanvasDocument, CanvasObject } from "../../../types/document";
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

/** rectangle obj-1 (300x200), circle obj-2 (stroked), text obj-3, rectangle obj-4 (100x40) */
function scene(): CanvasDocument {
  const ctx = makeCtx();
  let doc = run(createEmptyDocument(), "shape.create", { shape: "rectangle", x: 10, y: 20, width: 300, height: 200, rotation: 15 }, ctx).document;
  doc = run(doc, "shape.create", { shape: "circle", stroke: "#000000", strokeWidth: 4 }, ctx).document;
  doc = run(doc, "text.create", { text: "Hi" }, ctx).document;
  doc = run(doc, "shape.create", { shape: "rectangle", width: 100, height: 40 }, ctx).document;
  return doc;
}
const lock = (doc: CanvasDocument, id: string) => ({ ...doc, objects: doc.objects.map((o) => (o.id === id ? { ...o, locked: true } : o)) });
const at = (doc: CanvasDocument, index: number) => flattenLeaves(doc)[index];
/** Everything except the listed keys is unchanged. */
const sameExcept = (a: CanvasObject, b: CanvasObject, keys: string[]) => {
  const strip = (o: CanvasObject) => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));
  expect(strip(b)).toEqual(strip(a));
};

describe("object.change_stroke", () => {
  const stroke = (doc: CanvasDocument, parameters: object) => run(doc, "object.change_stroke", parameters);

  it("adds a stroke (default width 2) to a shape without one; nothing else changes", () => {
    const doc = scene();
    const outcome = stroke(doc, { objectIds: ["obj-1"], stroke: "#ff0000" });
    expect(outcome.result).toMatchObject({ status: "success", message: "Updated the stroke." });
    expect(at(outcome.document, 0)).toMatchObject({ stroke: "#FF0000", strokeWidth: 2 });
    sameExcept(at(doc, 0), at(outcome.document, 0), ["stroke", "strokeWidth"]);
    expect(outcome.document.objects[1]).toBe(doc.objects[1]);
  });

  it("changes width and style of an existing stroke; solid is stored as absence", () => {
    const doc = scene();
    const dashed = stroke(doc, { objectIds: ["obj-2"], strokeWidth: 8, strokeStyle: "dashed" }).document;
    expect(at(dashed, 1)).toMatchObject({ stroke: "#000000", strokeWidth: 8, strokeStyle: "dashed" });
    const solid = stroke(dashed, { objectIds: ["obj-2"], strokeStyle: "solid" }).document;
    expect(at(solid, 1)).not.toHaveProperty("strokeStyle");
  });

  it("removes the stroke with stroke: null (color, width and style)", () => {
    const doc = stroke(scene(), { objectIds: ["obj-2"], strokeStyle: "dotted" }).document;
    const outcome = stroke(doc, { objectIds: ["obj-2"], stroke: null });
    expect(outcome.result.message).toBe("Removed the stroke.");
    for (const key of ["stroke", "strokeWidth", "strokeStyle"]) expect(at(outcome.document, 1)).not.toHaveProperty(key);
  });

  it("several shapes in one step; locked shapes may be restyled", () => {
    const doc = lock(scene(), "obj-4");
    const outcome = stroke(doc, { objectIds: ["obj-4", "obj-1", "obj-2"], stroke: "#00FF00" });
    expect(outcome.result).toMatchObject({ status: "success", targetIds: ["obj-1", "obj-2", "obj-4"], message: "Updated the stroke of 3 shapes." });
    expect([0, 1, 3].map((i) => at(outcome.document, i).stroke)).toEqual(["#00FF00", "#00FF00", "#00FF00"]);
    expect(at(outcome.document, 1).strokeWidth).toBe(4); // kept
  });

  it("no-op when nothing changes", () => {
    const doc = scene();
    expect(stroke(doc, { objectIds: ["obj-2"], stroke: "#000000", strokeWidth: 4 }).result.status).toBe("skipped");
    expect(stroke(doc, { objectIds: ["obj-1"], stroke: null }).result.status).toBe("skipped");
  });

  it.each([
    ["text", { objectIds: ["obj-3"], stroke: "#000000" }, "Only shapes have a stroke."],
    ["text among shapes", { objectIds: ["obj-1", "obj-3"], stroke: "#000000" }, "Only shapes have a stroke; one of those objects isn't a shape."],
    ["nothing to change", { objectIds: ["obj-2"] }, "Tell me which stroke setting to change."],
    ["width without a stroke", { objectIds: ["obj-1"], strokeWidth: 3 }, "Add a stroke color first."],
    ["bad color", { objectIds: ["obj-1"], stroke: "red" }, "The stroke color must be a hex color like #FF0000."],
    ["negative width", { objectIds: ["obj-2"], strokeWidth: -1 }, "The stroke width must be at least 0 px."],
    ["huge width", { objectIds: ["obj-2"], strokeWidth: 1001 }, "The stroke width can't be more than 1000 px."],
    ["bad style", { objectIds: ["obj-2"], strokeStyle: "wavy" }, "The stroke style must be one of: solid, dashed, dotted."],
    ["remove with width", { objectIds: ["obj-2"], stroke: null, strokeWidth: 3 }, "A removed stroke can't have a width or style."],
    ["no targets", { stroke: "#000000" }, "Select an object first."],
  ])("rejects %s", (_name, parameters, message) => {
    const doc = scene();
    const outcome = stroke(doc, parameters);
    expect(outcome.result).toMatchObject({ status: "rejected", message });
    expect(outcome.document).toBe(doc);
  });
});

describe("object.change_opacity", () => {
  const opacity = (doc: CanvasDocument, parameters: object) => run(doc, "object.change_opacity", parameters);

  it("sets opacity on any objects (shapes, text, locked) in one step", () => {
    const doc = lock(scene(), "obj-3");
    const outcome = opacity(doc, { objectIds: ["obj-1", "obj-3"], opacity: 0.35 });
    expect(outcome.result).toMatchObject({ status: "success", message: "Set the opacity of 2 objects to 35%." });
    expect([at(outcome.document, 0).opacity, at(outcome.document, 2).opacity]).toEqual([0.35, 0.35]);
    sameExcept(at(doc, 0), at(outcome.document, 0), ["opacity"]);
  });

  it("accepts 0 and 1; same value is a no-op", () => {
    expect(at(opacity(scene(), { objectIds: ["obj-1"], opacity: 0 }).document, 0).opacity).toBe(0);
    expect(opacity(scene(), { objectIds: ["obj-1"], opacity: 1 }).result).toMatchObject({ status: "skipped", message: "The opacity is already 100%." });
  });

  it.each([
    [{ objectIds: ["obj-1"], opacity: 1.2 }, "The opacity can't be more than 1."],
    [{ objectIds: ["obj-1"], opacity: -0.1 }, "The opacity must be at least 0."],
    [{ objectIds: ["obj-1"], opacity: "50%" }, "The opacity must be a number."],
    [{ objectIds: ["obj-1"] }, "Tell me which opacity to use."],
  ])("rejects %j", (parameters, message) => {
    expect(opacity(scene(), parameters).result).toMatchObject({ status: "rejected", message });
  });
});

describe("object.change_corner_radius", () => {
  const radius = (doc: CanvasDocument, parameters: object) => run(doc, "object.change_corner_radius", parameters);

  it("sets the radius, clamped per rectangle to half its smaller side", () => {
    const doc = scene();
    const outcome = radius(doc, { objectIds: ["obj-1", "obj-4"], cornerRadius: 60 });
    expect(outcome.result).toMatchObject({ status: "success", message: "Changed the corner radius of 2 rectangles." });
    expect(at(outcome.document, 0)).toMatchObject({ cornerRadius: 60 }); // 300x200 allows 100
    expect(at(outcome.document, 3)).toMatchObject({ cornerRadius: 20 }); // 100x40 allows 20
    sameExcept(at(doc, 0), at(outcome.document, 0), ["cornerRadius"]);
  });

  it("restyles locked rectangles; same radius is a no-op", () => {
    expect(radius(lock(scene(), "obj-1"), { objectIds: ["obj-1"], cornerRadius: 10 }).result.status).toBe("success");
    expect(radius(scene(), { objectIds: ["obj-1"], cornerRadius: 0 }).result.status).toBe("skipped");
  });

  it.each([
    [{ objectIds: ["obj-2"], cornerRadius: 5 }, "Only rectangles have a corner radius."],
    [{ objectIds: ["obj-1", "obj-3"], cornerRadius: 5 }, "Only rectangles have a corner radius; one of those objects isn't a rectangle."],
    [{ objectIds: ["obj-1"], cornerRadius: -1 }, "The corner radius must be at least 0 px."],
    [{ objectIds: ["obj-1"] }, "Tell me which corner radius to use."],
  ])("rejects %j", (parameters, message) => {
    expect(radius(scene(), parameters).result).toMatchObject({ status: "rejected", message });
  });
});

describe("object.flip", () => {
  const flip = (doc: CanvasDocument, parameters: object) => run(doc, "object.flip", parameters);

  it("toggles mirroring per axis; position, size and rotation unchanged; flags stored only while set", () => {
    const doc = scene();
    const once = flip(doc, { objectIds: ["obj-1"], axis: "horizontal" });
    expect(once.result).toMatchObject({ status: "success", message: "Flipped the object horizontally." });
    expect(at(once.document, 0)).toMatchObject({ flipX: true, x: 10, y: 20, width: 300, height: 200, rotation: 15 });
    expect(at(once.document, 0)).not.toHaveProperty("flipY");
    const twice = flip(once.document, { objectIds: ["obj-1"], axis: "horizontal" });
    expect(at(twice.document, 0)).toEqual(at(doc, 0));
  });

  it("flips several objects of any type, each about its own center", () => {
    const outcome = flip(scene(), { objectIds: ["obj-1", "obj-2", "obj-3"], axis: "vertical" });
    expect(outcome.result.message).toBe("Flipped 3 objects vertically.");
    expect([0, 1, 2].map((i) => at(outcome.document, i).flipY)).toEqual([true, true, true]);
  });

  it("is a geometric change: locked objects reject the whole command", () => {
    const doc = lock(scene(), "obj-2");
    expect(flip(doc, { objectIds: ["obj-2"], axis: "vertical" }).result).toMatchObject({ status: "rejected", message: "That object is locked." });
    const several = flip(doc, { objectIds: ["obj-1", "obj-2"], axis: "vertical" });
    expect(several.result).toMatchObject({ status: "rejected", message: "One of those objects is locked, so nothing changed." });
    expect(several.document).toBe(doc);
  });

  it.each([
    [{ objectIds: ["obj-1"] }, "Tell me whether to flip horizontally or vertically."],
    [{ objectIds: ["obj-1"], axis: "diagonal" }, "The flip direction must be one of: horizontal, vertical."],
    [{ axis: "vertical" }, "Select an object first."],
  ])("rejects %j", (parameters, message) => {
    expect(flip(scene(), parameters).result).toMatchObject({ status: "rejected", message });
  });
});

describe("locking rule summary", () => {
  it("styling is allowed on locked objects; geometry and delete are not", () => {
    const doc = lock(scene(), "obj-1");
    expect(run(doc, "object.change_fill", { objectIds: ["obj-1"], fill: "#123456" }).result.status).toBe("success");
    expect(run(doc, "object.change_stroke", { objectIds: ["obj-1"], stroke: "#123456" }).result.status).toBe("success");
    expect(run(doc, "object.change_opacity", { objectIds: ["obj-1"], opacity: 0.5 }).result.status).toBe("success");
    expect(run(doc, "object.change_corner_radius", { objectIds: ["obj-1"], cornerRadius: 8 }).result.status).toBe("success");
    for (const [operation, parameters] of [
      ["object.flip", { objectIds: ["obj-1"], axis: "horizontal" }],
      ["object.move", { objectIds: ["obj-1"], dx: 1, dy: 1 }],
      ["object.resize", { objectId: "obj-1", x: 0, y: 0, width: 50, height: 50 }],
      ["object.rotate", { objectId: "obj-1", rotation: 1 }],
      ["object.delete", { objectIds: ["obj-1"] }],
    ] as const) {
      expect(run(doc, operation, parameters).result.status).toBe("rejected");
    }
  });
});
