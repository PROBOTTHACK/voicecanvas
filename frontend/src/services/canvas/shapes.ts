import { FabricObject, Point, util, type TPointerEvent, type Transform, Control } from "fabric";
import type { Point as ShapePoint } from "../../features/document/shapeGeometry";
import { drawableImage } from "./imageCache";
import type { CropRect, IconNode } from "../../types/document";

/*
 * Custom Fabric classes for the EX-6 shapes. Both draw inside their own
 * width x height box (like Fabric's Rect), so the rendered box always equals
 * the model box, and Fabric's selection, gestures and stroke handling work
 * unchanged.
 */

/**
 * Triangle / polygon / star: a closed outline given in box units ([0, 1] on
 * both axes), drawn scaled to the current width and height. Fill and stroke
 * are Fabric's own (`_renderPaintInOrder`), so strokeUniform and dashes work
 * as for rectangles. Round joins keep star tips from spiking past the box.
 */
export class PolyShape extends FabricObject {
  static override type = "VCPolyShape";
  static override cacheProperties = [...FabricObject.cacheProperties, "outline"];

  declare outline: ShapePoint[];

  override _render(ctx: CanvasRenderingContext2D): void {
    const { width, height } = this;
    ctx.beginPath();
    this.outline.forEach((p, i) => {
      const x = (p.x - 0.5) * width;
      const y = (p.y - 0.5) * height;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.closePath();
    this._renderPaintInOrder(ctx);
  }
}

/** Screen pixels of extra hit area around a line (Fabric's `padding` is in screen px). */
export const LINE_HIT_PADDING = 6;

/**
 * Straight line: drawn from the left to the right end of its box through the
 * center, `height` px thick (the model's stroke width), in `lineColor` with
 * `lineDash`/`lineCap`. Not cached: round caps extend past the box ends.
 */
export class LineShape extends FabricObject {
  static override type = "VCLineShape";

  declare lineColor: string;
  declare lineDash: number[] | null;
  declare lineCap: CanvasLineCap;

  override _render(ctx: CanvasRenderingContext2D): void {
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(-this.width / 2, 0);
    ctx.lineTo(this.width / 2, 0);
    ctx.lineWidth = this.height;
    ctx.strokeStyle = this.lineColor;
    ctx.lineCap = this.lineCap;
    ctx.setLineDash(this.lineDash ?? []);
    ctx.stroke();
    ctx.restore();
  }
}

/**
 * An uploaded image, stretched to fill its width x height box (like a Rect,
 * so the rendered box always equals the model box and the transform stays
 * the identity). Drawn from the image cache; nothing is drawn until the image
 * has decoded (the adapter re-renders when it has).
 */
export class ImageShape extends FabricObject {
  static override type = "VCImageShape";
  static override cacheProperties = [...FabricObject.cacheProperties, "assetId", "crop"];

  declare assetId: string;
  /** The part of the original image shown (source px); null = the whole image. */
  declare crop: CropRect | null;

  /** The source rectangle to draw (the stored crop by default). */
  protected sourceRect(): CropRect | null {
    return this.crop;
  }

  override _render(ctx: CanvasRenderingContext2D): void {
    const image = drawableImage(this.assetId);
    if (!image) return;
    const { width, height } = this;
    const source = this.sourceRect();
    if (source) ctx.drawImage(image, source.x, source.y, source.width, source.height, -width / 2, -height / 2, width, height);
    else ctx.drawImage(image, -width / 2, -height / 2, width, height);
  }
}

/** Path2D for one icon element (in the icon's 24-unit grid). */
function iconPath(node: IconNode): Path2D {
  const path = new Path2D();
  switch (node.tag) {
    case "path":
      return new Path2D(node.d);
    case "circle":
      path.arc(node.cx, node.cy, node.r, 0, Math.PI * 2);
      return path;
    case "ellipse":
      path.ellipse(node.cx, node.cy, node.rx, node.ry, 0, 0, Math.PI * 2);
      return path;
    case "rect": {
      const rx = Math.min(node.rx ?? node.ry ?? 0, node.width / 2);
      const ry = Math.min(node.ry ?? node.rx ?? 0, node.height / 2);
      if (rx > 0 || ry > 0) path.roundRect(node.x, node.y, node.width, node.height, [{ x: rx, y: ry }]);
      else path.rect(node.x, node.y, node.width, node.height);
      return path;
    }
    case "line":
      path.moveTo(node.x1, node.y1);
      path.lineTo(node.x2, node.y2);
      return path;
    case "polyline":
    case "polygon": {
      const numbers = node.points.trim().split(/[\s,]+/).map(Number);
      for (let i = 0; i + 1 < numbers.length; i += 2) {
        if (i === 0) path.moveTo(numbers[i], numbers[i + 1]);
        else path.lineTo(numbers[i], numbers[i + 1]);
      }
      if (node.tag === "polygon") path.closePath();
      return path;
    }
  }
}

/** Parsed paths per node list (an icon keeps the same node array across renders). */
const iconPaths = new WeakMap<readonly IconNode[], Path2D[]>();

/**
 * A library icon: its 24-unit drawing scaled to fill its width x height box
 * (like a Rect, so the rendered box equals the model box and the transform
 * stays the identity), stroked in its color with round caps and joins. The
 * line weight is in grid units, so it grows with the icon. Filled dots are
 * also filled.
 */
export class IconShape extends FabricObject {
  static override type = "VCIconShape";
  static override cacheProperties = [...FabricObject.cacheProperties, "nodes", "color", "lineWeight"];

  declare nodes: IconNode[];
  declare color: string;
  declare lineWeight: number;

  override _render(ctx: CanvasRenderingContext2D): void {
    let paths = iconPaths.get(this.nodes);
    if (!paths) {
      paths = this.nodes.map(iconPath);
      iconPaths.set(this.nodes, paths);
    }
    ctx.save();
    ctx.scale(this.width / 24, this.height / 24);
    ctx.translate(-12, -12);
    ctx.lineWidth = this.lineWeight;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = this.color;
    ctx.fillStyle = this.color;
    this.nodes.forEach((node, i) => {
      if (node.tag === "circle" && node.filled) ctx.fill(paths[i]);
      ctx.stroke(paths[i]);
    });
    ctx.restore();
  }
}

/**
 * The crop frame of a crop session: an image whose source rectangle follows
 * the frame live (from `sourceFor`, which maps the frame's current box onto
 * the original image), so the kept part shows at full strength while the
 * frame is dragged. Never part of the document; not cached (it changes on
 * every move).
 */
export class CropFrame extends ImageShape {
  static override type = "VCCropFrame";
  declare sourceFor: () => CropRect;

  protected override sourceRect(): CropRect | null {
    return this.sourceFor();
  }
}

/** Which end of a line a handle drags: the start (left end, x1/y1) or the end (x2/y2). */
export type LineEnd = "start" | "end";

/** Snap step for Shift+drag of a line end (degrees). */
export const LINE_SNAP_DEGREES = 15;

/**
 * A line's end in scene coordinates (document px), from its center, length
 * and angle (Fabric state, so it follows a drag in progress).
 */
export function lineEndPoint(target: FabricObject, end: LineEnd): Point {
  const center = target.getCenterPoint();
  const radians = util.degreesToRadians(target.angle);
  const half = (target.width * target.scaleX) / 2;
  const sign = end === "start" ? -1 : 1;
  return new Point(center.x + sign * Math.cos(radians) * half, center.y + sign * Math.sin(radians) * half);
}

/**
 * New center, length and angle when `end` is dragged to `pointer` with the
 * other end fixed. Shift snaps the angle to 15° steps (length kept). The line
 * keeps pointing from start to end. Length at least 1 px.
 */
export function draggedLine(fixed: Point, pointer: Point, end: LineEnd, snap: boolean): { center: Point; length: number; angle: number } {
  const from = end === "end" ? fixed : pointer;
  const to = end === "end" ? pointer : fixed;
  let angle = (Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI;
  const length = Math.max(1, Math.hypot(to.x - from.x, to.y - from.y));
  if (snap) {
    angle = Math.round(angle / LINE_SNAP_DEGREES) * LINE_SNAP_DEGREES;
    const radians = util.degreesToRadians(angle);
    // Keep the fixed end: rebuild the moving end along the snapped direction.
    const dir = new Point(Math.cos(radians), Math.sin(radians));
    const moving = end === "end" ? fixed.add(dir.scalarMultiply(length)) : fixed.subtract(dir.scalarMultiply(length));
    return { center: fixed.add(moving).scalarDivide(2), length, angle };
  }
  return { center: from.add(to).scalarDivide(2), length, angle };
}

/** Action name of a line end drag (the adapter maps it to `line.set_endpoints`). */
export const LINE_END_ACTION = "lineEnd";

/**
 * End handles of a line, exactly on its ends. Dragging one moves that end and
 * keeps the other fixed; the pointer's offset inside the handle at press time
 * is preserved (no jump), like the resize handles.
 */
export function createLineControls(): Record<string, Control> {
  const make = (end: LineEnd) => {
    const fixedEnd: LineEnd = end === "start" ? "end" : "start";
    const presses = new WeakMap<Transform, { fixed: Point; offset: Point }>();
    return new Control({
      x: end === "start" ? -0.5 : 0.5,
      y: 0,
      actionName: LINE_END_ACTION,
      cursorStyle: "crosshair",
      positionHandler: (dim, finalMatrix, target) => {
        // Fabric passes the box size in screen px (zoom and scale applied, plus 2x padding)
        // and a matrix without scale: place the handle exactly on the line's end.
        const halfLength = (dim.x - 2 * target.padding) / 2;
        return new Point((end === "start" ? -1 : 1) * halfLength, 0).transform(finalMatrix);
      },
      mouseDownHandler: (_eventData: TPointerEvent, transform: Transform) => {
        const target = transform.target;
        const handle = lineEndPoint(target, end);
        // ex/ey: the press point in the same plane (scene px) as the action handler's pointer.
        presses.set(transform, { fixed: lineEndPoint(target, fixedEnd), offset: new Point(transform.ex - handle.x, transform.ey - handle.y) });
        return false;
      },
      actionHandler: (eventData: TPointerEvent, transform: Transform, x: number, y: number) => {
        const press = presses.get(transform);
        if (!press) return false;
        const target = transform.target;
        const pointer = new Point(x - press.offset.x, y - press.offset.y);
        const next = draggedLine(press.fixed, pointer, end, eventData.shiftKey);
        target.set({ width: next.length, angle: next.angle, scaleX: 1, scaleY: 1 });
        target.setPositionByOrigin(next.center, "center", "center");
        target.setCoords();
        return true;
      },
    });
  };
  return { p1: make("start"), p2: make("end") };
}

/**
 * Freehand drawing: a smoothed stroke (quadratic curves through midpoints)
 * through `vertices` given in box units, scaled to the current width x height
 * (so resizing stretches it). Drawn in `lineColor`, `drawWidth` px wide, with
 * round joins; not cached (the stroke reaches past the box). Hit-tested by
 * pixels (`perPixelTargetFind`), so clicking an empty part of the box selects
 * what's underneath instead.
 */
export class PathShape extends FabricObject {
  static override type = "VCPathShape";

  declare vertices: [number, number][];
  declare lineColor: string;
  declare lineDash: number[] | null;
  declare lineCap: CanvasLineCap;
  declare drawWidth: number;

  override _render(ctx: CanvasRenderingContext2D): void {
    const points = this.vertices.map(([x, y]) => [(x - 0.5) * this.width, (y - 0.5) * this.height] as const);
    if (points.length === 0) return;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(points[0][0], points[0][1]);
    if (points.length <= 2) {
      const last = points[points.length - 1];
      ctx.lineTo(last[0], last[1]); // two identical points: a dot (round cap)
    } else {
      for (let i = 1; i < points.length - 1; i++) {
        const [cx, cy] = points[i];
        const [nx, ny] = points[i + 1];
        ctx.quadraticCurveTo(cx, cy, (cx + nx) / 2, (cy + ny) / 2);
      }
      const last = points[points.length - 1];
      ctx.lineTo(last[0], last[1]);
    }
    ctx.lineWidth = this.drawWidth;
    ctx.lineJoin = "round";
    ctx.lineCap = this.lineCap;
    ctx.strokeStyle = this.lineColor;
    ctx.setLineDash(this.lineDash ?? []);
    ctx.stroke();
    ctx.restore();
  }
}

/** Canvas-wide pixel tolerance for pixel hit-testing (only objects with `perPixelTargetFind`: drawings). */
export const DRAWING_HIT_TOLERANCE = 4;
