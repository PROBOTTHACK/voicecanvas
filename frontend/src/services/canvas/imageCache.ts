import type { ImageAsset } from "../../types/document";

/*
 * Decoded images for the canvas, by asset ID. The adapter syncs it from the
 * document's assets before rendering; `ImageShape` draws from it. Loading is
 * asynchronous, so listeners are told when an image becomes drawable (the
 * adapter re-renders). Assets are immutable by ID, so an entry never changes.
 */

const images = new Map<string, HTMLImageElement>();
const listeners = new Set<() => void>();

/** Starts loading every asset not loaded yet and forgets assets that are gone. */
export function syncImages(assets: Readonly<Record<string, ImageAsset>>): void {
  for (const [id, asset] of Object.entries(assets)) {
    if (images.has(id)) continue;
    const element = new Image();
    element.decoding = "async";
    element.onload = () => listeners.forEach((listener) => listener());
    element.src = asset.dataUrl;
    images.set(id, element);
  }
  for (const id of images.keys()) {
    if (!Object.hasOwn(assets, id)) images.delete(id);
  }
}

/** The image for `assetId` when it is decoded and drawable; null while loading or missing. */
export function drawableImage(assetId: string): HTMLImageElement | null {
  const element = images.get(assetId);
  return element && element.complete && element.naturalWidth > 0 ? element : null;
}

/** Calls `listener` whenever an image finishes loading; returns an unsubscribe function. */
export function onImageLoaded(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
