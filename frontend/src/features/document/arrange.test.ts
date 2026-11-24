import { describe, expect, it } from "vitest";
import {
  alignOffsets,
  bringToFront,
  dropIndex,
  distributeOffsets,
  moveBackward,
  moveForward,
  moveTo,
  sendToBack,
  unionBounds,
  visualBounds,
} from "./arrange";

const set = (...ids: string[]) => new Set(ids);
const ORDER = ["a", "b", "c", "d", "e"]; // bottom -> top

describe("layer order", () => {
  it("bring to front / send to back keep the targets' relative order", () => {
    expect(bringToFront(ORDER, set("b", "d"))).toEqual(["a", "c", "e", "b", "d"]);
    expect(sendToBack(ORDER, set("d", "b"))).toEqual(["b", "d", "a", "c", "e"]);
  });

  it("move forward: one step past the next non-target; blocks move together; top stays", () => {
    expect(moveForward(ORDER, set("b"))).toEqual(["a", "c", "b", "d", "e"]);
    expect(moveForward(ORDER, set("b", "c"))).toEqual(["a", "d", "b", "c", "e"]);
    expect(moveForward(ORDER, set("a", "c"))).toEqual(["b", "a", "d", "c", "e"]);
    expect(moveForward(ORDER, set("e"))).toEqual(ORDER);
    expect(moveForward(ORDER, set("d", "e"))).toEqual(ORDER);
  });

  it("move backward mirrors move forward", () => {
    expect(moveBackward(ORDER, set("d"))).toEqual(["a", "b", "d", "c", "e"]);
    expect(moveBackward(ORDER, set("c", "d"))).toEqual(["a", "c", "d", "b", "e"]);
    expect(moveBackward(ORDER, set("a"))).toEqual(ORDER);
  });

  it("move to an exact final index", () => {
    expect(moveTo(ORDER, "a", 4)).toEqual(["b", "c", "d", "e", "a"]);
    expect(moveTo(ORDER, "e", 0)).toEqual(["e", "a", "b", "c", "d"]);
    expect(moveTo(ORDER, "c", 1)).toEqual(["a", "c", "b", "d", "e"]);
    expect(moveTo(ORDER, "c", 2)).toEqual(ORDER);
  });
});

describe("visual bounds", () => {
  it("unrotated: the box itself", () => {
    expect(visualBounds({ x: 10, y: 20, width: 100, height: 50, rotation: 0 })).toEqual({ left: 10, top: 20, right: 110, bottom: 70 });
  });

  it("rotated 90°: width and height swap about the center", () => {
    const b = visualBounds({ x: 0, y: 0, width: 100, height: 50, rotation: 90 });
    expect(b.left).toBeCloseTo(25, 9);
    expect(b.right).toBeCloseTo(75, 9);
    expect(b.top).toBeCloseTo(-25, 9);
    expect(b.bottom).toBeCloseTo(75, 9);
  });

  it("rotated 45°: the diagonal extent", () => {
    const b = visualBounds({ x: 0, y: 0, width: 100, height: 100, rotation: 45 });
    expect(b.right - b.left).toBeCloseTo(100 * Math.SQRT2, 9);
  });

  it("union", () => {
    expect(unionBounds([{ left: 0, top: 5, right: 10, bottom: 20 }, { left: -3, top: 8, right: 4, bottom: 30 }])).toEqual({ left: -3, top: 5, right: 10, bottom: 30 });
  });
});

describe("align", () => {
  const objects = [
    { x: 10, y: 10, width: 100, height: 40, rotation: 0 },
    { x: 200, y: 100, width: 50, height: 80, rotation: 0 },
  ];
  const ref = unionBounds(objects.map(visualBounds)); // 10..250 x 10..180

  it.each([
    ["left", [{ dx: 0, dy: 0 }, { dx: -190, dy: 0 }]],
    ["right", [{ dx: 140, dy: 0 }, { dx: 0, dy: 0 }]],
    ["center", [{ dx: 70, dy: 0 }, { dx: -95, dy: 0 }]],
    ["top", [{ dx: 0, dy: 0 }, { dx: 0, dy: -90 }]],
    ["bottom", [{ dx: 0, dy: 130 }, { dx: 0, dy: 0 }]],
    ["middle", [{ dx: 0, dy: 65 }, { dx: 0, dy: -45 }]],
  ] as const)("%s", (alignment, expected) => {
    expect(alignOffsets(objects, alignment, ref)).toEqual(expected);
  });

  it("uses the rotated bounds", () => {
    const rotated = { x: 0, y: 0, width: 100, height: 50, rotation: 90 }; // visual left = 25
    expect(alignOffsets([rotated], "left", { left: 0, top: 0, right: 1080, bottom: 1080 })[0].dx).toBeCloseTo(-25, 9);
  });
});

describe("distribute", () => {
  it("equal gaps between visual bounds; first and last stay; any input order", () => {
    const objects = [
      { x: 500, y: 0, width: 100, height: 10, rotation: 0 }, // last
      { x: 0, y: 0, width: 50, height: 10, rotation: 0 }, // first
      { x: 100, y: 0, width: 150, height: 10, rotation: 0 },
    ];
    const offsets = distributeOffsets(objects, "horizontal");
    expect(offsets[0]).toEqual({ dx: 0, dy: 0 });
    expect(offsets[1]).toEqual({ dx: 0, dy: 0 });
    // span 0..600, sizes 300 -> gap 150: the middle one goes to 200
    expect(offsets[2]).toEqual({ dx: 100, dy: 0 });
  });

  it("vertical and with rotated objects", () => {
    const objects = [
      { x: 0, y: 0, width: 10, height: 100, rotation: 0 },
      { x: 0, y: 150, width: 100, height: 20, rotation: 90 }, // visual height 100, top 110
      { x: 0, y: 400, width: 10, height: 100, rotation: 0 },
    ];
    const offsets = distributeOffsets(objects, "vertical");
    // span 0..500, sizes 300 -> gap 100: middle top goes to 200
    expect(offsets[1].dy).toBeCloseTo(90, 9);
    expect(offsets[1].dx).toBe(0);
  });
});

describe("dropIndex (Layers drag-and-drop, topmost listed first)", () => {
  it("above = just in front of the target, below = just behind it", () => {
    // ORDER bottom->top: a b c d e; panel shows e d c b a
    expect(moveTo(ORDER, "a", dropIndex(ORDER, "a", "d", "above"))).toEqual(["b", "c", "d", "a", "e"]);
    expect(moveTo(ORDER, "a", dropIndex(ORDER, "a", "d", "below"))).toEqual(["b", "c", "a", "d", "e"]);
    expect(moveTo(ORDER, "e", dropIndex(ORDER, "e", "a", "below"))).toEqual(["e", "a", "b", "c", "d"]);
    expect(moveTo(ORDER, "b", dropIndex(ORDER, "b", "e", "above"))).toEqual(["a", "c", "d", "e", "b"]);
    expect(moveTo(ORDER, "c", dropIndex(ORDER, "c", "b", "above"))).toEqual(ORDER); // already there
  });
});
