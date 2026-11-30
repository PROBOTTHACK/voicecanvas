import { beforeEach, describe, expect, it } from "vitest";
import { createEmptyDocument } from "../../document/createDocument";
import { createInitialEditorState, useEditorStore } from "../../../store/editorStore";
import type { CanvasDocument, CanvasObject, GroupObject } from "../../../types/document";
import { allObjects, findLeaf, findObject, flattenLeaves, groupBounds, replaceObject } from "../../document/tree";
import { normalizeSelection } from "../../selection/selection";
import { dispatchCommand, redo, undo } from "../dispatch";
import { executeCommand } from "../engine";
import { publicRegistry } from "../registry";
import type { EngineContext } from "../types";

function makeCtx(start = 0): EngineContext {
  let next = start;
  return { createId: () => `obj-${++next}`, now: () => "2026-01-01T00:00:00.000Z" };
}
const meta = { operationId: "op-1", origin: "ui" as const };
const run = (document: CanvasDocument, operation: string, parameters: unknown, ctx = makeCtx(100)) =>
  executeCommand(document, operation, parameters, publicRegistry, meta, ctx);

/** obj-1..obj-5 bottom to top: rect, circle, text, line, rect. */
function scene(): CanvasDocument {
  const ctx = makeCtx();
  let doc = run(createEmptyDocument(), "shape.create", { shape: "rectangle", x: 10, y: 10, width: 100, height: 40 }, ctx).document;
  doc = run(doc, "shape.create", { shape: "circle", x: 200, y: 100, width: 50, height: 80 }, ctx).document;
  doc = run(doc, "text.create", { text: "Hi", x: 600, y: 700, width: 200 }, ctx).document;
  doc = run(doc, "shape.create", { shape: "line", x1: 300, y1: 500, x2: 400, y2: 500 }, ctx).document;
  doc = run(doc, "shape.create", { shape: "rectangle", x: 800, y: 800, width: 60, height: 60 }, ctx).document;
  return doc;
}
const rootIds = (doc: CanvasDocument) => doc.objects.map((o) => o.id);
const tree = (objects: readonly CanvasObject[]): unknown[] => objects.map((o) => (o.type === "group" ? { [o.id]: tree(o.children) } : o.id));
const group = (doc: CanvasDocument, ids: string[], ctx = makeCtx(100)) => run(doc, "group.create", { objectIds: ids }, ctx);
const setFlag = (doc: CanvasDocument, id: string, flag: "locked" | "visible", value: boolean) =>
  replaceObject(doc, id, { ...findObject(doc, id)!, [flag]: value } as CanvasObject);

describe("group.create", () => {
  it("groups at the topmost target's position, keeping relative order", () => {
    const doc = scene();
    const outcome = group(doc, ["obj-4", "obj-1", "obj-3"]);
    expect(outcome.result).toMatchObject({ status: "success", message: "Grouped 3 objects.", targetIds: ["obj-1", "obj-3", "obj-4"] });
    expect(tree(outcome.document.objects)).toEqual(["obj-2", { "obj-101": ["obj-1", "obj-3", "obj-4"] }, "obj-5"]);
    // Leaves are untouched (same references): the design looks the same.
    flattenLeaves(outcome.document).forEach((leaf) => expect(leaf).toBe(findLeaf(doc, leaf.id)));
    expect(findObject(outcome.document, "obj-101")).toMatchObject({ type: "group", visible: true, locked: false });
    expect(outcome.createdObjectId).toBe("obj-101");
    expect(outcome.selection).toEqual(["obj-101"]);
  });

  it("nests groups, and requires a shared parent", () => {
    const doc = group(scene(), ["obj-1", "obj-2"]).document; // obj-101
    const nested = group(doc, ["obj-101", "obj-3"], makeCtx(200));
    expect(tree(nested.document.objects)).toEqual([{ "obj-201": [{ "obj-101": ["obj-1", "obj-2"] }, "obj-3"] }, "obj-4", "obj-5"]);
    expect(group(doc, ["obj-1", "obj-3"]).result).toMatchObject({ status: "rejected", message: "Only objects in the same group can be grouped together." });
    // Inside a group: grouping two of its children makes a subgroup there.
    const inner = group(doc, ["obj-1", "obj-2"], makeCtx(300));
    expect(tree(inner.document.objects)).toEqual([{ "obj-101": [{ "obj-301": ["obj-1", "obj-2"] }] }, "obj-3", "obj-4", "obj-5"]);
  });

  it("rejects fewer than two, unknown, and locked objects (own or inherited)", () => {
    const doc = scene();
    expect(group(doc, ["obj-1"]).result.message).toBe("Select at least two objects to group.");
    expect(group(doc, ["obj-1", "nope"]).result.status).toBe("rejected");
    expect(group(setFlag(doc, "obj-2", "locked", true), ["obj-1", "obj-2"]).result.message).toBe("Locked objects can't be grouped.");
    const grouped = setFlag(group(doc, ["obj-1", "obj-2", "obj-3"]).document, "obj-101", "locked", true);
    expect(group(grouped, ["obj-1", "obj-2"]).result.message).toBe("Locked objects can't be grouped.");
  });
});

