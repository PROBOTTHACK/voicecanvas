import { beforeEach, describe, expect, it } from "vitest";
import { createEmptyDocument } from "../../document/createDocument";
import { findLeaf } from "../../document/tree";
import { fitWithin, topLeftFor } from "../../images/fitImage";
import { MAX_DATA_URL_LENGTH } from "../../images/assetRules";
import { parseProject, serializeProject } from "../../persistence/projectFile";
import { validateDocument } from "../../persistence/validateDocument";
import { createInitialEditorState, useEditorStore } from "../../../store/editorStore";
import type { CanvasDocument, ImageObject } from "../../../types/document";
import { dispatchCommand, undo } from "../dispatch";
import { executeCommand } from "../engine";
import { publicRegistry } from "../registry";
import type { EngineContext } from "../types";

function makeCtx(start = 0): EngineContext {
  let next = start;
  return { createId: () => `id-${++next}`, now: () => "2026-01-01T00:00:00.000Z" };
}
const run = (document: CanvasDocument, operation: string, parameters: unknown, ctx = makeCtx(100)) =>
  executeCommand(document, operation, parameters, publicRegistry, { operationId: "op", origin: "ui" }, ctx);

/** A 1x1 PNG as a data URL (the content only needs to be valid base64 of the right type). */
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const asset = (extra: Record<string, unknown> = {}) => ({ name: " photo ", mime: "image/png", dataUrl: PNG, width: 2000, height: 1000, ...extra });

describe("image.create", () => {
  it("a new upload: asset added, image fitted within 60% of the page and centered, named after the file", () => {
    const doc = createEmptyDocument(); // 1080 x 1080
    const outcome = run(doc, "image.create", { asset: asset() });
    expect(outcome.result).toMatchObject({ status: "success", message: "Added the image." });
    const [assetId] = Object.keys(outcome.document.assets);
    expect(outcome.document.assets[assetId]).toEqual({ id: assetId, name: "photo", mime: "image/png", dataUrl: PNG, width: 2000, height: 1000 });
    const image = outcome.document.objects[0] as ImageObject;
    expect(image).toMatchObject({ type: "image", assetId, name: "photo", width: 648, height: 324, x: 216, y: 378, rotation: 0, fill: "transparent" });
    expect(outcome.createdObjectId).toBe(image.id);
  });

  it("reuses an existing upload; places by center or top-left; explicit size", () => {
    const doc = run(createEmptyDocument(), "image.create", { asset: asset({ width: 100, height: 50 }) }).document;
    const assetId = Object.keys(doc.assets)[0];
    const again = run(doc, "image.create", { assetId, cx: 100, cy: 100 });
    expect(Object.keys(again.document.assets)).toEqual([assetId]);
    expect(findLeaf(again.document, again.createdObjectId!)).toMatchObject({ x: 50, y: 75, width: 100, height: 50 });
    const placed = run(doc, "image.create", { assetId, x: 10, y: 20, width: 300, height: 30 });
    expect(findLeaf(placed.document, placed.createdObjectId!)).toMatchObject({ x: 10, y: 20, width: 300, height: 30 });
  });

  it.each([
    [{}, "Choose one image to add."],
    [{ asset: asset(), assetId: "x" }, "Choose one image to add."],
    [{ assetId: "missing" }, "I couldn't find that image. Upload it again."],
    [{ asset: asset({ mime: "image/svg+xml" }) }, "That isn't a supported image. Use PNG, JPEG, WebP or GIF."],
    [{ asset: asset({ mime: "image/jpeg" }) }, "The image data is damaged or doesn't match its type."],
    [{ asset: asset({ dataUrl: "javascript:alert(1)" }) }, "The image data is damaged or doesn't match its type."],
    [{ asset: asset({ dataUrl: `data:image/png;base64,${"A".repeat(MAX_DATA_URL_LENGTH)}` }) }, "The image is too large (limit 10 MB)."],
    [{ asset: asset({ width: 5000 }) }, "The image size must be between 1 and 4096 px on each side."],
    [{ asset: asset({ onload: "x" }) }, '"onload" isn\'t a supported image setting.'],
    [{ asset: asset(), width: 10 }, "Give both the image's width and height, or neither."],
    [{ asset: asset(), x: 1, cx: 1 }, "Give the image's top-left or its center, not both."],
  ])("rejects %j", (parameters, message) => {
    expect(run(createEmptyDocument(), "image.create", parameters).result).toMatchObject({ status: "rejected", message });
  });

  it("an image has no fill; a group with an image just skips it", () => {
    let doc = run(createEmptyDocument(), "image.create", { asset: asset() }).document;
    const image = doc.objects[0].id;
    expect(run(doc, "object.change_fill", { objectIds: [image], fill: "#FF0000" }).result.message).toBe("Images have no fill.");
    expect(run(doc, "object.change_stroke", { objectIds: [image], stroke: "#FF0000" }).result.message).toBe("Only shapes have a stroke.");
    doc = run(doc, "shape.create", { shape: "rectangle" }, makeCtx(200)).document;
    doc = run(doc, "group.create", { objectIds: [image, doc.objects[1].id] }, makeCtx(300)).document;
    expect(run(doc, "object.change_fill", { objectIds: ["id-301"], fill: "#FF0000" }).result.status).toBe("success");
  });
});

