import { checkPageSide } from "../../document/pageSizes";
import { roundCoordinate } from "../../document/geometry";
import { scaleObject } from "../../document/multiTransform";
import { mapLeaves } from "../../document/tree";
import type { LeafObject } from "../../../types/document";
import type { CommandHandler, HandlerOutcome } from "../types";

/*
 * `document.resize { width, height, scaleContent? }` (EX-15): changes the page
 * size in one undoable step. The content stays centered on the page:
 * - scaleContent false (default): objects keep their size and move by half
 *   the size change;
 * - scaleContent true: everything is scaled uniformly by min(W'/W, H'/H) about
 *   the page's top-left (sizes, font sizes, strokes, corner radii, line
 *   thickness), then centered on the new page.
 * Locked objects follow too: the page changes, not the objects.
 */

const rejected = (message: string): HandlerOutcome => ({ kind: "rejected", message });

const translate = (o: LeafObject, dx: number, dy: number): LeafObject => ({ ...o, x: roundCoordinate(o.x + dx), y: roundCoordinate(o.y + dy) });

/** Uniform scale of one object about the page origin, strokes and corners included. */
function scaleWithStrokes(o: LeafObject, s: number): LeafObject {
  let next = scaleObject(o, s, s, { x: 0, y: 0 });
  if (next.type === "line") {
    // `scaleObject` keeps a line's thickness; a page rescale scales it, about the line's axis.
    const thickness = roundCoordinate(Math.max(o.height * s, 1));
    next = { ...next, y: roundCoordinate(next.y + next.height / 2 - thickness / 2), height: thickness };
  }
  if (next.strokeWidth !== undefined) next = { ...next, strokeWidth: roundCoordinate(next.strokeWidth * s) };
  if (next.type === "rectangle" && o.type === "rectangle") next = { ...next, cornerRadius: roundCoordinate(o.cornerRadius * s) };
  return next;
}

export const documentResizeHandler: CommandHandler = {
  parameterKeys: ["width", "height", "scaleContent"],

  execute(document, params): HandlerOutcome {
    const width = checkPageSide(params.width, "width");
    if (!width.ok) return rejected(width.message);
    const height = checkPageSide(params.height, "height");
    if (!height.ok) return rejected(height.message);
    if (params.scaleContent !== undefined && typeof params.scaleContent !== "boolean") {
      return rejected("Say whether to scale the content: true or false.");
    }
    const W = width.value;
    const H = height.value;
    if (W === document.width && H === document.height) {
      return { kind: "skipped", targetIds: [document.id], message: `The page is already ${W} × ${H} px.` };
    }

    const scale = params.scaleContent === true ? Math.min(W / document.width, H / document.height) : 1;
    const dx = (W - document.width * scale) / 2;
    const dy = (H - document.height * scale) / 2;
    const resized = mapLeaves(document, (leaf) => translate(scale === 1 ? leaf : scaleWithStrokes(leaf, scale), dx, dy));

    return {
      kind: "applied",
      document: { ...resized, width: W, height: H },
      targetIds: [document.id],
      message: `Resized the page to ${W} × ${H} px.`,
    };
  },
};