describe("group.ungroup", () => {
  it("children take the group's place in order and become the selection", () => {
    const doc = group(scene(), ["obj-2", "obj-3"]).document;
    const outcome = run(doc, "group.ungroup", { objectIds: ["obj-101"] });
    expect(outcome.result).toMatchObject({ status: "success", message: "Ungrouped the group." });
    expect(rootIds(outcome.document)).toEqual(["obj-1", "obj-2", "obj-3", "obj-4", "obj-5"]);
    expect(outcome.selection).toEqual(["obj-2", "obj-3"]);
  });

  it("ungroups nested targets and several groups at once", () => {
    let doc = group(scene(), ["obj-1", "obj-2"]).document; // 101
    doc = group(doc, ["obj-101", "obj-3"], makeCtx(200)).document; // 201 [101 [1, 2], 3]
    doc = group(doc, ["obj-4", "obj-5"], makeCtx(300)).document; // 301
    const outcome = run(doc, "group.ungroup", { objectIds: ["obj-201", "obj-101", "obj-301"] });
    expect(outcome.result.message).toBe("Ungrouped 3 groups.");
    expect(rootIds(outcome.document)).toEqual(["obj-1", "obj-2", "obj-3", "obj-4", "obj-5"]);
    expect(new Set(outcome.selection)).toEqual(new Set(["obj-1", "obj-2", "obj-3", "obj-4", "obj-5"]));
  });

  it("keeps a hidden group's children hidden; rejects leaves and locked groups", () => {
    const doc = setFlag(group(scene(), ["obj-1", "obj-2"]).document, "obj-101", "visible", false);
    const outcome = run(doc, "group.ungroup", { objectIds: ["obj-101"] });
    expect([findLeaf(outcome.document, "obj-1")!.visible, findLeaf(outcome.document, "obj-2")!.visible]).toEqual([false, false]);
    expect(run(doc, "group.ungroup", { objectIds: ["obj-3"] }).result.message).toBe("Only groups can be ungrouped.");
    const locked = setFlag(doc, "obj-101", "locked", true);
    expect(run(locked, "group.ungroup", { objectIds: ["obj-101"] }).result.message).toBe("That group is locked.");
  });
});

