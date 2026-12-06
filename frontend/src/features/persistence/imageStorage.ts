import type { ImageStore } from "../images/imageStore";
import { packProject, unpackProject, type FetchImage } from "./packing";
import type { DraftStorage } from "./storage";

/** A stored design's images are neither in this browser nor reachable in the account. */
export class ImagesUnavailableError extends Error {
  constructor() {
    super(IMAGES_UNAVAILABLE);
    this.name = "ImagesUnavailableError";
  }
}

export const IMAGES_UNAVAILABLE = "Some images in this design couldn't be loaded. Try again when you're online.";

/**
 * The drafts' storage with images kept once each (P-5): `save` packs the
 * project text (images into `images`, by hash), `load` unpacks it again, so
 * callers only ever see ordinary project text with embedded images. An image
 * missing here is fetched from the account (`fetchMissing`, asked at load
 * time: null when signed out); when it can't be, `load` throws
 * `ImagesUnavailableError` rather than returning a broken design.
 */
export function imageStorage(inner: DraftStorage, images: ImageStore, fetchMissing: () => FetchImage | null = () => null): DraftStorage {
  return {
    list: () => inner.list(),
    thumbnail: (id) => inner.thumbnail(id),
    saveThumbnail: (id, image) => inner.saveThumbnail(id, image),
    remove: (id) => inner.remove(id),
    async load(id) {
      const text = await inner.load(id);
      if (text === null) return null;
      const unpacked = await unpackProject(text, images, fetchMissing() ?? undefined);
      if (unpacked === null) throw new ImagesUnavailableError();
      return unpacked;
    },
    async save(summary, text) {
      await inner.save(summary, await packProject(text, images));
    },
  };
}
