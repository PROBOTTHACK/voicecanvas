import { DESIGNS_MESSAGES, DesignConflictError, DesignsError, type DesignsClient, type DesignSummary } from "../../services/designs/designsClient";
import type { ImagesClient } from "../../services/designs/imagesClient";
import { imageHashes } from "../persistence/packing";
import type { ProjectFile } from "../persistence/projectFile";

/**
 * An in-memory designs server for unit tests, with the backend's rules (P-3):
 * revisions, 409 on a stale or taken save, 404 for missing designs. Images
 * (P-5) are kept by hash; a packed design is refused (422) until every image
 * it refers to was uploaded. `fail`
 * makes the next calls throw (status 0 = offline, 401, 413, ...); `calls`
 * records what was asked.
 */
export function fakeDesignsServer() {
  const designs = new Map<string, { project: ProjectFile; revision: number; thumbnail: Blob | null }>();
  const calls: string[] = [];
  const images = new Map<string, Blob>();
  const failures: number[] = [];

  const summary = (id: string): DesignSummary => {
    const stored = designs.get(id)!;
    const document = stored.project.document;
    return { id, name: document.name, width: document.width, height: document.height, updatedAt: document.updatedAt, revision: stored.revision, hasThumbnail: stored.thumbnail !== null };
  };
  const failIfAsked = () => {
    const status = failures.shift();
    if (status === undefined) return;
    throw new DesignsError(status === 0 ? DESIGNS_MESSAGES.unreachable : `Refused with ${status}.`, status);
  };
  const missing = () => new DesignsError("This design wasn't found.", 404);
  const copy = (project: ProjectFile): ProjectFile => JSON.parse(JSON.stringify(project)) as ProjectFile;
  const checkImages = (project: ProjectFile) => {
    if (imageHashes(JSON.stringify(project)).some((hash) => !images.has(hash))) throw new DesignsError("Some of this design's images haven't been uploaded yet.", 422);
  };

  const client: DesignsClient = {
    async list() {
      calls.push("list");
      failIfAsked();
      return [...designs.keys()].map(summary).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },
    async get(id) {
      calls.push(`get ${id}`);
      failIfAsked();
      return designs.has(id) ? { summary: summary(id), project: copy(designs.get(id)!.project) } : null;
    },
    async create(id, project) {
      calls.push(`create ${id}`);
      failIfAsked();
      if (designs.has(id)) throw new DesignConflictError("A design with this id is already saved.", designs.get(id)!.revision);
      checkImages(project);
      designs.set(id, { project: copy(project), revision: 1, thumbnail: null });
      return summary(id);
    },
    async update(id, project, revision) {
      calls.push(`update ${id} @${revision}`);
      failIfAsked();
      const stored = designs.get(id);
      if (!stored) throw missing();
      if (stored.revision !== revision) throw new DesignConflictError("This design was changed somewhere else.", stored.revision);
      checkImages(project);
      designs.set(id, { ...stored, project: copy(project), revision: revision + 1 });
      return summary(id);
    },
    async remove(id) {
      calls.push(`remove ${id}`);
      failIfAsked();
      if (!designs.delete(id)) throw missing();
    },
    async thumbnail(id) {
      calls.push(`thumbnail ${id}`);
      failIfAsked();
      return designs.get(id)?.thumbnail ?? null;
    },
    async putThumbnail(id, image) {
      calls.push(`putThumbnail ${id}`);
      failIfAsked();
      const stored = designs.get(id);
      if (!stored) throw missing();
      stored.thumbnail = image;
    },
  };

  const imagesClient: ImagesClient = {
    async missing(hashes) {
      calls.push(`missing ${hashes.length}`);
      failIfAsked();
      return hashes.filter((hash) => !images.has(hash));
    },
    async upload(hash, image) {
      calls.push(`uploadImage ${hash.slice(0, 8)}`);
      failIfAsked();
      images.set(hash, image);
    },
    async download(hash) {
      calls.push(`downloadImage ${hash.slice(0, 8)}`);
      failIfAsked();
      return images.get(hash) ?? null;
    },
  };

  return {
    client,
    imagesClient,
    images,
    designs,
    calls,
    /** The next calls fail with these statuses, in order. */
    fail: (...statuses: number[]) => void failures.push(...statuses),
    /** A change made somewhere else: the stored design gets a new revision. */
    editElsewhere(id: string, change: (project: ProjectFile) => ProjectFile) {
      const stored = designs.get(id)!;
      designs.set(id, { ...stored, project: change(copy(stored.project)), revision: stored.revision + 1 });
    },
    put(project: ProjectFile, revision = 1) {
      designs.set(project.document.id, { project: copy(project), revision, thumbnail: null });
    },
  };
}
