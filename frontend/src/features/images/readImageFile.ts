import type { ImageAssetParams } from "../commands/types";
import { isImageMime, MAX_IMAGE_FILE_SIZE, MAX_IMAGE_SIDE } from "./assetRules";

/*
 * Turning a file from the device into an image upload (browser APIs, no
 * Fabric). Checks the type and size, decodes the image for its natural
 * size, and scales anything over 4096 px on a side down to 4096 px
 * (re-encoded: same format for PNG/JPEG/WebP, PNG for a GIF).
 */

export type ReadResult = { ok: true; asset: ImageAssetParams } | { ok: false; message: string };

const readAsDataUrl = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

/** Scales an image down to fit `MAX_IMAGE_SIDE`, keeping its proportions. */
async function downscale(bitmap: ImageBitmap, mime: string): Promise<{ blob: Blob; width: number; height: number; mime: string }> {
  const scale = MAX_IMAGE_SIDE / Math.max(bitmap.width, bitmap.height);
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = new OffscreenCanvas(width, height);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, width, height);
  const type = mime === "image/gif" ? "image/png" : mime;
  return { blob: await canvas.convertToBlob({ type, quality: 0.92 }), width, height, mime: type };
}

export async function readImageFile(file: File): Promise<ReadResult> {
  const name = file.name || "Image";
  if (!isImageMime(file.type)) return { ok: false, message: `${name} isn't a supported image. Use PNG, JPEG, WebP or GIF.` };
  if (file.size > MAX_IMAGE_FILE_SIZE) return { ok: false, message: `${name} is too large (limit 10 MB).` };
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return { ok: false, message: `${name} couldn't be read as an image.` };
  }
  try {
    const label = name.replace(/\.[^.]+$/, "") || "Image";
    if (bitmap.width <= MAX_IMAGE_SIDE && bitmap.height <= MAX_IMAGE_SIDE) {
      return { ok: true, asset: { name: label, mime: file.type, dataUrl: await readAsDataUrl(file), width: bitmap.width, height: bitmap.height } };
    }
    const scaled = await downscale(bitmap, file.type);
    return { ok: true, asset: { name: label, mime: scaled.mime, dataUrl: await readAsDataUrl(scaled.blob), width: scaled.width, height: scaled.height } };
  } finally {
    bitmap.close();
  }
}
