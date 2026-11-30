import { beforeEach, describe, expect, it } from "vitest";
import { createInitialEditorState, useEditorStore } from "../../store/editorStore";
import type { TextObject } from "../../types/document";
import { flattenLeaves } from "../document/tree";
import { textLayoutKey } from "../document/textLayout";
import { HISTORY_LIMIT } from "./history";
import { deleteSelection } from "./deleteSelection";
import { dispatchCommand, dispatchInternal, redo, undo } from "./dispatch";
import { headOperationId } from "./history";
import type { CommandRequest, InternalCommand, PublicCommand } from "./types";

const state = () => useEditorStore.getState();

const createRect = (extra: Partial<CommandRequest<PublicCommand>> = {}) =>
  dispatchCommand({ command: { operation: "shape.create", parameters: { shape: "rectangle" } }, origin: "ui", ...extra });

const createText = (text = "Hello") =>
  dispatchCommand({ command: { operation: "text.create", parameters: { text } }, origin: "ui" });

/** Builds a sync request against the *current* store state (as the adapter would). */
function syncRequest(height: number, overrides: Partial<InternalCommand["parameters"]> = {}, width?: number): CommandRequest<InternalCommand> {
  const s = state();
  const text = s.document.objects.find((o): o is TextObject => o.type === "text")!;
  return {
    origin: "canvas",
    command: {
      operation: "text.sync_layout",
      parameters: {
        basedOnRevision: s.documentRevision,
        sourceOperationId: headOperationId(s.history),
        measurements: [{ objectId: text.id, width: width ?? text.width, height, layoutKey: textLayoutKey(text) }],
        ...overrides,
      },
    },
  };
}

const textHeight = () => (state().document.objects.find((o) => o.type === "text") as TextObject | undefined)?.height;

beforeEach(() => {
  useEditorStore.setState(createInitialEditorState(), true);
});

describe("dispatchCommand: operation ids and results", () => {
  it("generates a unique operationId when none is supplied", () => {
    const a = createRect();
    const b = createRect();
    expect(a.status).toBe("success");
    expect(a.operationId).toMatch(/^[0-9a-f-]{36}$/);
    expect(a.operationId).not.toBe(b.operationId);
  });

  it("preserves a supplied operationId and origin, and rejects re-execution", () => {
    const first = createRect({ operationId: "op-fixed" });
    expect(first).toMatchObject({ status: "success", operationId: "op-fixed", origin: "ui", operation: "shape.create" });

    const repeat = createRect({ operationId: "op-fixed" });
    expect(repeat).toMatchObject({ status: "rejected", message: "This action was already applied." });
    expect(state().document.objects).toHaveLength(1);
    expect(state().history.past).toHaveLength(1);
  });

  it("rejects blank operation ids", () => {
    expect(createRect({ operationId: "  " })).toMatchObject({ status: "rejected", message: "The operation ID is invalid." });
  });

  it("repeated identical creates make separate objects with unique IDs at the same position", () => {
    const results = [createRect(), createRect(), createRect()];
    const objects = flattenLeaves(state().document);
    expect(objects).toHaveLength(3);
    const ids = objects.map((o) => o.id);
    expect(new Set(ids).size).toBe(3);
    expect(results.map((r) => r.targetIds[0])).toEqual(ids); // result IDs = document IDs, in layer order
    expect(new Set(objects.map((o) => `${o.x},${o.y}`)).size).toBe(1); // all centered at the same spot
  });

  it("returns targetIds and sets lastCreatedObjectId on create", () => {
    const result = createRect();
    expect(result.targetIds).toHaveLength(1);
    expect(state().lastCreatedObjectId).toBe(result.targetIds[0]);
  });
});

describe("dispatchCommand: boundaries", () => {
  it("rejects internal operations through the public entry point", () => {
    const result = dispatchCommand({
      origin: "ui",
      command: { operation: "text.sync_layout", parameters: {} } as unknown as PublicCommand,
    });
    expect(result).toMatchObject({ status: "rejected", message: "That action isn't supported." });
  });

  it("rejects unknown operations from untrusted input", () => {
    const result = dispatchCommand({ origin: "ui", command: { operation: "eval" } as unknown as PublicCommand });
    expect(result).toMatchObject({ status: "rejected", operation: "eval" });
  });

  it("rejects public operations not permitted for the origin (voice: only the AI allowlist)", () => {
    const a = createRect().targetIds[0];
    const result = dispatchCommand({ origin: "voice", command: { operation: "object.set_locked", parameters: { objectIds: [a], locked: true } } });
    expect(result).toMatchObject({ status: "rejected", origin: "voice", message: "That action isn't available from voice commands yet." });
    expect(state().document.objects[0].locked).toBe(false);
    expect(state().history.past).toHaveLength(1);
  });

  it("voice may create shapes (V-3 allowlist), recorded with origin voice", () => {
    const result = createRect({ origin: "voice" });
    expect(result).toMatchObject({ status: "success", origin: "voice" });
    expect(state().history.past.at(-1)).toMatchObject({ origin: "voice" });
  });
});

