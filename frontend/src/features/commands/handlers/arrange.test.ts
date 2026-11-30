import { beforeEach, describe, expect, it } from "vitest";
import { createEmptyDocument } from "../../document/createDocument";
import { createInitialEditorState, useEditorStore } from "../../../store/editorStore";
import type { CanvasDocument } from "../../../types/document";
import { findLeaf } from "../../document/tree";
import { dispatchCommand, redo, undo } from "../dispatch";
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

/** obj-1..obj-4, bottom to top: rect (10,10 100x40), circle (200,100 50x80), text, rect (400,300 60x60, rotated 90) */
function scene(): CanvasDocument {
  const ctx = makeCtx();
  let doc = run(createEmptyDocument(), "shape.create", { shape: "rectangle", x: 10, y: 10, width: 100, height: 40 }, ctx).document;
  doc = run(doc, "shape.create", { shape: "circle", x: 200, y: 100, width: 50, height: 80 }, ctx).document;
  doc = run(doc, "text.create", { text: "Hi", x: 600, y: 700, width: 200 }, ctx).document;
  doc = run(doc, "shape.create", { shape: "rectangle", x: 400, y: 300, width: 100, height: 40, rotation: 90 }, ctx).document;
  return doc;
}
const ids = (doc: CanvasDocument) => doc.objects.map((o) => o.id);
const lock = (doc: CanvasDocument, id: string) => ({ ...doc, objects: doc.objects.map((o) => (o.id === id ? { ...o, locked: true } : o)) });
const get = (doc: CanvasDocument, id: string) => findLeaf(doc, id)!;

describe("object.set_locked / object.set_visible", () => {
  it("toggle the flag for several objects; nothing else changes; no-op when unchanged", () => {
    const doc = scene();
    const locked = run(doc, "object.set_locked", { objectIds: ["obj-1", "obj-3"], locked: true });
    expect(locked.result).toMatchObject({ status: "success", message: "Locked 2 objects." });
    expect([get(locked.document, "obj-1").locked, get(locked.document, "obj-3").locked]).toEqual([true, true]);
    expect(locked.document.objects[1]).toBe(doc.objects[1]);
    expect(run(locked.document, "object.set_locked", { objectIds: ["obj-1"], locked: true }).result.status).toBe("skipped");
    expect(run(locked.document, "object.set_locked", { objectIds: ["obj-1"], locked: false }).result.message).toBe("Unlocked the object.");

    const hidden = run(doc, "object.set_visible", { objectIds: ["obj-2"], visible: false });
    expect(hidden.result.message).toBe("Hid the object.");
    expect(get(hidden.document, "obj-2").visible).toBe(false);
    expect(run(lock(doc, "obj-2"), "object.set_visible", { objectIds: ["obj-2"], visible: false }).result.status).toBe("success"); // allowed on locked
  });

  it.each([
    ["object.set_locked", { objectIds: ["obj-1"], locked: "yes" }, "Locked must be true or false."],
    ["object.set_visible", { objectIds: ["obj-1"] }, "Visible must be true or false."],
    ["object.set_locked", { locked: true }, "Select an object first."],
  ])("%s rejects %j", (operation, parameters, message) => {
    expect(run(scene(), operation, parameters).result).toMatchObject({ status: "rejected", message });
  });
});

