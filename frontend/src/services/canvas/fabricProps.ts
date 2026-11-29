import type { EllipseProps, RectProps, TextboxProps } from "fabric";
import { DEFAULT_STROKE_WIDTH, DEFAULT_TEXT } from "../../features/document/defaults";
import { shapeOutline, type Point as ShapePoint } from "../../features/document/shapeGeometry";
import type { LeafObject, CircleObject, CropRect, IconNode, IconObject, ImageObject, LineObject, PathObject, PolygonObject, RectangleObject, StarObject, StrokeStyle, TextObject, TriangleObject } from "../../types/document";

/*
 * Pure model -> Fabric property mapping (type-only Fabric imports, so it is
 * unit-testable without a canvas).
 *
 * Fabric v7 defaults to a center origin; we set it explicitly anyway and
 * convert the model's top-left x/y of the unrotated box to the box center:
 *   left = x + width / 2, top = y + height / 2, angle = rotation.
 * With a center origin the stroke is centered on the edge and never shifts the
 * object's position. Values stay in document pixels; zoom lives only in the
 * canvas viewport transform.
 */

/** Accent used for selection borders and the marquee (design system). */
export const SELECTION_ACCENT = "#6366F1";

/**
 * Interaction state shared by every object. Objects are selectable, draggable,
 * resizable and rotatable through handles drawn in screen pixels. Skew and flip are locked permanently: the model has no skew or flip.
 * A locked model object keeps only selection (see `baseProps`).
 */
export const INTERACTION_PROPS = {
  selectable: true,
  evented: true,
  hasControls: true,
  lockMovementX: false,
  lockMovementY: false,
  lockScalingX: false,
  lockScalingY: false,
  lockRotation: false,
  lockSkewingX: true,
  lockSkewingY: true,
  lockScalingFlip: true,
  borderColor: SELECTION_ACCENT,
  borderScaleFactor: 1.5,
  padding: 0,
  hoverCursor: "move",
  moveCursor: "move",
  cornerStyle: "rect",
  cornerSize: 8,
  touchCornerSize: 24,
  transparentCorners: false,
  cornerColor: "#FFFFFF",
  cornerStrokeColor: SELECTION_ACCENT,
} as const;

/**
 * Identity transform. Gestures fold Fabric's scale into the model's size, so
 * every model -> Fabric write resets these: no scale, skew or gesture flip
 * ever survives a gesture (completed, cancelled, rejected or reverted). The
 * model's own flip (`flipX`/`flipY`, set by `object.flip`) is applied on top.
 */
export const IDENTITY_TRANSFORM = {
  scaleX: 1,
  scaleY: 1,
  skewX: 0,
  skewY: 0,
  flipX: false,
  flipY: false,
} as const;

/** Fabric control keys (8 resize handles + rotation). */
export type ControlKey = "tl" | "tr" | "bl" | "br" | "ml" | "mr" | "mt" | "mb" | "mtr";

/**
 * Which handles an object shows. Shapes: all eight resize handles and
 * rotation. Text: width handles (ml/mr, Fabric's Textbox `resizing`) and
 * rotation only; its height follows its content.
 */
export function controlVisibility(type: LeafObject["type"]): Record<ControlKey, boolean> {
  if (type === "line") {
    // Lines replace Fabric's handles with their own end handles (see `createLineControls`).
    return { tl: false, tr: false, bl: false, br: false, mt: false, mb: false, ml: false, mr: false, mtr: false };
  }
  const isText = type === "text";
  return {
    tl: !isText,
    tr: !isText,
    bl: !isText,
    br: !isText,
    mt: !isText,
    mb: !isText,
    ml: true,
    mr: true,
    mtr: true,
  };
}

type InteractionProps = Pick<RectProps, keyof typeof INTERACTION_PROPS>;

type BaseProps = InteractionProps &
  Pick<
  RectProps,
  | "originX"
  | "originY"
  | "left"
  | "top"
  | "angle"
  | "opacity"
  | "visible"
  | "fill"
  | "stroke"
  | "strokeWidth"
  | "strokeUniform"
  | "strokeDashArray"
  | "strokeLineCap"
  | keyof typeof IDENTITY_TRANSFORM
>;

/**
 * Center point for a box whose top-left is (x, y). Text uses its *rendered*
 * size here, so its top-left stays exactly at the model's x/y even when the
 * measured width/height differ from the model.
 */
export function centerFor(x: number, y: number, width: number, height: number): { left: number; top: number } {
  return { left: x + width / 2, top: y + height / 2 };
}

