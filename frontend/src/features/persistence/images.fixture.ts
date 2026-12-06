import type { CanvasDocument, ImageAsset } from "../../types/document";
import { createEmptyDocument } from "../document/createDocument";
import { decodeBase64, sha256Hex } from "../images/imageStore";

/** Designs with uploaded images for unit tests (P-5). The bytes are any text; validation doesn't decode images. */

export const IMAGES_SAVED_AT = "2026-12-06T10:00:00.000Z";

export function asset(id: string, payload: string, mime: ImageAsset["mime"] = "image/png"): ImageAsset {
  return { id, name: `${id}.png`, mime, dataUrl: `data:${mime};base64,${btoa(payload)}`, width: 40, height: 30 };
}

export function withImages(id: string, ...assets: ImageAsset[]): CanvasDocument {
  return { ...createEmptyDocument(), id, createdAt: IMAGES_SAVED_AT, updatedAt: IMAGES_SAVED_AT, assets: Object.fromEntries(assets.map((item) => [item.id, item])) };
}

export const hashOf = (payload: string): Promise<string> => sha256Hex(decodeBase64(btoa(payload)));

export const imageBlob = (payload: string, type = "image/png"): Blob => new Blob([decodeBase64(btoa(payload))], { type });
