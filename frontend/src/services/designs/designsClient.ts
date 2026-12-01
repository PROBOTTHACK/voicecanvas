import type { ProjectFile } from "../../features/persistence/projectFile";

/**
 * The designs API (`/api/designs`, backend/app/api/designs.py): designs kept in
 * the signed-in account. Same conventions as `accountClient.ts`: the session
 * cookie goes along (`credentials: "same-origin"`) and every request carries
 * `X-VoiceCanvas: 1`.
 *
 * Saves are revisioned. `create` fails with `DesignConflictError` when the id
 * is already saved; `update` sends `If-Match: "<revision>"` and fails with
 * `DesignConflictError` (holding the current revision) when the design was
 * changed somewhere else in the meantime.
 *
 * `get` returns the project as the server stored it, unchecked: the caller
 * validates it exactly like a file it opens (`parseProject`).
 */

export interface DesignSummary {
  id: string;
  name: string;
  width: number;
  height: number;
  updatedAt: string;
  revision: number;
  hasThumbnail: boolean;
}

export interface StoredDesign {
  summary: DesignSummary;
  /** The stored project object, not yet validated. */
  project: unknown;
}

/** A failure with a plain message; `status` 0 = network, 401 = signed out. */
export class DesignsError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "DesignsError";
    this.status = status;
  }
}

/** The design was saved somewhere else first; `revision` is the one stored now. */
export class DesignConflictError extends DesignsError {
  readonly revision: number;
  constructor(message: string, revision: number) {
    super(message, 409);
    this.name = "DesignConflictError";
    this.revision = revision;
  }
}

export const DESIGNS_MESSAGES = {
  unreachable: "Couldn't reach VoiceCanvas. Check your connection and try again.",
  unexpected: "Something went wrong. Please try again.",
  conflict: "This design was changed somewhere else.",
} as const;

export interface DesignsClient {
  /** The account's designs, newest first. */
  list(): Promise<DesignSummary[]>;
  /** One design, or null when it isn't in this account. */
  get(id: string): Promise<StoredDesign | null>;
  create(id: string, project: ProjectFile): Promise<DesignSummary>;
  /** Saves over `revision`; throws DesignConflictError when it is no longer current. */
  update(id: string, project: ProjectFile, revision: number): Promise<DesignSummary>;
  remove(id: string): Promise<void>;
  /** The design's thumbnail, or null when it has none. */
  thumbnail(id: string): Promise<Blob | null>;
  /** A PNG or JPEG image. */
  putThumbnail(id: string, image: Blob): Promise<void>;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

function isSummary(value: unknown): value is DesignSummary {
  if (!isObject(value)) return false;
  return (
    typeof value.id === "string" &&
    typeof value.name === "string" &&
    typeof value.width === "number" &&
    typeof value.height === "number" &&
    typeof value.updatedAt === "string" &&
    typeof value.revision === "number" &&
    typeof value.hasThumbnail === "boolean"
  );
}

export const etag = (revision: number): string => `"${revision}"`;

interface Reply {
  status: number;
  response: Response | null;
  body: unknown;
}

export function createDesignsClient({ base = "/api/designs", fetch: fetchImpl = (...args) => globalThis.fetch(...args) }: { base?: string; fetch?: typeof fetch } = {}): DesignsClient {
  const url = (id: string, suffix = "") => `${base}/${encodeURIComponent(id)}${suffix}`;

  async function call(path: string, init: RequestInit = {}, { raw = false, headers = {} }: { raw?: boolean; headers?: Record<string, string> } = {}): Promise<Reply> {
    let response: Response;
    try {
      response = await fetchImpl(path, { ...init, credentials: "same-origin", headers: { "X-VoiceCanvas": "1", ...headers } });
    } catch {
      throw new DesignsError(DESIGNS_MESSAGES.unreachable, 0);
    }
    // A successful raw reply (an image) is read by the caller; anything else is {detail}.
    if (raw && response.ok) return { status: response.status, response, body: null };
    const body: unknown = response.status === 204 ? null : await response.json().catch(() => null);
    return { status: response.status, response: null, body };
  }

  const failure = ({ status, body }: Reply): DesignsError => {
    const detail = isObject(body) ? body.detail : undefined;
    if (status === 409 && isObject(body) && typeof body.revision === "number") {
      return new DesignConflictError(typeof detail === "string" ? detail : DESIGNS_MESSAGES.conflict, body.revision);
    }
    // The backend always answers {detail}; anything else (the dev proxy with the backend down) is "unreachable".
    return new DesignsError(typeof detail === "string" ? detail : status >= 500 ? DESIGNS_MESSAGES.unreachable : DESIGNS_MESSAGES.unexpected, status);
  };

  const summaryOf = (reply: Reply, expected: number): DesignSummary => {
    const summary = isObject(reply.body) ? reply.body.summary : undefined;
    if (reply.status === expected && isSummary(summary)) return summary;
    throw failure(reply);
  };

  const save = (id: string, project: ProjectFile, headers: Record<string, string>) =>
    call(url(id), { method: "PUT", body: JSON.stringify({ project }) }, { headers: { "Content-Type": "application/json", ...headers } });

  return {
    async list() {
      const reply = await call(base);
      const designs = isObject(reply.body) ? reply.body.designs : undefined;
      if (reply.status === 200 && Array.isArray(designs) && designs.every(isSummary)) return designs;
      throw failure(reply);
    },
    async get(id) {
      const reply = await call(url(id));
      if (reply.status === 404) return null;
      const body = reply.body;
      if (reply.status === 200 && isObject(body) && isSummary(body.summary) && "project" in body) return { summary: body.summary, project: body.project };
      throw failure(reply);
    },
    async create(id, project) {
      return summaryOf(await save(id, project, {}), 201);
    },
    async update(id, project, revision) {
      return summaryOf(await save(id, project, { "If-Match": etag(revision) }), 200);
    },
    async remove(id) {
      const reply = await call(url(id), { method: "DELETE" });
      if (reply.status !== 204) throw failure(reply);
    },
    async thumbnail(id) {
      const reply = await call(url(id, "/thumbnail"), {}, { raw: true });
      if (reply.status === 404) return null;
      if (reply.response) return reply.response.blob();
      throw failure(reply);
    },
    async putThumbnail(id, image) {
      const reply = await call(url(id, "/thumbnail"), { method: "PUT", body: image }, { headers: { "Content-Type": image.type } });
      if (reply.status !== 204) throw failure(reply);
    },
  };
}

export const designsClient = createDesignsClient();
