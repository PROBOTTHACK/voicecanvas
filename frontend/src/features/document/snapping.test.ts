import { describe, expect, it } from "vitest";
import type { CanvasDocument, CanvasObject, GroupObject, RectangleObject } from "../../types/document";
import { snapEdge, snapLines, snapMove, snapOffset } from "./snapping";

const rect = (id: string, x: number, y: number, width = 100, height = 50, extra: Partial<RectangleObject> = {}): RectangleObject => ({
  id,
  type: "rectangle",
  x,
  y,
  width,
  height,
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
  fill: "#000000",
  cornerRadius: 0,
  ...extra,
});
const group = (id: string, children: CanvasObject[]): GroupObject => ({ id, type: "group", visible: true, locked: false, children });
const doc = (...objects: CanvasObject[]): CanvasDocument => ({
  id: "doc",
  name: "Test",
  width: 1000,
  height: 800,
  background: "#FFFFFF",
  createdAt: "",
  updatedAt: "",
  assets: {},
  objects,
});

describe("snapLines", () => {
  it("the page edges and center, plus the edges and centers of other visible objects", () => {
    const lines = snapLines(doc(rect("a", 100, 200), rect("m", 600, 600), rect("h", 50, 50, 10, 10, { visible: false })), ["m"], null);
    expect(lines.x).toEqual([0, 100, 150, 200, 500, 1000]);
    expect(lines.y).toEqual([0, 200, 225, 250, 400, 800]);
  });

  it("a group is one box; a group holding a moving leaf is not a candidate", () => {
    const d = doc(group("G", [rect("a", 100, 100), rect("b", 300, 300)]), rect("m", 700, 700));
    expect(snapLines(d, ["m"], null).x).toEqual([0, 100, 250, 400, 500, 1000]);
    expect(snapLines(d, ["a"], null).x).toEqual([0, 500, 700, 750, 800, 1000]);
  });

  it("inside an entered group: its other children plus the page", () => {
    const d = doc(group("G", [rect("a", 100, 100), rect("b", 300, 300)]), rect("z", 700, 700));
    expect(snapLines(d, ["a"], "G").x).toEqual([0, 300, 350, 400, 500, 1000]);
  });
});

describe("snapping math", () => {
  it("nearest line within the threshold; ties keep the leading edge, then the lower line", () => {
    expect(snapOffset([103], [100, 110], 6)).toBe(-3);
    expect(snapOffset([103], [100], 2)).toBeNull();
    expect(snapOffset([10, 20], [12, 22], 6)).toBe(2); // tie: first value wins
    expect(snapOffset([5], [0, 10], 6)).toBe(-5); // tie: lower line wins
  });

  it("snapMove: each axis on its own, with guides for every line touched", () => {
    const lines = { x: [0, 100, 500], y: [0, 300] };
    const { dx, dy, guides } = snapMove({ left: 97, top: 40, right: 197, bottom: 90 }, lines, 6);
    expect([dx, dy]).toEqual([3, 0]);
    expect(guides).toEqual({ x: [100], y: [] });
    // Center line: a 100-wide box centered at 497 snaps its center to 500.
    expect(snapMove({ left: 447, top: 0, right: 547, bottom: 10 }, lines, 6)).toMatchObject({ dx: 3, dy: 0, guides: { x: [500], y: [0] } });
    expect(snapMove({ left: 300, top: 150, right: 350, bottom: 160 }, lines, 6)).toEqual({ dx: 0, dy: 0, guides: { x: [], y: [] } });
  });

  it("snapEdge", () => {
    expect(snapEdge(498, [500], 6)).toEqual({ value: 500, guide: 500 });
    expect(snapEdge(480, [500], 6)).toEqual({ value: 480, guide: null });
  });
});
