import { beforeEach, describe, expect, it } from "vitest";
import { createInitialEditorState, useEditorStore } from "../../store/editorStore";
import type { GroupObject } from "../../types/document";
import { dispatchCommand } from "../commands/dispatch";
import type { PublicCommand } from "../commands/types";
import { buildEditorContext, CONTEXT_LABEL_LIMIT, CONTEXT_OBJECT_LIMIT, pronounTargetsOf } from "./editorContext";

const state = () => useEditorStore.getState();
const run = (command: PublicCommand) => {
  const result = dispatchCommand({ command, origin: "ui" });
  if (result.status !== "success") throw new Error(result.message);
  return result.targetIds[0];
};
const rect = (parameters: Record<string, unknown> = {}) =>
  run({ operation: "shape.create", parameters: { shape: "rectangle", x: 0, y: 0, width: 100, height: 50, ...parameters } } as PublicCommand);
const text = (words: string) => run({ operation: "text.create", parameters: { text: words, x: 10, y: 10 } } as PublicCommand);
const select = (...ids: string[]) => useEditorStore.setState({ selectedObjectIds: ids });

beforeEach(() => useEditorStore.setState(createInitialEditorState(), true));

describe("buildEditorContext", () => {
  it("an empty page", () => {
    expect(buildEditorContext(state())).toEqual({
      canvas: { width: 1080, height: 1080, background: "#FFFFFF" },
      selectedObjectIds: [],
      enteredGroupId: null,
      lastCreatedObjectId: null,
      pronounTargets: [],
      objects: [],
    });
  });

  it("objects: type, label, rounded visual box, main colour, flags; bottom to top", () => {
    const a = rect({ fill: "#ff0000", x: 10.4, y: 20.6 });
    const b = rect({ rotation: 90 }); // 100 x 50 turned: the visual box is 50 x 100
    run({ operation: "object.set_locked", parameters: { objectIds: [b], locked: true } } as PublicCommand);
    const t = text("Summer Sale");
    select(a);
    const { objects } = buildEditorContext(state());
    expect(objects.map((o) => o.id)).toEqual([a, b, t]);
    expect(objects[0]).toEqual({ id: a, type: "rectangle", label: "Rectangle", x: 10, y: 21, width: 100, height: 50, color: "#FF0000", selected: true });
    expect(objects[1]).toMatchObject({ x: 25, y: -25, width: 50, height: 100, locked: true });
    expect(objects[1].selected).toBeUndefined();
    expect(objects[2]).toMatchObject({ type: "text", label: "Summer Sale", color: "#111111" });
  });

  it("details only when not the default: rotation, opacity, border, corners, points, fonts (V-5)", () => {
    const plain = rect();
    const fancy = rect({ rotation: 30, opacity: 0.456, stroke: "#000000", strokeWidth: 4, cornerRadius: 8 });
    const star = run({ operation: "shape.create", parameters: { shape: "star", points: 7 } } as PublicCommand);
    const t = run({ operation: "text.create", parameters: { text: "Hi", fontFamily: "Lora Variable", fontSize: 48, fontWeight: "400", fontStyle: "italic", textAlign: "center" } } as PublicCommand);
    const byId = Object.fromEntries(buildEditorContext(state()).objects.map((o) => [o.id, o]));
    for (const key of ["rotation", "opacity", "stroke", "strokeWidth", "cornerRadius", "fontFamily"]) expect(byId[plain]).not.toHaveProperty(key);
    expect(byId[fancy]).toMatchObject({ rotation: 30, opacity: 0.46, stroke: "#000000", strokeWidth: 4, cornerRadius: 8 });
    expect(byId[star]).toMatchObject({ points: 7 });
    expect(byId[t]).toMatchObject({ fontFamily: "Lora Variable", fontSize: 48, fontWeight: "400", fontStyle: "italic", textAlign: "center" });
  });

  it("a line's colour is its stroke; labels are custom names, one line, truncated", () => {
    const line = run({ operation: "shape.create", parameters: { shape: "line", stroke: "#00ff00" } } as PublicCommand);
    const long = text(`A very\n long ${"word ".repeat(30)}`);
    run({ operation: "object.rename", parameters: { objectId: line, name: "Divider" } } as PublicCommand);
    const [lineEntry, textEntry] = buildEditorContext(state()).objects;
    expect(lineEntry).toMatchObject({ id: line, label: "Divider", color: "#00FF00" });
    expect(textEntry.id).toBe(long);
    expect(textEntry.label).toHaveLength(CONTEXT_LABEL_LIMIT);
    expect(textEntry.label.startsWith("A very long word")).toBe(true);
    expect(textEntry.label.endsWith("…")).toBe(true);
  });

  it("hidden objects (and everything in a hidden group) are left out", () => {
    const a = rect();
    const b = rect();
    run({ operation: "object.set_visible", parameters: { objectIds: [a], visible: false } } as PublicCommand);
    expect(buildEditorContext(state()).objects.map((o) => o.id)).toEqual([b]);
  });

  it("groups: the group, then its children with parentId; selecting a child shows the entered group", () => {
    const a = rect();
    const b = rect({ x: 200 });
    run({ operation: "group.create", parameters: { objectIds: [a, b] } } as PublicCommand);
    const group = state().document.objects[0] as GroupObject;
    let context = buildEditorContext(state());
    expect(context.objects.map((o) => [o.id, o.parentId])).toEqual([
      [group.id, undefined],
      [a, group.id],
      [b, group.id],
    ]);
    expect(context.objects[0]).toMatchObject({ type: "group", label: "Group", x: 0, y: 0, width: 300, height: 50 });
    expect(context.objects[0].color).toBeUndefined();
    select(b);
    context = buildEditorContext(state());
    expect(context.enteredGroupId).toBe(group.id);
    expect(context.pronounTargets).toEqual([b]);
  });

  it("no image data, path points or icon drawings ever go out", () => {
    run({ operation: "shape.create", parameters: { shape: "path", vertices: [[0, 0], [50, 80], [100, 0]] } } as PublicCommand);
    const json = JSON.stringify(buildEditorContext(state()));
    expect(json).not.toContain("vertices");
    expect(json).not.toContain("data:");
  });

  it("keeps the topmost objects past the limit, but always the selection", () => {
    const first = rect();
    const ids = Array.from({ length: CONTEXT_OBJECT_LIMIT + 9 }, () => rect());
    select(first);
    const { objects } = buildEditorContext(state());
    expect(objects).toHaveLength(CONTEXT_OBJECT_LIMIT);
    expect(objects[0].id).toBe(first);
    expect(objects.at(-1)!.id).toBe(ids.at(-1));
    expect(objects.map((o) => o.id)).not.toContain(ids[0]);
  });
});

describe("pronounTargetsOf ('it')", () => {
  it("is the selection", () => {
    const a = rect();
    const b = rect();
    select(a, b);
    expect(pronounTargetsOf(state())).toEqual([a, b]);
  });

  it("with nothing selected, is the object just created", () => {
    const a = rect();
    expect(state().lastCreatedObjectId).toBe(a);
    expect(pronounTargetsOf(state())).toEqual([a]);
  });

  it("is nothing when the last created object is gone or hidden", () => {
    const a = rect();
    run({ operation: "object.set_visible", parameters: { objectIds: [a], visible: false } } as PublicCommand);
    useEditorStore.setState({ lastCreatedObjectId: a });
    expect(pronounTargetsOf(state())).toEqual([]);
    useEditorStore.setState({ lastCreatedObjectId: "deleted-id" });
    expect(pronounTargetsOf(state())).toEqual([]);
  });

  it("is nothing on an empty page", () => {
    expect(pronounTargetsOf(state())).toEqual([]);
  });
});
