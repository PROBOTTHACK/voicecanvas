import type { CanvasDocument } from "../../types/document";
import { exportRaster } from "./exportScene";

/** Longest side of a Home card's thumbnail (px). */
export const THUMBNAIL_SIZE = 480;

/** A small PNG of the page for Home (rendered from the model, like export). */
export function renderThumbnail(document: CanvasDocument): Promise<Blob> {
  const scale = Math.min(1, THUMBNAIL_SIZE / Math.max(document.width, document.height));
  return exportRaster(document, { format: "png", scale, transparent: false });
}
