import {
  DEFAULT_CIRCLE,
  DEFAULT_LINE,
  DEFAULT_OBJECT_STATE,
  DEFAULT_PATH,
  DEFAULT_POLYGON,
  DEFAULT_RECTANGLE,
  DEFAULT_STAR,
  DEFAULT_TRIANGLE,
} from "../../document/defaults";
import { centeredPosition, normalizeRotation } from "../../document/geometry";
import { PATH_MAX_POINTS, pathBox, simplifyPath, type Vertex } from "../../document/pathGeometry";
import { lineBox, POLYGON_SIDES, STAR_INNER_RADIUS, STAR_POINTS } from "../../document/shapeGeometry";
import type { CanvasDocument, CanvasObject, LineObject, PathObject } from "../../../types/document";
import type { CommandHandler, EngineContext, HandlerOutcome } from "../types";
import {
  checkColor,
  checkEnum,
  checkNumber,
  DIMENSION_RULE,
  LIMITS,
  OPACITY_RULE,
  optionalColor,
  optionalNumber,
  POSITION_RULE,
  STROKE_STYLES,
  STROKE_WIDTH_RULE,
  type Check,
  type Params,
} from "../validation";

const SHAPES = ["rectangle", "circle", "triangle", "polygon", "star", "line", "path"] as const;
type Shape = (typeof SHAPES)[number];

const BOX_DEFAULTS = {
  rectangle: DEFAULT_RECTANGLE,
  circle: DEFAULT_CIRCLE,
  triangle: DEFAULT_TRIANGLE,
  polygon: DEFAULT_POLYGON,
  star: DEFAULT_STAR,
} as const;

/** Parameters that only some shapes accept: shape -> allowed. */
const ONLY_FOR: Record<string, { shapes: readonly Shape[]; message: (shape: Shape) => string }> = {
  cornerRadius: { shapes: ["rectangle"], message: (shape) => `${plural(shape)} don't have a corner radius.` },
  sides: { shapes: ["polygon"], message: () => "Only polygons have sides." },
  points: { shapes: ["star"], message: () => "Only stars have points." },
  innerRadius: { shapes: ["star"], message: () => "Only stars have an inner radius." },
  x1: { shapes: ["line"], message: () => "Only lines are set by end points." },
  y1: { shapes: ["line"], message: () => "Only lines are set by end points." },
  x2: { shapes: ["line"], message: () => "Only lines are set by end points." },
  y2: { shapes: ["line"], message: () => "Only lines are set by end points." },
  vertices: { shapes: ["path"], message: () => "Only drawings are set by drawn points." },
};

/** Box parameters a drawing doesn't take (it is set by its drawn points; its color is its stroke). */
const NOT_FOR_PATHS: Record<string, string> = {
  x: "A drawing is set by its drawn points.",
  y: "A drawing is set by its drawn points.",
  width: "A drawing is set by its drawn points.",
  height: "A drawing is set by its drawn points.",
  rotation: "A drawing is set by its drawn points.",
  fill: "A drawing has no fill; set its stroke color instead.",
};

/** Box parameters a line doesn't take (it is set by its end points; its color is its stroke). */
const NOT_FOR_LINES: Record<string, string> = {
  x: "A line is set by its end points (x1, y1, x2, y2).",
  y: "A line is set by its end points (x1, y1, x2, y2).",
  width: "A line is set by its end points (x1, y1, x2, y2).",
  height: "A line's thickness is its stroke width.",
  rotation: "A line is set by its end points (x1, y1, x2, y2).",
  fill: "A line has no fill; set its stroke color instead.",
};

function plural(shape: Shape): string {
  return `${shape.charAt(0).toUpperCase()}${shape.slice(1)}s`;
}

const reject = (message: string): HandlerOutcome => ({ kind: "rejected", message });

function strokeParams(params: Params, label: string, minWidth: number) {
  const stroke = params.stroke === undefined ? undefined : checkColor(params.stroke, `The ${label}'s stroke color`);
  const strokeWidth =
    params.strokeWidth === undefined ? undefined : checkNumber(params.strokeWidth, `The ${label}'s stroke width`, { ...STROKE_WIDTH_RULE, min: minWidth });
  const strokeStyle = params.strokeStyle === undefined ? undefined : checkEnum(params.strokeStyle, STROKE_STYLES, `The ${label}'s stroke style`);
  const problem = [stroke, strokeWidth, strokeStyle].find((check): check is { ok: false; message: string } => check !== undefined && !check.ok);
  return { stroke, strokeWidth, strokeStyle, problem };
}

function created(document: CanvasDocument, object: CanvasObject, label: string): HandlerOutcome {
  return {
    kind: "applied",
    document: { ...document, objects: [...document.objects, object] },
    targetIds: [object.id],
    createdObjectId: object.id,
    message: `Created a ${label}.`,
  };
}

