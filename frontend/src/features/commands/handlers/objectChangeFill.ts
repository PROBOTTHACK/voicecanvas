import { findLeaf } from "../../document/tree";
import { patchTargets } from "../patchTargets";
import type { CommandHandler, HandlerOutcome } from "../types";
import { checkColor } from "../validation";

/**
 * Sets the fill color of one or more objects (shapes and text) in one atomic,
 * undoable step. The color is a validated hex value, normalized to uppercase
 * #RRGGBB. Locked objects may be recolored: locking prevents geometric and
 * destructive edits (move, resize, rotate, flip, delete), not styling. Fill
 * never affects text layout, so recoloring text triggers no re-measurement.
 */
export const objectChangeFillHandler: CommandHandler = {
  parameterKeys: ["objectIds", "fill"],

  execute(document, params): HandlerOutcome {
    // Targets are checked first (as before): "Select an object first." wins over a missing color.
    const color = params.fill === undefined ? null : checkColor(params.fill, "The fill color");
    // An image or icon named directly (a group with them just skips them).
    if (Array.isArray(params.objectIds)) {
      const types = params.objectIds.map((id) => (typeof id === "string" ? findLeaf(document, id)?.type : undefined));
      if (types.includes("image")) return { kind: "rejected", message: "Images have no fill." };
      if (types.includes("icon")) return { kind: "rejected", message: "Icons have no fill; change their color instead." };
    }
    return patchTargets(document, params.objectIds, {
      types: ["rectangle", "circle", "triangle", "polygon", "star", "text"],
      typeMessage: [
        "Lines and drawings have no fill; change their stroke color instead.",
        "Lines and drawings have no fill; change their stroke color instead.",
      ],
      patch: (object) => {
        if (color === null) return { ok: false, message: "Tell me which fill color to use." };
        if (!color.ok) return color;
        return { ok: true, value: object.fill.toUpperCase() === color.value ? object : { ...object, fill: color.value } };
      },
      changedKeys: ["fill"],
      messages: {
        applied: `Changed the fill to ${color?.ok ? color.value : ""}.`,
        appliedMany: (count) => `Changed the fill of ${count} objects to ${color?.ok ? color.value : ""}.`,
        unchanged: `The fill is already ${color?.ok ? color.value : ""}.`,
        unchangedMany: `Those objects are already ${color?.ok ? color.value : ""}.`,
      },
    });
  },
};