describe("existing commands on groups", () => {
  const grouped = () => group(scene(), ["obj-1", "obj-2", "obj-3"]).document; // obj-101

  it("move translates every leaf of the group", () => {
    const doc = grouped();
    const outcome = run(doc, "object.move", { objectIds: ["obj-101"], dx: 5, dy: -5 });
    expect(outcome.result.message).toBe("Moved the object.");
    for (const id of ["obj-1", "obj-2", "obj-3"]) {
      expect(findLeaf(outcome.document, id)).toMatchObject({ x: findLeaf(doc, id)!.x + 5, y: findLeaf(doc, id)!.y - 5 });
    }
    expect(findLeaf(outcome.document, "obj-4")).toBe(findLeaf(doc, "obj-4"));
  });

  it("align and distribute treat a group as one box", () => {
    const doc = grouped();
    const left = run(doc, "layout.align", { objectIds: ["obj-101", "obj-5"], align: "left" });
    expect(groupBounds(findObject(left.document, "obj-101") as GroupObject).left).toBe(10);
    expect(findLeaf(left.document, "obj-5")!.x).toBe(10);
    // The group's leaves keep their relative positions.
    expect(findLeaf(left.document, "obj-2")!.x - findLeaf(left.document, "obj-1")!.x).toBe(190);
    const toPage = run(doc, "layout.align", { objectIds: ["obj-101"], align: "right" });
    expect(groupBounds(findObject(toPage.document, "obj-101") as GroupObject).right).toBe(1080);
  });

  it("layer order works among siblings only", () => {
    const doc = grouped(); // [101 [1, 2, 3], 4, 5]
    const front = run(doc, "layer.bring_to_front", { objectIds: ["obj-1"] });
    expect(tree(front.document.objects)).toEqual([{ "obj-101": ["obj-2", "obj-3", "obj-1"] }, "obj-4", "obj-5"]);
    const groupFront = run(doc, "layer.bring_to_front", { objectIds: ["obj-101"] });
    expect(tree(groupFront.document.objects)).toEqual(["obj-4", "obj-5", { "obj-101": ["obj-1", "obj-2", "obj-3"] }]);
    const mixed = run(doc, "layer.send_to_back", { objectIds: ["obj-3", "obj-5"] });
    expect(tree(mixed.document.objects)).toEqual(["obj-5", { "obj-101": ["obj-3", "obj-1", "obj-2"] }, "obj-4"]);
    const moveTo = run(doc, "layer.move_to", { objectId: "obj-1", index: 2 });
    expect(tree(moveTo.document.objects)).toEqual([{ "obj-101": ["obj-2", "obj-3", "obj-1"] }, "obj-4", "obj-5"]);
    expect(run(doc, "layer.move_to", { objectId: "obj-1", index: 3 }).result.status).toBe("rejected"); // only 3 siblings
    expect(run(doc, "layer.bring_to_front", { objectIds: ["obj-3"] }).result.status).toBe("skipped");
  });

  it("delete removes the group and everything in it; lock and visibility set the group itself", () => {
    const doc = grouped();
    expect(rootIds(run(doc, "object.delete", { objectIds: ["obj-101"] }).document)).toEqual(["obj-4", "obj-5"]);
    const locked = run(doc, "object.set_locked", { objectIds: ["obj-101"], locked: true }).document;
    expect(findObject(locked, "obj-101")!.locked).toBe(true);
    expect(findLeaf(locked, "obj-1")!.locked).toBe(false);
    const hidden = run(doc, "object.set_visible", { objectIds: ["obj-101"], visible: false }).document;
    expect(findObject(hidden, "obj-101")!.visible).toBe(false);
    expect(findLeaf(hidden, "obj-1")!.visible).toBe(true);
  });

  it("styling expands to the descendants that support it", () => {
    let doc = grouped();
    doc = group(doc, ["obj-101", "obj-4"], makeCtx(200)).document; // 201 [101 [1, 2, 3], 4 (line)]
    const fill = run(doc, "object.change_fill", { objectIds: ["obj-201"], fill: "#00FF00" });
    expect(fill.result.message).toBe("Changed the fill to #00FF00.");
    expect(["obj-1", "obj-2", "obj-3"].map((id) => findLeaf(fill.document, id)!.fill)).toEqual(["#00FF00", "#00FF00", "#00FF00"]);
    expect(findLeaf(fill.document, "obj-4")).toBe(findLeaf(doc, "obj-4")); // a line has no fill: skipped
    const opacity = run(doc, "object.change_opacity", { objectIds: ["obj-201"], opacity: 0.5 });
    expect(flattenLeaves(opacity.document).filter((l) => l.opacity === 0.5)).toHaveLength(4);
    const bold = run(doc, "text.change_format", { objectIds: ["obj-201"], fontStyle: "italic" });
    expect(bold.result.status).toBe("success");
    const lineOnly = group(scene(), ["obj-4", "obj-5"]).document;
    const roundCorners = run(lineOnly, "object.change_corner_radius", { objectIds: ["obj-101"], cornerRadius: 8 });
    expect(findLeaf(roundCorners.document, "obj-5")).toMatchObject({ cornerRadius: 8 });
    expect(run(group(scene(), ["obj-1", "obj-2"]).document, "text.change_format", { objectIds: ["obj-101"], fontWeight: "700" }).result.status).toBe("rejected");
  });

  it("resize, rotate and flip go through the selection transforms", () => {
    const doc = grouped();
    for (const [operation, parameters] of [
      ["object.resize", { objectId: "obj-101", x: 0, y: 0, width: 10, height: 10 }],
      ["object.rotate", { objectId: "obj-101", rotation: 10 }],
      ["object.flip", { objectIds: ["obj-101"], axis: "horizontal" }],
    ] as const) {
      expect(run(doc, operation, parameters).result.message).toMatch(/^A group is resized and rotated as a whole selection/);
    }
    const scaled = run(doc, "selection.scale", { objectIds: ["obj-101"], sx: 2, originX: 10, originY: 10 });
    expect(scaled.result.message).toBe("Resized the object.");
    expect(findLeaf(scaled.document, "obj-1")).toMatchObject({ x: 10, y: 10, width: 200, height: 80 });
    const flipped = run(doc, "selection.flip", { objectIds: ["obj-101"], axis: "horizontal" });
    expect(groupBounds(findObject(flipped.document, "obj-101") as GroupObject)).toEqual(groupBounds(findObject(doc, "obj-101") as GroupObject));
  });

  it("a lock on the group, or on anything in it, blocks geometric edits; styling is still allowed", () => {
    const doc = setFlag(grouped(), "obj-101", "locked", true);
    expect(run(doc, "object.move", { objectIds: ["obj-1"], dx: 1, dy: 0 }).result.message).toBe("That object is locked.");
    expect(run(doc, "object.move", { objectIds: ["obj-101"], dx: 1, dy: 0 }).result.message).toBe("That object is locked.");
    expect(run(doc, "object.delete", { objectIds: ["obj-2"] }).result.status).toBe("rejected");
    expect(run(doc, "text.update", { objectId: "obj-3", text: "Yo" }).result.status).toBe("rejected");
    expect(run(doc, "object.change_fill", { objectIds: ["obj-1"], fill: "#123456" }).result.status).toBe("success");
    const leafLocked = setFlag(grouped(), "obj-2", "locked", true);
    expect(run(leafLocked, "object.move", { objectIds: ["obj-101"], dx: 1, dy: 0 }).result.status).toBe("rejected");
    expect(run(leafLocked, "selection.rotate", { objectIds: ["obj-101"], angle: 15 }).result.status).toBe("rejected");
  });
});

