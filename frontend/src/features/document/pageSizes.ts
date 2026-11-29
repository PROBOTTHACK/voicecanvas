/*
 * Page size presets (EX-15). Pure data, Fabric-free. Sizes are CSS pixels;
 * print sizes use 96 px per inch (the numbers Canva shows), so an A4 page is
 * 794 × 1123 and a 3× export is about 288 dpi.
 */

export interface PageSize {
  id: string;
  label: string;
  width: number;
  height: number;
}

export interface PageSizeCategory {
  id: "social" | "print" | "presentation" | "ratios";
  label: string;
  sizes: readonly PageSize[];
}

/** Smallest and largest page side the editor accepts (px). */
export const PAGE_MIN_SIDE = 16;
export const PAGE_MAX_SIDE = 10000;

/** A page side (untrusted input) as whole px in range, or a user-facing reason it isn't one. */
export function checkPageSide(value: unknown, subject: "width" | "height"): { ok: true; value: number } | { ok: false; message: string } {
  if (value === undefined || value === "") return { ok: false, message: `Tell me the page's ${subject}.` };
  if (typeof value !== "number" || !Number.isFinite(value)) return { ok: false, message: `The page's ${subject} must be a number.` };
  if (!Number.isInteger(value)) return { ok: false, message: `The page's ${subject} must be a whole number of pixels.` };
  if (value < PAGE_MIN_SIDE) return { ok: false, message: `The page's ${subject} must be at least ${PAGE_MIN_SIDE} px.` };
  if (value > PAGE_MAX_SIDE) return { ok: false, message: `The page's ${subject} can't be more than ${PAGE_MAX_SIDE} px.` };
  return { ok: true, value };
}

const ratio = (w: number, h: number): PageSize => {
  const short = 1080;
  const [width, height] = w >= h ? [Math.round((short * w) / h), short] : [short, Math.round((short * h) / w)];
  return { id: `ratio-${w}-${h}`, label: `${w}:${h}`, width, height };
};

export const PAGE_SIZE_CATEGORIES: readonly PageSizeCategory[] = [
  {
    id: "social",
    label: "Social",
    sizes: [
      { id: "instagram-post", label: "Instagram post", width: 1080, height: 1080 },
      { id: "instagram-portrait", label: "Instagram portrait (4:5)", width: 1080, height: 1350 },
      { id: "story", label: "Instagram / Facebook story, Reel", width: 1080, height: 1920 },
      { id: "tiktok", label: "TikTok video", width: 1080, height: 1920 },
      { id: "facebook-post", label: "Facebook post", width: 1200, height: 630 },
      { id: "facebook-cover", label: "Facebook cover", width: 1640, height: 624 },
      { id: "x-post", label: "X post", width: 1600, height: 900 },
      { id: "x-header", label: "X header", width: 1500, height: 500 },
      { id: "linkedin-post", label: "LinkedIn post", width: 1200, height: 1200 },
      { id: "linkedin-banner", label: "LinkedIn banner", width: 1584, height: 396 },
      { id: "youtube-thumbnail", label: "YouTube thumbnail", width: 1280, height: 720 },
      { id: "youtube-banner", label: "YouTube banner", width: 2560, height: 1440 },
      { id: "pinterest-pin", label: "Pinterest pin", width: 1000, height: 1500 },
    ],
  },
  {
    id: "print",
    label: "Print",
    sizes: [
      { id: "a5", label: "A5", width: 559, height: 794 },
      { id: "a4", label: "A4", width: 794, height: 1123 },
      { id: "a3", label: "A3", width: 1123, height: 1587 },
      { id: "letter", label: "US Letter", width: 816, height: 1056 },
      { id: "legal", label: "US Legal", width: 816, height: 1344 },
      { id: "postcard", label: "Postcard (6 × 4 in)", width: 576, height: 384 },
      { id: "flyer", label: "Flyer (5 × 7 in)", width: 480, height: 672 },
      { id: "poster", label: "Poster (18 × 24 in)", width: 1728, height: 2304 },
      { id: "business-card", label: "Business card (3.5 × 2 in)", width: 336, height: 192 },
    ],
  },
  {
    id: "presentation",
    label: "Presentation",
    sizes: [
      { id: "presentation-16-9", label: "Presentation (16:9)", width: 1920, height: 1080 },
      { id: "presentation-4-3", label: "Presentation (4:3)", width: 1024, height: 768 },
    ],
  },
  {
    id: "ratios",
    label: "Ratios",
    sizes: [ratio(1, 1), ratio(4, 5), ratio(3, 4), ratio(2, 3), ratio(9, 16), ratio(16, 9), ratio(3, 2), ratio(4, 3)],
  },
];

export const ALL_PAGE_SIZES: readonly PageSize[] = PAGE_SIZE_CATEGORIES.flatMap((category) => category.sizes);

export function findPageSize(id: string): PageSize | undefined {
  return ALL_PAGE_SIZES.find((size) => size.id === id);
}

/**
 * The preset with exactly this size, else one with it turned (`rotated`).
 * Earlier presets win, so names beat the bare ratios.
 */
export function matchPreset(width: number, height: number): { size: PageSize; rotated: boolean } | undefined {
  const exact = ALL_PAGE_SIZES.find((size) => size.width === width && size.height === height);
  if (exact) return { size: exact, rotated: false };
  const turned = ALL_PAGE_SIZES.find((size) => size.width === height && size.height === width);
  return turned && { size: turned, rotated: true };
}

export const swapOrientation = <T extends { width: number; height: number }>(size: T): T => ({ ...size, width: size.height, height: size.width });

/** "Portrait", "Landscape" or "Square". */
export function orientationOf({ width, height }: { width: number; height: number }): "portrait" | "landscape" | "square" {
  return width === height ? "square" : width > height ? "landscape" : "portrait";
}
