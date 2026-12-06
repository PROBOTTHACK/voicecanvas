import type { CanvasDocument } from "../../types/document";
import { bytesOf, decodeBase64, encodeBase64, sha256Hex, type ImageStore } from "../images/imageStore";
import { PROJECT_FORMAT, PROJECT_VERSION, parseProject, serializeProject } from "./projectFile";

/*
 * The stored form of a design (P-5). The editor, the commands, files on disk
 * and export all keep images embedded as data URLs (project format 3). Only
 * where designs are *stored* (the drafts in IndexedDB and the designs in the
 * account) are they packed: format 4, where each asset carries
 * `"image": "sha256:<hex>"` and the bytes are kept once in an `ImageStore`
 * (and, for the account, in object storage). A save is then a few KB however
 * many photos a design has.
 *
 * Packing and unpacking are text -> text, so everything above the storage
 * (`drafts.ts`, autosave, routing) still sees ordinary version 3 project text.
 * Version 3 text from before P-5 passes through unpacking unchanged and is
 * packed the next time it is saved.
 */

export const PACKED_VERSION = 4;
const REF = /^sha256:([0-9a-f]{64})$/;
const DATA_URL = /^data:([^;,]+);base64,(.*)$/s;

export const imageRef = (hash: string): string => `sha256:${hash}`;

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);

interface ProjectParts {
  file: Json;
  document: Json;
  assets: Json;
}

/** The project's file, document and assets objects; null when it isn't project text of `version`. */
function partsOf(text: string, version: number): ProjectParts | null {
  let file: unknown;
  try {
    file = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObject(file) || file.format !== PROJECT_FORMAT || file.version !== version) return null;
  const document = file.document;
  if (!isObject(document) || !isObject(document.assets)) return null;
  return { file, document, assets: document.assets };
}

/** The asset with `from` replaced by `to` in the same place, so packing and unpacking give back the same text. */
const swap = (asset: Json, from: string, to: string, value: string): Json => Object.fromEntries(Object.entries(asset).map(([key, item]) => (key === from ? [to, value] : [key, item])));

const withAssets = ({ file, document }: ProjectParts, version: number, assets: Json): string => JSON.stringify({ ...file, version, document: { ...document, assets } });

/** The hash of every asset of packed text, by asset id; null when an asset has no valid reference. */
function refsOf(assets: Json): Map<string, string> | null {
  const refs = new Map<string, string>();
  for (const [id, asset] of Object.entries(assets)) {
    const match = isObject(asset) && typeof asset.image === "string" ? REF.exec(asset.image) : null;
    if (!match) return null;
    refs.set(id, match[1]);
  }
  return refs;
}

/** Every image (hash) a stored design refers to; empty for version 3 text. */
export function imageHashes(text: string): string[] {
  const parts = partsOf(text, PACKED_VERSION);
  const refs = parts && refsOf(parts.assets);
  return refs ? [...new Set(refs.values())] : [];
}

// Hashing a photo on every autosave would be wasted work: remember the hash of each data URL already stored.
const known = new WeakMap<ImageStore, Map<string, string>>();
const KNOWN_LIMIT = 64;

async function storeDataUrl(dataUrl: string, store: ImageStore): Promise<string | null> {
  let cache = known.get(store);
  if (!cache) known.set(store, (cache = new Map()));
  const cached = cache.get(dataUrl);
  if (cached !== undefined) return cached;
  const match = DATA_URL.exec(dataUrl);
  if (!match) return null;
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = decodeBase64(match[2]);
  } catch {
    return null;
  }
  const hash = await sha256Hex(bytes);
  if (!(await store.has(hash))) await store.put(hash, new Blob([bytes], { type: match[1] }));
  if (cache.size >= KNOWN_LIMIT) cache.delete(cache.keys().next().value!);
  cache.set(dataUrl, hash);
  return hash;
}

/**
 * Version 3 project text -> packed text, with each image's bytes put in the
 * store (once per hash). Text without images, or that can't be packed, is
 * returned unchanged.
 */
