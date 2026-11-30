import { beforeEach, describe, expect, it } from "vitest";
import { createInitialEditorState, useEditorStore } from "../../store/editorStore";
import { undo } from "../commands/dispatch";
import { runAgentOperations, TOO_MANY_MESSAGE, UNDO_ALONE_MESSAGE } from "./runAgentOperations";

const state = () => useEditorStore.getState();
const rect = { operation: "shape.create", parameters: { shape: "rectangle", width: 350, height: 400, fill: "#FF0000" } };

beforeEach(() => useEditorStore.setState(createInitialEditorState(), true));

describe("runAgentOperations", () => {
  it("creates a centered rectangle as voice; one undo removes it", () => {
    expect(runAgentOperations([rect])).toEqual({ ok: true, tone: "success", message: "Created a rectangle." });
    expect(state().document.objects[0]).toMatchObject({ type: "rectangle", x: 365, y: 340, width: 350, height: 400, fill: "#FF0000" });
    expect(state().history.past).toHaveLength(1);
    expect(state().lastCreatedObjectId).toBe(state().document.objects[0].id);
    undo();
    expect(state().document.objects).toHaveLength(0);
  });

  it("no change needed -> info with the engine's message", () => {
    const white = { operation: "document.set_background", parameters: { color: "#FFFFFF" } };
    expect(runAgentOperations([white])).toEqual({ ok: true, tone: "info", message: "The background is already #FFFFFF." });
    expect(state().history.past).toHaveLength(0);
  });

  it.each([
    ["an operation outside the voice allowlist", { operation: "object.set_visible", parameters: { objectIds: ["a"], visible: false } }, "That action isn't available from voice commands yet."],
    ["an unknown operation", { operation: "eval", parameters: { code: "alert(1)" } }, "That action isn't supported."],
    ["a malformed operation", "shape.create", "The command is malformed."],
    ["invalid parameters", { operation: "shape.create", parameters: { shape: "rectangle", width: -5 } }, undefined],
  ])("refuses %s without changing anything", (_name, operation, message) => {
    const outcome = runAgentOperations([operation]);
    expect(outcome.ok).toBe(false);
    if (message) expect(outcome.message).toBe(message);
    expect(state().document.objects).toHaveLength(0);
    expect(state().history.past).toHaveLength(0);
  });

  it("'undo' and 'redo' by voice run the editor's undo/redo (no new entry)", () => {
    runAgentOperations([rect]);
    expect(runAgentOperations([{ operation: "history.undo", parameters: {} }])).toMatchObject({ ok: true, tone: "success" });
    expect(state().document.objects).toHaveLength(0);
    expect(runAgentOperations([{ operation: "history.redo" }])).toMatchObject({ ok: true, tone: "success" });
    expect(state().document.objects).toHaveLength(1);
    expect(state().history.past).toHaveLength(1);
    expect(runAgentOperations([{ operation: "history.redo" }])).toMatchObject({ ok: true, tone: "info" });
  });

  it("a history intent with parameters is not a history intent (the engine rejects it)", () => {
    expect(runAgentOperations([{ operation: "history.undo", parameters: { steps: 5 } }])).toMatchObject({ ok: false });
  });

  it("several operations run as one atomic batch (one undo step)", () => {
    const outcome = runAgentOperations([rect, { operation: "layout.position", parameters: { objectIds: ["$1"], anchor: "top_right" } }]);
    expect(outcome).toEqual({ ok: true, tone: "success", message: "Created a rectangle. Moved the object to the top right." });
    expect(state().document.objects[0]).toMatchObject({ x: 730, y: 0 });
    expect(state().history.past).toHaveLength(1);
    undo();
    expect(state().document.objects).toHaveLength(0);
  });

  it("limits: none, more than 5, or undo mixed with changes", () => {
    expect(runAgentOperations([])).toEqual({ ok: false, message: TOO_MANY_MESSAGE });
    expect(runAgentOperations(Array.from({ length: 6 }, () => rect))).toEqual({ ok: false, message: TOO_MANY_MESSAGE });
    expect(runAgentOperations([rect, { operation: "history.undo" }])).toEqual({ ok: false, message: UNDO_ALONE_MESSAGE });
    expect(state().document.objects).toHaveLength(0);
  });
});
