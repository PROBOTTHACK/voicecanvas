import { lockedInTree, replaceObject } from "../../document/tree";
import { resolveTargets } from "../targets";
import type { CommandHandler, HandlerOutcome } from "../types";
import { checkTextContent } from "./textCreate";

/**
 * Replaces the content of one text object (on-canvas editing commits one of
 * these per editing session). The text must be non-blank and within the
 * length limit: an emptied text box is deleted with `object.delete` instead.
 * Locked text can't be edited. Formatting, position and width are untouched;
 * the height is re-measured by the renderer and amended into the same history
 * entry (`text.sync_layout`). Same text = no-op (`skipped`).
 */
export const textUpdateHandler: CommandHandler = {
  parameterKeys: ["objectId", "text"],

  execute(document, params): HandlerOutcome {
    const reject = (message: string): HandlerOutcome => ({ kind: "rejected", message });

    if (params.objectId === undefined) return reject("Select a text first.");
    const targets = resolveTargets(document, [params.objectId]);
    if (!targets.ok) return reject(targets.message);
    const target = targets.value[0];
    if (target.type !== "text") return reject("Only text objects have text to edit.");
    if (params.text === undefined) return reject("Tell me what the text should say.");
    const text = checkTextContent(params.text);
    if (!text.ok) return reject(text.message);
    if (lockedInTree(document, target)) return reject("That text is locked.");

    if (text.value === target.text) {
      return { kind: "skipped", targetIds: [target.id], message: "The text is unchanged." };
    }
    return {
      kind: "applied",
      document: replaceObject(document, target.id, { ...target, text: text.value }),
      targetIds: [target.id],
      message: "Updated the text.",
    };
  },
};
