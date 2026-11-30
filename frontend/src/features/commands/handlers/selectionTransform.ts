import { unionBounds, visualBounds } from "../../document/arrange";
import { canStretch, mirrorObject, rotateObjectAbout, scaleObject, type Point } from "../../document/multiTransform";
import type { CanvasDocument, CanvasObject, LeafObject } from "../../../types/document";
import { flattenLeaves, lockedInTree, replaceObjects } from "../../document/tree";
import { resolveTargets } from "../targets";
import { FONT_SIZE_RULE } from "../textFormatRules";
import type { CommandHandler, HandlerOutcome } from "../types";
import { checkEnum, checkNumber, LIMITS, POSITION_RULE, type Check } from "../validation";
import { MAX_ROTATION_INPUT } from "./objectRotate";
import { NOUNS } from "./objectResize";

/*
 * Transforming several objects as one (`selection.scale`, `selection.rotate`,
 * `selection.flip`). The engine computes every object's new geometry
 * (`features/document/multiTransform.ts`); the caller only says by how much
 * and about which point. A group target stands for its leaves (a group has no
 * box of its own). Locked targets reject the whole command (a geometric
 * change). Every result is validated before anything changes; one invalid
 * object rejects the command. Nothing changed after rounding = no-op.
 */

const rejected = (message: string): HandlerOutcome => ({ kind: "rejected", message });
const LOCKED = (count: number) => (count === 1 ? "That object is locked." : "One of those objects is locked, so nothing changed.");

/** Largest scale factor one command may apply (each way). */
export const MAX_SCALE_FACTOR = 1000;

interface Targets {
  /** The IDs as given (messages and `targetIds` count these). */
  ids: string[];
  /** The leaves transformed: the leaf targets plus every leaf under a group target. */
  leaves: LeafObject[];
}

function targetsOf(document: CanvasDocument, objectIds: unknown): Check<Targets> {
  const targets = resolveTargets(document, objectIds);
  if (!targets.ok) return targets;
  const leaves = [...new Map(targets.value.flatMap((object) => flattenLeaves(object)).map((leaf) => [leaf.id, leaf])).values()];
  const count = targets.value.length;
  if (targets.value.some((object) => lockedInTree(document, object))) return { ok: false, message: LOCKED(count) };
  return { ok: true, value: { ids: targets.value.map((object) => object.id), leaves } };
}

/** The selection's center: the middle of the union of the targets' visual (rotated) bounds. */
function centerOfTargets(objects: readonly LeafObject[]): Point {
  const b = unionBounds(objects.map(visualBounds));
  return { x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2 };
}

/** Checks a transformed object is still within the editor's limits. */
function checkResult(object: LeafObject): Check<LeafObject> {
  const noun = NOUNS[object.type];
  const minWidth = object.type === "text" ? LIMITS.minTextWidth : LIMITS.minObjectSize;
  const checks = [
    checkNumber(object.width, `The ${noun}'s ${object.type === "line" ? "length" : "width"}`, { min: minWidth, max: LIMITS.maxDimension, unit: "px" }),
    object.type === "text" || object.type === "line" ? null : checkNumber(object.height, `The ${noun}'s height`, { min: LIMITS.minObjectSize, max: LIMITS.maxDimension, unit: "px" }),
    object.type === "text" ? checkNumber(object.fontSize, "The font size", FONT_SIZE_RULE) : null,
    checkNumber(object.x, `The ${noun}'s x position`, POSITION_RULE),
    checkNumber(object.y, `The ${noun}'s y position`, POSITION_RULE),
  ];
  for (const check of checks) if (check && !check.ok) return check;
  return { ok: true, value: object };
}

/** Applies `transform` to every target; rejects on the first invalid result, skips when nothing changed. */
function applyToTargets(
  document: CanvasDocument,
  targets: Targets,
  transform: (object: LeafObject) => LeafObject,
  messages: { applied: (count: number) => string; unchanged: string },
): HandlerOutcome {
  const updates = new Map<string, CanvasObject>();
  for (const target of targets.leaves) {
    const next = checkResult(transform(target));
    if (!next.ok) return rejected(next.message);
    if (JSON.stringify(next.value) !== JSON.stringify(target)) updates.set(target.id, next.value);
  }
  const ids = targets.ids;
  if (updates.size === 0) return { kind: "skipped", targetIds: ids, message: messages.unchanged };
  return {
    kind: "applied",
    document: replaceObjects(document, updates),
    targetIds: ids,
    message: messages.applied(ids.length),
  };
}

const plural = (count: number, one: string, many: string) => (count === 1 ? one : many.replace("#", String(count)));

