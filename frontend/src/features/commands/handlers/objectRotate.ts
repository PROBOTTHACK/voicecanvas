import { normalizeRotation, roundCoordinate } from "../../document/geometry";
import { resolveTargets } from "../targets";
import type { CommandHandler, HandlerOutcome } from "../types";
import { checkNumber } from "../validation";

/** Largest rotation value accepted before normalization (degrees). */
export const MAX_ROTATION_INPUT = 36000;

/**
 * Sets one object's rotation: absolute clockwise degrees about the object's
 * center, rounded to 0.01° and normalized to [0, 360). Because x/y is the
 * top-left of the UNROTATED box and rotation pivots on the center, x/y and
 * size never change. Same angle after normalization is a no-op (`skipped`).
 */
export const objectRotateHandler: CommandHandler = {
  parameterKeys: ["objectId", "rotation"],

  execute(document, params): HandlerOutcome {
    const reject = (message: string): HandlerOutcome => ({ kind: "rejected", message });

    if (params.objectId === undefined) return reject("Select an object first.");
    const targets = resolveTargets(document, [params.objectId]);
    if (!targets.ok) return reject(targets.message);
    const target = targets.value[0];
    const degrees = checkNumber(params.rotation, "The rotation", {
      min: -MAX_ROTATION_INPUT,
      max: MAX_ROTATION_INPUT,
      unit: "degrees",
    });
    if (!degrees.ok) return reject(degrees.message);
    if (target.locked) return reject("That object is locked.");

    // Round, normalize, round again: the modulo can reintroduce float noise
    // (405.13 % 360 = 45.129999…), and 359.999 must become 0, not 360.
    const normalized = roundCoordinate(normalizeRotation(roundCoordinate(degrees.value)));
    const rotation = normalized === 360 ? 0 : normalized;
    if (rotation === target.rotation) {
      return { kind: "skipped", targetIds: [target.id], message: "Nothing rotated." };
    }
    return {
      kind: "applied",
      document: {
        ...document,
        objects: document.objects.map((object) => (object.id === target.id ? { ...object, rotation } : object)),
      },
      targetIds: [target.id],
      message: "Rotated the object.",
    };
  },
};
