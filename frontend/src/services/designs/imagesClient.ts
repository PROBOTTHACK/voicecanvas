import { DESIGNS_MESSAGES, DesignsError } from "./designsClient";

/**
 * The images API (`/api/images`, backend/app/api/images.py): uploaded images
 * kept once each in the signed-in account, by the SHA-256 of their bytes
 * (P-5). Same conventions as `designsClient.ts` (session cookie,
 * `X-VoiceCanvas: 1`, failures as `DesignsError` with a plain message and the
 * status, 0 = network), so the sync engine treats them alike.
 *
 * The bytes go straight to object storage: `upload` asks for a presigned URL,
 * PUTs the image there with the headers it was signed for (type and SHA-256,
 * so storage refuses other bytes), then confirms. `download` follows the
 * server's redirect to a presigned URL.
 */

export interface ImagesClient {
  /** Which of these images the account doesn't have yet. */
  missing(hashes: readonly string[]): Promise<string[]>;
  /** Uploads one image (its bytes must hash to `hash`); nothing to do when the account has it. */
  upload(hash: string, image: Blob): Promise<void>;
  /** The image, or null when it isn't in this account. */
  download(hash: string): Promise<Blob | null>;
}

export const IMAGES_MESSAGES = {
  refused: "An image in this design couldn't be uploaded.",
} as const;

/** The server takes at most this many hashes per question. */
const MISSING_BATCH = 500;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isHeaders = (value: unknown): value is Record<string, string> => isObject(value) && Object.values(value).every((item) => typeof item === "string");

export function createImagesClient({ base = "/api/images", fetch: fetchImpl = (...args) => globalThis.fetch(...args) }: { base?: string; fetch?: typeof fetch } = {}): ImagesClient {
  async function send(url: string, init: RequestInit): Promise<Response> {
    try {
      return await fetchImpl(url, init);
    } catch {
      throw new DesignsError(DESIGNS_MESSAGES.unreachable, 0);
    }
  }

  const api = (path: string, init: RequestInit = {}, headers: Record<string, string> = {}) =>
    send(`${base}${path}`, { ...init, credentials: "same-origin", headers: { "X-VoiceCanvas": "1", ...headers } });
  const post = (path: string, body?: unknown) => api(path, { method: "POST", ...(body === undefined ? {} : { body: JSON.stringify(body) }) }, body === undefined ? {} : { "Content-Type": "application/json" });

  async function failure(response: Response): Promise<DesignsError> {
    const body: unknown = await response.json().catch(() => null);
    const detail = isObject(body) ? body.detail : undefined;
    return new DesignsError(typeof detail === "string" ? detail : response.status >= 500 ? DESIGNS_MESSAGES.unreachable : DESIGNS_MESSAGES.unexpected, response.status);
  }

  return {
    async missing(hashes) {
      const result: string[] = [];
      for (let i = 0; i < hashes.length; i += MISSING_BATCH) {
        const response = await post("/missing", { hashes: hashes.slice(i, i + MISSING_BATCH) });
        const body: unknown = response.ok ? await response.json().catch(() => null) : null;
        const missing = isObject(body) ? body.missing : undefined;
        if (!Array.isArray(missing) || !missing.every((item) => typeof item === "string")) throw await failure(response);
        result.push(...missing);
      }
      return result;
    },
    async upload(hash, image) {
      const asked = await post(`/${hash}/upload`, { mime: image.type, size: image.size });
      const body: unknown = asked.ok ? await asked.json().catch(() => null) : null;
      if (!isObject(body)) throw await failure(asked);
      if (body.exists === true) return;
      if (typeof body.url !== "string" || !isHeaders(body.headers)) throw new DesignsError(DESIGNS_MESSAGES.unexpected, 500);
      // Straight to storage: no cookies, exactly the signed headers.
      const stored = await send(body.url, { method: "PUT", body: image, headers: body.headers, credentials: "omit" });
      if (!stored.ok) throw new DesignsError(stored.status >= 500 ? DESIGNS_MESSAGES.unreachable : IMAGES_MESSAGES.refused, stored.status >= 500 ? stored.status : 422);
      const confirmed = await post(`/${hash}/confirm`);
      if (confirmed.status !== 204) throw await failure(confirmed);
    },
    async download(hash) {
      // A plain GET (no custom header): the redirect to storage then needs no CORS preflight.
      const response = await send(`${base}/${hash}`, { credentials: "same-origin" });
      if (response.status === 404) return null;
      if (!response.ok) throw await failure(response);
      return response.blob();
    },
  };
}

export const imagesClient = createImagesClient();
