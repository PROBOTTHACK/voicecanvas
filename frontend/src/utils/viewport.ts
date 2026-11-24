import { fitScale, type Size } from "./fitScale";

/*
 * Viewport math (pure). The view maps document px to canvas-element CSS px:
 *   client = doc * zoom + pan
 * It is editor UI state only: it never touches the document, its revision or
 * the undo history.
 */

export interface View {
  /** CSS px per document px. */
  zoom: number;
  /** Canvas-element CSS px of the document origin (page top-left). */
  panX: number;
  panY: number;
}

export interface Point {
  x: number;
  y: number;
}

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 8;
/** Zoom in/out buttons and Ctrl/Cmd +/− step through these. */
export const ZOOM_STEPS = [0.1, 0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6, 8];
/** Space around the page when fitted (CSS px). */
export const FIT_PADDING = 48;
/** Panning always keeps at least this much of the page in view (CSS px). */
export const PAN_MARGIN = 64;

export const clampZoom = (zoom: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));

export const docToView = (view: View, point: Point): Point => ({ x: point.x * view.zoom + view.panX, y: point.y * view.zoom + view.panY });
export const viewToDoc = (view: View, point: Point): Point => ({ x: (point.x - view.panX) / view.zoom, y: (point.y - view.panY) / view.zoom });

/**
 * The page fitted and centered in the container, never above 100%. The page
 * width is snapped to whole pixels and the zoom derived from it, and the page
 * sits on whole pixels, so fit renders crisply and the zoom label, Fabric and
 * the page size always agree. Null for a container too small to show it.
 */
export function fitView(container: Size, doc: Size, padding = FIT_PADDING): View | null {
  const raw = fitScale(container, doc, padding);
  // Epsilon guards float error, e.g. 1080 * (587 / 1080) = 586.9999…
  const width = Math.floor(doc.width * raw + 1e-9);
  if (width <= 0) return null;
  const zoom = width / doc.width;
  return {
    zoom,
    panX: Math.round((container.width - width) / 2),
    panY: Math.round((container.height - doc.height * zoom) / 2),
  };
}

/** `view` at `zoom` (clamped), keeping the document point under `anchor` exactly where it is. */
export function zoomAt(view: View, zoom: number, anchor: Point): View {
  const next = clampZoom(zoom);
  const doc = viewToDoc(view, anchor);
  return { zoom: next, panX: anchor.x - doc.x * next, panY: anchor.y - doc.y * next };
}

/** The next preset zoom above (direction 1) or below (-1) `zoom`, clamped to the range. */
export function stepZoom(zoom: number, direction: 1 | -1): number {
  const epsilon = 1e-6;
  const next = direction === 1 ? ZOOM_STEPS.find((step) => step > zoom + epsilon) : [...ZOOM_STEPS].reverse().find((step) => step < zoom - epsilon);
  return next ?? (direction === 1 ? MAX_ZOOM : MIN_ZOOM);
}

/**
 * Zoom multiplier for one Ctrl/Cmd+wheel (or trackpad pinch) event: smooth and
 * symmetric (in then out by the same delta returns to the same zoom). Line and
 * page delta modes are converted to pixels; one event changes zoom by at most
 * about 1.35x.
 */
export function wheelZoomFactor(deltaY: number, deltaMode = 0): number {
  const pixels = deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * 400 : deltaY;
  return Math.exp(-Math.max(-200, Math.min(200, pixels)) * 0.0015);
}

/** Wheel scroll as a pan delta: plain wheel pans vertically, Shift+wheel horizontally. */
export function wheelPan(deltaX: number, deltaY: number, deltaMode: number, shiftKey: boolean): Point {
  const unit = deltaMode === 1 ? 16 : deltaMode === 2 ? 400 : 1;
  // Browsers on Windows/Linux report Shift+wheel as vertical delta; macOS already swaps it.
  if (shiftKey && deltaX === 0) return { x: -deltaY * unit, y: 0 };
  return { x: -deltaX * unit, y: -deltaY * unit };
}

export const panBy = (view: View, dx: number, dy: number): View => ({ ...view, panX: view.panX + dx, panY: view.panY + dy });

/**
 * Keeps at least `margin` px of the page in view on each axis (or the whole
 * page, if it is smaller), so the page can never be panned out of sight.
 */
export function clampPan(view: View, container: Size, doc: Size, margin = PAN_MARGIN): View {
  const clampAxis = (pan: number, size: number, available: number) => {
    const visible = Math.min(margin, size, available);
    const min = visible - size; // page's far edge at `visible` from the start
    const max = available - visible; // page's near edge at `visible` from the end
    return min > max ? (min + max) / 2 : Math.min(max, Math.max(min, pan));
  };
  return {
    zoom: view.zoom,
    panX: clampAxis(view.panX, doc.width * view.zoom, container.width),
    panY: clampAxis(view.panY, doc.height * view.zoom, container.height),
  };
}

/** After the container resizes (manual zoom): keep the document point at the center at the center. */
export function recenter(view: View, previous: Size, next: Size): View {
  const doc = viewToDoc(view, { x: previous.width / 2, y: previous.height / 2 });
  return { zoom: view.zoom, panX: next.width / 2 - doc.x * view.zoom, panY: next.height / 2 - doc.y * view.zoom };
}

export const zoomPercent = (zoom: number) => Math.round(zoom * 100);
