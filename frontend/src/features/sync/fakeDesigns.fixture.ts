import { DESIGNS_MESSAGES, DesignConflictError, DesignsError, type DesignsClient, type DesignSummary } from "../../services/designs/designsClient";
import type { ProjectFile } from "../persistence/projectFile";

/**
 * An in-memory designs server for unit tests, with the backend's rules (P-3):
 * revisions, 409 on a stale or taken save, 404 for missing designs. `fail`
 * makes the next calls throw (status 0 = offline, 401, 413, ...); `calls`
 * records what was asked.
 */
export function fakeDesignsServer() {
  const designs = new Map<string, { project: ProjectFile; revision: number; thumbnail: Blob | null }>();
  const calls: string[] = [];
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
      designs.set(id, { project: copy(project), revision: 1, thumbnail: null });
      return summary(id);
    },
    async update(id, project, revision) {
      calls.push(`update ${id} @${revision}`);
      failIfAsked();
      const stored = designs.get(id);
      if (!stored) throw missing();
      if (stored.revision !== revision) throw new DesignConflictError("This design was changed somewhere else.", stored.revision);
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

  return {
    client,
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