/** Reads drawn points: 2-5000 [x, y] pairs of finite document px within the coordinate limits. */
function checkVertices(value: unknown): Check<Vertex[]> {
  if (!Array.isArray(value) || value.length < 2) return { ok: false, message: "A drawing needs at least two points." };
  if (value.length > PATH_MAX_POINTS) return { ok: false, message: `A drawing can't have more than ${PATH_MAX_POINTS} points.` };
  const points: Vertex[] = [];
  for (const point of value) {
    if (!Array.isArray(point) || point.length !== 2) return { ok: false, message: "Each drawn point must be an [x, y] pair." };
    const x = checkNumber(point[0], "A drawn point's x", POSITION_RULE);
    if (!x.ok) return x;
    const y = checkNumber(point[1], "A drawn point's y", POSITION_RULE);
    if (!y.ok) return y;
    points.push([x.value, y.value]);
  }
  return { ok: true, value: points };
}

/** A freehand drawing through the drawn points: simplified, boxed, stored relative to the box. */
function createPath(document: CanvasDocument, params: Params, ctx: EngineContext): HandlerOutcome {
  for (const [key, message] of Object.entries(NOT_FOR_PATHS)) if (params[key] !== undefined) return reject(message);
  if (params.vertices === undefined) return reject("A drawing needs its drawn points.");
  const points = checkVertices(params.vertices);
  if (!points.ok) return reject(points.message);
  const stroke = strokeParams(params, "drawing", 1);
  if (stroke.problem) return reject(stroke.problem.message);
  const opacity = optionalNumber(params, "opacity", "The drawing's opacity", OPACITY_RULE, DEFAULT_OBJECT_STATE.opacity);
  if (!opacity.ok) return reject(opacity.message);

  const box = pathBox(simplifyPath(points.value));
  const drawing: PathObject = {
    id: ctx.createId(),
    type: "path",
    x: box.x,
    y: box.y,
    width: box.width,
    height: box.height,
    rotation: 0,
    opacity: opacity.value,
    visible: DEFAULT_OBJECT_STATE.visible,
    locked: DEFAULT_OBJECT_STATE.locked,
    fill: "transparent",
    vertices: box.vertices,
    stroke: stroke.stroke?.ok ? stroke.stroke.value : DEFAULT_PATH.stroke,
    strokeWidth: stroke.strokeWidth?.ok ? stroke.strokeWidth.value : DEFAULT_PATH.strokeWidth,
    ...(stroke.strokeStyle?.ok && stroke.strokeStyle.value !== "solid" ? { strokeStyle: stroke.strokeStyle.value } : {}),
  };
  return created(document, drawing, "drawing");
}

/** A line from (x1, y1) to (x2, y2); defaults to a horizontal line centered on the page. */
function createLine(document: CanvasDocument, params: Params, ctx: EngineContext): HandlerOutcome {
  for (const [key, message] of Object.entries(NOT_FOR_LINES)) if (params[key] !== undefined) return reject(message);
  const cx = document.width / 2;
  const cy = document.height / 2;
  const half = DEFAULT_LINE.length / 2;
  const coordinate = (key: string, fallback: number) => optionalNumber(params, key, `The line's ${key}`, POSITION_RULE, fallback);
  const ends: Check<number>[] = [coordinate("x1", cx - half), coordinate("y1", cy), coordinate("x2", cx + half), coordinate("y2", cy)];
  const bad = ends.find((check): check is { ok: false; message: string } => !check.ok);
  if (bad) return reject(bad.message);
  const [x1, y1, x2, y2] = ends.map((check) => (check as { ok: true; value: number }).value);
  const length = Math.hypot(x2 - x1, y2 - y1);
  if (length < LIMITS.minObjectSize) return reject("A line needs two different end points.");
  if (length > LIMITS.maxDimension) return reject(`A line can't be longer than ${LIMITS.maxDimension} px.`);

  const stroke = strokeParams(params, "line", 1);
  if (stroke.problem) return reject(stroke.problem.message);
  const opacity = optionalNumber(params, "opacity", "The line's opacity", OPACITY_RULE, DEFAULT_OBJECT_STATE.opacity);
  if (!opacity.ok) return reject(opacity.message);

  const strokeWidth = stroke.strokeWidth?.ok ? stroke.strokeWidth.value : DEFAULT_LINE.strokeWidth;
  const line: LineObject = {
    id: ctx.createId(),
    type: "line",
    ...lineBox({ x1, y1, x2, y2 }, strokeWidth),
    opacity: opacity.value,
    visible: DEFAULT_OBJECT_STATE.visible,
    locked: DEFAULT_OBJECT_STATE.locked,
    fill: "transparent",
    stroke: stroke.stroke?.ok ? stroke.stroke.value : DEFAULT_LINE.stroke,
    strokeWidth,
    ...(stroke.strokeStyle?.ok && stroke.strokeStyle.value !== "solid" ? { strokeStyle: stroke.strokeStyle.value } : {}),
  };
  return created(document, line, "line");
}

