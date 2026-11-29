import { describe, expect, it, vi } from "vitest";
import type { IconObject, ImageObject, LineObject, PathObject, StarObject } from "../../types/document";
import { createFabricObject } from "./objectMapping";
import { drawingSegments } from "./shapes";

// A decoded 400 x 300 image for the image shape (the real cache needs a browser decode).
vi.mock("./imageCache", () => ({
  drawableImage: (id: string) => (id === "a1" ? { src: "data:image/png;base64,AAAA", naturalWidth: 400, naturalHeight: 300 } : null),
  syncImages: () => {},
  onImageLoaded: () => () => {},
}));

const base = { x: 100, y: 50, width: 200, height: 120, rotation: 0, opacity: 1, visible: true, locked: false };
const svgOf = (object: Parameters<typeof createFabricObject>[0]) => createFabricObject(object)!.toSVG();
/** Attributes of every `<tag ...>` in the markup, in order (unit tests run without a DOM). */
const elements = (markup: string, tag: string) =>
  Array.from(markup.matchAll(new RegExp(`<${tag}\\s([^>]*?)/?>`, "g")), (match) =>
    Object.fromEntries(Array.from(match[1].matchAll(/([\w:-]+)="([^"]*)"/g), (attr) => [attr[1], attr[2]])),
  );
const first = (markup: string, tag: string) => elements(markup, tag)[0];
const tags = (markup: string) => Array.from(markup.matchAll(/<(\w+)\s/g), (match) => match[1]);

describe("SVG of the custom shapes (export)", () => {
  it("a star is a polygon of its outline, with Fabric's fill and stroke, rotated in the wrapper", () => {
    const star: StarObject = { ...base, id: "s", type: "star", points: 5, innerRadius: 0.4, fill: "#EAB308", rotation: 30, opacity: 0.5 };
    const markup = svgOf(star);
    const polygon = first(markup, "polygon");
    expect(polygon.points.split(" ")).toHaveLength(10);
    expect(polygon.style).toMatch(/fill: rgb\(234,179,8\)/);
    expect(polygon.style).toMatch(/opacity: 0\.5/);
    expect(markup).toMatch(/<g transform="matrix\(0\.866/);
  });

  it("a line is a <line> in its color, width and dash; the wrapper carries only opacity", () => {
    const line: LineObject = { ...base, id: "l", type: "line", height: 6, fill: "transparent", stroke: "#E11D48", strokeWidth: 6, strokeStyle: "dashed" };
    const element = first(svgOf(line), "line");
    expect([element.x1, element.x2, element.stroke, element["stroke-width"]]).toEqual(["-100", "100", "#E11D48", "6"]);
    expect(element["stroke-dasharray"]).toBeTruthy();
    expect(element.style).toBe("opacity: 1;");
  });

  it("a drawing is the same smoothed path as on canvas, unfilled", () => {
    const path: PathObject = { ...base, id: "p", type: "path", fill: "transparent", vertices: [[0, 0], [0.5, 1], [1, 0]], stroke: "#000000", strokeWidth: 4 };
    const element = first(svgOf(path), "path");
    expect(element.d).toBe("M -100 -60 Q 0 60 50 0 L 100 -60");
    expect([element.fill, element["stroke-width"], element["stroke-linejoin"]]).toEqual(["none", "4", "round"]);
    expect(drawingSegments([[0.5, 0.5], [0.5, 0.5]], 10, 10)).toEqual([{ kind: "M", x: 0, y: 0 }, { kind: "L", x: 0, y: 0 }]);
  });

  it("an image embeds its data URL; a crop is a nested svg whose viewBox is the crop", () => {
    const image: ImageObject = { ...base, id: "i", type: "image", fill: "transparent", assetId: "a1" };
    const whole = first(svgOf(image), "image");
    expect([whole.href, whole.width, whole.preserveAspectRatio]).toEqual(["data:image/png;base64,AAAA", "200", "none"]);
    const cropped = svgOf({ ...image, crop: { x: 50, y: 25, width: 200, height: 120 } });
    const frame = first(cropped, "svg");
    expect([frame.viewBox, frame.width, frame.height, frame.x]).toEqual(["50 25 200 120", "200", "120", "-100"]);
    expect(first(cropped, "image").width).toBe("400");
    expect(tags(cropped)).toEqual(["g", "svg", "image"]);
    expect(elements(svgOf({ ...image, assetId: "missing" }), "image")).toEqual([]);
  });

  it("an icon draws its nodes on the 24-unit grid with its color and weight; filled dots filled; attributes escaped", () => {
    const icon: IconObject = {
      ...base,
      id: "c",
      type: "icon",
      width: 48,
      height: 48,
      fill: "transparent",
      icon: "x",
      color: "#FF0000",
      lineWeight: 2.5,
      nodes: [
        { tag: "path", d: "M5 12h14" },
        { tag: "circle", cx: 12, cy: 12, r: 1, filled: true },
        { tag: "rect", x: 3, y: 3, width: 18, height: 18, rx: 2 },
        { tag: "polygon", points: "1,2 3,4 5,6" },
      ],
    };
    const markup = svgOf(icon);
    const grid = elements(markup, "g")[2];
    expect(grid.transform).toBe("scale(2 2) translate(-12 -12)");
    expect([grid.stroke, grid["stroke-width"], grid.fill, grid["stroke-linecap"]]).toEqual(["#FF0000", "2.5", "none", "round"]);
    expect(tags(markup)).toEqual(["g", "g", "g", "path", "circle", "rect", "polygon"]);
    expect(first(markup, "circle").fill).toBe("#FF0000");
    expect(first(markup, "rect").rx).toBe("2");
    expect(svgOf({ ...icon, color: '"><script>' } as IconObject)).not.toContain("<script>");
  });
});