describe("selection normalization with groups", () => {
  it("a group wins over its descendants; hidden groups hide their contents", () => {
    let doc = group(scene(), ["obj-1", "obj-2"]).document;
    expect(normalizeSelection(doc, ["obj-1", "obj-101", "obj-3"])).toEqual(["obj-101", "obj-3"]);
    expect(normalizeSelection(doc, ["obj-2"])).toEqual(["obj-2"]);
    doc = setFlag(doc, "obj-101", "visible", false);
    expect(normalizeSelection(doc, ["obj-1", "obj-3"])).toEqual(["obj-3"]);
  });
});

describe("group commands through the dispatcher", () => {
  beforeEach(() => useEditorStore.setState(createInitialEditorState(), true));
  const send = (operation: "group.create" | "group.ungroup", objectIds: string[], origin: "ui" | "canvas" | "voice" = "ui") =>
    dispatchCommand({ command: { operation, parameters: { objectIds } }, origin });
  const create = () =>
    dispatchCommand({ command: { operation: "shape.create", parameters: { shape: "rectangle", x: 10, y: 10, width: 20, height: 20 } }, origin: "ui" }).targetIds[0];

  it("selects the new group, then its children; undo/redo restore the tree and selection exactly", () => {
    const [a, b, c] = [create(), create(), create()];
    useEditorStore.setState({ selectedObjectIds: [a, c] });
    const start = useEditorStore.getState();
    expect(send("group.create", [a, c]).status).toBe("success");
    const afterGroup = useEditorStore.getState();
    const groupId = afterGroup.selectedObjectIds[0];
    expect(findObject(afterGroup.document, groupId)?.type).toBe("group");
    expect(tree(afterGroup.document.objects)).toEqual([b, { [groupId]: [a, c] }]);
    expect(send("group.ungroup", [groupId]).status).toBe("success");
    expect(useEditorStore.getState().selectedObjectIds).toEqual([a, c]);
    const afterUngroup = useEditorStore.getState().document;

    undo();
    expect(useEditorStore.getState().document).toBe(afterGroup.document);
    expect(useEditorStore.getState().selectedObjectIds).toEqual([groupId]);
    undo();
    expect(useEditorStore.getState().document).toBe(start.document);
    expect(useEditorStore.getState().selectedObjectIds).toEqual([a, c]);
    redo();
    redo();
    expect(useEditorStore.getState().document).toBe(afterUngroup);
    expect(allObjects(afterUngroup).map((o) => o.id)).toEqual([a, b, c].sort((x, y) => rootIds(afterUngroup).indexOf(x) - rootIds(afterUngroup).indexOf(y)));
  });

  it("the canvas may not group; voice may (V-5)", () => {
    const [a, b] = [create(), create()];
    expect(send("group.create", [a, b], "canvas").status).toBe("rejected");
    expect(send("group.create", [a, b], "voice").status).toBe("success");
  });
});