describe("dispatchCommand: history", () => {
  it("failed/rejected commands leave document, revision and history unchanged", () => {
    createRect();
    const before = state();
    const result = dispatchCommand({
      origin: "ui",
      command: { operation: "shape.create", parameters: { shape: "rectangle", width: 0 } },
    });
    expect(result.status).toBe("rejected");
    expect(state().document).toBe(before.document);
    expect(state().documentRevision).toBe(before.documentRevision);
    expect(state().history).toBe(before.history);
  });

  it("skipped commands (no-op background) create no entry", () => {
    const result = dispatchCommand({ origin: "ui", command: { operation: "document.set_background", parameters: { color: "#fff" } } });
    expect(result.status).toBe("skipped");
    expect(state().history.past).toHaveLength(0);
    expect(state().documentRevision).toBe(0);
  });

  it("each successful public command creates exactly one entry, in order", () => {
    const a = createRect();
    const b = dispatchCommand({ origin: "ui", command: { operation: "document.set_background", parameters: { color: "#000" } } });
    const c = createText();
    expect(state().history.past.map((e) => e.operationId)).toEqual([a.operationId, b.operationId, c.operationId]);
    expect(state().history.past.map((e) => e.origin)).toEqual(["ui", "ui", "ui"]);
    expect(state().documentRevision).toBe(3);
  });

  it("undo and redo walk the history and bump the revision", () => {
    const initial = state().document;
    createRect();
    const afterRect = state().document;
    dispatchCommand({ origin: "ui", command: { operation: "document.set_background", parameters: { color: "#000" } } });

    expect(undo()).toMatchObject({ status: "success", message: "Undid: Changed the background to #000000." });
    expect(state().document).toBe(afterRect);
    expect(undo().status).toBe("success");
    expect(state().document).toBe(initial);
    expect(undo()).toEqual({ status: "skipped", message: "Nothing to undo." });
    expect(state().lastCreatedObjectId).toBeNull(); // pruned: object no longer exists

    expect(redo().status).toBe("success");
    expect(state().document).toBe(afterRect);
    expect(redo().status).toBe("success");
    expect(state().document.background).toBe("#000000");
    expect(redo()).toEqual({ status: "skipped", message: "Nothing to redo." });
    expect(state().documentRevision).toBe(6);
  });

  it("a new command after undo clears the redo stack", () => {
    createRect();
    createRect();
    undo();
    expect(state().history.future).toHaveLength(1);
    createText();
    expect(state().history.future).toHaveLength(0);
    expect(redo().status).toBe("skipped");
    expect(state().document.objects.map((o) => o.type)).toEqual(["rectangle", "text"]);
  });

  it("keeps at most HISTORY_LIMIT entries", () => {
    for (let i = 0; i < HISTORY_LIMIT + 3; i++) createRect();
    expect(state().history.past).toHaveLength(HISTORY_LIMIT);
  });
});

