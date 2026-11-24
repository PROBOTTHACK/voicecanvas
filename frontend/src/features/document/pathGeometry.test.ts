import { describe, expect, it } from "vitest";
import { pathBox, simplifyPath, type Vertex } from "./pathGeometry";

describe("simplifyPath (Ramer-Douglas-Peucker)", () => {
  it("keeps both ends and drops collinear points", () => {
    const line: Vertex[] = Array.from({ length: 50 }, (_, i) => [i * 2, i]);
    expect(simplifyPath(line)).toEqual([
      [0, 0],
      [98, 49],
    ]);
  });

  it("keeps corners farther than the tolerance", () => {
    const corner: Vertex[] = [
      [0, 0],
      [5, 0.1],
      [10, 0],
      [10, 5],
      [10, 10],
    ];
    expect(simplifyPath(corner)).toEqual([
      [0, 0],
      [10, 0],
      [10, 10],
    ]);
  });

  it("is deterministic (same input, same output) and handles tiny inputs", () => {
    const wiggle: Vertex[] = Array.from({ length: 300 }, (_, i) => [i, Math.sin(i / 7) * 20]);
    expect(simplifyPath(wiggle)).toEqual(simplifyPath(wiggle));
    expect(simplifyPath(wiggle).length).toBeLessThan(wiggle.length);
    expect(simplifyPath([[1, 2]])).toEqual([[1, 2]]);
  });

  it("handles the longest accepted stroke (worst case: every point kept) quickly, without recursion limits", () => {
    const zigzag: Vertex[] = Array.from({ length: 5000 }, (_, i) => [i, (i % 2) * 3]); // PATH_MAX_POINTS
    const start = performance.now();
    expect(simplifyPath(zigzag)).toHaveLength(5000);
    expect(performance.now() - start).toBeLessThan(2000);
  });
});

describe("pathBox", () => {
  it("bounding box and points relative to it", () => {
    const box = pathBox([
      [100, 200],
      [300, 250],
      [200, 400],
    ]);
    expect(box).toEqual({
      x: 100,
      y: 200,
      width: 200,
      height: 200,
      vertices: [
        [0, 0],
        [1, 0.25],
        [0.5, 1],
      ],
    });
  });

  it("a click without movement is a 1x1 dot centered on the point", () => {
    expect(
      pathBox([
        [50, 60],
        [50, 60],
      ]),
    ).toEqual({
      x: 49.5,
      y: 59.5,
      width: 1,
      height: 1,
      vertices: [
        [0.5, 0.5],
        [0.5, 0.5],
      ],
    });
  });

  it("a perfectly horizontal stroke gets a 1 px tall box", () => {
    const box = pathBox([
      [0, 10],
      [80, 10],
    ]);
    expect(box).toMatchObject({ height: 1, y: 9.5, width: 80 });
    expect(box.vertices.map((v) => v[1])).toEqual([0.5, 0.5]);
  });
});