/**
 * `selection.scale { objectIds, sx, sy?, originX?, originY? }`: scales the
 * objects about the fixed point (originX, originY), document px; without an
 * origin, about the center of their combined visual bounds (so "make it twice
 * as big" keeps it in place). Factors are positive. A stretch (sx != sy) is
 * accepted only when no object is rotated at an angle (the model has no skew);
 * lines always can.
 */
export const selectionScaleHandler: CommandHandler = {
  parameterKeys: ["objectIds", "sx", "sy", "originX", "originY"],

  execute(document, params): HandlerOutcome {
    const targets = targetsOf(document, params.objectIds);
    if (!targets.ok) return rejected(targets.message);
    const factor = { min: 1 / MAX_SCALE_FACTOR, max: MAX_SCALE_FACTOR };
    const sx = checkNumber(params.sx, "The horizontal scale", factor);
    if (!sx.ok) return rejected(sx.message);
    const sy = checkNumber(params.sy ?? params.sx, "The vertical scale", factor);
    if (!sy.ok) return rejected(sy.message);
    if ((params.originX === undefined) !== (params.originY === undefined)) return rejected("Give both coordinates of the scale origin, or neither.");
    let origin = centerOfTargets(targets.value.leaves);
    if (params.originX !== undefined) {
      const ox = checkNumber(params.originX, "The scale origin's x", POSITION_RULE);
      if (!ox.ok) return rejected(ox.message);
      const oy = checkNumber(params.originY, "The scale origin's y", POSITION_RULE);
      if (!oy.ok) return rejected(oy.message);
      origin = { x: ox.value, y: oy.value };
    }
    // Factors equal to within float noise are a uniform scale.
    const uniform = Math.abs(sx.value - sy.value) <= 1e-9 * Math.max(sx.value, sy.value);
    const ky = uniform ? sx.value : sy.value;
    if (!uniform && !canStretch(targets.value.leaves)) {
      return rejected("Objects rotated at an angle can only be scaled proportionally.");
    }
    return applyToTargets(document, targets.value, (object) => scaleObject(object, sx.value, ky, origin), {
      applied: (count) => plural(count, "Resized the object.", "Resized # objects."),
      unchanged: "Nothing changed.",
    });
  },
};

/**
 * `selection.rotate { objectIds, angle, cx?, cy? }`: rotates the objects by
 * `angle` degrees (clockwise) about (cx, cy), by default the center of their
 * combined visual bounds. Each object's center moves and its rotation adds up.
 */
export const selectionRotateHandler: CommandHandler = {
  parameterKeys: ["objectIds", "angle", "cx", "cy"],

  execute(document, params): HandlerOutcome {
    const targets = targetsOf(document, params.objectIds);
    if (!targets.ok) return rejected(targets.message);
    const angle = checkNumber(params.angle, "The rotation", { min: -MAX_ROTATION_INPUT, max: MAX_ROTATION_INPUT, unit: "degrees" });
    if (!angle.ok) return rejected(angle.message);
    if ((params.cx === undefined) !== (params.cy === undefined)) return rejected("Give both coordinates of the rotation center, or neither.");
    let pivot = centerOfTargets(targets.value.leaves);
    if (params.cx !== undefined) {
      const cx = checkNumber(params.cx, "The rotation center's x", POSITION_RULE);
      if (!cx.ok) return rejected(cx.message);
      const cy = checkNumber(params.cy, "The rotation center's y", POSITION_RULE);
      if (!cy.ok) return rejected(cy.message);
      pivot = { x: cx.value, y: cy.value };
    }
    return applyToTargets(document, targets.value, (object) => rotateObjectAbout(object, angle.value, pivot), {
      applied: (count) => plural(count, "Rotated the object.", "Rotated # objects."),
      unchanged: "Nothing rotated.",
    });
  },
};

/**
 * `selection.flip { objectIds, axis }`: mirrors the objects as one across the
 * center of their combined visual bounds (each object's position, flip and
 * rotation change together: the exact mirror image).
 */
export const selectionFlipHandler: CommandHandler = {
  parameterKeys: ["objectIds", "axis"],

  execute(document, params): HandlerOutcome {
    if (params.axis === undefined) return rejected("Tell me whether to flip horizontally or vertically.");
    const axis = checkEnum(params.axis, ["horizontal", "vertical"] as const, "The flip direction");
    if (!axis.ok) return rejected(axis.message);
    const targets = targetsOf(document, params.objectIds);
    if (!targets.ok) return rejected(targets.message);
    const center = centerOfTargets(targets.value.leaves);
    return applyToTargets(document, targets.value, (object) => mirrorObject(object, axis.value, center), {
      applied: (count) => plural(count, `Flipped the object ${axis.value}ly.`, `Flipped # objects ${axis.value}ly.`),
      unchanged: "Nothing flipped.",
    });
  },
};
