import { resolveTargets } from "../targets";
import type { CommandHandler, HandlerOutcome } from "../types";

/**
 * Deletes one or more objects. Atomic: either all targets are removed or none
 * (any locked target rejects the whole command). The remaining objects keep
 * their IDs and layer order. Undo restores the deleted objects exactly
 * (same IDs, properties and layer positions) from the history snapshot; the
 * dispatcher drops deleted IDs from the selection.
 */
export const objectDeleteHandler: CommandHandler = {
  parameterKeys: ["objectIds"],

  execute(document, params): HandlerOutcome {
    const targets = resolveTargets(document, params.objectIds);
    if (!targets.ok) return { kind: "rejected", message: targets.message };
    if (targets.value.some((object) => object.locked)) {
      return {
        kind: "rejected",
        message: targets.value.length === 1 ? "That object is locked." : "One of those objects is locked, so nothing was deleted.",
      };
    }

    const deleted = new Set(targets.value.map((object) => object.id));
    const ids = [...deleted];
    return {
      kind: "applied",
      document: { ...document, objects: document.objects.filter((object) => !deleted.has(object.id)) },
      targetIds: ids,
      message: ids.length === 1 ? "Deleted the object." : `Deleted ${ids.length} objects.`,
    };
  },
};
