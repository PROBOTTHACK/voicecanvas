/**
 * The voice agent behind a swappable interface. In V-2 only an echo client exists
 * (`echoAgentClient.ts`); the HTTP client for `POST /api/agent/interpret` comes in V-3,
 * the editor context and clarification turns in V-4 (docs/VOICE_BACKEND_PLAN.md, "Contract").
 */

export interface AgentRequest {
  transcript: string;
}

/**
 * The agent only proposes; the browser stays the final authority. Proposed operations are
 * untrusted and go through `parsePublicCommand` before anything runs (V-3).
 */
export type AgentResponse =
  | { status: "ready"; operations: readonly unknown[]; message?: string }
  | { status: "clarification_required"; clarificationQuestion: string; options?: { id: string; label: string }[] }
  | { status: "unsupported"; message: string };

export interface AgentClient {
  interpret(request: AgentRequest): Promise<AgentResponse>;
}
