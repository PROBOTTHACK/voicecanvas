import { DEFAULT_OBJECT_STATE } from "../../document/defaults";
import { normalizeRotation } from "../../document/geometry";
import { findLeaf, flattenLeaves, lockedInTree, replaceObject } from "../../document/tree";
import { boxForCrop, currentCrop, fullCrop, isFullCrop, isValidCrop } from "../../images/cropGeometry";
import { checkAsset } from "../../images/assetRules";
import { fitWithin, INSERT_FIT, topLeftFor } from "../../images/fitImage";
import type { CropRect, ImageAsset, ImageObject } from "../../../types/document";
import { withoutKeys } from "../patchTargets";
import type { CommandHandler, HandlerOutcome } from "../types";
import { checkNumber, DIMENSION_RULE, isPlainObject, LIMITS, optionalNumber, POSITION_RULE } from "../validation";

/*
 * Images (EX-12a). `image.create` adds an image object, and with it a new
 * upload (`asset`) or reuses one (`assetId`), in one undoable step: undo
 * restores the document before it, so an asset it added is gone again.
 * Placement is the engine's (rule 10): fitted within 60% of the page, with its
 * proportions, centered on the page or on (cx, cy). `asset.delete` removes an
 * upload no object uses.
 */

const rejected = (message: string): HandlerOutcome => ({ kind: "rejected", message });

export const imageCreateHandler: CommandHandler = {
  parameterKeys: ["asset", "assetId", "x", "y", "cx", "cy", "width", "height", "rotation"],
  execute(document, params, ctx) {
    if ((params.asset === undefined) === (params.assetId === undefined)) return rejected("Choose one image to add.");
    let asset: ImageAsset;
    let assets = document.assets;
    if (params.asset !== undefined) {
      const checked = checkAsset(params.asset);
      if (!checked.ok) return rejected(checked.message);
      asset = { id: ctx.createId(), ...checked.value };
      assets = { ...document.assets, [asset.id]: asset };
    } else {
      if (typeof params.assetId !== "string" || !Object.hasOwn(document.assets, params.assetId)) return rejected("I couldn't find that image. Upload it again.");
      asset = document.assets[params.assetId];
    }

    // Size: given (both or neither), else fitted within 60% of the page.
    if ((params.width === undefined) !== (params.height === undefined)) return rejected("Give both the image's width and height, or neither.");
    let size = fitWithin(asset, { width: document.width * INSERT_FIT, height: document.height * INSERT_FIT });
    if (params.width !== undefined) {
      const width = checkNumber(params.width, "The image's width", DIMENSION_RULE);
      if (!width.ok) return rejected(width.message);
      const height = checkNumber(params.height, "The image's height", DIMENSION_RULE);
      if (!height.ok) return rejected(height.message);
      size = { width: width.value, height: height.value };
    }

    // Position: a top-left (x, y), or a center (cx, cy), or the page center.
    if (params.x !== undefined || params.y !== undefined) {
      if (params.cx !== undefined || params.cy !== undefined) return rejected("Give the image's top-left or its center, not both.");
    }
    const cx = optionalNumber(params, "cx", "The image's center x", POSITION_RULE, document.width / 2);
    if (!cx.ok) return rejected(cx.message);
    const cy = optionalNumber(params, "cy", "The image's center y", POSITION_RULE, document.height / 2);
    if (!cy.ok) return rejected(cy.message);
    const centered = topLeftFor(size, cx.value, cy.value);
    const x = optionalNumber(params, "x", "The image's x position", POSITION_RULE, centered.x);
    if (!x.ok) return rejected(x.message);
    const y = optionalNumber(params, "y", "The image's y position", POSITION_RULE, centered.y);
    if (!y.ok) return rejected(y.message);
    const rotation = optionalNumber(params, "rotation", "The image's rotation", {}, DEFAULT_OBJECT_STATE.rotation);
    if (!rotation.ok) return rejected(rotation.message);

    const image: ImageObject = {
      id: ctx.createId(),
      type: "image",
      assetId: asset.id,
      name: asset.name,
      x: x.value,
      y: y.value,
      width: size.width,
      height: size.height,
      rotation: normalizeRotation(rotation.value),
      opacity: DEFAULT_OBJECT_STATE.opacity,
      visible: DEFAULT_OBJECT_STATE.visible,
      locked: DEFAULT_OBJECT_STATE.locked,
      fill: "transparent",
    };
    return {
      kind: "applied",
      document: { ...document, assets, objects: [...document.objects, image] },
      targetIds: [image.id],
      message: "Added the image.",
      createdObjectId: image.id,
    };
  },
};