describe("selection in history", () => {
  it("document commands record selectionBefore/After without changing selection", () => {
    const a = createRect().targetIds[0];
    useEditorStore.setState({ selectedObjectIds: [a] }); // as the selection module would
    createRect();
    const entry = state().history.past.at(-1)!;
    expect(entry.selectionBefore).toEqual([a]);
    expect(entry.selectionAfter).toEqual([a]);
    expect(state().selectedObjectIds).toEqual([a]);
  });

  it("undo/redo restore the recorded selection, limited to objects that exist", () => {
    const a = createRect().targetIds[0];
    useEditorStore.setState({ selectedObjectIds: [] });
    const b = createRect().targetIds[0]; // entry: before [] after []
    useEditorStore.setState({ selectedObjectIds: [a, b] }); // selection-only change
    dispatchCommand({ origin: "ui", command: { operation: "document.set_background", parameters: { color: "#000" } } });
    // entry for background: before [a,b], after [a,b]

    useEditorStore.setState({ selectedObjectIds: [] });
    undo(); // background undone -> restores [a,b]
    expect(state().selectedObjectIds).toEqual([a, b]);
    undo(); // rect b removed -> restores [] (b's selectionBefore)
    expect(state().selectedObjectIds).toEqual([]);
    redo(); // b back -> selectionAfter []
    expect(state().selectedObjectIds).toEqual([]);
    redo(); // background -> [a,b]
    expect(state().selectedObjectIds).toEqual([a, b]);
  });

  it("never restores selection of objects missing from the restored document", () => {
    const a = createRect().targetIds[0];
    useEditorStore.setState({ selectedObjectIds: [a] });
    const b = createRect().targetIds[0];
    // Pretend b was selected when a later command ran (selection-only change):
    useEditorStore.setState({ selectedObjectIds: [a, b] });
    dispatchCommand({ origin: "ui", command: { operation: "document.set_background", parameters: { color: "#000" } } });
    undo(); // -> [a, b]
    undo(); // undo b's creation; its selectionBefore was [a]
    expect(state().selectedObjectIds).toEqual([a]);
    undo(); // undo a's creation; a no longer exists
    expect(state().selectedObjectIds).toEqual([]);
    expect(state().document.objects).toHaveLength(0);
  });

  it("selection-only changes add no history and keep the revision", () => {
    const a = createRect().targetIds[0];
    const { documentRevision, history } = state();
    useEditorStore.setState({ selectedObjectIds: [a] });
    expect(state().documentRevision).toBe(documentRevision);
    expect(state().history).toBe(history);
  });
});

describe("object.move via dispatcher", () => {
  const move = (objectIds: string[], dx: number, dy: number, origin: "canvas" | "ui" | "voice" = "canvas") =>
    dispatchCommand({ command: { operation: "object.move", parameters: { objectIds, dx, dy } }, origin });

  it("canvas gestures may move; one history entry; selection recorded", () => {
    const a = createRect().targetIds[0];
    const b = createText().targetIds[0];
    useEditorStore.setState({ selectedObjectIds: [a, b] });
    const before = state();

    const result = move([a, b], 40, -10);
    expect(result).toMatchObject({ status: "success", origin: "canvas", operation: "object.move", targetIds: [a, b] });
    expect(state().history.past).toHaveLength(before.history.past.length + 1);
    expect(state().documentRevision).toBe(before.documentRevision + 1);
    const entry = state().history.past.at(-1)!;
    expect(entry).toMatchObject({ operation: "object.move", origin: "canvas", selectionBefore: [a, b], selectionAfter: [a, b] });
    expect(state().selectedObjectIds).toEqual([a, b]);
  });

  it("undo/redo restore positions and selection exactly", () => {
    const a = createRect().targetIds[0];
    useEditorStore.setState({ selectedObjectIds: [a] });
    const original = state().document;
    move([a], 25, 35);
    const moved = state().document;

    useEditorStore.setState({ selectedObjectIds: [] });
    undo();
    expect(state().document).toBe(original);
    expect(state().selectedObjectIds).toEqual([a]);
    redo();
    expect(state().document).toBe(moved);
    expect(state().selectedObjectIds).toEqual([a]);
  });

  it("a zero move is skipped: no entry, no revision change", () => {
    const a = createRect().targetIds[0];
    const before = state();
    expect(move([a], 0, 0).status).toBe("skipped");
    expect(state().history).toBe(before.history);
    expect(state().documentRevision).toBe(before.documentRevision);
  });

  it("voice may move objects (V-5)", () => {
    const a = createRect().targetIds[0];
    expect(move([a], 5, 5, "voice")).toMatchObject({ status: "success", origin: "voice" });
  });
});

