import { afterEach, describe, expect, it } from "vitest";
import { createInitialEditorState, useEditorStore } from "../../store/editorStore";
import { memoryImageStore } from "../images/imageStore";
import { configureDrafts, duplicateDraft, openDraftResult, renameDraft, saveDraft } from "./drafts";
import { asset, hashOf, imageBlob, withImages } from "./images.fixture";
import { IMAGES_UNAVAILABLE, imageStorage, ImagesUnavailableError } from "./imageStorage";
import { PACKED_VERSION } from "./packing";
import { parseProject, serializeProject } from "./projectFile";
import { memoryStorage, summaryOf } from "./storage";

afterEach(() => {
  configureDrafts({ storage: memoryStorage() });
  useEditorStore.setState(createInitialEditorState(), true);
});

function setup(fetchMissing: Parameters<typeof imageStorage>[2] = () => null) {
  const inner = memoryStorage();
  const images = memoryImageStore();
  const storage = imageStorage(inner, images, fetchMissing);
  configureDrafts({ storage });
  return { inner, images, storage };
}

describe("imageStorage", () => {
  it("stores drafts packed and gives them back with their images embedded", async () => {
    const { inner, images, storage } = setup();
    const document = withImages("d1", asset("a1", "a large photo"));
    const text = serializeProject(document);
    await storage.save(summaryOf(document), text);

    const stored = inner.files.get("d1")!;
    expect(JSON.parse(stored).version).toBe(PACKED_VERSION);
    expect(stored).not.toContain("base64");
    expect(images.images.size).toBe(1);
    expect(await storage.load("d1")).toBe(text);
    expect(await storage.load("missing")).toBeNull();
  });

  it("a duplicated design shares its images", async () => {
    const { images } = setup();
    const document = withImages("d1", asset("a1", "photo"));
    await saveDraft(document);
    const copy = await duplicateDraft("d1");
    expect(copy).not.toBeNull();
    expect(images.images.size).toBe(1);
  });

  it("fetches images it lacks from the account, else refuses to open the design", async () => {
    let online = false;
    const { inner, images, storage } = setup(() => (online ? async () => imageBlob("photo") : null));
    const document = withImages("d1", asset("a1", "photo"));
    // Downloaded from the account: packed, with the image not in this browser yet.
    await imageStorage(inner, memoryImageStore()).save(summaryOf(document), serializeProject(document));

    await expect(storage.load("d1")).rejects.toBeInstanceOf(ImagesUnavailableError);
    const before = useEditorStore.getState().document;
    expect(await openDraftResult("d1")).toBe("images-unavailable");
    expect(useEditorStore.getState().document).toBe(before);
    expect(await renameDraft("d1", "New name")).toEqual({ status: "rejected", message: IMAGES_UNAVAILABLE });
    expect(await duplicateDraft("d1")).toBeNull();

    online = true;
    expect(await openDraftResult("d1")).toBe("opened");
    expect(parseProject(serializeProject(useEditorStore.getState().document))).toEqual({ ok: true, value: document });
    expect(images.images.has(await hashOf("photo"))).toBe(true);
  });

  it("drafts from before P-5 open as they are and are packed when saved again", async () => {
    const inner = memoryStorage();
    const document = withImages("d1", asset("a1", "photo"));
    const legacy = serializeProject(document);
    await inner.save(summaryOf(document), legacy);
    const storage = imageStorage(inner, memoryImageStore());
    expect(await storage.load("d1")).toBe(legacy);
    await storage.save(summaryOf(document), legacy);
    expect(JSON.parse(inner.files.get("d1")!).version).toBe(PACKED_VERSION);
  });

  it("openDraftResult tells a missing design apart", async () => {
    setup();
    expect(await openDraftResult("nowhere")).toBe("not-found");
  });
});
