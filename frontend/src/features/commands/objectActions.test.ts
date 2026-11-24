import { beforeEach, describe, expect, it } from "vitest";
import { createInitialEditorState, useEditorStore } from "../../store/editorStore";
import type { RectangleObject, TextObject } from "../../types/document";
import { dispatchCommand } from "./dispatch";
import { positionCommand, setObjectPosition, setObjectSize, setOpacityPercent, sizeCommand } from "./objectActions";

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
  const object = (id: string) => useEditorStore.getState().document.objects.find((o) => o.id === id)!;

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
