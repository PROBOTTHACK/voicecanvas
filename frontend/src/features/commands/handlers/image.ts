import { DEFAULT_OBJECT_STATE } from "../../document/defaults";
import { normalizeRotation } from "../../document/geometry";
import { flattenLeaves } from "../../document/tree";
import { checkAsset } from "../../images/assetRules";
import { fitWithin, INSERT_FIT, topLeftFor } from "../../images/fitImage";
import type { ImageAsset, ImageObject } from "../../../types/document";
import type { CommandHandler, HandlerOutcome } from "../types";
import { checkNumber, DIMENSION_RULE, optionalNumber, POSITION_RULE } from "../validation";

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
