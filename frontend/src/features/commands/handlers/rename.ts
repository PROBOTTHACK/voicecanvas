import { findObject, replaceObject } from "../../document/tree";
import { withoutKeys } from "../patchTargets";
import type { CommandHandler, HandlerOutcome } from "../types";

/*
 * Renaming (EX-10): the project name and object/layer names. A name is
 * editor metadata, not geometry, so renaming works on locked objects too
 * (like styling). Names are trimmed and at most `MAX_NAME_LENGTH` characters.
 */

export const MAX_NAME_LENGTH = 100;

const rejected = (message: string): HandlerOutcome => ({ kind: "rejected", message });

/** A trimmed name string, or a user-facing reason it isn't one. */
function readName(value: unknown, subject: string): { ok: true; value: string } | { ok: false; message: string } {
  if (value === undefined) return { ok: false, message: `Tell me the ${subject} new name.` };
  if (typeof value !== "string") return { ok: false, message: `The ${subject} name must be text.` };
  const name = value.trim();
  if (name.length > MAX_NAME_LENGTH) return { ok: false, message: `A name can be at most ${MAX_NAME_LENGTH} characters.` };
  return { ok: true, value: name };
}

/** `document.rename { name }`: the project's name (never empty). */
export const documentRenameHandler: CommandHandler = {
  parameterKeys: ["name"],
  execute(document, params) {
    const name = readName(params.name, "project's");
    if (!name.ok) return rejected(name.message);
    if (name.value.length === 0) return rejected("The project name can't be empty.");
    if (name.value === document.name) return { kind: "skipped", targetIds: [document.id], message: "The project already has that name." };
    return { kind: "applied", document: { ...document, name: name.value }, targetIds: [document.id], message: `Renamed the project to "${name.value}".` };
  },
};

/**
 * `object.rename { objectId, name }`: any object, groups and nested objects
 * included. An empty name removes the custom name, so the automatic label
 * (type, or a text's content) is shown again.
 */
export const objectRenameHandler: CommandHandler = {
  parameterKeys: ["objectId", "name"],
  execute(document, params) {
    if (params.objectId === undefined) return rejected("Select an object first.");
    if (typeof params.objectId !== "string" || params.objectId.length === 0) return rejected("The object reference is invalid.");
    const target = findObject(document, params.objectId);
    if (!target) return rejected("I couldn't find that object. Select it again.");
    const name = readName(params.name, "object's");
    if (!name.ok) return rejected(name.message);
    const current = target.name ?? "";
    if (name.value === current) return { kind: "skipped", targetIds: [target.id], message: "The object already has that name." };
    const next = name.value.length === 0 ? withoutKeys(target, ["name"]) : { ...target, name: name.value };
    return {
      kind: "applied",
      document: replaceObject(document, target.id, next),
      targetIds: [target.id],
      message: name.value.length === 0 ? "Removed the custom name." : `Renamed to "${name.value}".`,
    };
  },
};
