import { beforeEach, describe, expect, it } from "vitest";
import { createInitialEditorState, useEditorStore } from "../../store/editorStore";
import { dispatchCommand } from "../commands/dispatch";
import { clearSelection, normalizeSelection, selectionsEqual, setSelection, toggleSelection } from "./selection";

const state = () => useEditorStore.getState();
const create = (shape: "rectangle" | "circle") =>
  dispatchCommand({ command: { operation: "shape.create", parameters: { shape } }, origin: "ui" }).targetIds[0];

beforeEach(() => {
  useEditorStore.setState(createInitialEditorState(), true);
});

describe("normalizeSelection", () => {
  it("drops unknown IDs, removes duplicates and orders by layer", () => {
    const a = create("rectangle");
    const b = create("circle");
    expect(normalizeSelection(state().document, [b, "ghost", a, b])).toEqual([a, b]);
  });
});

describe("selectionsEqual", () => {
  it("compares order-sensitively", () => {
    expect(selectionsEqual(["a", "b"], ["a", "b"])).toBe(true);
    expect(selectionsEqual(["a", "b"], ["b", "a"])).toBe(false);
    expect(selectionsEqual([], ["a"])).toBe(false);
  });
});

describe("selection changes", () => {
  it("never create history entries or change the document revision", () => {
    const a = create("rectangle");
    const b = create("circle");
    const { documentRevision, history, document } = state();

    setSelection([a]);
    toggleSelection(b);
    expect(state().selectedObjectIds).toEqual([a, b]);
    toggleSelection(a);
    expect(state().selectedObjectIds).toEqual([b]);
    clearSelection();
    expect(state().selectedObjectIds).toEqual([]);

    expect(state().documentRevision).toBe(documentRevision);
    expect(state().history).toBe(history);
    expect(state().document).toBe(document);
  });

  it("ignores unknown IDs", () => {
    setSelection(["ghost"]);
    expect(state().selectedObjectIds).toEqual([]);
  });

  it("does not notify subscribers when the selection is unchanged", () => {
    const a = create("rectangle");
    setSelection([a]);
    let notifications = 0;
    const unsubscribe = useEditorStore.subscribe(() => notifications++);
    setSelection([a]);
    setSelection([a, a]);
    unsubscribe();
    expect(notifications).toBe(0);
  });
});