describe("layer order commands", () => {
  it.each([
    ["layer.bring_to_front", ["obj-2"], ["obj-1", "obj-3", "obj-4", "obj-2"]],
    ["layer.send_to_back", ["obj-3"], ["obj-3", "obj-1", "obj-2", "obj-4"]],
    ["layer.move_forward", ["obj-1", "obj-2"], ["obj-3", "obj-1", "obj-2", "obj-4"]],
    ["layer.move_backward", ["obj-4"], ["obj-1", "obj-2", "obj-4", "obj-3"]],
  ])("%s %j", (operation, objectIds, expected) => {
    const doc = scene();
    const outcome = run(doc, operation, { objectIds });
    expect(outcome.result.status).toBe("success");
    expect(ids(outcome.document)).toEqual(expected);
    // objects are reordered, not changed
    for (const object of outcome.document.objects) expect(object).toBe(get(doc, object.id));
  });

  it("no-op at the ends", () => {
    expect(run(scene(), "layer.bring_to_front", { objectIds: ["obj-4"] }).result).toMatchObject({ status: "skipped", message: "Already at the front." });
    expect(run(scene(), "layer.move_backward", { objectIds: ["obj-1"] }).result).toMatchObject({ status: "skipped", message: "Already at the back." });
  });

  it("move_to: exact final index; bounds and whole numbers enforced", () => {
    expect(ids(run(scene(), "layer.move_to", { objectId: "obj-1", index: 2 }).document)).toEqual(["obj-2", "obj-3", "obj-1", "obj-4"]);
    expect(run(scene(), "layer.move_to", { objectId: "obj-1", index: 0 }).result.status).toBe("skipped");
    expect(run(scene(), "layer.move_to", { objectId: "obj-1", index: 4 }).result).toMatchObject({ status: "rejected", message: "The layer position can't be more than 3." });
    expect(run(scene(), "layer.move_to", { objectId: "obj-1", index: 1.5 }).result).toMatchObject({ status: "rejected", message: "The layer position must be a whole number." });
  });

  it("locked targets can't be reordered", () => {
    const doc = lock(scene(), "obj-2");
    expect(run(doc, "layer.bring_to_front", { objectIds: ["obj-2"] }).result).toMatchObject({ status: "rejected", message: "That object is locked." });
    expect(run(doc, "layer.move_forward", { objectIds: ["obj-1", "obj-2"] }).result).toMatchObject({ status: "rejected", message: "One of those objects is locked, so nothing changed." });
    expect(run(doc, "layer.move_to", { objectId: "obj-2", index: 0 }).result.status).toBe("rejected");
    // other objects can still move past a locked one
    expect(ids(run(doc, "layer.bring_to_front", { objectIds: ["obj-1"] }).document)).toEqual(["obj-2", "obj-3", "obj-4", "obj-1"]);
  });
});

describe("layout.align", () => {
  it("several objects align to their combined visual bounds (translation only)", () => {
    const doc = scene();
    const outcome = run(doc, "layout.align", { objectIds: ["obj-1", "obj-2"], align: "right" });
    expect(outcome.result).toMatchObject({ status: "success", message: "Aligned right." });
    expect(get(outcome.document, "obj-1")).toMatchObject({ x: 150, y: 10, width: 100, height: 40 }); // right edge 250
    expect(get(outcome.document, "obj-2")).toBe(get(doc, "obj-2")); // already at the right edge
  });

  it("uses rotated bounds: a 100x40 box rotated 90° aligns by its 40-wide visual box", () => {
    const doc = scene();
    const outcome = run(doc, "layout.align", { objectIds: ["obj-4", "obj-1"], align: "left" });
    // obj-4 visual left = center 450 - 20 = 430; reference left = 10 -> moves by -420
    expect(get(outcome.document, "obj-4")).toMatchObject({ x: -20, rotation: 90, width: 100, height: 40 });
  });

  it("a single object aligns to the page", () => {
    const outcome = run(scene(), "layout.align", { objectIds: ["obj-1"], align: "center" });
    expect(outcome.result.message).toBe("Aligned center to the page.");
    expect(get(outcome.document, "obj-1")).toMatchObject({ x: 490 }); // (1080 - 100) / 2
    expect(get(run(scene(), "layout.align", { objectIds: ["obj-2"], align: "bottom" }).document, "obj-2")).toMatchObject({ y: 1000 });
  });

  it("no-op when aligned; locked rejected; bad alignment rejected", () => {
    const aligned = run(scene(), "layout.align", { objectIds: ["obj-1", "obj-2"], align: "top" }).document;
    expect(run(aligned, "layout.align", { objectIds: ["obj-1", "obj-2"], align: "top" }).result).toMatchObject({ status: "skipped", message: "Already aligned." });
    expect(run(lock(scene(), "obj-1"), "layout.align", { objectIds: ["obj-1", "obj-2"], align: "top" }).result.status).toBe("rejected");
    expect(run(scene(), "layout.align", { objectIds: ["obj-1"], align: "diagonal" }).result).toMatchObject({
      status: "rejected",
      message: "The alignment must be one of: left, center, right, top, middle, bottom.",
    });
  });
});

