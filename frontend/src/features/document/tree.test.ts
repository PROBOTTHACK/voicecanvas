import { describe, expect, it } from "vitest";
import type { CanvasDocument, CanvasObject, GroupObject, RectangleObject } from "../../types/document";
import {
  allObjects,
  ancestorsOf,
  effectiveLocked,
  effectiveVisible,
  findLeaf,
  findObject,
  flattenLeaves,
  groupBounds,
  isWithin,
  mapLeaves,
  mapObjectLeaves,
  objectBounds,
  parentOf,
  removeObjects,
  replaceObject,
  replaceObjects,
  setChildren,
  siblingsOf,
  walkObjects,
} from "./tree";

const rect = (id: string, x: number, y: number, width = 10, height = 10, rotation = 0): RectangleObject => ({
  id,
  type: "rectangle",
  x,
  y,
  width,
  height,
  rotation,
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

/** Root: a, G1[b, G2[c, d]], e (bottom to top). */
function doc(): CanvasDocument {
  return {
    id: "doc",
    name: "Test",
    width: 1080,
    height: 1080,
    background: "#FFFFFF",
    createdAt: "",
    updatedAt: "",
    assets: {},
    objects: [rect("a", 0, 0), group("G1", [rect("b", 100, 100), group("G2", [rect("c", 200, 200), rect("d", 300, 300, 20, 40)])]), rect("e", 500, 500)],
  };
}

describe("tree lookups", () => {
  it("walks parents first, bottom to top, with parent and depth", () => {
    const seen: string[] = [];
    walkObjects(doc().objects, (object, parent, depth) => seen.push(`${object.id}:${parent?.id ?? "-"}:${depth}`));
    expect(seen).toEqual(["a:-:0", "G1:-:0", "b:G1:1", "G2:G1:1", "c:G2:2", "d:G2:2", "e:-:0"]);
    expect(allObjects(doc()).map((o) => o.id)).toEqual(["a", "G1", "b", "G2", "c", "d", "e"]);
  });

  it("finds objects anywhere, leaves only with findLeaf", () => {
    const d = doc();
    expect(findObject(d, "c")?.id).toBe("c");
    expect(findObject(d, "G2")?.type).toBe("group");
    expect(findObject(d, "zzz")).toBeUndefined();
    expect(findLeaf(d, "G2")).toBeUndefined();
    expect(findLeaf(d, "d")?.id).toBe("d");
  });

  it("parent, siblings and ancestors", () => {
    const d = doc();
    expect(parentOf(d, "a")).toBeNull();
    expect(parentOf(d, "c")?.id).toBe("G2");
    expect(parentOf(d, "zzz")).toBeUndefined();
    expect(siblingsOf(d, "b")?.map((o) => o.id)).toEqual(["b", "G2"]);
    expect(siblingsOf(d, "e")).toBe(d.objects);
    expect(siblingsOf(d, "zzz")).toBeUndefined();
    expect(ancestorsOf(d, "d").map((g) => g.id)).toEqual(["G1", "G2"]);
    expect(ancestorsOf(d, "a")).toEqual([]);
    expect(isWithin(d, "d", "G1")).toBe(true);
    expect(isWithin(d, "G1", "G1")).toBe(true);
    expect(isWithin(d, "a", "G1")).toBe(false);
  });

  it("flattens leaves in render order from a document, a list or one object", () => {
    const d = doc();
    expect(flattenLeaves(d).map((o) => o.id)).toEqual(["a", "b", "c", "d", "e"]);
    expect(flattenLeaves(d.objects[1]).map((o) => o.id)).toEqual(["b", "c", "d"]);
    expect(flattenLeaves([d.objects[0], d.objects[2]]).map((o) => o.id)).toEqual(["a", "e"]);
    expect(flattenLeaves(d.objects[0]).map((o) => o.id)).toEqual(["a"]);
  });
});

describe("tree edits keep unchanged references", () => {
  it("replaceObjects deep in the tree; same document when nothing matches", () => {
    const d = doc();
    const next = replaceObjects(d, new Map([["c", rect("c", 1, 2)]]));
    expect(findLeaf(next, "c")).toMatchObject({ x: 1, y: 2 });
    expect(next.objects[0]).toBe(d.objects[0]);
    expect(next.objects[2]).toBe(d.objects[2]);
    expect(next.objects[1]).not.toBe(d.objects[1]);
    expect((next.objects[1] as GroupObject).children[0]).toBe((d.objects[1] as GroupObject).children[0]);
    expect(replaceObjects(d, new Map([["zzz", rect("zzz", 0, 0)]]))).toBe(d);
    expect(replaceObjects(d, new Map())).toBe(d);
    expect(findLeaf(replaceObject(d, "e", rect("e", 9, 9)), "e")?.x).toBe(9);
  });

  it("mapLeaves and mapObjectLeaves", () => {
    const d = doc();
    const shifted = mapLeaves(d, (leaf) => (leaf.id === "d" ? { ...leaf, x: leaf.x + 1 } : leaf));
    expect(findLeaf(shifted, "d")?.x).toBe(301);
    expect(shifted.objects[0]).toBe(d.objects[0]);
    expect(mapLeaves(d, (leaf) => leaf)).toBe(d);
    const g1 = d.objects[1];
    const moved = mapObjectLeaves(g1, (leaf) => ({ ...leaf, y: leaf.y + 5 }));
    expect(flattenLeaves(moved).map((leaf) => leaf.y)).toEqual([105, 205, 305]);
    expect(mapObjectLeaves(g1, (leaf) => leaf)).toBe(g1);
  });

  it("removeObjects drops whole groups and groups left empty", () => {
    const d = doc();
    expect(flattenLeaves(removeObjects(d, new Set(["G2"]))).map((o) => o.id)).toEqual(["a", "b", "e"]);
    const emptied = removeObjects(d, new Set(["c", "d"]));
    expect(findObject(emptied, "G2")).toBeUndefined();
    expect(findObject(emptied, "G1")).toBeDefined();
    expect(allObjects(removeObjects(d, new Set(["b", "c", "d"]))).map((o) => o.id)).toEqual(["a", "e"]);
    expect(removeObjects(d, new Set(["zzz"]))).toBe(d);
  });

  it("setChildren replaces a parent's list or the root", () => {
    const d = doc();
    const g2 = findObject(d, "G2") as GroupObject;
    const swapped = setChildren(d, "G2", [...g2.children].reverse());
    expect(flattenLeaves(swapped).map((o) => o.id)).toEqual(["a", "b", "d", "c", "e"]);
    expect(setChildren(d, null, [...d.objects].reverse()).objects.map((o) => o.id)).toEqual(["e", "G1", "a"]);
    expect(setChildren(d, "a", [])).toBe(d); // not a group
  });
});

describe("computed group bounds and inherited state", () => {
  it("group bounds are the union of the leaves' visual bounds", () => {
    const d = doc();
    expect(groupBounds(d.objects[1] as GroupObject)).toEqual({ left: 100, top: 100, right: 320, bottom: 340 });
    // A leaf rotated 90° contributes its rotated box.
    const rotated = group("R", [rect("r", 0, 0, 100, 20, 90), rect("s", 200, 0)]);
    expect(groupBounds(rotated)).toEqual({ left: 40, top: -40, right: 210, bottom: 60 });
    expect(objectBounds(rect("q", 5, 6, 7, 8))).toEqual({ left: 5, top: 6, right: 12, bottom: 14 });
  });

  it("locked and hidden are inherited from containing groups", () => {
    let d = doc();
    expect(effectiveLocked(d, "c")).toBe(false);
    d = replaceObject(d, "G1", { ...(d.objects[1] as GroupObject), locked: true });
    expect(effectiveLocked(d, "c")).toBe(true);
    expect(effectiveLocked(d, "a")).toBe(false);
    expect(effectiveVisible(d, "c")).toBe(true);
    d = replaceObject(d, "G2", { ...(findObject(d, "G2") as GroupObject), visible: false });
    expect(effectiveVisible(d, "c")).toBe(false);
    expect(effectiveVisible(d, "b")).toBe(true);
    expect(effectiveVisible(d, "zzz")).toBe(false);
    expect(effectiveLocked(d, "zzz")).toBe(false);
  });
});
