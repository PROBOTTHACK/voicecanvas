import { describe, expect, it } from "vitest";
import type { CanvasDocument, CanvasObject, GroupObject, RectangleObject } from "../../types/document";
import { enteredGroupOf, enterGroupAt, exitGroupSelection, liftCanvasSelection, pressTargetAt, selectionLeafIds, selectionLevelOf } from "./groupSelection";

const rect = (id: string): RectangleObject => ({
  id,
  type: "rectangle",
  x: 0,
  y: 0,
  width: 10,
  height: 10,
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
  fill: "#000000",
  cornerRadius: 0,
});
const group = (id: string, children: CanvasObject[]): GroupObject => ({ id, type: "group", visible: true, locked: false, children });

/** Root: a, G1[b, G2[c, d]], e. */
const doc: CanvasDocument = {
  id: "doc",
  name: "Test",
  width: 1080,
  height: 1080,
  background: "#FFFFFF",
  createdAt: "",
  updatedAt: "",
  assets: {},
  objects: [rect("a"), group("G1", [rect("b"), group("G2", [rect("c"), rect("d")])]), rect("e")],
};

describe("selection levels", () => {
  it("the entered group is the shared parent group of the selection", () => {
    expect(enteredGroupOf(doc, [])).toBeNull();
    expect(enteredGroupOf(doc, ["G1"])).toBeNull();
    expect(enteredGroupOf(doc, ["b", "G2"])).toBe("G1");
    expect(enteredGroupOf(doc, ["c"])).toBe("G2");
    expect(enteredGroupOf(doc, ["c", "a"])).toBeNull();
  });

  it("a click selects the outermost group, or the entered group's child", () => {
    expect(selectionLevelOf(doc, "c", null)).toBe("G1");
    expect(selectionLevelOf(doc, "a", null)).toBe("a");
    expect(selectionLevelOf(doc, "c", "G1")).toBe("G2");
    expect(selectionLevelOf(doc, "b", "G1")).toBe("b");
    expect(selectionLevelOf(doc, "c", "G2")).toBe("c");
    expect(selectionLevelOf(doc, "e", "G2")).toBe("e"); // outside the entered group
  });

  it("selection leaves are in render order", () => {
    expect(selectionLeafIds(doc, ["e", "G1"])).toEqual(["b", "c", "d", "e"]);
    expect(selectionLeafIds(doc, ["G2"])).toEqual(["c", "d"]);
  });

  it("lifting: new groups come in whole, a selected group leaves when one leaf is removed", () => {
    expect(liftCanvasSelection(doc, ["c"], [])).toEqual(["G1"]); // click / marquee touching part of a group
    expect(liftCanvasSelection(doc, ["b", "c", "d", "a"], ["G1"])).toEqual(["G1", "a"]); // Shift+click adds a
    expect(liftCanvasSelection(doc, ["b", "d"], ["G1"])).toEqual([]); // Shift+click removed c
    expect(liftCanvasSelection(doc, ["c", "d", "b"], ["b"])).toEqual(["G2", "b"]); // inside G1
    expect(liftCanvasSelection(doc, [], ["G1"])).toEqual([]);
  });

  it("a press grabs a group anywhere in its box (gaps too); an object above it is still hit on its own", () => {
    const at = (...objects: CanvasObject[]): CanvasDocument => ({ ...doc, objects });
    const box = (id: string, x: number, y: number) => ({ ...rect(id), x, y });
    // G[p (0,0), q (100,100)]: box 0..110; o (50,50) sits above it, z on top far away.
    const scene = at(group("G", [box("p", 0, 0), box("q", 100, 100)]), box("o", 50, 50), box("z", 500, 500));
    expect(pressTargetAt(scene, [], { x: 70, y: 30 }, null)).toBe("G"); // gap inside the group's box
    expect(pressTargetAt(scene, [], { x: 5, y: 5 }, "p")).toBe("G"); // on a child
    expect(pressTargetAt(scene, [], { x: 55, y: 55 }, "o")).toBe("o"); // the object above the group
    expect(pressTargetAt(scene, [], { x: 300, y: 300 }, null)).toBeNull(); // empty page: marquee
    expect(pressTargetAt(scene, [], { x: 505, y: 505 }, "z")).toBe("z");
    // Inside an entered group: its children; outside it, the usual outermost level.
    expect(pressTargetAt(doc, ["b"], { x: 5, y: 5 }, "c")).toBe("G2");
    expect(pressTargetAt(doc, ["b"], { x: 50, y: 50 }, "a")).toBe("a"); // outside every box but a's
    // A hidden group's box grabs nothing.
    const hidden = at({ ...group("H", [box("p", 0, 0), box("q", 100, 100)]), visible: false });
    expect(pressTargetAt(hidden, [], { x: 70, y: 30 }, null)).toBeNull();
  });

  it("double-click enters a selected group; Escape goes back up", () => {
    expect(enterGroupAt(doc, "c", ["G1"])).toEqual(["G2"]);
    expect(enterGroupAt(doc, "c", ["G2"])).toEqual(["c"]);
    expect(enterGroupAt(doc, "c", [])).toBeNull(); // the group isn't selected yet
    expect(enterGroupAt(doc, "a", ["a"])).toBeNull(); // not in a group: e.g. edit text instead
    expect(enterGroupAt(doc, "c", ["c"])).toBeNull(); // already at the leaf
    expect(exitGroupSelection(doc, ["c"])).toEqual(["G2"]);
    expect(exitGroupSelection(doc, ["G2"])).toEqual(["G1"]);
    expect(exitGroupSelection(doc, ["G1"])).toBeNull();
  });
});
