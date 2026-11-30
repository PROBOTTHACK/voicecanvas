import { roundCoordinate } from "../../document/geometry";
import type { CanvasObject, CanvasObjectType } from "../../../types/document";
import { lockedInTree, replaceObject } from "../../document/tree";
import { resolveTargets } from "../targets";
import { GROUP_TRANSFORM_MESSAGE } from "./objectRotate";
import type { CommandHandler, HandlerOutcome } from "../types";
import { checkNumber, LIMITS, POSITION_RULE } from "../validation";

/** Noun used in messages ("The rectangle's width ..."); matches shape.create/text.create wording. */
export const NOUNS: Record<CanvasObjectType, string> = {
  rectangle: "rectangle",
  circle: "circle",
  triangle: "triangle",
  polygon: "polygon",
  star: "star",
  line: "line",
  path: "drawing",
  text: "text box",
  group: "group",
  image: "image",
  icon: "icon",
};

/**
 * Sets one object's box: top-left of the UNROTATED box (x/y) and size, in
 * document pixels, rounded to 0.01 px. Rotation (about the center), IDs,
 * layer order and every other property are untouched. Text is width-only:
 * its height follows its content and is re-measured by the renderer
 * (`text.sync_layout` amends this command's history entry). A rectangle's
 * corner radius is clamped to half its smaller side, as on creation.
 * Omitted values are computed by the engine: without x/y (both or neither)
 * the object's center stays where it is; without width or height that side
 * keeps its size (at least one of them is required), so "make it 500 wide"
 * needs no arithmetic from the caller.
 * No change after rounding is a no-op (`skipped`, no history entry).
 */
export const objectResizeHandler: CommandHandler = {
  parameterKeys: ["objectId", "x", "y", "width", "height"],

  execute(document, params): HandlerOutcome {
    const reject = (message: string): HandlerOutcome => ({ kind: "rejected", message });

    if (params.objectId === undefined) return reject("Select an object first.");
    const targets = resolveTargets(document, [params.objectId]);
    if (!targets.ok) return reject(targets.message);
    const target = targets.value[0];
    if (target.type === "group") return reject(GROUP_TRANSFORM_MESSAGE);
    const label = NOUNS[target.type];
    const isText = target.type === "text";
    // Width-only: a text's height follows its content; a line's height is its stroke width.
    const widthOnly = isText || target.type === "line";

    if (isText && params.height !== undefined) {
      return reject("Text height follows its content; only its width can be changed.");
    }
    if (target.type === "line" && params.height !== undefined) {
      return reject("A line's thickness is its stroke width; only its length can be changed.");
    }
    if (params.width === undefined && params.height === undefined) return reject(`Tell me the ${label}'s new size.`);
    if ((params.x === undefined) !== (params.y === undefined)) return reject("Give both coordinates of the position, or neither.");

    const minWidth = isText ? LIMITS.minTextWidth : LIMITS.minObjectSize;
    const width =
      params.width === undefined
        ? { ok: true as const, value: target.width }
        : checkNumber(params.width, `The ${label}'s width`, { min: minWidth, max: LIMITS.maxDimension, unit: "px" });
    if (!width.ok) return reject(width.message);
    const height =
      widthOnly || params.height === undefined
        ? { ok: true as const, value: target.height }
        : checkNumber(params.height, `The ${label}'s height`, { min: LIMITS.minObjectSize, max: LIMITS.maxDimension, unit: "px" });
    if (!height.ok) return reject(height.message);
    // Without a position, keep the center (rotation is about the center, so it stays put on screen).
    const x = params.x === undefined
      ? { ok: true as const, value: target.x + (target.width - width.value) / 2 }
      : checkNumber(params.x, `The ${label}'s x position`, POSITION_RULE);
    if (!x.ok) return reject(x.message);
    const y = params.y === undefined
      ? { ok: true as const, value: widthOnly ? target.y : target.y + (target.height - height.value) / 2 }
      : checkNumber(params.y, `The ${label}'s y position`, POSITION_RULE);
    if (!y.ok) return reject(y.message);

    if (lockedInTree(document, target)) return reject("That object is locked.");

    const box = {
      x: roundCoordinate(x.value),
      y: roundCoordinate(y.value),
      // Rounding can't push a valid size below its minimum (minimums are whole px).
      width: roundCoordinate(width.value),
      height: widthOnly ? target.height : roundCoordinate(height.value),
    };
    if (box.x === target.x && box.y === target.y && box.width === target.width && box.height === target.height) {
      return { kind: "skipped", targetIds: [target.id], message: "Nothing changed." };
    }

    let resized: CanvasObject = { ...target, ...box };
    if (resized.type === "rectangle") {
      resized = { ...resized, cornerRadius: Math.min(resized.cornerRadius, Math.min(box.width, box.height) / 2) };
    }

    return {
      kind: "applied",
      document: replaceObject(document, target.id, resized),
      targetIds: [target.id],
      message: `Resized the ${label}.`,
    };
  },
};
