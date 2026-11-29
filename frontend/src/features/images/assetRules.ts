import { IMAGE_MIME_TYPES, type ImageAsset, type ImageMime } from "../../types/document";
import { MAX_NAME_LENGTH } from "../commands/handlers/rename";
import { isPlainObject, type Check } from "../commands/validation";

/*
 * Rules for an uploaded image (pure). Shared by `image.create` (assets from
 * an upload) and by project-file validation (assets from a file), so both
 * accept exactly the same images.
 */

/** Largest image accepted from the device (bytes). */
export const MAX_IMAGE_FILE_SIZE = 10 * 1024 * 1024;
/** Largest stored side (px); bigger images are scaled down before storing. */
export const MAX_IMAGE_SIDE = 4096;
/** Largest data URL accepted (characters): a 10 MB file as base64, plus its header. */
export const MAX_DATA_URL_LENGTH = 14_000_000;

export const isImageMime = (value: unknown): value is ImageMime => typeof value === "string" && (IMAGE_MIME_TYPES as readonly string[]).includes(value);

/** Matches the data URL to its declared type; base64 characters only. */
function dataUrlMatches(dataUrl: string, mime: ImageMime): boolean {
  const prefix = `data:${mime};base64,`;
  if (!dataUrl.startsWith(prefix)) return false;
  return /^[A-Za-z0-9+/]*={0,2}$/.test(dataUrl.slice(prefix.length));
}

const side = (value: unknown) => typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= MAX_IMAGE_SIDE;

/** Validates an image asset without its ID (the engine assigns IDs to new uploads). */
export function checkAsset(value: unknown): Check<Omit<ImageAsset, "id">> {
  const fail = (message: string): Check<never> => ({ ok: false, message });
  if (!isPlainObject(value)) return fail("The image is missing.");
  const extra = Object.keys(value).find((key) => !["id", "name", "mime", "dataUrl", "width", "height"].includes(key));
  if (extra !== undefined) return fail(`"${extra}" isn't a supported image setting.`);
  if (!isImageMime(value.mime)) return fail("That isn't a supported image. Use PNG, JPEG, WebP or GIF.");
  if (typeof value.dataUrl !== "string" || value.dataUrl.length > MAX_DATA_URL_LENGTH) return fail("The image is too large (limit 10 MB).");
  if (!dataUrlMatches(value.dataUrl, value.mime)) return fail("The image data is damaged or doesn't match its type.");
  if (!side(value.width) || !side(value.height)) return fail(`The image size must be between 1 and ${MAX_IMAGE_SIDE} px on each side.`);
  if (typeof value.name !== "string") return fail("The image name must be text.");
  const name = value.name.trim().slice(0, MAX_NAME_LENGTH) || "Image";
  return { ok: true, value: { name, mime: value.mime, dataUrl: value.dataUrl, width: value.width as number, height: value.height as number } };
}