describe("object.resize / object.rotate via dispatcher", () => {
  const resize = (parameters: Record<string, unknown>, origin: "canvas" | "ui" | "voice" = "canvas") =>
    dispatchCommand({ command: { operation: "object.resize", parameters } as unknown as PublicCommand, origin });
  const rotate = (objectId: string, rotation: number, origin: "canvas" | "ui" | "voice" = "canvas") =>
    dispatchCommand({ command: { operation: "object.rotate", parameters: { objectId, rotation } }, origin });

  it("canvas gestures may resize and rotate; one entry each; selection recorded", () => {
    const a = createRect().targetIds[0];
    useEditorStore.setState({ selectedObjectIds: [a] });
    const before = state();

    expect(resize({ objectId: a, x: 10, y: 20, width: 300, height: 150 })).toMatchObject({
      status: "success",
      origin: "canvas",
      operation: "object.resize",
      targetIds: [a],
    });
    expect(rotate(a, 45)).toMatchObject({ status: "success", operation: "object.rotate", targetIds: [a] });
    expect(state().history.past).toHaveLength(before.history.past.length + 2);
    expect(state().documentRevision).toBe(before.documentRevision + 2);
    for (const entry of state().history.past.slice(-2)) {
      expect(entry).toMatchObject({ origin: "canvas", selectionBefore: [a], selectionAfter: [a] });
    }
    expect(state().document.objects[0]).toMatchObject({ x: 10, y: 20, width: 300, height: 150, rotation: 45 });
  });

  it("undo/redo restore size, rotation and selection exactly, without new entries", () => {
    const a = createRect().targetIds[0];
    useEditorStore.setState({ selectedObjectIds: [a] });
    const original = state().document;
    resize({ objectId: a, x: 1, y: 2, width: 30, height: 40 });
    const resized = state().document;
    rotate(a, 90);
    const rotated = state().document;
    const pastLength = state().history.past.length;

    useEditorStore.setState({ selectedObjectIds: [] });
    undo();
    expect(state().document).toBe(resized);
    expect(state().selectedObjectIds).toEqual([a]);
    undo();
    expect(state().document).toBe(original);
    redo();
    redo();
    expect(state().document).toBe(rotated);
    expect(state().history.past).toHaveLength(pastLength);
  });

  it("no-op resize/rotate are skipped: no entry, no revision change", () => {
    const a = createRect().targetIds[0];
    const object = flattenLeaves(state().document)[0];
    const before = state();
    expect(resize({ objectId: a, x: object.x, y: object.y, width: object.width, height: object.height }).status).toBe("skipped");
    expect(rotate(a, object.rotation + 360).status).toBe("skipped");
    expect(state().history).toBe(before.history);
    expect(state().documentRevision).toBe(before.documentRevision);
  });

  it("voice may resize and rotate (V-5)", () => {
    const a = createRect().targetIds[0];
    expect(resize({ objectId: a, x: 0, y: 0, width: 10, height: 10 }, "voice")).toMatchObject({ status: "success", origin: "voice" });
    expect(rotate(a, 10, "voice")).toMatchObject({ status: "success", origin: "voice" });
  });

  it("a text resize and its measured-height sync are one undo step", () => {
    const t = createText("Hello world, this wraps").targetIds[0];
    dispatchInternal(syncRequest(40)); // settle the initial measurement (amends the create entry)
    useEditorStore.setState({ selectedObjectIds: [t] });
    const beforeResize = state().document;
    const pastLength = state().history.past.length;

    expect(resize({ objectId: t, x: 100, y: 200, width: 80 }).status).toBe("success");
    const resizeOpId = headOperationId(state().history);
    expect(dispatchInternal(syncRequest(120)).status).toBe("success"); // renderer re-measured the narrower box

    expect(state().history.past).toHaveLength(pastLength + 1);
    expect(headOperationId(state().history)).toBe(resizeOpId);
    expect(state().document.objects[0]).toMatchObject({ x: 100, y: 200, width: 80, height: 120 });
    const amended = state().document;

    undo(); // restores width AND height in one step
    expect(state().document).toBe(beforeResize);
    expect(state().selectedObjectIds).toEqual([t]);
    redo(); // the amended snapshot, with the measured height
    expect(state().document).toBe(amended);
  });
});

