import { describe, expect, it } from "vitest";
import type { ProjectFile } from "../../features/persistence/projectFile";
import { createEmptyDocument } from "../../features/document/createDocument";
import { createDesignsClient, DESIGNS_MESSAGES, DesignConflictError, DesignsError, etag, type DesignSummary } from "./designsClient";

const SUMMARY: DesignSummary = { id: "d-1", name: "Poster", width: 1080, height: 1080, updatedAt: "2026-12-01T12:00:00.000Z", revision: 1, hasThumbnail: false };
const json = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers });

function project(): ProjectFile {
  return { format: "voicecanvas", version: 3, savedAt: "2026-12-01T12:00:00.000Z", document: { ...createEmptyDocument(), id: "d-1", createdAt: "2026-12-01T11:00:00.000Z", updatedAt: "2026-12-01T12:00:00.000Z" } };
}

/** A client whose fetch records each call and answers from `replies` in order. */
function recording(...replies: (Response | Error)[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const client = createDesignsClient({
    fetch: async (url, init) => {
      calls.push({ url: String(url), init: init! });
      const reply = replies.shift()!;
      if (reply instanceof Error) throw reply;
      return reply;
    },
  });
  return { client, calls };
}

describe("designsClient", () => {
  it("lists designs with the cookie and the X-VoiceCanvas header", async () => {
    const { client, calls } = recording(json(200, { designs: [SUMMARY] }));
    expect(await client.list()).toEqual([SUMMARY]);
    expect(calls[0].url).toBe("/api/designs");
    expect(calls[0].init.credentials).toBe("same-origin");
    expect(calls[0].init.headers).toEqual({ "X-VoiceCanvas": "1" });
  });

  it("gets one design (summary and unchecked project); a missing one is null", async () => {
    const stored = project();
    const { client, calls } = recording(json(200, { summary: SUMMARY, project: stored }, { ETag: '"1"' }), json(404, { detail: "This design wasn't found." }));
    expect(await client.get("d-1")).toEqual({ summary: SUMMARY, project: stored });
    expect(await client.get("missing")).toBeNull();
    expect(calls.map((c) => c.url)).toEqual(["/api/designs/d-1", "/api/designs/missing"]);
  });

  it("escapes ids in the address", async () => {
    const { client, calls } = recording(json(404, {}));
    await client.get("a b/c");
    expect(calls[0].url).toBe("/api/designs/a%20b%2Fc");
  });

  it("create PUTs {project} without If-Match; update sends the quoted revision", async () => {
    const { client, calls } = recording(json(201, { summary: SUMMARY }), json(200, { summary: { ...SUMMARY, revision: 2 } }));
    expect(await client.create("d-1", project())).toEqual(SUMMARY);
    expect((await client.update("d-1", project(), 1)).revision).toBe(2);
    expect(calls[0].init.method).toBe("PUT");
    expect(calls[0].init.headers).toEqual({ "X-VoiceCanvas": "1", "Content-Type": "application/json" });
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ project: project() });
    expect(calls[1].init.headers).toEqual({ "X-VoiceCanvas": "1", "Content-Type": "application/json", "If-Match": '"1"' });
    expect(etag(12)).toBe('"12"');
  });

  it("a stale save (or a taken id) is a DesignConflictError with the current revision", async () => {
    const { client } = recording(json(409, { detail: "This design was changed somewhere else.", revision: 3 }), json(409, { detail: "A design with this id is already saved.", revision: 1 }));
    const stale = await client.update("d-1", project(), 2).catch((error: unknown) => error);
    expect(stale).toBeInstanceOf(DesignConflictError);
    expect(stale).toMatchObject({ status: 409, revision: 3, message: "This design was changed somewhere else." });
    const taken = await client.create("d-1", project()).catch((error: unknown) => error);
    expect(taken).toMatchObject({ revision: 1, message: "A design with this id is already saved." });
  });

  it("signed out is a DesignsError with status 401 and the server's message", async () => {
    const { client } = recording(json(401, { detail: "You're not signed in." }));
    const error = await client.list().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(DesignsError);
    expect(error).not.toBeInstanceOf(DesignConflictError);
    expect(error).toMatchObject({ status: 401, message: "You're not signed in." });
  });

  it("network failures are status 0; a non-JSON 5xx reads as unreachable", async () => {
    const { client } = recording(new TypeError("Failed to fetch"), new Response("Bad gateway", { status: 502 }), new Response("??", { status: 400 }));
    await expect(client.list()).rejects.toMatchObject({ status: 0, message: DESIGNS_MESSAGES.unreachable });
    await expect(client.list()).rejects.toMatchObject({ status: 502, message: DESIGNS_MESSAGES.unreachable });
    await expect(client.list()).rejects.toMatchObject({ status: 400, message: DESIGNS_MESSAGES.unexpected });
  });

  it("refuses a reply that doesn't have the expected shape", async () => {
    const { client } = recording(json(200, { designs: [{ id: "x" }] }), json(201, { summary: { id: "d-1" } }));
    await expect(client.list()).rejects.toBeInstanceOf(DesignsError);
    await expect(client.create("d-1", project())).rejects.toBeInstanceOf(DesignsError);
  });

  it("removes a design; a missing one fails with 404", async () => {
    const { client, calls } = recording(new Response(null, { status: 204 }), json(404, { detail: "This design wasn't found." }));
    await client.remove("d-1");
    expect(calls[0].init.method).toBe("DELETE");
    await expect(client.remove("d-1")).rejects.toMatchObject({ status: 404, message: "This design wasn't found." });
  });

  it("uploads and downloads the thumbnail as raw image bytes", async () => {
    const png = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: "image/png" });
    const { client, calls } = recording(new Response(null, { status: 204 }), new Response(png, { status: 200, headers: { "Content-Type": "image/png" } }), json(404, { detail: "This design wasn't found." }));
    await client.putThumbnail("d-1", png);
    expect(calls[0].url).toBe("/api/designs/d-1/thumbnail");
    expect(calls[0].init).toMatchObject({ method: "PUT", body: png, headers: { "X-VoiceCanvas": "1", "Content-Type": "image/png" } });
    const downloaded = await client.thumbnail("d-1");
    expect(downloaded).not.toBeNull();
    expect(new Uint8Array(await downloaded!.arrayBuffer())).toEqual(new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
    expect(await client.thumbnail("d-1")).toBeNull();
  });

  it("a refused thumbnail upload reports the server's message", async () => {
    const { client } = recording(json(413, { detail: "This thumbnail is too large (limit 512 KB)." }));
    await expect(client.putThumbnail("d-1", new Blob(["x"], { type: "image/png" }))).rejects.toMatchObject({ status: 413, message: "This thumbnail is too large (limit 512 KB)." });
  });
});
