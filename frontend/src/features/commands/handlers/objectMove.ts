import { roundCoordinate } from "../../document/geometry";
import type { CanvasObject } from "../../../types/document";
import { resolveTargets } from "../targets";
import type { CommandHandler, HandlerOutcome } from "../types";
import { checkNumber, LIMITS } from "../validation";

/** Largest single translation accepted (document px). */
export const MAX_MOVE_DELTA = 2 * LIMITS.maxCoordinate;

/**
 * Translates one or more objects by (dx, dy). Spatial math lives here (rule 10):
 * every target gets the same delta, so relative positions are preserved
 * exactly. Atomic: either all targets move or none. Only x/y change; IDs,
 * layer order, size and rotation are untouched. A zero delta is a no-op
 * (`skipped`, no history entry).
 */
export const objectMoveHandler: CommandHandler = {
  parameterKeys: ["objectIds", "dx", "dy"],

  execute(document, params): HandlerOutcome {
    const reject = (message: string): HandlerOutcome => ({ kind: "rejected", message });

    const targets = resolveTargets(document, params.objectIds);
    if (!targets.ok) return reject(targets.message);
    const rule = { min: -MAX_MOVE_DELTA, max: MAX_MOVE_DELTA, unit: "px" };
    const dx = checkNumber(params.dx, "The horizontal move", rule);
    if (!dx.ok) return reject(dx.message);
    const dy = checkNumber(params.dy, "The vertical move", rule);
    if (!dy.ok) return reject(dy.message);

    if (targets.value.some((object) => object.locked)) return reject("That object is locked.");

    const deltaX = roundCoordinate(dx.value);
    const deltaY = roundCoordinate(dy.value);
    const ids = targets.value.map((object) => object.id);
    if (deltaX === 0 && deltaY === 0) {
      return { kind: "skipped", targetIds: ids, message: "Nothing moved." };
    }

    const moved = new Map<string, CanvasObject>();
    for (const object of targets.value) {
      const x = roundCoordinate(object.x + deltaX);
      const y = roundCoordinate(object.y + deltaY);
      if (Math.abs(x) > LIMITS.maxCoordinate || Math.abs(y) > LIMITS.maxCoordinate) {
        return reject(`That would move the object too far off the canvas (limit ±${LIMITS.maxCoordinate} px).`);
      }
      moved.set(object.id, { ...object, x, y });
    }

    return {
      kind: "applied",
      document: { ...document, objects: document.objects.map((object) => moved.get(object.id) ?? object) },
      targetIds: ids,
      message: ids.length === 1 ? "Moved the object." : `Moved ${ids.length} objects.`,
    };
  },
};