describe("dispatchInternal: text.sync_layout", () => {
  it("updates height without creating a history entry and amends the source entry", () => {
    const created = createText();
    const historyLength = state().history.past.length;

    const result = dispatchInternal(syncRequest(81.2));
    expect(result).toMatchObject({ status: "success", origin: "canvas", operation: "text.sync_layout" });
    expect(textHeight()).toBe(81.2);
    expect(state().history.past).toHaveLength(historyLength);

    const entry = state().history.past.at(-1)!;
    expect(entry.operationId).toBe(created.operationId);
    expect(entry.after).toBe(state().document); // redo will restore the measured layout
  });

  it("width growth amends only the originating entry; older entries and x/y untouched", () => {
    createRect();
    const created = createText("Supercalifragilistic");
    const olderEntry = state().history.past[0];
    const before = state().document.objects[1] as TextObject;

    const result = dispatchInternal(syncRequest(80, {}, before.width + 150));
    expect(result.status).toBe("success");
    const after = state().document.objects[1] as TextObject;
    expect(after).toMatchObject({ width: before.width + 150, height: 80, x: before.x, y: before.y });
    expect(state().history.past).toHaveLength(2);
    expect(state().history.past[0]).toBe(olderEntry); // never touches other operations' history
    expect(state().history.past[1].operationId).toBe(created.operationId);
    expect(state().history.past[1].after).toBe(state().document);
  });

  it("does not loop: an identical follow-up measurement is skipped", () => {
    createText();
    dispatchInternal(syncRequest(81.2));
    const revision = state().documentRevision;
    expect(dispatchInternal(syncRequest(81.2)).status).toBe("skipped");
    expect(state().documentRevision).toBe(revision);
  });

  it("is skipped when the measured revision is stale (newer edit happened)", () => {
    createText();
    const request = syncRequest(81.2); // measured now...
    createRect(); // ...but a newer edit lands first
    const doc = state().document;
    expect(dispatchInternal(request)).toMatchObject({ status: "skipped" });
    expect(state().document).toBe(doc);
  });

  it("is skipped after undo or redo moved the document on", () => {
    createText();
    const request = syncRequest(81.2);
    createRect();
    undo(); // back to the same content as at measurement, but a different revision
    expect(dispatchInternal(request).status).toBe("skipped");

    const request2 = syncRequest(90);
    redo();
    expect(dispatchInternal(request2).status).toBe("skipped");
  });

  it("is skipped when the source operation is no longer the history head", () => {
    createText();
    const request = syncRequest(81.2, { sourceOperationId: "someone-else" });
    expect(dispatchInternal(request).status).toBe("skipped");
  });

  it("never clears the redo stack and amends the correct entry after undo", () => {
    const text = createText();
    createRect();
    undo(); // head is the text entry; rect entry is in future
    const result = dispatchInternal(syncRequest(81.2));

    expect(result.status).toBe("success");
    expect(state().history.future).toHaveLength(1);
    expect(state().history.past.at(-1)!.operationId).toBe(text.operationId);
    expect(state().history.past.at(-1)!.after).toBe(state().document);

    // Redo still works and restores the rectangle step.
    expect(redo().status).toBe("success");
    expect(state().document.objects.map((o) => o.type)).toEqual(["text", "rectangle"]);
  });

  it("does not overwrite newer text content (layout key mismatch)", () => {
    createText("Hello");
    const s = state();
    const text = s.document.objects[0] as TextObject;
    const result = dispatchInternal({
      origin: "canvas",
      command: {
        operation: "text.sync_layout",
        parameters: {
          basedOnRevision: s.documentRevision,
          sourceOperationId: headOperationId(s.history),
          measurements: [{ objectId: text.id, width: 900, height: 500, layoutKey: textLayoutKey({ ...text, text: "Old" }) }],
        },
      },
    });
    expect(result.status).toBe("skipped");
    expect(textHeight()).toBe(text.height);
  });

  it("rejects non-canvas origins and unknown internal operations", () => {
    createText();
    expect(dispatchInternal({ ...syncRequest(81.2), origin: "voice" })).toMatchObject({ status: "rejected" });
    expect(dispatchInternal({ ...syncRequest(81.2), origin: "ui" })).toMatchObject({ status: "rejected" });
    const unknown = dispatchInternal({
      origin: "canvas",
      command: { operation: "shape.create", parameters: {} } as unknown as InternalCommand,
    });
    expect(unknown).toMatchObject({ status: "rejected", message: "That action isn't supported." });
  });

  it("internal sync after undo-to-start updates the document but no history", () => {
    createText();
    undo();
    expect(state().document.objects).toHaveLength(0);
    // nothing to measure; verify a malformed sync is rejected without side effects
    const revision = state().documentRevision;
    const result = dispatchInternal({
      origin: "canvas",
      command: { operation: "text.sync_layout", parameters: { basedOnRevision: revision, sourceOperationId: null, measurements: [] } },
    });
    expect(result.status).toBe("rejected");
    expect(state().documentRevision).toBe(revision);
  });
});

