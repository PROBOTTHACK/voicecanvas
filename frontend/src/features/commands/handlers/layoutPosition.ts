import { unionBounds, type Bounds } from "../../document/arrange";
import { objectLabel } from "../../document/objectLabel";
import { findObject, objectBounds } from "../../document/tree";
import { resolveTargets } from "../targets";
import type { CommandHandler, HandlerOutcome } from "../types";
import { checkEnum, checkNumber, isPlainObject, LIMITS } from "../validation";
import { objectMoveHandler } from "./objectMove";

/*
 * `layout.position`: puts objects at a place on the page ("top-right corner", "centre")
 * or next to another object ("30 px below the heading"). The spatial math lives here
 * (CLAUDE.md rule 10): the targets move as one, by their combined visual (rotated)
 * bounds; the move itself is an `object.move`, so locks, limits and rounding are the same.
 */

export const POSITION_ANCHORS = [
  "left",
  "right",
  "top",
  "bottom",
  "center",
  "center_x",
  "center_y",
  "top_left",
  "top_right",
  "bottom_left",
  "bottom_right",
] as const;
export type PositionAnchor = (typeof POSITION_ANCHORS)[number];

export const POSITION_SIDES = ["above", "below", "left_of", "right_of"] as const;
export type PositionSide = (typeof POSITION_SIDES)[number];

export const POSITION_ALIGNS = ["start", "center", "end"] as const;
export type PositionAlign = (typeof POSITION_ALIGNS)[number];

const SPACING_RULE = { min: 0, max: LIMITS.maxCoordinate, unit: "px" };

const ANCHOR_WORDS: Record<PositionAnchor, string> = {
  left: "to the left edge",
  right: "to the right edge",
  top: "to the top",
  bottom: "to the bottom",
  center: "to the center",
  center_x: "to the horizontal center",
  center_y: "to the vertical center",
  top_left: "to the top left",
  top_right: "to the top right",
  bottom_left: "to the bottom left",
  bottom_right: "to the bottom right",
};

const SIDE_WORDS: Record<PositionSide, string> = {
  above: "above",
  below: "below",
  left_of: "to the left of",
  right_of: "to the right of",
};

interface Offset {
  dx: number;
  dy: number;
}

/** Where `box` must go for a page anchor (only the axes the anchor names). */
function pageOffset(box: Bounds, anchor: PositionAnchor, page: { width: number; height: number }, margin: number): Offset {
  const w = box.right - box.left;
  const h = box.bottom - box.top;
  let x: number | null = null;
  let y: number | null = null;
  if (anchor === "left" || anchor === "top_left" || anchor === "bottom_left") x = margin;
  if (anchor === "right" || anchor === "top_right" || anchor === "bottom_right") x = page.width - w - margin;
  if (anchor === "top" || anchor === "top_left" || anchor === "top_right") y = margin;
  if (anchor === "bottom" || anchor === "bottom_left" || anchor === "bottom_right") y = page.height - h - margin;
  if (anchor === "center" || anchor === "center_x") x = (page.width - w) / 2;
  if (anchor === "center" || anchor === "center_y") y = (page.height - h) / 2;
  return { dx: x === null ? 0 : x - box.left, dy: y === null ? 0 : y - box.top };
}

/** Where `box` must go to sit on `side` of `ref`, optionally lined up with it on the other axis. */
function relativeOffset(box: Bounds, ref: Bounds, side: PositionSide, gap: number, align: PositionAlign | null): Offset {
  const w = box.right - box.left;
  const h = box.bottom - box.top;
  const horizontalSide = side === "left_of" || side === "right_of";
  let dx = 0;
  let dy = 0;
  if (side === "below") dy = ref.bottom + gap - box.top;
  if (side === "above") dy = ref.top - gap - h - box.top;
  if (side === "right_of") dx = ref.right + gap - box.left;
  if (side === "left_of") dx = ref.left - gap - w - box.left;
  if (align !== null) {
    if (horizontalSide) {
      const y = align === "start" ? ref.top : align === "end" ? ref.bottom - h : (ref.top + ref.bottom - h) / 2;
      dy = y - box.top;
    } else {
      const x = align === "start" ? ref.left : align === "end" ? ref.right - w : (ref.left + ref.right - w) / 2;
      dx = x - box.left;
    }
  }
  return { dx, dy };
}

export const layoutPositionHandler: CommandHandler = {
  parameterKeys: ["objectIds", "anchor", "relativeTo", "margin"],

  execute(document, params, ctx): HandlerOutcome {
    const rejected = (message: string): HandlerOutcome => ({ kind: "rejected", message });

    const targets = resolveTargets(document, params.objectIds);
    if (!targets.ok) return rejected(targets.message);
    const ids = targets.value.map((object) => object.id);
    const box = unionBounds(targets.value.map(objectBounds));

    if ((params.anchor === undefined) === (params.relativeTo === undefined)) {
      return rejected("Tell me where to put it: a place on the page, or next to another object.");
    }

    let offset: Offset;
    let where: string;
    if (params.anchor !== undefined) {
      const anchor = checkEnum(params.anchor, POSITION_ANCHORS, "The position");
      if (!anchor.ok) return rejected(anchor.message);
      const margin = params.margin === undefined ? { ok: true as const, value: 0 } : checkNumber(params.margin, "The margin", SPACING_RULE);
      if (!margin.ok) return rejected(margin.message);
      offset = pageOffset(box, anchor.value, document, margin.value);
      where = ANCHOR_WORDS[anchor.value];
    } else {
      if (params.margin !== undefined) return rejected("A margin only applies to a place on the page.");
      const relative = params.relativeTo;
      if (!isPlainObject(relative)) return rejected("Tell me which object to place it next to.");
      const unknown = Object.keys(relative).find((key) => !["objectId", "side", "gap", "align"].includes(key));
      if (unknown !== undefined) return rejected(`"${unknown}" isn't a supported setting for this action.`);
      const reference = typeof relative.objectId === "string" ? findObject(document, relative.objectId) : undefined;
      if (!reference) return rejected("I couldn't find the object to place it next to.");
      if (ids.includes(reference.id)) return rejected("An object can't be placed next to itself.");
      const side = checkEnum(relative.side, POSITION_SIDES, "The side");
      if (!side.ok) return rejected(side.message);
      const gap = relative.gap === undefined ? { ok: true as const, value: 0 } : checkNumber(relative.gap, "The gap", SPACING_RULE);
      if (!gap.ok) return rejected(gap.message);
      const align = relative.align === undefined ? { ok: true as const, value: null } : checkEnum(relative.align, POSITION_ALIGNS, "The alignment");
      if (!align.ok) return rejected(align.message);
      offset = relativeOffset(box, objectBounds(reference), side.value, gap.value, align.value);
      where = `${SIDE_WORDS[side.value]} ${objectLabel(reference)}`;
    }

    const move = objectMoveHandler.execute(document, { objectIds: ids, dx: offset.dx, dy: offset.dy }, ctx);
    if (move.kind === "rejected") return move;
    const noun = ids.length === 1 ? "It's" : "They're";
    if (move.kind === "skipped") return { ...move, message: `${noun} already ${where.replace(/^to the /, "at the ")}.` };
    return { ...move, message: `Moved ${ids.length === 1 ? "the object" : `${ids.length} objects`} ${where}.` };
  },
};