describe("layout.distribute", () => {
  it("equal horizontal gaps, outermost fixed", () => {
    const doc = scene();
    const outcome = run(doc, "layout.distribute", { objectIds: ["obj-1", "obj-2", "obj-4"], axis: "horizontal" });
    expect(outcome.result).toMatchObject({ status: "success", message: "Distributed horizontally." });
    // visual: obj-1 10..110, obj-2 200..250, obj-4 430..470 -> span 460, sizes 190, gap (460 - 190) / 2 = 135
    expect(get(outcome.document, "obj-1")).toBe(get(doc, "obj-1"));
    expect(get(outcome.document, "obj-4")).toBe(get(doc, "obj-4"));
    expect(get(outcome.document, "obj-2")).toMatchObject({ x: 245, y: 100 }); // 110 + 135
  });

  it("the result doesn't depend on where the middle object started; distributing again is a no-op", () => {
    const doc = run(scene(), "object.move", { objectIds: ["obj-2"], dx: 100, dy: 0 }).document; // obj-2 at 300..350
    const outcome = run(doc, "layout.distribute", { objectIds: ["obj-1", "obj-2", "obj-4"], axis: "horizontal" });
    expect(get(outcome.document, "obj-2").x).toBe(245);
    expect(run(outcome.document, "layout.distribute", { objectIds: ["obj-1", "obj-2", "obj-4"], axis: "horizontal" }).result).toMatchObject({
      status: "skipped",
      message: "Already evenly distributed.",
    });
  });

  it("needs three objects; locked rejected", () => {
    expect(run(scene(), "layout.distribute", { objectIds: ["obj-1", "obj-2"], axis: "vertical" }).result).toMatchObject({ status: "rejected", message: "Select at least three objects to distribute." });
    expect(run(lock(scene(), "obj-2"), "layout.distribute", { objectIds: ["obj-1", "obj-2", "obj-4"], axis: "vertical" }).result.status).toBe("rejected");
  });
});

describe("via the dispatcher", () => {
  beforeEach(() => useEditorStore.setState(createInitialEditorState(), true));
  const create = () => dispatchCommand({ command: { operation: "shape.create", parameters: { shape: "rectangle" } }, origin: "ui" }).targetIds[0];

  it("hiding removes objects from the selection; undo restores visibility and selection", () => {
    const a = create();
    const b = create();
    useEditorStore.setState({ selectedObjectIds: [a, b] });
    dispatchCommand({ command: { operation: "object.set_visible", parameters: { objectIds: [a], visible: false } }, origin: "ui" });
    expect(useEditorStore.getState().selectedObjectIds).toEqual([b]);
    undo();
    expect(useEditorStore.getState().selectedObjectIds).toEqual([a, b]);
    redo();
    expect(useEditorStore.getState().selectedObjectIds).toEqual([b]);
  });

  it("reorder: one entry, selection kept, undo restores the exact order", () => {
    const a = create();
    const b = create();
    const c = create();
    useEditorStore.setState({ selectedObjectIds: [a] });
    const before = useEditorStore.getState();
    dispatchCommand({ command: { operation: "layer.bring_to_front", parameters: { objectIds: [a] } }, origin: "ui" });
    expect(useEditorStore.getState().document.objects.map((o) => o.id)).toEqual([b, c, a]);
    expect(useEditorStore.getState().selectedObjectIds).toEqual([a]);
    expect(useEditorStore.getState().history.past).toHaveLength(before.history.past.length + 1);
    undo();
    expect(useEditorStore.getState().document).toBe(before.document);
  });

  it("the canvas may not arrange or lock; voice may arrange (V-5) but never lock", () => {
    const a = create();
    expect(dispatchCommand({ command: { operation: "layer.send_to_back", parameters: { objectIds: [a] } }, origin: "canvas" }).status).toBe("rejected");
    for (const origin of ["canvas", "voice"] as const) {
      expect(dispatchCommand({ command: { operation: "object.set_locked", parameters: { objectIds: [a], locked: true } }, origin }).status).toBe("rejected");
    }
    create();
    expect(dispatchCommand({ command: { operation: "layer.send_to_back", parameters: { objectIds: [a] } }, origin: "voice" }).status).not.toBe("rejected");
  });
});