describe("object.delete via dispatcher", () => {
  const del = (objectIds: string[], origin: "canvas" | "ui" | "voice" = "ui") =>
    dispatchCommand({ command: { operation: "object.delete", parameters: { objectIds } }, origin });

  it("one entry; deleted IDs leave the selection; undo restores objects, layer order and selection; redo", () => {
    const a = createRect().targetIds[0];
    const b = createText("Second").targetIds[0];
    const c = createRect().targetIds[0];
    useEditorStore.setState({ selectedObjectIds: [a, c] });
    const before = state();

    expect(del([a, c])).toMatchObject({ status: "success", operation: "object.delete", targetIds: [a, c] });
    expect(state().document.objects.map((o) => o.id)).toEqual([b]);
    expect(state().selectedObjectIds).toEqual([]);
    expect(state().history.past).toHaveLength(before.history.past.length + 1);
    expect(state().history.past.at(-1)).toMatchObject({ selectionBefore: [a, c], selectionAfter: [] });
    const deleted = state().document;

    undo();
    expect(state().document).toBe(before.document); // same objects, IDs and layer order
    expect(state().selectedObjectIds).toEqual([a, c]);
    redo();
    expect(state().document).toBe(deleted);
    expect(state().selectedObjectIds).toEqual([]);
    expect(state().history.past).toHaveLength(before.history.past.length + 1);
  });

  it("clears lastCreatedObjectId when the last-created object is deleted", () => {
    const a = createRect().targetIds[0];
    const b = createRect().targetIds[0];
    expect(state().lastCreatedObjectId).toBe(b);
    del([a]);
    expect(state().lastCreatedObjectId).toBe(b); // unrelated delete keeps it
    del([b]);
    expect(state().lastCreatedObjectId).toBeNull();
  });

  it("keeps unrelated selected objects selected", () => {
    const a = createRect().targetIds[0];
    const b = createRect().targetIds[0];
    useEditorStore.setState({ selectedObjectIds: [a, b] });
    del([a]);
    expect(state().selectedObjectIds).toEqual([b]);
  });

  it("a rejected delete changes nothing (no entry, no revision)", () => {
    createRect();
    const before = state();
    expect(del(["missing"])).toMatchObject({ status: "rejected" });
    expect(state().document).toBe(before.document);
    expect(state().history).toBe(before.history);
    expect(state().documentRevision).toBe(before.documentRevision);
  });

  it("voice (V-5) and the canvas (an emptied text box) may delete", () => {
    const [a, b] = [createRect().targetIds[0], createRect().targetIds[0]];
    expect(del([a], "voice")).toMatchObject({ status: "success", origin: "voice" });
    expect(state().document.objects).toHaveLength(1);
    expect(del([b], "canvas")).toMatchObject({ status: "success", origin: "canvas" });
    expect(state().document.objects).toHaveLength(0);
  });

  it("deleteSelection deletes the current selection, and does nothing without one", () => {
    const a = createRect().targetIds[0];
    expect(deleteSelection()).toBeNull();
    expect(state().document.objects).toHaveLength(1);
    useEditorStore.setState({ selectedObjectIds: [a] });
    expect(deleteSelection()).toMatchObject({ status: "success", origin: "ui", targetIds: [a] });
    expect(state().document.objects).toHaveLength(0);
  });
});

