import { describe, expect, it } from "vitest";
import { decodeBase64, memoryImageStore } from "../images/imageStore";
import { asset, hashOf, IMAGES_SAVED_AT, withImages } from "./images.fixture";
import { imageHashes, PACKED_VERSION, packProject, placeholderUnpack, readStoredProject, unpackProject, writeStoredProject } from "./packing";
import { parseProject, serializeProject } from "./projectFile";

const SAVED = IMAGES_SAVED_AT;

describe("packing", () => {
  it("packs images into the store by hash and unpacks to the same text", async () => {
    const store = memoryImageStore();
    const text = serializeProject(withImages("d1", asset("a1", "photo one"), asset("a2", "photo two", "image/jpeg")), SAVED);
    const packed = await packProject(text, store);

    const file = JSON.parse(packed);
    expect(file.version).toBe(PACKED_VERSION);
    expect(file.document.assets.a1).toEqual({ id: "a1", name: "a1.png", mime: "image/png", image: `sha256:${await hashOf("photo one")}`, width: 40, height: 30 });
    expect(packed).not.toContain("base64");
    expect(store.images.size).toBe(2);
    expect(store.images.get(await hashOf("photo two"))?.type).toBe("image/jpeg");
    expect(imageHashes(packed).sort()).toEqual([await hashOf("photo one"), await hashOf("photo two")].sort());

    expect(await unpackProject(packed, store)).toBe(text);
  });

  it("stores an image used twice, or by two designs, once", async () => {
    const store = memoryImageStore();
    const shared = asset("a1", "same photo");
    await packProject(serializeProject(withImages("d1", shared, { ...shared, id: "a2" })), store);
    await packProject(serializeProject(withImages("d2", { ...shared, id: "b1" })), store);
    expect(store.images.size).toBe(1);
  });

  it("leaves text without images, older drafts and other text alone", async () => {
    const store = memoryImageStore();
    const plain = serializeProject(withImages("d1"));
    expect(await packProject(plain, store)).toBe(plain);
    expect(await unpackProject(plain, store)).toBe(plain);
    expect(placeholderUnpack(plain)).toBe(plain);
    expect(imageHashes(plain)).toEqual([]);
    expect(await packProject("garbage", store)).toBe("garbage");
    expect(await unpackProject("garbage", store)).toBe("garbage");
    // An embedded image that isn't base64 isn't packed (validation refuses it on open).
    const broken = serializeProject({ ...withImages("d1"), assets: { a1: { ...asset("a1", "x"), dataUrl: "data:image/png;base64,***" } } });
    expect(await packProject(broken, store)).toBe(broken);
    expect(store.images.size).toBe(0);
  });

  it("a missing image makes unpacking fail unless it can be fetched, and a fetched image must match its hash", async () => {
    const text = serializeProject(withImages("d1", asset("a1", "photo")), SAVED);
    const packed = await packProject(text, memoryImageStore());
    const here = memoryImageStore();
    expect(await unpackProject(packed, here)).toBeNull();

    const wrong = async () => new Blob(["something else"], { type: "image/png" });
    expect(await unpackProject(packed, here, wrong)).toBeNull();
    expect(await unpackProject(packed, here, async () => { throw new Error("offline"); })).toBeNull();
    expect(here.images.size).toBe(0);

    const right = async () => new Blob([decodeBase64(btoa("photo"))], { type: "image/png" });
    expect(await unpackProject(packed, here, right)).toBe(text);
    expect(here.images.has(await hashOf("photo"))).toBe(true);
  });

  it("validates a packed design without its images and writes it back unchanged", async () => {
    const document = withImages("d1", asset("a1", "photo"));
    const packed = await packProject(serializeProject(document, SAVED), memoryImageStore());

    const placeholder = placeholderUnpack(packed)!;
    expect(JSON.parse(placeholder).document.assets.a1.dataUrl).toBe("data:image/png;base64,");
    expect(parseProject(placeholder).ok).toBe(true);

    const read = readStoredProject(packed)!;
    expect(read.document.id).toBe("d1");
    expect([...read.refs]).toEqual([["a1", await hashOf("photo")]]);
    expect(writeStoredProject(read, SAVED)).toBe(packed);

    // A version 3 design reads with no references and writes as version 3.
    const legacy = readStoredProject(serializeProject(document, SAVED))!;
    expect(legacy.refs.size).toBe(0);
    expect(writeStoredProject(legacy, SAVED)).toBe(serializeProject(document, SAVED));
  });

  it("refuses damaged references", async () => {
    const packed = JSON.parse(await packProject(serializeProject(withImages("d1", asset("a1", "photo"))), memoryImageStore()));
    for (const image of ["sha256:XYZ", `md5:${"a".repeat(64)}`, 42]) {
      packed.document.assets.a1.image = image;
      const text = JSON.stringify(packed);
      expect(placeholderUnpack(text)).toBeNull();
      expect(readStoredProject(text)).toBeNull();
      expect(await unpackProject(text, memoryImageStore())).toBeNull();
      expect(imageHashes(text)).toEqual([]);
    }
  });
});
