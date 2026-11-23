import { fitScale, type Size } from "./fitScale";

export interface Viewport {
  /** Rendered CSS px per document px. The ONLY zoom value: drives Fabric and the zoom label. */
  scale: number;
  /** Canvas element size in CSS px (integers). */
  width: number;
  height: number;
}

export const EMPTY_VIEWPORT: Viewport = { scale: 0, width: 0, height: 0 };

/**
 * Fits the document into the container and snaps the element width to whole
 * pixels; `scale` is derived from that integer width so the rendered canvas,
 * Fabric's zoom and the zoom label always agree. The document's own
 * coordinates are never scaled.
 */
export function computeViewport(container: Size, doc: Size, padding: number): Viewport {
  const raw = fitScale(container, doc, padding);
  // Epsilon guards float error, e.g. 1080 * (587 / 1080) = 586.9999…
  const width = Math.floor(doc.width * raw + 1e-9);
  if (width <= 0) return EMPTY_VIEWPORT;
  const scale = width / doc.width;
  const height = Math.round(doc.height * scale);
  return height > 0 ? { scale, width, height } : EMPTY_VIEWPORT;
}

export function zoomPercent(viewport: Viewport): number {
  return Math.round(viewport.scale * 100);
}