/**
 * Fabric dash pattern for a stroke style, scaled by the stroke width so the
 * pattern keeps its proportions: dashes 3w long with 2w gaps; dots are
 * zero-length dashes with round caps (diameter w) every 2w.
 */
export function strokeDash(style: StrokeStyle | undefined, width: number): { strokeDashArray: number[] | null; strokeLineCap: "butt" | "round" } {
  if (style === "dashed") return { strokeDashArray: [3 * width, 2 * width], strokeLineCap: "butt" };
  if (style === "dotted") return { strokeDashArray: [0, 2 * width], strokeLineCap: "round" };
  return { strokeDashArray: null, strokeLineCap: "butt" };
}

export function baseProps(object: LeafObject): BaseProps {
  const hasStroke = object.stroke !== undefined;
  const strokeWidth = hasStroke ? (object.strokeWidth ?? DEFAULT_STROKE_WIDTH) : 0;
  return {
    originX: "center",
    originY: "center",
    ...centerFor(object.x, object.y, object.width, object.height),
    angle: object.rotation,
    opacity: object.opacity,
    visible: object.visible,
    fill: object.fill,
    stroke: hasStroke ? object.stroke! : null,
    strokeWidth,
    strokeUniform: true,
    ...strokeDash(object.strokeStyle, strokeWidth),
    ...IDENTITY_TRANSFORM,
    flipX: object.flipX ?? false,
    flipY: object.flipY ?? false,
    ...INTERACTION_PROPS,
    // A locked object can still be selected, but never moved, resized or rotated.
    hasControls: !object.locked,
    lockMovementX: object.locked,
    lockMovementY: object.locked,
    lockScalingX: object.locked,
    lockScalingY: object.locked,
    lockRotation: object.locked,
  };
}

export type RectFabricProps = BaseProps & Pick<RectProps, "width" | "height" | "rx" | "ry">;

export function rectProps(rect: RectangleObject): RectFabricProps {
  return {
    ...baseProps(rect),
    width: rect.width,
    height: rect.height,
    rx: rect.cornerRadius,
    ry: rect.cornerRadius,
  };
}

export type IconShapeFabricProps = BaseProps & { width: number; height: number; nodes: IconNode[]; color: string; lineWeight: number };

/** An icon: its box, drawing, color and line weight; no Fabric fill or stroke. */
export function iconShapeProps(icon: IconObject): IconShapeFabricProps {
  return {
    ...baseProps(icon),
    fill: null,
    stroke: null,
    strokeWidth: 0,
    width: icon.width,
    height: icon.height,
    nodes: icon.nodes,
    color: icon.color,
    lineWeight: icon.lineWeight,
  };
}

export type ImageShapeFabricProps = BaseProps & { width: number; height: number; assetId: string; crop: CropRect | null };

/** An image: its box and asset; no fill and no stroke. */
export function imageShapeProps(image: ImageObject): ImageShapeFabricProps {
  return { ...baseProps(image), fill: null, stroke: null, strokeWidth: 0, width: image.width, height: image.height, assetId: image.assetId, crop: image.crop ?? null };
}

export type PolyShapeFabricProps = BaseProps & {
  width: number;
  height: number;
  /** Outline in box units ([0, 1] on both axes). */
  outline: ShapePoint[];
  strokeLineJoin: CanvasLineJoin;
};

/** Triangle / polygon / star: the model box plus its outline (drawn by `PolyShape`). */
export function polyShapeProps(shape: TriangleObject | PolygonObject | StarObject): PolyShapeFabricProps {
  return {
    ...baseProps(shape),
    width: shape.width,
    height: shape.height,
    outline: shapeOutline(shape)!,
    strokeLineJoin: "round",
  };
}

export type LineShapeFabricProps = Omit<BaseProps, "stroke" | "strokeWidth" | "strokeDashArray" | "strokeLineCap" | "fill"> & {
  width: number;
  height: number;
  fill: null;
  stroke: null;
  strokeWidth: 0;
  lineColor: string;
  lineDash: number[] | null;
  lineCap: CanvasLineCap;
  padding: number;
};

/**
 * Line: a box whose width is the length and whose height is the thickness,
 * drawn by `LineShape` (not Fabric's stroke, so the box stays exactly the
 * model box). Never scaled: its end handles set length and angle directly.
 */
