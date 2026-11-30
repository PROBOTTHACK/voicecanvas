import { AgentError, isAgentResponse, type AgentClient } from "./agentClient";

export const AGENT_MESSAGES = {
  unreachable: "Couldn't reach the voice assistant. Is the backend running?",
  timeout: "The voice assistant took too long. Try again.",
  unreadable: "The voice assistant sent an answer I couldn't read. Try again.",
} as const;

export interface HttpAgentClientOptions {
  /** Same-origin in dev: Vite proxies /api to the backend. */
  url?: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

function detailOf(body: unknown): string | null {
  if (typeof body !== "object" || body === null) return null;
  const detail = (body as Record<string, unknown>).detail;
  return typeof detail === "string" && detail.trim() !== "" ? detail : null;
}

/** Calls `POST /api/agent/interpret`. Every failure becomes an `AgentError` with a plain message. */
export function createHttpAgentClient({
  url = "/api/agent/interpret",
  timeoutMs = 20_000,
  fetch: fetchImpl = (...args) => globalThis.fetch(...args),
}: HttpAgentClientOptions = {}): AgentClient {
  return {
    async interpret(request) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      let response: Response;
      try {
        response = await fetchImpl(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(request),
          signal: controller.signal,
        });
      } catch {
        throw new AgentError(controller.signal.aborted ? AGENT_MESSAGES.timeout : AGENT_MESSAGES.unreachable);
      } finally {
        clearTimeout(timer);
      }

      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        // The backend always answers {detail}; anything else (e.g. the dev proxy failing
        // because the backend is down) means it couldn't be reached.
        throw new AgentError(detailOf(body) ?? AGENT_MESSAGES.unreachable);
      }
      if (!isAgentResponse(body)) throw new AgentError(AGENT_MESSAGES.unreadable);
      return body;
    },
  };
}

export const httpAgentClient = createHttpAgentClient();
