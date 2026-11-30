import { beforeEach, describe, expect, it } from "vitest";
import { createInitialEditorState, useEditorStore } from "../../store/editorStore";
import { objectBounds } from "../document/tree";
import { dispatchBatch, dispatchCommand, MAX_BATCH_COMMANDS, redo, undo } from "./dispatch";

const state = () => useEditorStore.getState();
const circle = { operation: "shape.create", parameters: { shape: "circle", width: 200, height: 200, fill: "#FF0000" } };
const toCorner = { operation: "layout.position", parameters: { objectIds: ["$1"], anchor: "top_left" } };

beforeEach(() => useEditorStore.setState(createInitialEditorState(), true));

describe("dispatchBatch", () => {
  it("create + position: one history entry, the placeholder names the new object", () => {
    const result = dispatchBatch({ commands: [circle, toCorner], origin: "voice" });
    expect(result).toMatchObject({ status: "success", operation: "batch", origin: "voice", message: "Created a circle. Moved the object to the top left." });
    const [created] = state().document.objects;
    expect(objectBounds(created)).toMatchObject({ left: 0, top: 0 });
    expect(state().history.past).toHaveLength(1);
    expect(state().history.past[0]).toMatchObject({ operation: "batch", origin: "voice" });
    expect(state().lastCreatedObjectId).toBe(created.id);
    expect(result.targetIds).toContain(created.id);
  });

  it("one undo removes everything; redo brings it all back", () => {
    dispatchBatch({ commands: [circle, toCorner], origin: "voice" });
    const after = state().document;
    undo();
    expect(state().document.objects).toHaveLength(0);
    redo();
    expect(state().document).toBe(after);
  });

  it("all or nothing: a failing later step leaves everything untouched", () => {
    const before = state();
    const result = dispatchBatch({
      commands: [circle, { operation: "object.change_fill", parameters: { objectIds: ["$1"], fill: "not a colour" } }],
      origin: "voice",
    });
    expect(result.status).toBe("rejected");
    expect(result.message.startsWith("Nothing changed: ")).toBe(true);
    expect(state().document).toBe(before.document);
    expect(state().history).toBe(before.history);
    expect(state().lastCreatedObjectId).toBeNull();
  });

  it("checks each step's permission: a voice batch can't smuggle in a forbidden operation", () => {
    const result = dispatchBatch({
      commands: [circle, { operation: "object.set_locked", parameters: { objectIds: ["$1"], locked: true } }],
      origin: "voice",
    });
    expect(result).toMatchObject({ status: "rejected", message: "Nothing changed: That action isn't available from voice commands yet." });
    expect(state().document.objects).toHaveLength(0);
  });

  it("placeholders must point at an earlier step that created something", () => {
    for (const objectIds of [["$2"], ["$1"]]) {
      const result = dispatchBatch({
        commands: [
          { operation: "document.set_background", parameters: { color: "#000000" } },
          { operation: "object.change_fill", parameters: { objectIds, fill: "#FF0000" } },
        ],
        origin: "voice",
      });
      expect(result).toMatchObject({ status: "rejected", message: "Nothing changed: A step refers to an object that an earlier step didn't create." });
    }
    expect(state().document.background).toBe("#FFFFFF");
  });

  it("relativeTo can name a created object too", () => {
    const a = dispatchCommand({ command: { operation: "shape.create", parameters: { shape: "rectangle", x: 0, y: 0, width: 100, height: 100 } }, origin: "ui" }).targetIds[0];
    const result = dispatchBatch({
      commands: [circle, { operation: "layout.position", parameters: { objectIds: [a], relativeTo: { objectId: "$1", side: "below", gap: 10 } } }],
      origin: "voice",
    });
    expect(result.status).toBe("success");
    const [rect, made] = state().document.objects;
    expect(objectBounds(rect).top).toBe(objectBounds(made).bottom + 10);
  });

  it("limits: nothing, or too many", () => {
    expect(dispatchBatch({ commands: [], origin: "voice" })).toMatchObject({ status: "rejected", message: "There's nothing to do." });
    const many = Array.from({ length: MAX_BATCH_COMMANDS + 1 }, () => circle);
    expect(dispatchBatch({ commands: many, origin: "voice" })).toMatchObject({ status: "rejected", message: "That's too many changes at once (up to 5)." });
    expect(state().document.objects).toHaveLength(0);
  });

  it("all steps unchanged = skipped, no entry", () => {
    const result = dispatchBatch({ commands: [{ operation: "document.set_background", parameters: { color: "#FFFFFF" } }], origin: "voice" });
    expect(result).toMatchObject({ status: "skipped", message: "Nothing changed." });
    expect(state().history.past).toHaveLength(0);
  });

  it("a repeated operationId is refused (duplicate guard)", () => {
    dispatchBatch({ commands: [circle], origin: "voice", operationId: "same" });
    expect(dispatchBatch({ commands: [circle], origin: "voice", operationId: "same" })).toMatchObject({ status: "rejected", message: "This action was already applied." });
    expect(state().document.objects).toHaveLength(1);
  });
});
