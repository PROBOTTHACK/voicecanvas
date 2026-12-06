/*
 * Uploaded images kept once each, by the SHA-256 of their bytes (P-5). Stored
 * drafts refer to them as `sha256:<hex>` instead of embedding a data URL
 * (`features/persistence/packing.ts`), so the same photo in several designs,
 * or in a duplicated design, is stored once. IndexedDB in the app
 * (`indexedDbImageStore`, beside the drafts), memory in unit tests.
 */

export interface ImageStore {
  has(hash: string): Promise<boolean>;
  get(hash: string): Promise<Blob | null>;
  /** Stores the bytes under their hash (the caller computed it). */
  put(hash: string, image: Blob): Promise<void>;
}

export function memoryImageStore(): ImageStore & { readonly images: Map<string, Blob> } {
  const images = new Map<string, Blob>();
  return {
    images,
    has: async (hash) => images.has(hash),
    get: async (hash) => images.get(hash) ?? null,
    put: async (hash, image) => {
      images.set(hash, image);
    },
  };
}

/** Lower-case hex SHA-256 of the bytes. */
export async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** The bytes of a Blob. */
export async function bytesOf(image: Blob): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await image.arrayBuffer());
}

/** Base64 text -> bytes (throws on characters that aren't base64). */
export function decodeBase64(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Bytes -> base64 text (in chunks, so large images don't overflow the call stack). */
export function encodeBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += CHUNK) binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return btoa(binary);
}
