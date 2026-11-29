import type { CropRect, ImageAsset, ImageObject } from "../../types/document";
import { roundCoordinate } from "../document/geometry";

/*
 * Cropping math (pure, Fabric-free). A crop is the visible part of the
 * original image in its natural px; the image box shows it stretched by
 * (kx, ky) box px per source px. Changing the crop keeps that scale and keeps
 * the content both crops share exactly where it was on the page: the box's
 * center moves by the crop centers' offset times the scale, in the image's
 * own frame (mirrored by a flip, turned by the rotation).
 */

type Box = Pick<ImageObject, "x" | "y" | "width" | "height" | "rotation" | "flipX" | "flipY">;
type Size = Pick<ImageAsset, "width" | "height">;

const EPSILON = 1e-6;

export const fullCrop = (asset: Size): CropRect => ({ x: 0, y: 0, width: asset.width, height: asset.height });

export const isFullCrop = (crop: CropRect, asset: Size) =>
  Math.abs(crop.x) < EPSILON && Math.abs(crop.y) < EPSILON && Math.abs(crop.width - asset.width) < EPSILON && Math.abs(crop.height - asset.height) < EPSILON;

/** The crop in effect (the whole image when none is stored). */
export const currentCrop = (image: Pick<ImageObject, "crop">, asset: Size): CropRect => image.crop ?? fullCrop(asset);

/** Box px per source px on each axis (images may be stretched). */
export function displayScale(image: Box & Pick<ImageObject, "crop">, asset: Size): { kx: number; ky: number } {
  const crop = currentCrop(image, asset);
  return { kx: image.width / crop.width, ky: image.height / crop.height };
}

/** Image-frame offset -> page offset: mirrored by the flips, then turned by the rotation. */
function toPage(image: Box, dx: number, dy: number): { x: number; y: number } {
  const fx = image.flipX ? -dx : dx;
  const fy = image.flipY ? -dy : dy;
  const radians = (image.rotation * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return { x: fx * cos - fy * sin, y: fx * sin + fy * cos };
}

/** Page offset -> image-frame offset (the inverse of `toPage`). */
function toImage(image: Box, dx: number, dy: number): { x: number; y: number } {
  const radians = (-image.rotation * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const rx = dx * cos - dy * sin;
  const ry = dx * sin + dy * cos;
  return { x: image.flipX ? -rx : rx, y: image.flipY ? -ry : ry };
}

/** The box that shows `crop` at the image's current scale, its shared content in place. Unrounded. */
export function exactBoxForCrop(image: Box & Pick<ImageObject, "crop">, asset: Size, crop: CropRect): { x: number; y: number; width: number; height: number } {
  const old = currentCrop(image, asset);
  const { kx, ky } = displayScale(image, asset);
  const shift = toPage(image, (crop.x + crop.width / 2 - (old.x + old.width / 2)) * kx, (crop.y + crop.height / 2 - (old.y + old.height / 2)) * ky);
  const cx = image.x + image.width / 2 + shift.x;
  const cy = image.y + image.height / 2 + shift.y;
  const width = crop.width * kx;
  const height = crop.height * ky;
  return { x: cx - width / 2, y: cy - height / 2, width, height };
}

/** `exactBoxForCrop`, rounded to 0.01 px like every stored coordinate. */
export function boxForCrop(image: Box & Pick<ImageObject, "crop">, asset: Size, crop: CropRect): { x: number; y: number; width: number; height: number } {
  const box = exactBoxForCrop(image, asset, crop);
  return { x: roundCoordinate(box.x), y: roundCoordinate(box.y), width: roundCoordinate(box.width), height: roundCoordinate(box.height) };
}

/**
 * The crop a frame on the page stands for: `frame` is a box (page center and
 * size, same rotation and flip as the image) laid over the image at its
 * current scale.
 */
export function cropForFrame(image: Box & Pick<ImageObject, "crop">, asset: Size, frame: { cx: number; cy: number; width: number; height: number }): CropRect {
  const old = currentCrop(image, asset);
  const { kx, ky } = displayScale(image, asset);
  const local = toImage(image, frame.cx - (image.x + image.width / 2), frame.cy - (image.y + image.height / 2));
  const sx = old.x + old.width / 2 + local.x / kx;
  const sy = old.y + old.height / 2 + local.y / ky;
  const width = frame.width / kx;
  const height = frame.height / ky;
  return { x: sx - width / 2, y: sy - height / 2, width, height };
}

/**
 * A crop kept inside the image, at least 1 px each way, rounded to 0.01.
 * "move": a window that fits is shifted back inside (size kept); "resize":
 * the part outside is cut off (the edges stop at the image's edges).
 */
export function clampCrop(crop: CropRect, asset: Size, mode: "move" | "resize"): CropRect {
  const r = (n: number) => Math.round(n * 100) / 100;
  if (mode === "move") {
    const width = Math.min(Math.max(1, crop.width), asset.width);
    const height = Math.min(Math.max(1, crop.height), asset.height);
    return {
      x: r(Math.min(Math.max(0, crop.x), asset.width - width)),
      y: r(Math.min(Math.max(0, crop.y), asset.height - height)),
      width: r(width),
      height: r(height),
    };
  }
  let left = Math.max(0, crop.x);
  let top = Math.max(0, crop.y);
  let right = Math.min(asset.width, crop.x + crop.width);
  let bottom = Math.min(asset.height, crop.y + crop.height);
  if (right - left < 1) {
    if (left + 1 <= asset.width) right = left + 1;
    else left = right - 1;
  }
  if (bottom - top < 1) {
    if (top + 1 <= asset.height) bottom = top + 1;
    else top = bottom - 1;
  }
  return { x: r(left), y: r(top), width: r(right - left), height: r(bottom - top) };
}

/** Whether `crop` is a valid crop of `asset` (inside it, at least 1 px each way). */
export function isValidCrop(crop: CropRect, asset: Size): boolean {
  const finite = [crop.x, crop.y, crop.width, crop.height].every(Number.isFinite);
  return (
    finite &&
    crop.width >= 1 - EPSILON &&
    crop.height >= 1 - EPSILON &&
    crop.x >= -EPSILON &&
    crop.y >= -EPSILON &&
    crop.x + crop.width <= asset.width + EPSILON &&
    crop.y + crop.height <= asset.height + EPSILON
  );
}
