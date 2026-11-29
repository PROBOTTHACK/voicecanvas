import { beforeEach, describe, expect, it } from "vitest";
import { createInitialEditorState, useEditorStore } from "../../store/editorStore";
import { createInitialToolState, useToolStore } from "../../store/toolStore";
import type { PathObject } from "../../types/document";
import { dispatchCommand } from "../commands/dispatch";
import { setSelection } from "../selection/selection";
import { commitStroke, returnToSelectOnSelection, setPencilColor, setPencilWidth, setSnapping, setTool } from "./tools";

const state = () => useEditorStore.getState();

describe("tools", () => {
  beforeEach(() => {
    useEditorStore.setState(createInitialEditorState(), true);
    useToolStore.setState(createInitialToolState(), true);
  });

  it("snapping is on by default and toggles as UI state only (no document change, no history)", () => {
    expect(useToolStore.getState().snapping).toBe(true);
    const before = state();
    setSnapping(false);
    expect(useToolStore.getState().snapping).toBe(false);
    setSnapping(true);
    expect(useToolStore.getState().snapping).toBe(true);
    expect(state().document).toBe(before.document);
    expect(state().history).toBe(before.history);
  });

  it("entering Pencil clears the selection; the tool is not in the document or history", () => {
    const id = dispatchCommand({ command: { operation: "shape.create", parameters: { shape: "rectangle" } }, origin: "ui" }).targetIds[0];
    setSelection([id]);
    const past = state().history.past.length;
    setTool("pencil");
    expect(useToolStore.getState().tool).toBe("pencil");
    expect(state().selectedObjectIds).toEqual([]);
    expect(state().history.past.length).toBe(past);
  });

  it("pencil settings validate and are kept", () => {
    expect(setPencilColor("#e11d48").status).toBe("success");
    expect(setPencilWidth(12).status).toBe("success");
    expect(useToolStore.getState().pencil).toEqual({ stroke: "#E11D48", strokeWidth: 12 });
    expect(setPencilWidth(0)).toEqual({ status: "rejected", message: "The pencil width must be at least 1 px." });
    expect(setPencilColor("blue-ish").status).toBe("rejected");
    expect(useToolStore.getState().pencil).toEqual({ stroke: "#E11D48", strokeWidth: 12 });
  });

  it("a stroke is one shape.create with the pencil's style, not selected", () => {
    setTool("pencil");
    setPencilColor("#2563EB");
    setPencilWidth(6);
    const result = commitStroke([
      [100, 100],
      [150, 120],
      [200, 180],
    ]);
    expect(result.status).toBe("success");
    const drawing = state().document.objects[0] as PathObject;
    expect(drawing).toMatchObject({ type: "path", x: 100, y: 100, width: 100, height: 80, stroke: "#2563EB", strokeWidth: 6 });
    expect(state().history.past.length).toBe(1);
    expect(state().selectedObjectIds).toEqual([]);
  });

  it("a click (one point) is a dot; an overlong stroke is thinned to the limit, keeping both ends", () => {
    expect(commitStroke([[10, 10]]).status).toBe("success");
    expect(state().document.objects[0]).toMatchObject({ width: 1, height: 1 });
    const long = Array.from({ length: 12000 }, (_, i) => [i / 10, (i % 7) * 3] as [number, number]);
    expect(commitStroke(long).status).toBe("success");
    const drawing = state().document.objects[1] as PathObject;
    expect(drawing.x).toBe(0);
    expect(drawing.x + drawing.width).toBeCloseTo(1199.9, 1);
  });

  it("selecting something while drawing returns to Select", () => {
    const stop = returnToSelectOnSelection();
    const id = dispatchCommand({ command: { operation: "shape.create", parameters: { shape: "circle" } }, origin: "ui" }).targetIds[0];
    setTool("pencil");
    commitStroke([
      [0, 0],
      [5, 5],
    ]);
    expect(useToolStore.getState().tool).toBe("pencil"); // drawing doesn't select
    setSelection([id]);
    expect(useToolStore.getState().tool).toBe("select");
    stop();
  });
});
