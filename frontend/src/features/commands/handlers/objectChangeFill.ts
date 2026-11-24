import { resolveTargets } from "../targets";
import type { CommandHandler, HandlerOutcome } from "../types";
import { checkColor } from "../validation";

/**
 * Sets the fill color of one or more objects (shapes and text) in one atomic,
 * undoable step. The color is a validated hex value, normalized to uppercase
 * #RRGGBB. Locked objects may be recolored: locking prevents geometric and
 * destructive edits (move, resize, rotate, delete), not styling. Fill never
 * affects text layout, so recoloring text triggers no re-measurement.
 */
export const objectChangeFillHandler: CommandHandler = {
  parameterKeys: ["objectIds", "fill"],

  execute(document, params): HandlerOutcome {
    const targets = resolveTargets(document, params.objectIds);
    if (!targets.ok) return { kind: "rejected", message: targets.message };
    if (params.fill === undefined) return { kind: "rejected", message: "Tell me which fill color to use." };
    const color = checkColor(params.fill, "The fill color");
    if (!color.ok) return { kind: "rejected", message: color.message };
    const fill = color.value;

    const ids = targets.value.map((object) => object.id);
    if (targets.value.every((object) => object.fill.toUpperCase() === fill)) {
      return {
        kind: "skipped",
        targetIds: ids,
        message: ids.length === 1 ? `The fill is already ${fill}.` : `Those objects are already ${fill}.`,
      };
    }

    const changed = new Set(ids);
    return {
      kind: "applied",
      document: {
        ...document,
        objects: document.objects.map((object) => (changed.has(object.id) ? { ...object, fill } : object)),
      },
      targetIds: ids,
      message: ids.length === 1 ? `Changed the fill to ${fill}.` : `Changed the fill of ${ids.length} objects to ${fill}.`,
    };
  },
};
