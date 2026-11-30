import { dispatchCommand } from "../commands/dispatch";
import type { PublicCommand } from "../commands/types";

export type ExecutionOutcome =
  | { ok: true; tone: "success" | "info"; message: string }
  | { ok: false; message: string };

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
