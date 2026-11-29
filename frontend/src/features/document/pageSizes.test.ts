import { describe, expect, it } from "vitest";
import { ALL_PAGE_SIZES, PAGE_SIZE_CATEGORIES, checkPageSide, findPageSize, matchPreset, orientationOf, swapOrientation } from "./pageSizes";

describe("page size presets", () => {
  it("have the agreed sizes, unique ids, and every side within the page limits", () => {
    const sizes = Object.fromEntries(ALL_PAGE_SIZES.map((size) => [size.id, [size.width, size.height]]));
    expect(sizes).toMatchObject({
      "instagram-post": [1080, 1080],
      "instagram-portrait": [1080, 1350],
      story: [1080, 1920],
      "facebook-post": [1200, 630],
      "youtube-thumbnail": [1280, 720],
      a4: [794, 1123],
      a3: [1123, 1587],
      a5: [559, 794],
      letter: [816, 1056],
      postcard: [576, 384],
      "presentation-16-9": [1920, 1080],
      "ratio-4-5": [1080, 1350],
      "ratio-9-16": [1080, 1920],
      "ratio-16-9": [1920, 1080],
      "ratio-3-2": [1620, 1080],
    });
    expect(new Set(ALL_PAGE_SIZES.map((size) => size.id)).size).toBe(ALL_PAGE_SIZES.length);
    expect(ALL_PAGE_SIZES.every((size) => checkPageSide(size.width, "width").ok && checkPageSide(size.height, "height").ok)).toBe(true);
    expect(PAGE_SIZE_CATEGORIES.map((category) => category.id)).toEqual(["social", "print", "presentation", "ratios"]);
  });

  it("matches a size to its named preset, the exact orientation first", () => {
    expect(matchPreset(1080, 1080)?.size.id).toBe("instagram-post");
    expect(matchPreset(1920, 1080)).toEqual({ size: findPageSize("presentation-16-9"), rotated: false });
    expect(matchPreset(1123, 794)).toEqual({ size: findPageSize("a4"), rotated: true });
    expect(matchPreset(1000, 1001)).toBeUndefined();
  });

  it("orientation helpers and side checks", () => {
    expect(swapOrientation({ id: "a4", width: 794, height: 1123 })).toEqual({ id: "a4", width: 1123, height: 794 });
    expect([orientationOf({ width: 2, height: 1 }), orientationOf({ width: 1, height: 2 }), orientationOf({ width: 3, height: 3 })]).toEqual(["landscape", "portrait", "square"]);
    expect(checkPageSide(16, "width")).toEqual({ ok: true, value: 16 });
    expect(checkPageSide(undefined, "height")).toEqual({ ok: false, message: "Tell me the page's height." });
    expect(checkPageSide(Number.NaN, "width")).toEqual({ ok: false, message: "The page's width must be a number." });
  });
});