export async function packProject(text: string, store: ImageStore): Promise<string> {
  const parts = partsOf(text, PROJECT_VERSION);
  if (!parts || Object.keys(parts.assets).length === 0) return text;
  const assets: Json = {};
  for (const [id, asset] of Object.entries(parts.assets)) {
    if (!isObject(asset) || typeof asset.dataUrl !== "string") return text;
    const hash = await storeDataUrl(asset.dataUrl, store);
    if (hash === null) return text;
    assets[id] = swap(asset, "dataUrl", "image", imageRef(hash));
  }
  return withAssets(parts, PACKED_VERSION, assets);
}

/** Fetches an image this browser doesn't have (from the account); null when it can't. */
export type FetchImage = (hash: string) => Promise<Blob | null>;

/** An image's bytes: from the store, else fetched (checked against its hash, then kept). */
async function imageBytes(hash: string, store: ImageStore, fetchMissing?: FetchImage): Promise<Uint8Array<ArrayBuffer> | null> {
  const stored = await store.get(hash);
  if (stored) return bytesOf(stored);
  const fetched = fetchMissing ? await fetchMissing(hash).catch(() => null) : null;
  if (!fetched) return null;
  const bytes = await bytesOf(fetched);
  if ((await sha256Hex(bytes)) !== hash) return null;
  await store.put(hash, new Blob([bytes], { type: fetched.type }));
  return bytes;
}

/**
 * Packed text -> version 3 project text with every image embedded again.
 * Null when an image is neither in the store nor fetched (offline, never
 * downloaded) or a reference is damaged. Any other text is returned unchanged.
 */
export async function unpackProject(text: string, store: ImageStore, fetchMissing?: FetchImage): Promise<string | null> {
  const parts = partsOf(text, PACKED_VERSION);
  if (!parts) return text;
  const refs = refsOf(parts.assets);
  if (!refs) return null;
  const assets: Json = {};
  for (const [id, asset] of Object.entries(parts.assets) as [string, Json][]) {
    const bytes = await imageBytes(refs.get(id)!, store, fetchMissing);
    if (!bytes) return null;
    assets[id] = swap(asset, "image", "dataUrl", `data:${String(asset.mime)};base64,${encodeBase64(bytes)}`);
  }
  return withAssets(parts, PROJECT_VERSION, assets);
}

/**
 * Packed text -> version 3 text whose images are empty data URLs of the right
 * type, so the design can be validated (`parseProject`) without loading any
 * image. Null when a reference is damaged; other text is returned unchanged.
 */
export function placeholderUnpack(text: string): string | null {
  const parts = partsOf(text, PACKED_VERSION);
  if (!parts) return text;
  if (!refsOf(parts.assets)) return null;
  const assets: Json = {};
  for (const [id, asset] of Object.entries(parts.assets) as [string, Json][]) {
    assets[id] = swap(asset, "image", "dataUrl", typeof asset.mime === "string" ? `data:${asset.mime};base64,` : "");
  }
  return withAssets(parts, PROJECT_VERSION, assets);
}

/** A stored design, validated like a file being opened, without loading its images. */
export interface StoredProject {
  /** The design; a packed one's images are empty placeholders. */
  document: CanvasDocument;
  /** Each asset's image hash (packed designs; empty for version 3). */
  refs: Map<string, string>;
}

/** Reads stored project text (either form); null when it isn't a valid design. */
export function readStoredProject(text: string): StoredProject | null {
  const placeholder = placeholderUnpack(text);
  if (placeholder === null) return null;
  const parsed = parseProject(placeholder);
  if (!parsed.ok) return null;
  const parts = partsOf(text, PACKED_VERSION);
  const refs = (parts && refsOf(parts.assets)) ?? new Map<string, string>();
  return { document: parsed.value, refs };
}

/** Writes a design read with `readStoredProject` (possibly changed) back in its stored form. */
export function writeStoredProject({ document, refs }: StoredProject, savedAt?: string): string {
  const text = serializeProject(document, savedAt);
  if (refs.size === 0) return text;
  const parts = partsOf(text, PROJECT_VERSION)!;
  const assets: Json = {};
  for (const [id, asset] of Object.entries(parts.assets) as [string, Json][]) {
    const hash = refs.get(id);
    if (hash === undefined) return text;
    assets[id] = swap(asset, "dataUrl", "image", imageRef(hash));
  }
  return withAssets(parts, PACKED_VERSION, assets);
}