export function lineShapeProps(line: LineObject, hitPadding: number): LineShapeFabricProps {
  const { stroke: _stroke, strokeWidth: _width, strokeDashArray: _dash, strokeLineCap: _cap, fill: _fill, ...base } = baseProps(line);
  const dash = strokeDash(line.strokeStyle, line.strokeWidth);
  return {
    ...base,
    width: line.width,
    height: line.height,
    fill: null,
    stroke: null,
    strokeWidth: 0,
    lineColor: line.stroke,
    lineDash: dash.strokeDashArray,
    lineCap: dash.strokeLineCap,
    padding: hitPadding,
    lockScalingX: true,
    lockScalingY: true,
  };
}

export type PathShapeFabricProps = Omit<BaseProps, "stroke" | "strokeWidth" | "strokeDashArray" | "strokeLineCap" | "fill"> & {
  width: number;
  height: number;
  fill: null;
  stroke: null;
  strokeWidth: 0;
  vertices: [number, number][];
  lineColor: string;
  lineDash: number[] | null;
  lineCap: CanvasLineCap;
  drawWidth: number;
  padding: number;
  perPixelTargetFind: true;
  objectCaching: false;
};

/** Freehand drawing: its box, its points relative to it, and its stroke (drawn by `PathShape`). */
export function pathShapeProps(path: PathObject, hitPadding: number): PathShapeFabricProps {
  const { stroke: _stroke, strokeWidth: _width, strokeDashArray: _dash, strokeLineCap: _cap, fill: _fill, ...base } = baseProps(path);
  const dash = strokeDash(path.strokeStyle, path.strokeWidth);
  return {
    ...base,
    width: path.width,
    height: path.height,
    fill: null,
    stroke: null,
    strokeWidth: 0,
    vertices: path.vertices,
    lineColor: path.stroke,
    lineDash: dash.strokeDashArray,
    // Freehand strokes look best with round ends; dashes keep flat ends so the pattern stays crisp.
    lineCap: path.strokeStyle === "dashed" ? "butt" : "round",
    drawWidth: path.strokeWidth,
    padding: hitPadding,
    perPixelTargetFind: true,
    objectCaching: false,
  };
}

export type EllipseFabricProps = BaseProps & Pick<EllipseProps, "rx" | "ry">;

/** Circles render as ellipses so width/height can differ after a resize. */
export function ellipseProps(circle: CircleObject): EllipseFabricProps {
  return {
    ...baseProps(circle),
    rx: circle.width / 2,
    ry: circle.height / 2,
  };
}

export type TextboxFabricProps = Omit<BaseProps, "left" | "top"> &
  Pick<
    TextboxProps,
    | "width"
    | "fontFamily"
    | "fontSize"
    | "fontWeight"
    | "fontStyle"
    | "textAlign"
    | "lineHeight"
    | "charSpacing"
    | "underline"
    | "linethrough"
    | "splitByGrapheme"
  > & {
    /** IText class properties (not part of TextboxProps). */
    editable: boolean;
    editingBorderColor: string;
    selectionColor: string;
  };

/**
 * Textbox props, excluding position: text position is set by the adapter from
 * the rendered size (see `centerFor`). Fabric `charSpacing` is in 1/1000 em.
 */
export function textboxProps(text: TextObject): TextboxFabricProps {
  const { left: _left, top: _top, ...base } = baseProps(text);
  return {
    ...base,
    width: text.width,
    fontFamily: text.fontFamily,
    fontSize: text.fontSize,
    fontWeight: text.fontWeight,
    fontStyle: text.fontStyle ?? "normal",
    textAlign: text.textAlign ?? "left",
    lineHeight: text.lineHeight ?? DEFAULT_TEXT.lineHeight,
    charSpacing: ((text.letterSpacing ?? 0) * 1000) / text.fontSize,
    underline: text.underline ?? false,
    linethrough: text.linethrough ?? false,
    // Width-only: Fabric's Textbox width handles change `width`, never scale.
    lockScalingY: true,
    splitByGrapheme: false, // wrap at words; long words grow the box (synced to the model)
    // Off by default so Fabric's own click-to-edit never starts editing; the
    // adapter enables it for one editing session (double-click or Enter).
    editable: false,
    editingBorderColor: SELECTION_ACCENT,
    selectionColor: "rgba(99, 102, 241, 0.3)", // text selection highlight while editing
  };
}

/** CSS font shorthand used to load/check a text object's font. */
export function fontSpec(text: TextObject): string {
  return `${text.fontStyle ?? "normal"} ${text.fontWeight} ${text.fontSize}px "${text.fontFamily}"`;
}