export const shapeCreateHandler: CommandHandler = {
  parameterKeys: [
    "shape",
    "x",
    "y",
    "width",
    "height",
    "rotation",
    "opacity",
    "fill",
    "stroke",
    "strokeWidth",
    "strokeStyle",
    "cornerRadius",
    "sides",
    "points",
    "innerRadius",
    "x1",
    "y1",
    "x2",
    "y2",
    "vertices",
  ],

  execute(document, params, ctx): HandlerOutcome {
    if (params.shape === undefined) {
      return reject("Tell me which shape to create: rectangle, circle, triangle, polygon, star, line or path.");
    }
    const shape = checkEnum(params.shape, SHAPES, "The shape");
    if (!shape.ok) return reject(shape.message);
    const label = shape.value;
    for (const [key, rule] of Object.entries(ONLY_FOR)) {
      if (params[key] !== undefined && !rule.shapes.includes(label)) return reject(rule.message(label));
    }
    if (label === "line") return createLine(document, params, ctx);
    if (label === "path") return createPath(document, params, ctx);

    const defaults = BOX_DEFAULTS[label];
    const width = optionalNumber(params, "width", `The ${label}'s width`, DIMENSION_RULE, defaults.width);
    if (!width.ok) return reject(width.message);
    const height = optionalNumber(params, "height", `The ${label}'s height`, DIMENSION_RULE, defaults.height);
    if (!height.ok) return reject(height.message);

    const center = centeredPosition(document, { width: width.value, height: height.value });
    const x = optionalNumber(params, "x", `The ${label}'s x position`, POSITION_RULE, center.x);
    if (!x.ok) return reject(x.message);
    const y = optionalNumber(params, "y", `The ${label}'s y position`, POSITION_RULE, center.y);
    if (!y.ok) return reject(y.message);

    const rotation = optionalNumber(params, "rotation", `The ${label}'s rotation`, {}, DEFAULT_OBJECT_STATE.rotation);
    if (!rotation.ok) return reject(rotation.message);
    const opacity = optionalNumber(params, "opacity", `The ${label}'s opacity`, OPACITY_RULE, DEFAULT_OBJECT_STATE.opacity);
    if (!opacity.ok) return reject(opacity.message);
    const fill = optionalColor(params, "fill", `The ${label}'s fill color`, defaults.fill);
    if (!fill.ok) return reject(fill.message);
    const stroke = strokeParams(params, label, 0);
    if (stroke.problem) return reject(stroke.problem.message);

    const base = {
      id: ctx.createId(),
      x: x.value,
      y: y.value,
      width: width.value,
      height: height.value,
      rotation: normalizeRotation(rotation.value),
      opacity: opacity.value,
      visible: DEFAULT_OBJECT_STATE.visible,
      locked: DEFAULT_OBJECT_STATE.locked,
      fill: fill.value,
      ...(stroke.stroke?.ok ? { stroke: stroke.stroke.value } : {}),
      ...(stroke.strokeWidth?.ok ? { strokeWidth: stroke.strokeWidth.value } : {}),
      ...(stroke.strokeStyle?.ok && stroke.strokeStyle.value !== "solid" ? { strokeStyle: stroke.strokeStyle.value } : {}),
    };

    switch (label) {
      case "rectangle": {
        const radius = optionalNumber(
          params,
          "cornerRadius",
          "The rectangle's corner radius",
          { min: 0, max: DIMENSION_RULE.max, unit: "px" },
          DEFAULT_RECTANGLE.cornerRadius,
        );
        if (!radius.ok) return reject(radius.message);
        const maxRadius = Math.min(width.value, height.value) / 2;
        return created(document, { ...base, type: "rectangle", cornerRadius: Math.min(radius.value, maxRadius) }, label);
      }
      case "circle":
        return created(document, { ...base, type: "circle" }, label);
      case "triangle":
        return created(document, { ...base, type: "triangle" }, label);
      case "polygon": {
        const sides = optionalNumber(params, "sides", "The number of sides", POLYGON_SIDES, DEFAULT_POLYGON.sides);
        if (!sides.ok) return reject(sides.message);
        if (!Number.isInteger(sides.value)) return reject("The number of sides must be a whole number.");
        return created(document, { ...base, type: "polygon", sides: sides.value }, label);
      }
      case "star": {
        const points = optionalNumber(params, "points", "The number of points", STAR_POINTS, DEFAULT_STAR.points);
        if (!points.ok) return reject(points.message);
        if (!Number.isInteger(points.value)) return reject("The number of points must be a whole number.");
        const inner = optionalNumber(params, "innerRadius", "The inner radius", STAR_INNER_RADIUS, DEFAULT_STAR.innerRadius);
        if (!inner.ok) return reject(inner.message);
        return created(document, { ...base, type: "star", points: points.value, innerRadius: inner.value }, label);
      }
    }
  },
};
