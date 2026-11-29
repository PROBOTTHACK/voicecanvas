import type { CanvasDocument, CanvasObject } from "../../types/document";
import { allObjects } from "../document/tree";
import type { Check } from "./validation";

/**
 * Resolves the objects a command acts on by stable ID. Rejects empty lists,
 * non-string or duplicate IDs, and IDs that don't exist (e.g. deleted), with
 * user-facing messages. IDs may name objects anywhere in the tree (groups or
 * leaves). Returned objects are in tree order (parents first, bottom to top).
 */
export function resolveTargets(document: CanvasDocument, ids: unknown): Check<CanvasObject[]> {
  if (!Array.isArray(ids) || ids.length === 0) {
    return { ok: false, message: "Select an object first." };
  }
  if (ids.some((id) => typeof id !== "string" || id.length === 0)) {
    return { ok: false, message: "The object reference is invalid." };
  }
  const wanted = new Set(ids as string[]);
  if (wanted.size !== ids.length) {
    return { ok: false, message: "The same object was listed more than once." };
  }
  const targets = allObjects(document).filter((object) => wanted.has(object.id));
  if (targets.length !== wanted.size) {
    return { ok: false, message: "I couldn't find that object. Select it again." };
  }
  return { ok: true, value: targets };
}
