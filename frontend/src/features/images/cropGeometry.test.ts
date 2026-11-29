import { describe, expect, it } from "vitest";
import type { CropRect, ImageObject } from "../../types/document";
import { boxForCrop, clampCrop, cropForFrame, exactBoxForCrop, fullCrop, isFullCrop, isValidCrop } from "./cropGeometry";

const asset = { width: 400, height: 200 };
const image = (extra: Partial<ImageObject> = {}): ImageObject => ({
  id: "i",
  type: "image",
  assetId: "a",
  x: 100,
  y: 100,
  width: 400,
  height: 200,
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
  fill: "transparent",
  ...extra,
});

/** Where a source pixel (sx, sy) of the original lands on the page for this image. */
function pagePoint(img: ImageObject, sx: number, sy: number): { x: number; y: number } {
  const crop = img.crop ?? fullCrop(asset);
  const kx = img.width / crop.width;
  const ky = img.height / crop.height;
  let lx = (sx - (crop.x + crop.width / 2)) * kx;
  let ly = (sy - (crop.y + crop.height / 2)) * ky;
  if (img.flipX) lx = -lx;
  if (img.flipY) ly = -ly;
  const r = (img.rotation * Math.PI) / 180;
  return { x: img.x + img.width / 2 + lx * Math.cos(r) - ly * Math.sin(r), y: img.y + img.height / 2 + lx * Math.sin(r) + ly * Math.cos(r) };
}

const cropped = (img: ImageObject, crop: CropRect): ImageObject => ({ ...img, ...exactBoxForCrop(img, asset, crop), crop });

describe("cropGeometry", () => {
  it.each([
    ["upright", {}],
    ["rotated 37°", { rotation: 37 }],
    ["rotated 90°", { rotation: 90 }],
    ["flipped", { flipX: true, flipY: true }],
    ["flipped and rotated", { flipX: true, rotation: 200 }],
    ["stretched", { width: 800, height: 100 }],
  ] as const)("the content both crops share stays in place: %s", (_name, extra) => {
    const before = image(extra);
    for (const crop of [
      { x: 0, y: 0, width: 200, height: 200 }, // right half cut
      { x: 150, y: 20, width: 100, height: 60 }, // middle piece
      { x: 300, y: 100, width: 100, height: 100 }, // bottom-right corner
    ]) {
      const after = cropped(before, crop);
      const probe = { x: crop.x + crop.width / 3, y: crop.y + crop.height / 4 };
      const a = pagePoint(before, probe.x, probe.y);
      const b = pagePoint(after, probe.x, probe.y);
      expect(b.x).toBeCloseTo(a.x, 9);
      expect(b.y).toBeCloseTo(a.y, 9);
      // The scale is kept: a crop half as wide gives a box half as wide.
      expect(after.width / crop.width).toBeCloseTo(before.width / asset.width, 9);
    }
  });

  it("crop -> reset gives back the original box exactly", () => {
    for (const extra of [{}, { rotation: 37, flipX: true }, { width: 800, height: 100 }]) {
      const original = image(extra);
      const after = cropped(original, { x: 33, y: 17, width: 120, height: 90 });
      const reset = exactBoxForCrop(after, asset, fullCrop(asset));
      expect(reset.x).toBeCloseTo(original.x, 9);
      expect(reset.y).toBeCloseTo(original.y, 9);
      expect(reset.width).toBeCloseTo(original.width, 9);
      expect(reset.height).toBeCloseTo(original.height, 9);
    }
  });

  it("a frame laid over the image maps back to its crop (inverse of the box)", () => {
    const img = image({ rotation: 63, flipY: true, width: 600, height: 200 });
    const crop = { x: 40, y: 30, width: 150, height: 120 };
    const box = exactBoxForCrop(img, asset, crop);
    const back = cropForFrame(img, asset, { cx: box.x + box.width / 2, cy: box.y + box.height / 2, width: box.width, height: box.height });
    for (const key of ["x", "y", "width", "height"] as const) expect(back[key]).toBeCloseTo(crop[key], 9);
    expect(boxForCrop(img, asset, crop)).toEqual({ x: Math.round(box.x * 100) / 100, y: Math.round(box.y * 100) / 100, width: Math.round(box.width * 100) / 100, height: Math.round(box.height * 100) / 100 });
  });

  it("clamping: a moved window is shifted back inside; a resized one is cut at the edges", () => {
    expect(clampCrop({ x: 350, y: -20, width: 100, height: 50 }, asset, "move")).toEqual({ x: 300, y: 0, width: 100, height: 50 });
    expect(clampCrop({ x: 350, y: -20, width: 100, height: 50 }, asset, "resize")).toEqual({ x: 350, y: 0, width: 50, height: 30 });
    expect(clampCrop({ x: 10, y: 10, width: 0.2, height: 0 }, asset, "resize")).toEqual({ x: 10, y: 10, width: 1, height: 1 });
    expect(clampCrop({ x: -5, y: 0, width: 600, height: 300 }, asset, "move")).toEqual({ x: 0, y: 0, width: 400, height: 200 });
  });

  it("validity and full crops", () => {
    expect(isValidCrop({ x: 0, y: 0, width: 400, height: 200 }, asset)).toBe(true);
    expect(isValidCrop({ x: 1, y: 0, width: 400, height: 200 }, asset)).toBe(false);
    expect(isValidCrop({ x: 0, y: 0, width: 0.5, height: 10 }, asset)).toBe(false);
    expect(isValidCrop({ x: Number.NaN, y: 0, width: 10, height: 10 }, asset)).toBe(false);
    expect(isFullCrop(fullCrop(asset), asset)).toBe(true);
    expect(isFullCrop({ x: 0, y: 0, width: 399, height: 200 }, asset)).toBe(false);
  });
});
