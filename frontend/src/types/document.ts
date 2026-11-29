/**
 * Normalized document model — the single source of truth for a design.
 * Must never import or depend on Fabric.js.
 *
 * Coordinates: pixels, origin top-left, y grows downward.
 * `x`/`y` is the top-left of the object's UNROTATED box; `rotation`
 * (degrees, clockwise) is applied about the box center.
 * Array order of `CanvasDocument.objects` is layer order (index 0 = bottom).
 *
 * The document is a tree: a `GroupObject` holds `children` (bottom to top) and
 * has no stored box; its bounds are computed from its descendants (see
 * `features/document/tree.ts`). Everything else is a `LeafObject`.
 */

export interface CanvasDocument {
  id: string;
  name: string;
  width: number;
  height: number;
  background: string;
  objects: CanvasObject[];
  /** Uploaded images, by asset ID (used by `ImageObject.assetId`; kept when no object uses them). */
  assets: Record<string, ImageAsset>;
  createdAt: string;
  updatedAt: string;
}

export interface BaseCanvasObject {
  id: string;
  type: LeafObjectType;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  opacity: number;
  visible: boolean;
  locked: boolean;
  fill: string;
  stroke?: string;
  strokeWidth?: number;
  /** Stroke dash pattern (absent = solid). */
  strokeStyle?: StrokeStyle;
  /** Mirrored horizontally in the object's own frame, before rotation (absent = false). */
  flipX?: boolean;
  /** Mirrored vertically in the object's own frame, before rotation (absent = false). */
  flipY?: boolean;
  /** Custom layer name (absent = the automatic label: the type, or a text's content). */
  name?: string;
}

export interface RectangleObject extends BaseCanvasObject {
  type: "rectangle";
  cornerRadius: number;
}

export interface CircleObject extends BaseCanvasObject {
  type: "circle";
}

/** Isosceles triangle filling its box: apex at the top center. */
export interface TriangleObject extends BaseCanvasObject {
  type: "triangle";
}

/** Regular polygon, stretched to fill its box exactly. */
export interface PolygonObject extends BaseCanvasObject {
  type: "polygon";
  /** 3-12. */
  sides: number;
}

/** Star, stretched to fill its box exactly. */
export interface StarObject extends BaseCanvasObject {
  type: "star";
  /** Number of points, 3-12. */
  points: number;
  /** Inner radius as a fraction of the outer radius, 0.1-0.9. */
  innerRadius: number;
}

/**
 * Straight line as a box: `width` is its length, `height` its thickness (=
 * `strokeWidth`), `rotation` its angle; it runs through the box center along
 * the box's length. `stroke` is its color; `fill` is unused.
 */
export interface LineObject extends BaseCanvasObject {
  type: "line";
  stroke: string;
  strokeWidth: number;
}

/**
 * Freehand drawing: a stroke through `vertices`, stored relative to the box
 * ([0, 1] on each axis), so resizing the box stretches the drawing. Like a
 * line, its look is its stroke; `fill` is unused.
 */
export interface PathObject extends BaseCanvasObject {
  type: "path";
  vertices: [number, number][];
  stroke: string;
  strokeWidth: number;
}

export interface TextObject extends BaseCanvasObject {
  type: "text";
  text: string;
  fontFamily: string;
  fontSize: number;
  fontWeight: string;
  fontStyle?: "normal" | "italic";
  textAlign?: TextAlign;
  /** Underline decoration (absent = false). */
  underline?: boolean;
  /** Strikethrough decoration (absent = false). */
  linethrough?: boolean;
  lineHeight?: number;
  letterSpacing?: number;
}

/** Image file types the editor accepts (SVG is excluded: it can carry scripts). */
export const IMAGE_MIME_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;
export type ImageMime = (typeof IMAGE_MIME_TYPES)[number];

/** An uploaded image, stored in the document (and so in the project file). */
export interface ImageAsset {
  id: string;
  /** File name it was uploaded as (also the default layer label). */
  name: string;
  mime: ImageMime;
  /** `data:<mime>;base64,...` */
  dataUrl: string;
  /** Natural size in px. */
  width: number;
  height: number;
}

/**
 * An uploaded image drawn into its box (stretched to fill it). Like a line,
 * it has no fill (always "transparent") and no stroke.
 */
export interface ImageObject extends BaseCanvasObject {
  type: "image";
  assetId: string;
  /** The visible part of the original image, in its natural px (absent = the whole image). */
  crop?: CropRect;
}

/**
 * One element of an icon's drawing, in the icon's 24 x 24 grid (the SVG
 * elements Lucide icons use).
 */
export type IconNode =
  | { tag: "path"; d: string }
  | { tag: "circle"; cx: number; cy: number; r: number; filled?: true }
  | { tag: "rect"; x: number; y: number; width: number; height: number; rx?: number; ry?: number }
  | { tag: "line"; x1: number; y1: number; x2: number; y2: number }
  | { tag: "ellipse"; cx: number; cy: number; rx: number; ry: number }
  | { tag: "polyline" | "polygon"; points: string };

/**
 * A line icon from the library, drawn from its stored nodes (so a project
 * doesn't depend on the icon package's version). Its look is its color and
 * line weight (in the 24-unit grid, so it grows with the icon); no fill.
 */
export interface IconObject extends BaseCanvasObject {
  type: "icon";
  /** Library name, e.g. "shopping-cart". */
  icon: string;
  nodes: IconNode[];
  color: string;
  lineWeight: number;
}

/** A rectangle in an image's natural pixels (top-left + size). */
export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Stroke dash pattern; dashes and dots scale with the stroke width. */
export type StrokeStyle = "solid" | "dashed" | "dotted";

/** Horizontal text alignment; `justify` spreads words (last line stays left-aligned). */
export type TextAlign = "left" | "center" | "right" | "justify";

/** An object with its own box: everything except a group. */
export type LeafObject = RectangleObject | CircleObject | TriangleObject | PolygonObject | StarObject | LineObject | PathObject | TextObject | ImageObject | IconObject;

export type LeafObjectType = LeafObject["type"];

/**
 * Several objects treated as one. No stored position, size or rotation: its
 * bounds are the union of its descendants' bounds. Nested groups are allowed.
 */
export interface GroupObject {
  id: string;
  type: "group";
  /** Custom layer name (absent = "Group"). */
  name?: string;
  visible: boolean;
  locked: boolean;
  /** Bottom to top; never empty. */
  children: CanvasObject[];
}

export type CanvasObject = LeafObject | GroupObject;

export type CanvasObjectType = CanvasObject["type"];

/** Closed shapes: a fill and an optional stroke. */
export const CLOSED_SHAPE_TYPES = ["rectangle", "circle", "triangle", "polygon", "star"] as const satisfies readonly LeafObjectType[];

/** Objects whose stroke the Stroke section edits (a line's stroke is the line itself). */
export const STROKED_TYPES = [...CLOSED_SHAPE_TYPES, "line", "path"] as const satisfies readonly LeafObjectType[];

/** Objects without a fill: lines and drawings (their look is their stroke), images and icons. */
export const NO_FILL_TYPES = ["line", "path", "image", "icon"] as const satisfies readonly LeafObjectType[];

/** Objects whose look is only their stroke: no fill, the stroke can't be removed. */
export const STROKE_ONLY_TYPES = ["line", "path"] as const satisfies readonly LeafObjectType[];
