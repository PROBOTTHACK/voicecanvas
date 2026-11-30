import { dispatchBatch, dispatchCommand, MAX_BATCH_COMMANDS, redo, undo } from "../commands/dispatch";
import type { CommandResult, PublicCommand } from "../commands/types";

export type ExecutionOutcome =
  | { ok: true; tone: "success" | "info"; message: string }
  | { ok: false; message: string };

/** "history.undo" / "history.redo" (with no parameters, or empty ones), else null. */
function historyIntentOf(operation: unknown): "history.undo" | "history.redo" | null {
  if (typeof operation !== "object" || operation === null) return null;
  const { operation: name, parameters, ...rest } = operation as Record<string, unknown>;
  if (name !== "history.undo" && name !== "history.redo") return null;
  const emptyParameters = parameters === undefined || (typeof parameters === "object" && parameters !== null && Object.keys(parameters).length === 0);
  return emptyParameters && Object.keys(rest).length === 0 ? name : null;
}

export const TOO_MANY_MESSAGE = `That's too many changes at once (up to ${MAX_BATCH_COMMANDS}).`;
export const UNDO_ALONE_MESSAGE = "Undo and redo can't be combined with other changes.";

/**
 * Runs what the agent proposed. The operations are untrusted: `dispatchCommand` checks
 * each one (public registry, the voice allowlist, every parameter) exactly as it checks UI
 * commands, so the cast below only satisfies the type. The message shown is always the
 * engine's own result, never the model's words, so nothing is claimed that didn't happen.
 * One answer = one undo step: several operations run as an atomic batch (`dispatchBatch`),
 * so either all of them apply or none does; "$k" names the object step k created.
 */
export function runAgentOperations(operations: readonly unknown[]): ExecutionOutcome {
  if (operations.length === 0 || operations.length > MAX_BATCH_COMMANDS) return { ok: false, message: TOO_MANY_MESSAGE };
  if (operations.length > 1) {
    if (operations.some((operation) => historyIntentOf(operation) !== null)) return { ok: false, message: UNDO_ALONE_MESSAGE };
    return outcomeOf(dispatchBatch({ commands: operations, origin: "voice" }));
  }
  const history = historyIntentOf(operations[0]);
  if (history !== null) {
    // "Undo" / "redo" by voice run the editor's own undo/redo (not a command, no new entry).
    const result = history === "history.undo" ? undo() : redo();
    return { ok: true, tone: result.status === "success" ? "success" : "info", message: result.message };
  }
  return outcomeOf(dispatchCommand({ command: operations[0] as PublicCommand, origin: "voice" }));
}

function outcomeOf(result: CommandResult): ExecutionOutcome {
  switch (result.status) {
    case "success":
      return { ok: true, tone: "success", message: result.message };
    case "skipped":
      return { ok: true, tone: "info", message: result.message };
    case "rejected":
    case "failed":
      return { ok: false, message: result.message };
  }
}