/**
 * `image.crop { objectId, crop }`: shows `crop` (a rectangle in the original
 * image's px) or, with `crop: null`, the whole image again. The engine
 * computes the new box so the content both crops share stays exactly where
 * it was (`boxForCrop`); a crop covering the whole image is stored as none.
 * A geometric edit: rejected for locked images.
 */
export const imageCropHandler: CommandHandler = {
  parameterKeys: ["objectId", "crop"],
  execute(document, params) {
    if (typeof params.objectId !== "string") return rejected("Select an image first.");
    const image = findLeaf(document, params.objectId);
    if (!image) return rejected("I couldn't find that object. Select it again.");
    if (image.type !== "image") return rejected("Only images can be cropped.");
    const asset = document.assets[image.assetId];
    if (!asset) return rejected("This image's file is missing.");
    if (params.crop === undefined) return rejected("Tell me which part of the image to keep.");

    let crop: CropRect;
    if (params.crop === null) {
      crop = fullCrop(asset);
    } else {
      const raw = params.crop;
      const shapeError = "The crop must be a rectangle (x, y, width, height).";
      if (!isPlainObject(raw) || Object.keys(raw).some((key) => !["x", "y", "width", "height"].includes(key))) return rejected(shapeError);
      const values = [raw.x, raw.y, raw.width, raw.height];
      if (!values.every((value) => typeof value === "number" && Number.isFinite(value))) return rejected(shapeError);
      const round = (n: number) => Math.round(n * 100) / 100;
      crop = { x: round(raw.x as number), y: round(raw.y as number), width: round(raw.width as number), height: round(raw.height as number) };
      if (!isValidCrop(crop, asset)) return rejected("The crop must stay inside the image and keep at least 1 px each way.");
    }
    if (lockedInTree(document, image)) return rejected("That object is locked.");

    const before = currentCrop(image, asset);
    if (before.x === crop.x && before.y === crop.y && before.width === crop.width && before.height === crop.height) {
      return { kind: "skipped", targetIds: [image.id], message: params.crop === null ? "The image isn't cropped." : "Nothing changed." };
    }
    const box = boxForCrop(image, asset, crop);
    if (box.width <= 0 || box.height <= 0 || box.width > LIMITS.maxDimension || box.height > LIMITS.maxDimension) {
      return rejected(`That crop would make the image too large (limit ${LIMITS.maxDimension} px).`);
    }
    if (Math.abs(box.x) > LIMITS.maxCoordinate || Math.abs(box.y) > LIMITS.maxCoordinate) return rejected("That crop would move the image too far off the canvas.");
    const full = isFullCrop(crop, asset);
    const next: ImageObject = full ? { ...withoutKeys(image, ["crop"]), ...box } : { ...image, ...box, crop };
    return {
      kind: "applied",
      document: replaceObject(document, image.id, next),
      targetIds: [image.id],
      message: full ? "Reset the crop." : "Cropped the image.",
    };
  },
};

/** `asset.delete { assetId }`: removes an upload, only while no object uses it. */
export const assetDeleteHandler: CommandHandler = {
  parameterKeys: ["assetId"],
  execute(document, params) {
    if (typeof params.assetId !== "string" || !Object.hasOwn(document.assets, params.assetId)) return rejected("I couldn't find that image.");
    const assetId = params.assetId;
    if (flattenLeaves(document).some((leaf) => leaf.type === "image" && leaf.assetId === assetId)) return rejected("This image is used in the design.");
    const { [assetId]: _removed, ...assets } = document.assets;
    return { kind: "applied", document: { ...document, assets }, targetIds: [assetId], message: "Removed the image from your uploads." };
  },
};
