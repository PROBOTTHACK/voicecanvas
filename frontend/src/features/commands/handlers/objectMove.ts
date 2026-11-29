import { roundCoordinate } from "../../document/geometry";
import type { CanvasObject } from "../../../types/document";
import { flattenLeaves, lockedInTree, mapObjectLeaves, replaceObjects } from "../../document/tree";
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

    if (targets.value.some((object) => lockedInTree(document, object))) return reject("That object is locked.");

    const deltaX = roundCoordinate(dx.value);
    const deltaY = roundCoordinate(dy.value);
    const ids = targets.value.map((object) => object.id);
    if (deltaX === 0 && deltaY === 0) {
      return { kind: "skipped", targetIds: ids, message: "Nothing moved." };
    }

    // A group moves as one: every leaf under it gets the same delta.
    const tooFar = targets.value.some((object) =>
      flattenLeaves(object).some(
        (leaf) => Math.abs(roundCoordinate(leaf.x + deltaX)) > LIMITS.maxCoordinate || Math.abs(roundCoordinate(leaf.y + deltaY)) > LIMITS.maxCoordinate,
      ),
    );
    if (tooFar) return reject(`That would move the object too far off the canvas (limit ±${LIMITS.maxCoordinate} px).`);
    const moved = new Map<string, CanvasObject>();
    for (const object of targets.value) {
      moved.set(
        object.id,
        mapObjectLeaves(object, (leaf) => ({ ...leaf, x: roundCoordinate(leaf.x + deltaX), y: roundCoordinate(leaf.y + deltaY) })),
      );
    }

    return {
      kind: "applied",
      document: replaceObjects(document, moved),
      targetIds: ids,
      message: ids.length === 1 ? "Moved the object." : `Moved ${ids.length} objects.`,
    };
  },
};