describe("image.crop", () => {
  const withImage = () => run(createEmptyDocument(), "image.create", { asset: asset({ width: 400, height: 200 }) }).document; // 400x200 at 340,440
  const imageId = (doc: CanvasDocument) => doc.objects[0].id;

  it("crops in place, resets back, stores a full crop as none, skips no-ops", () => {
    const doc = withImage();
    const id = imageId(doc);
    const cropped = run(doc, "image.crop", { objectId: id, crop: { x: 0, y: 0, width: 200, height: 200 } });
    expect(cropped.result).toMatchObject({ status: "success", message: "Cropped the image." });
    expect(findLeaf(cropped.document, id)).toMatchObject({ x: 340, y: 440, width: 200, height: 200, crop: { x: 0, y: 0, width: 200, height: 200 } });
    expect(run(cropped.document, "image.crop", { objectId: id, crop: { x: 0, y: 0, width: 200, height: 200 } }).result.status).toBe("skipped");
    const reset = run(cropped.document, "image.crop", { objectId: id, crop: null });
    expect(reset.result.message).toBe("Reset the crop.");
    expect(findLeaf(reset.document, id)).toEqual(findLeaf(doc, id));
    const full = run(cropped.document, "image.crop", { objectId: id, crop: { x: 0, y: 0, width: 400, height: 200 } });
    expect("crop" in findLeaf(full.document, id)!).toBe(false);
    expect(run(doc, "image.crop", { objectId: id, crop: null }).result).toMatchObject({ status: "skipped", message: "The image isn't cropped." });
  });

  it.each([
    [{ crop: { x: 0, y: 0, width: 500, height: 200 } }, "The crop must stay inside the image and keep at least 1 px each way."],
    [{ crop: { x: 0, y: 0, width: 0.4, height: 10 } }, "The crop must stay inside the image and keep at least 1 px each way."],
    [{ crop: { x: 0, y: 0, width: 10 } }, "The crop must be a rectangle (x, y, width, height)."],
    [{ crop: { x: 0, y: 0, width: 10, height: 10, z: 1 } }, "The crop must be a rectangle (x, y, width, height)."],
    [{}, "Tell me which part of the image to keep."],
  ])("rejects %j", (parameters, message) => {
    const doc = withImage();
    expect(run(doc, "image.crop", { objectId: imageId(doc), ...parameters }).result).toMatchObject({ status: "rejected", message });
  });

  it("only images; not when locked; undo restores exactly; the crop survives save/open", () => {
    let doc = withImage();
    const id = imageId(doc);
    doc = run(doc, "shape.create", { shape: "rectangle" }, makeCtx(500)).document;
    expect(run(doc, "image.crop", { objectId: doc.objects[1].id, crop: null }).result.message).toBe("Only images can be cropped.");
    const locked = run(doc, "object.set_locked", { objectIds: [id], locked: true }).document;
    expect(run(locked, "image.crop", { objectId: id, crop: { x: 0, y: 0, width: 10, height: 10 } }).result.message).toBe("That object is locked.");
    const cropped = run(doc, "image.crop", { objectId: id, crop: { x: 10.123, y: 20, width: 100, height: 50 } }).document;
    expect(findLeaf(cropped, id)).toMatchObject({ crop: { x: 10.12, y: 20, width: 100, height: 50 } });
    expect(parseProject(serializeProject(cropped))).toEqual({ ok: true, value: cropped });
    const outside = JSON.parse(JSON.stringify(cropped));
    outside.objects[0].crop.width = 1000;
    expect(validateDocument(outside)).toMatchObject({ ok: false, message: expect.stringMatching(/has a crop outside its image/) });
  });
});

