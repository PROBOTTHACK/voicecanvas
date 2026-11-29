import { Canvas, type Control, type FabricObject, type Point, type TPointerEvent, type Transform } from "fabric";
import type { SnapGuides } from "../../features/document/snapping";

/** The document page as drawn on the canvas (document px). */
export interface PageAppearance {
  width: number;
  height: number;
  /** Document background color. */
  color: string;
}

/** Snap guide color (pink, distinct from the indigo selection accent). */
export const GUIDE_COLOR = "#EC4899";

/**
 * Snaps a resize handle's pointer (scene px) before Fabric's resize handler
 * sees it; set by the adapter, called by the resize controls.
 */
export type ResizeSnap = (pointer: { x: number; y: number }, control: Control, transform: Transform, e: TPointerEvent) => { x: number; y: number };

/** Page drop shadow on the workspace (CSS px, independent of zoom). */
const PAGE_SHADOW = { color: "rgba(0, 0, 0, 0.5)", blur: 40, offsetY: 8 };

/**
 * Fabric canvas that fills the whole workspace and draws the document page
 * inside it: the page (background color + shadow) is painted under the
 * viewport transform, and objects are clipped to the page with a vector clip
 * (exact at any zoom, no cached mask). Selection borders and handles are drawn
 * after the clip, so they stay visible when an object reaches past the page.
 * Outside the page the canvas is transparent and the workspace shows through.
 */
export class PageCanvas extends Canvas {
  page: PageAppearance = { width: 0, height: 0, color: "#FFFFFF" };
  /** Snap guides drawn over the objects during a gesture (document px); empty otherwise. */
  guides: SnapGuides = { x: [], y: [] };
  /** Resize snapping hook (see `ResizeSnap`); null = no snapping. */
  snapResize: ResizeSnap | null = null;

  /**
   * Fabric resolves a pointer-down's target before firing "mouse:down:before"
   * and caches it for the event. After that handler changes the active object
   * (pressing a group's leaf selects the whole group), the target is found
   * again so the press grabs the new selection.
   */
  retarget(e: TPointerEvent): void {
    this._targetInfo = undefined;
    this._targetInfo = this.findTarget(e);
  }

  override _renderBackground(ctx: CanvasRenderingContext2D): void {
    const { width, height, color } = this.page;
    if (width <= 0 || height <= 0) return;
    const [a, b, c, d, e, f] = this.viewportTransform;
    // Shadow values are in canvas pixels; the context already carries the retina scale.
    const retina = this.getRetinaScaling();
    ctx.save();
    ctx.shadowColor = PAGE_SHADOW.color;
    ctx.shadowBlur = PAGE_SHADOW.blur * retina;
    ctx.shadowOffsetY = PAGE_SHADOW.offsetY * retina;
    ctx.transform(a, b, c, d, e, f);
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }

  override _renderObjects(ctx: CanvasRenderingContext2D, objects: FabricObject[]): void {
    const { width, height } = this.page;
    ctx.save();
    // Called with the viewport transform applied: the rect is in document px.
    ctx.beginPath();
    ctx.rect(0, 0, width, height);
    ctx.clip();
    super._renderObjects(ctx, objects);
    ctx.restore();
    this.renderGuides(ctx);
  }

  /** Snap guides: 1 screen px lines across the page, above the objects, under the selection handles. */
  private renderGuides(ctx: CanvasRenderingContext2D): void {
    const { x, y } = this.guides;
    if (x.length === 0 && y.length === 0) return;
    const { width, height } = this.page;
    ctx.save();
    ctx.strokeStyle = GUIDE_COLOR;
    ctx.lineWidth = 1 / this.getZoom();
    ctx.beginPath();
    for (const gx of x) {
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, height);
    }
    for (const gy of y) {
      ctx.moveTo(0, gy);
      ctx.lineTo(width, gy);
    }
    ctx.stroke();
    ctx.restore();
  }

  /**
   * Pixel hit-testing (drawings) applies only to objects that aren't selected:
   * an unselected drawing is clicked on its stroke (the rest of its box clicks
   * through), but a selected drawing is dragged from anywhere in its box, like
   * every other selected object.
   */
  override _checkTarget(obj: FabricObject, pointer: Point): boolean {
    if (!obj.perPixelTargetFind || obj !== this.getActiveObject()) return super._checkTarget(obj, pointer);
    obj.perPixelTargetFind = false;
    try {
      return super._checkTarget(obj, pointer);
    } finally {
      obj.perPixelTargetFind = true;
    }
  }
}
