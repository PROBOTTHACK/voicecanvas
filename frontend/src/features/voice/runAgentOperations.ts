import { dispatchCommand, redo, undo } from "../commands/dispatch";
import type { PublicCommand } from "../commands/types";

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

export const ONE_AT_A_TIME_MESSAGE = "One change at a time for now. Try asking for each thing separately.";

/**
 * Runs what the agent proposed. The operations are untrusted: `dispatchCommand` checks
 * each one (public registry, the voice allowlist, every parameter) exactly as it checks UI
 * commands, so the cast below only satisfies the type. The message shown is always the
 * engine's own result, never the model's words, so nothing is claimed that didn't happen.
 * One operation = one undo step (several in one step come with atomic batches, V-6).
 */
export function runAgentOperations(operations: readonly unknown[]): ExecutionOutcome {
  if (operations.length !== 1) return { ok: false, message: ONE_AT_A_TIME_MESSAGE };
  const history = historyIntentOf(operations[0]);
  if (history !== null) {
    // "Undo" / "redo" by voice run the editor's own undo/redo (not a command, no new entry).
    const result = history === "history.undo" ? undo() : redo();
    return { ok: true, tone: result.status === "success" ? "success" : "info", message: result.message };
  }
  const result = dispatchCommand({ command: operations[0] as PublicCommand, origin: "voice" });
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
