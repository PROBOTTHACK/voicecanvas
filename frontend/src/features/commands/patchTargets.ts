import type { CanvasDocument, CanvasObject } from "../../types/document";
import { resolveTargets } from "./targets";
import type { HandlerOutcome } from "./types";
import type { Check } from "./validation";

export interface PatchTargetsOptions {
  /** Object types the command applies to (all when omitted). */
  types?: readonly CanvasObject["type"][];
  /** Message when a target has another type: [one target, several targets]. */
  typeMessage?: readonly [string, string];
  /** When set, any locked target rejects the whole command with [one, several]. */
  lockedMessage?: readonly [string, string];
  /** The changed object, or a user-facing reason this target can't change. */
  patch: (object: CanvasObject) => Check<CanvasObject>;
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
 * Shared body of the multi-target property commands (fill, stroke, opacity,
 * corner radius, flip...): resolve the targets by ID, enforce type and lock
 * rules, compute each changed object, and apply them all in one atomic step.
 * Unchanged targets keep their object reference; if nothing changes at all the
 * command is a no-op (`skipped`, no history entry). Any failure rejects the
 * whole command and leaves the document untouched.
 */
export function patchTargets(document: CanvasDocument, objectIds: unknown, options: PatchTargetsOptions): HandlerOutcome {
  const reject = (message: string): HandlerOutcome => ({ kind: "rejected", message });
  const pick = (messages: readonly [string, string], count: number) => (count === 1 ? messages[0] : messages[1]);

  const targets = resolveTargets(document, objectIds);
  if (!targets.ok) return reject(targets.message);
  const count = targets.value.length;
  if (options.types && targets.value.some((object) => !options.types!.includes(object.type))) {
    return reject(pick(options.typeMessage ?? ["That object doesn't support this.", "One of those objects doesn't support this."], count));
  }
  if (options.lockedMessage && targets.value.some((object) => object.locked)) return reject(pick(options.lockedMessage, count));

  const updates = new Map<string, CanvasObject>();
  for (const target of targets.value) {
    const next = options.patch(target);
    if (!next.ok) return reject(next.message);
    const record = target as unknown as Record<string, unknown>;
    const nextRecord = next.value as unknown as Record<string, unknown>;
    if (options.changedKeys.some((key) => record[key] !== nextRecord[key])) updates.set(target.id, next.value);
  }

  const ids = targets.value.map((object) => object.id);
  const { messages } = options;
  if (updates.size === 0) return { kind: "skipped", targetIds: ids, message: count === 1 ? messages.unchanged : messages.unchangedMany };
  return {
    kind: "applied",
    document: { ...document, objects: document.objects.map((object) => updates.get(object.id) ?? object) },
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
