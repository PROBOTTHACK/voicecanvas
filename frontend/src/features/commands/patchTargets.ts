import type { CanvasDocument, CanvasObject, LeafObject, LeafObjectType } from "../../types/document";
import { flattenLeaves, lockedInTree, replaceObjects } from "../document/tree";
import { resolveTargets } from "./targets";
import type { HandlerOutcome } from "./types";
import type { Check } from "./validation";

interface PatchTargetsBase {
  /** Message when a target has another type: [one target, several targets]. */
  typeMessage?: readonly [string, string];
  /** When set, any locked target rejects the whole command with [one, several]. */
  lockedMessage?: readonly [string, string];
  /** Field-equality check for the no-op test (compares the keys the command may change). */
  changedKeys: readonly string[];
  /** User-facing results for one or several targets. */
  messages: {
    applied: string;
    appliedMany: (count: number) => string;
    unchanged: string;
    unchangedMany: string;
  };
}

/**
 * Styling (the default): the patch applies to leaves. A group target expands
 * to its descendants of the supported `types` (others are skipped); it is
 * rejected only when none of them supports the change.
 */
export interface PatchLeavesOptions extends PatchTargetsBase {
  groups?: "expand";
  /** Leaf types the command applies to (all when omitted). */
  types?: readonly LeafObjectType[];
  /** The changed leaf, or a user-facing reason this target can't change. */
  patch: (object: LeafObject) => Check<LeafObject>;
}

/** Group targets are rejected with `groupMessage` (per-object geometry such as flips). */
export interface PatchLeavesNoGroupsOptions extends Omit<PatchLeavesOptions, "groups"> {
  groups: "reject";
  groupMessage: string;
}

/** Every target is patched as itself, groups included (lock, visibility). */
export interface PatchSelfOptions extends PatchTargetsBase {
  groups: "self";
  patch: (object: CanvasObject) => Check<CanvasObject>;
}

export type PatchTargetsOptions = PatchLeavesOptions | PatchLeavesNoGroupsOptions | PatchSelfOptions;

/**
 * Shared body of the multi-target property commands (fill, stroke, opacity,
 * corner radius, flip, lock, visibility...): resolve the targets by ID,
 * enforce type and lock rules, compute each changed object, and apply them all
 * in one atomic step. Unchanged objects keep their reference; if nothing
 * changes at all the command is a no-op (`skipped`, no history entry). Any
 * failure rejects the whole command and leaves the document untouched.
 * Messages count the targets, not the leaves a group expands to.
 */
export function patchTargets(document: CanvasDocument, objectIds: unknown, options: PatchTargetsOptions): HandlerOutcome {
  const reject = (message: string): HandlerOutcome => ({ kind: "rejected", message });
  const pick = (messages: readonly [string, string], count: number) => (count === 1 ? messages[0] : messages[1]);

  const targets = resolveTargets(document, objectIds);
  if (!targets.ok) return reject(targets.message);
  const count = targets.value.length;
  const typeMessage = options.typeMessage ?? ["That object doesn't support this.", "One of those objects doesn't support this."];

  // The objects the patch runs on.
  let subjects: CanvasObject[];
  if (options.groups === "self") {
    subjects = targets.value;
  } else {
    if (options.groups === "reject" && targets.value.some((object) => object.type === "group")) return reject(options.groupMessage);
    const types = options.types;
    const supported = (leaf: LeafObject) => !types || types.includes(leaf.type);
    if (targets.value.some((object) => object.type !== "group" && !supported(object))) return reject(pick(typeMessage, count));
    const leaves: LeafObject[] = [];
    for (const target of targets.value) {
      const matching = flattenLeaves(target).filter(supported);
      if (matching.length === 0) return reject(pick(typeMessage, count));
      leaves.push(...matching);
    }
    subjects = leaves;
  }
  if (options.lockedMessage && targets.value.some((object) => lockedInTree(document, object))) {
    return reject(pick(options.lockedMessage, count));
  }

  const updates = new Map<string, CanvasObject>();
  for (const subject of subjects) {
    const next = options.groups === "self" ? options.patch(subject) : options.patch(subject as LeafObject);
    if (!next.ok) return reject(next.message);
    const record = subject as unknown as Record<string, unknown>;
    const nextRecord = next.value as unknown as Record<string, unknown>;
    if (options.changedKeys.some((key) => record[key] !== nextRecord[key])) updates.set(subject.id, next.value);
  }

  const ids = targets.value.map((object) => object.id);
  const { messages } = options;
  if (updates.size === 0) return { kind: "skipped", targetIds: ids, message: count === 1 ? messages.unchanged : messages.unchangedMany };
  return {
    kind: "applied",
    document: replaceObjects(document, updates),
    targetIds: ids,
    message: count === 1 ? messages.applied : messages.appliedMany(count),
  };
}

/** Returns a copy without the given optional keys (model fields stored only when set). */
export function withoutKeys<T extends object>(object: T, keys: readonly (keyof T)[]): T {
  const copy = { ...object };
  for (const key of keys) delete copy[key];
  return copy;
}
