/**
 * The voice agent behind a swappable interface: `httpAgentClient.ts` calls the backend
 * (`POST /api/agent/interpret`); `echoAgentClient.ts` stands in where no backend is wanted.
 * Mirrors `backend/app/agent/schemas.py`; `shared/fixtures/agent/*.json` checks both sides.
 */

/** What the agent may know about the design. Objects and selection arrive in V-4. */
export interface EditorContext {
  canvas: { width: number; height: number; background: string };
}

export interface AgentRequest {
  transcript: string;
  context: EditorContext;
}

/**
 * The agent only proposes; the browser stays the final authority. Proposed operations are
 * untrusted: each goes through `dispatchCommand` (registry, voice allowlist, parameter
 * validation) before anything changes.
 */
export type AgentResponse =
  | { status: "ready"; operations: readonly unknown[]; message?: string }
  | { status: "clarification_required"; clarificationQuestion: string; options?: { id: string; label: string }[] }
  | { status: "unsupported"; message: string };

export interface AgentClient {
  interpret(request: AgentRequest): Promise<AgentResponse>;
}

/** A failure with a plain-language message the voice bar can show as is. */
export class AgentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AgentError";
  }
}

const isString = (value: unknown): value is string => typeof value === "string";

/** Shape check of an untrusted reply (operations are validated later, by the engine). */
export function isAgentResponse(value: unknown): value is AgentResponse {
  if (typeof value !== "object" || value === null) return false;
  const reply = value as Record<string, unknown>;
  switch (reply.status) {
    case "ready":
      return Array.isArray(reply.operations) && (reply.message === undefined || isString(reply.message));
    case "clarification_required":
      return (
        isString(reply.clarificationQuestion) &&
        (reply.options === undefined ||
          (Array.isArray(reply.options) &&
            reply.options.every(
              (option: unknown) =>
                typeof option === "object" &&
                option !== null &&
                isString((option as Record<string, unknown>).id) &&
                isString((option as Record<string, unknown>).label),
            )))
      );
    case "unsupported":
      return isString(reply.message);
    default:
      return false;
  }
}
