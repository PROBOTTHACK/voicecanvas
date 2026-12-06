import { describe, expect, it } from "vitest";
import { DESIGNS_MESSAGES, DesignsError } from "./designsClient";
import { createImagesClient, IMAGES_MESSAGES } from "./imagesClient";

const HASH = "a".repeat(64);
const json = (status: number, body: unknown) => new Response(status === 204 ? null : JSON.stringify(body), { status });

function recording(...replies: (Response | Error)[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const client = createImagesClient({
    fetch: async (url, init) => {
      calls.push({ url: String(url), init: init ?? {} });
      const reply = replies.shift()!;
      if (reply instanceof Error) throw reply;
      return reply;
    },
  });
  return { client, calls };
}

describe("imagesClient", () => {
  it("asks which images are missing, in batches of 500", async () => {
    const hashes = Array.from({ length: 501 }, (_, i) => i.toString(16).padStart(64, "0"));
    const { client, calls } = recording(json(200, { missing: [hashes[0]] }), json(200, { missing: [hashes[500]] }));
    expect(await client.missing(hashes)).toEqual([hashes[0], hashes[500]]);
    expect(calls).toHaveLength(2);
    expect(calls[0].url).toBe("/api/images/missing");
    expect(calls[0].init.method).toBe("POST");
    expect(calls[0].init.headers).toEqual({ "X-VoiceCanvas": "1", "Content-Type": "application/json" });
    expect(JSON.parse(String(calls[0].init.body)).hashes).toHaveLength(500);
    expect(await recording().client.missing([])).toEqual([]);
  });

  it("uploads: asks for a URL, PUTs the bytes to storage with the signed headers and no cookies, then confirms", async () => {
    const signed = { "Content-Type": "image/png", "x-amz-checksum-sha256": "c2lnbmVk" };
    const { client, calls } = recording(json(200, { exists: false, url: "http://storage/put", headers: signed }), new Response(null, { status: 200 }), json(204, null));
    const image = new Blob(["png"], { type: "image/png" });
    await client.upload(HASH, image);
    expect(calls.map((call) => call.url)).toEqual([`/api/images/${HASH}/upload`, "http://storage/put", `/api/images/${HASH}/confirm`]);
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ mime: "image/png", size: 3 });
    expect(calls[1].init).toMatchObject({ method: "PUT", body: image, headers: signed, credentials: "omit" });
    expect(calls[2].init.method).toBe("POST");
  });

  it("an image the account has already isn't uploaded again", async () => {
    const { client, calls } = recording(json(200, { exists: true }));
    await client.upload(HASH, new Blob(["png"], { type: "image/png" }));
    expect(calls).toHaveLength(1);
  });

  it("failures carry a plain message and the status", async () => {
    const image = new Blob(["png"], { type: "image/png" });
    const offline = recording(new TypeError("Failed to fetch"));
    await expect(offline.client.upload(HASH, image)).rejects.toEqual(new DesignsError(DESIGNS_MESSAGES.unreachable, 0));

    const tooLarge = recording(json(413, { detail: "This image is too large (limit 10 MB)." }));
    await expect(tooLarge.client.upload(HASH, image)).rejects.toMatchObject({ status: 413, message: "This image is too large (limit 10 MB)." });

    const target = { exists: false, url: "http://storage/put", headers: {} };
    const refused = recording(json(200, target), new Response("<Error/>", { status: 400 }));
    await expect(refused.client.upload(HASH, image)).rejects.toMatchObject({ status: 422, message: IMAGES_MESSAGES.refused });
    const storageDown = recording(json(200, target), new Response("", { status: 503 }));
    await expect(storageDown.client.upload(HASH, image)).rejects.toMatchObject({ status: 503, message: DESIGNS_MESSAGES.unreachable });

    const notConfirmed = recording(json(200, target), new Response(null, { status: 200 }), json(422, { detail: "The uploaded image didn't match. Try again." }));
    await expect(notConfirmed.client.upload(HASH, image)).rejects.toMatchObject({ status: 422, message: "The uploaded image didn't match. Try again." });

    const signedOut = recording(json(401, { detail: "Sign in first." }));
    await expect(signedOut.client.missing([HASH])).rejects.toMatchObject({ status: 401 });
  });

  it("downloads with a plain GET (the server redirects to storage); a missing image is null", async () => {
    const { client, calls } = recording(new Response(new Blob(["png"], { type: "image/png" }), { status: 200 }), json(404, { detail: "This image wasn't found." }));
    const image = await client.download(HASH);
    expect(await image?.text()).toBe("png");
    expect(calls[0].url).toBe(`/api/images/${HASH}`);
    expect(calls[0].init).toEqual({ credentials: "same-origin" });
    expect(await client.download(HASH)).toBeNull();
  });
});