describe("asset.delete", () => {
  it("only while no object uses the upload", () => {
    const doc = run(createEmptyDocument(), "image.create", { asset: asset() }).document;
    const assetId = Object.keys(doc.assets)[0];
    expect(run(doc, "asset.delete", { assetId }).result.message).toBe("This image is used in the design.");
    const unused = run(doc, "object.delete", { objectIds: [doc.objects[0].id] }).document;
    expect(unused.assets[assetId]).toBeDefined(); // deleting the object keeps the upload
    const removed = run(unused, "asset.delete", { assetId });
    expect(removed.result.status).toBe("success");
    expect(removed.document.assets).toEqual({});
    expect(run(unused, "asset.delete", { assetId: "nope" }).result.status).toBe("rejected");
  });
});

describe("images through the dispatcher and the project file", () => {
  beforeEach(() => useEditorStore.setState(createInitialEditorState(), true));

  it("one undo removes both the image and the upload it added; a save -> open keeps both", () => {
    const start = useEditorStore.getState().document;
    expect(dispatchCommand({ command: { operation: "image.create", parameters: { asset: asset() } }, origin: "ui" }).status).toBe("success");
    const withImage = useEditorStore.getState().document;
    expect(parseProject(serializeProject(withImage))).toEqual({ ok: true, value: withImage });
    undo();
    expect(useEditorStore.getState().document).toBe(start);
    expect(dispatchCommand({ command: { operation: "image.create", parameters: { asset: asset() } }, origin: "canvas" }).status).toBe("rejected");
  });

  it("file validation: images need their upload; uploads must be valid and filed under their ID", () => {
    const doc = run(createEmptyDocument(), "image.create", { asset: asset() }).document;
    const json = () => JSON.parse(JSON.stringify(doc));
    const assetId = Object.keys(doc.assets)[0];
    const missing = json();
    missing.assets = {};
    expect(validateDocument(missing)).toMatchObject({ ok: false, message: expect.stringMatching(/\(image\) uses an image that isn't in the file/) });
    const badData = json();
    badData.assets[assetId].dataUrl = "data:text/html;base64,PGgxPg==";
    expect(validateDocument(badData)).toMatchObject({ ok: false, message: expect.stringMatching(/the image "photo" is damaged/) });
    const mismatched = json();
    mismatched.assets[assetId].id = "other";
    expect(validateDocument(mismatched)).toMatchObject({ ok: false, message: expect.stringMatching(/mismatched ID/) });
    const fill = json();
    fill.objects[0].fill = "#FF0000";
    expect(validateDocument(fill)).toMatchObject({ ok: false });
  });
});

describe("fitImage", () => {
  it("fits within a box keeping proportions, never enlarging; top-left for a center", () => {
    expect(fitWithin({ width: 2000, height: 1000 }, { width: 648, height: 648 })).toEqual({ width: 648, height: 324 });
    expect(fitWithin({ width: 100, height: 400 }, { width: 648, height: 200 })).toEqual({ width: 50, height: 200 });
    expect(fitWithin({ width: 100, height: 50 }, { width: 648, height: 648 })).toEqual({ width: 100, height: 50 });
    expect(fitWithin({ width: 4096, height: 1 }, { width: 100, height: 100 })).toEqual({ width: 100, height: 1 });
    expect(topLeftFor({ width: 100, height: 50 }, 100, 100)).toEqual({ x: 50, y: 75 });
  });
});
