import { beforeEach, describe, expect, it } from "vitest";
import { createInitialEditorState, useEditorStore } from "../../store/editorStore";
import type { RectangleObject, TextObject } from "../../types/document";
import { findLeaf } from "../document/tree";
import { dispatchCommand } from "./dispatch";
import { flipObjects, positionCommand, selectionBox, setObjectPosition, setObjectSize, setOpacityPercent, setSelectionPosition, setSelectionSize, sizeCommand } from "./objectActions";

const rect: RectangleObject = {
  id: "r",
  type: "rectangle",
  x: 100,
  y: 50,
  width: 300,
  height: 200,
  rotation: 20,
  opacity: 1,
  visible: true,
  locked: false,
  fill: "#000000",
  cornerRadius: 0,
};
const text: TextObject = { ...rect, id: "t", type: "text", text: "Hi", fontFamily: "Inter Variable", fontSize: 16, fontWeight: "400" } as unknown as TextObject;

describe("geometry field -> command mapping", () => {
  it("X/Y become a relative object.move from the current position", () => {
    expect(positionCommand(rect, { x: 160 })).toEqual({ operation: "object.move", parameters: { objectIds: ["r"], dx: 60, dy: 0 } });
    expect(positionCommand(rect, { y: 10 })).toEqual({ operation: "object.move", parameters: { objectIds: ["r"], dx: 0, dy: -40 } });
  });

  it("W/H become object.resize with the top-left kept; text is width-only", () => {
    expect(sizeCommand(rect, { width: 320 })).toEqual({ operation: "object.resize", parameters: { objectId: "r", x: 100, y: 50, width: 320, height: 200 } });
    expect(sizeCommand(rect, { height: 90 })).toEqual({ operation: "object.resize", parameters: { objectId: "r", x: 100, y: 50, width: 300, height: 90 } });
    expect(sizeCommand(text, { width: 250 })).toEqual({ operation: "object.resize", parameters: { objectId: "t", x: 100, y: 50, width: 250 } });
    const line = { ...rect, id: "l", type: "line", stroke: "#000000", strokeWidth: 4 } as unknown as Parameters<typeof sizeCommand>[0];
    expect(sizeCommand(line, { width: 250 })).toEqual({ operation: "object.resize", parameters: { objectId: "l", x: 100, y: 50, width: 250 } });
  });
});

describe("panel actions dispatch against the current store state", () => {
  beforeEach(() => useEditorStore.setState(createInitialEditorState(), true));
  const create = () =>
    dispatchCommand({ command: { operation: "shape.create", parameters: { shape: "rectangle", x: 10, y: 20, width: 100, height: 50 } }, origin: "ui" }).targetIds[0];
  const object = (id: string) => findLeaf(useEditorStore.getState().document, id)!;

  it("position typed after another change still lands at the typed value", () => {
    const id = create();
    dispatchCommand({ command: { operation: "object.move", parameters: { objectIds: [id], dx: 7, dy: 7 } }, origin: "ui" });
    expect(setObjectPosition(id, { x: 200 })).toMatchObject({ status: "success", operation: "object.move" });
    expect(object(id)).toMatchObject({ x: 200, y: 27 });
  });

  it("size keeps the top-left; opacity percent becomes 0-1", () => {
    const id = create();
    setObjectSize(id, { width: 150 });
    expect(object(id)).toMatchObject({ x: 10, y: 20, width: 150, height: 50 });
    setOpacityPercent([id], 25);
    expect(object(id).opacity).toBe(0.25);
  });

  it("a missing object is rejected by the engine (no fabricated result)", () => {
    expect(setObjectPosition("missing", { x: 1 })).toMatchObject({ status: "rejected", message: "I couldn't find that object. Select it again." });
    expect(setObjectSize("missing", { width: 1 })).toMatchObject({ status: "rejected", message: "I couldn't find that object. Select it again." });
  });
});

describe("several objects: combined box fields and flip", () => {
  beforeEach(() => useEditorStore.setState(createInitialEditorState(), true));
  const create = (x: number, y: number, width: number, height: number) =>
    dispatchCommand({ command: { operation: "shape.create", parameters: { shape: "rectangle", x, y, width, height } }, origin: "ui" }).targetIds[0];
  const objects = (ids: string[]) => useEditorStore.getState().document.objects.filter((o) => ids.includes(o.id));
  const last = () => useEditorStore.getState().history.past.at(-1)?.operation;

  it("X/Y move the combined box; W/H scale it with its top-left fixed", () => {
    const ids = [create(100, 100, 200, 100), create(400, 300, 100, 100)];
    expect(selectionBox(objects(ids))).toEqual({ x: 100, y: 100, width: 400, height: 300 });
    expect(setSelectionPosition(ids, { x: 50 }).status).toBe("success");
    expect(last()).toBe("object.move");
    expect(selectionBox(objects(ids))).toMatchObject({ x: 50, y: 100 });
    expect(setSelectionSize(ids, { width: 800 }).status).toBe("success");
    expect(last()).toBe("selection.scale");
    expect(selectionBox(objects(ids))).toEqual({ x: 50, y: 100, width: 800, height: 300 }); // stretched
  });

  it("with an object rotated at an angle, one side scales proportionally", () => {
    const ids = [create(100, 100, 200, 100), create(400, 300, 100, 100)];
    dispatchCommand({ command: { operation: "object.rotate", parameters: { objectId: ids[1], rotation: 45 } }, origin: "ui" });
    const before = selectionBox(objects(ids));
    expect(setSelectionSize(ids, { width: before.width * 2 }).status).toBe("success");
    const after = selectionBox(objects(ids));
    expect(after.height / before.height).toBeCloseTo(2, 2);
  });

  it("flip: one object in place, several mirrored as one", () => {
    const one = create(100, 100, 200, 100);
    flipObjects([one], "horizontal");
    expect(last()).toBe("object.flip");
    flipObjects([one, create(400, 300, 100, 100)], "vertical");
    expect(last()).toBe("selection.flip");
  });
});