describe("object.change_fill via dispatcher", () => {
  const recolor = (objectIds: string[], fill: string, origin: "canvas" | "ui" | "voice" = "ui") =>
    dispatchCommand({ command: { operation: "object.change_fill", parameters: { objectIds, fill } }, origin });

  it("one entry; selection unchanged; undo/redo restore the exact documents", () => {
    const a = createRect().targetIds[0];
    const b = createText("Fill me").targetIds[0];
    useEditorStore.setState({ selectedObjectIds: [a, b] });
    const before = state();

    expect(recolor([a, b], "#ff0000")).toMatchObject({ status: "success", operation: "object.change_fill", targetIds: [a, b] });
    expect(flattenLeaves(state().document).map((o) => o.fill)).toEqual(["#FF0000", "#FF0000"]);
    expect(state().selectedObjectIds).toEqual([a, b]);
    expect(state().history.past).toHaveLength(before.history.past.length + 1);
    expect(state().history.past.at(-1)).toMatchObject({ selectionBefore: [a, b], selectionAfter: [a, b] });
    expect(textHeight()).toBe(flattenLeaves(before.document)[1].height); // fill never changes text layout
    const recolored = state().document;

    undo();
    expect(state().document).toBe(before.document);
    expect(state().selectedObjectIds).toEqual([a, b]);
    redo();
    expect(state().document).toBe(recolored);
    expect(state().history.past).toHaveLength(before.history.past.length + 1);
  });

  it("recolors a locked object", () => {
    const a = createRect().targetIds[0];
    useEditorStore.setState({
      document: { ...state().document, objects: state().document.objects.map((o) => ({ ...o, locked: true })) },
    });
    expect(recolor([a], "#00FF00")).toMatchObject({ status: "success" });
    expect(state().document.objects[0]).toMatchObject({ fill: "#00FF00", locked: true });
  });

  it("rejected and same-color requests change nothing (no entry, no revision)", () => {
    const a = createRect().targetIds[0];
    recolor([a], "#123456");
    const before = state();
    expect(recolor([a], "#123456")).toMatchObject({ status: "skipped" });
    expect(recolor([a], "blue")).toMatchObject({ status: "rejected" });
    expect(recolor(["missing"], "#FFFFFF")).toMatchObject({ status: "rejected" });
    expect(state().document).toBe(before.document);
    expect(state().history).toBe(before.history);
    expect(state().documentRevision).toBe(before.documentRevision);
  });

  it("keeps lastCreatedObjectId", () => {
    const a = createRect().targetIds[0];
    recolor([a], "#FF0000");
    expect(state().lastCreatedObjectId).toBe(a);
  });

  it("canvas gestures may not recolor; voice may (V-4 allowlist)", () => {
    const a = createRect().targetIds[0];
    const fillBefore = flattenLeaves(state().document)[0].fill;
    expect(recolor([a], "#FF0000", "canvas")).toMatchObject({ status: "rejected" });
    expect(flattenLeaves(state().document)[0].fill).toBe(fillBefore);
    expect(recolor([a], "#FF0000", "voice")).toMatchObject({ status: "success", origin: "voice" });
    expect(flattenLeaves(state().document)[0].fill).toBe("#FF0000");
  });
});

describe("text.update via dispatcher (on-canvas editing)", () => {
  const edit = (objectId: string, text: string, origin: "canvas" | "ui" | "voice" = "canvas") =>
    dispatchCommand({ command: { operation: "text.update", parameters: { objectId, text } }, origin });

  it("one entry; the measured height amends that same entry; undo/redo restore text and height", () => {
    const t = createText("One line").targetIds[0];
    dispatchInternal(syncRequest(40)); // initial measurement amends the create entry
    useEditorStore.setState({ selectedObjectIds: [t] });
    const before = state();

    expect(edit(t, "One line\nTwo lines")).toMatchObject({ status: "success", origin: "canvas", operation: "text.update", targetIds: [t] });
    expect(state().history.past).toHaveLength(before.history.past.length + 1);
    expect(dispatchInternal(syncRequest(80)).status).toBe("success"); // renderer re-measured the new content
    expect(state().history.past).toHaveLength(before.history.past.length + 1); // amended, no new entry
    expect(textHeight()).toBe(80);
    expect(state().selectedObjectIds).toEqual([t]);
    const edited = state().document;

    undo();
    expect(state().document).toBe(before.document); // old text AND old height
    redo();
    expect(state().document).toBe(edited); // new text with the measured height
  });

  it("a measurement taken against the old text can't overwrite the edited text's height", () => {
    const t = createText("Before").targetIds[0];
    dispatchInternal(syncRequest(40));
    const stale = syncRequest(999); // layout key of "Before"
    edit(t, "After, and longer");
    expect(dispatchInternal(stale).status).toBe("skipped");
    expect(textHeight()).toBe(40);
  });

  it("voice (V-5), the UI and the canvas may edit text", () => {
    const t = createText("Hello").targetIds[0];
    expect(edit(t, "By voice", "voice")).toMatchObject({ status: "success", origin: "voice" });
    expect(edit(t, "By the canvas", "canvas")).toMatchObject({ status: "success" });
    expect(edit(t, "By the UI", "ui")).toMatchObject({ status: "success" });
  });

  it("keeps lastCreatedObjectId pointing at the edited text", () => {
    const t = createText("Hello").targetIds[0];
    edit(t, "Edited");
    expect(state().lastCreatedObjectId).toBe(t);
  });
});
