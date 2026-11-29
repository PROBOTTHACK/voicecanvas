import { describe, expect, it } from "vitest";
import type { CanvasObject, GroupObject, RectangleObject } from "../../types/document";
import { layerRows } from "./layerRows";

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
const group = (id: string, children: CanvasObject[], extra: Partial<GroupObject> = {}): GroupObject => ({
  id,
  type: "group",
  visible: true,
  locked: false,
  children,
  ...extra,
});

/** Root (bottom to top): a, G1[b, G2[c, d]], e. */
const objects: CanvasObject[] = [rect("a"), group("G1", [rect("b"), group("G2", [rect("c"), rect("d")])]), rect("e")];

describe("layerRows", () => {
  it("lists topmost first at every level, children under their group, indented", () => {
    const rows = layerRows(objects, new Set());
    expect(rows.map((row) => `${"  ".repeat(row.depth)}${row.object.id}`)).toEqual(["e", "G1", "  G2", "    d", "    c", "  b", "a"]);
    expect(rows.find((row) => row.object.id === "c")).toMatchObject({ parentId: "G2", siblingOrder: ["c", "d"] });
    expect(rows.find((row) => row.object.id === "e")).toMatchObject({ parentId: null, siblingOrder: ["a", "G1", "e"] });
    expect(rows.find((row) => row.object.id === "G1")?.expanded).toBe(true);
  });

  it("collapsed groups hide their children", () => {
    expect(layerRows(objects, new Set(["G2"])).map((row) => row.object.id)).toEqual(["e", "G1", "G2", "b", "a"]);
    expect(layerRows(objects, new Set(["G1"])).map((row) => row.object.id)).toEqual(["e", "G1", "a"]);
  });

  it("marks rows hidden or locked through a group", () => {
    const rows = layerRows([group("G", [rect("x")], { visible: false, locked: true }), rect("y")], new Set());
    expect(rows.find((row) => row.object.id === "x")).toMatchObject({ hiddenByGroup: true, lockedByGroup: true });
    expect(rows.find((row) => row.object.id === "G")).toMatchObject({ hiddenByGroup: false, lockedByGroup: false });
  });
});
