/**
 * The voice agent behind a swappable interface: `httpAgentClient.ts` calls the backend
 * (`POST /api/agent/interpret`); `echoAgentClient.ts` stands in where no backend is wanted.
 * Mirrors `backend/app/agent/schemas.py`; `shared/fixtures/agent/*.json` checks both sides.
 */

/** One visible object as the agent sees it: no image data, path points or icon drawings. */
export interface ContextObject {
  id: string;
  type: string;
  /** Custom name, else the type; a text uses its content (truncated). */
  label: string;
  parentId?: string;
  /** Visual (rotated) bounding box, rounded document px. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Main colour (#RRGGBB): fill, a line's stroke, an icon's colour. */
  color?: string;
  locked?: true;
  selected?: true;
  /** Only when meaningful (not the default), so "make it bigger" or "rotate it back" can be answered. */
  rotation?: number;
  opacity?: number;
  /** A closed shape's border. */
  stroke?: string;
  strokeWidth?: number;
  cornerRadius?: number;
  sides?: number;
  points?: number;
  /** Text: the font family as registered (e.g. "Lora Variable"). */
  fontFamily?: string;
  fontSize?: number;
  fontWeight?: string;
  fontStyle?: "italic";
  textAlign?: string;
}

/** What the agent may know about the design (built by `buildEditorContext`). */
export interface EditorContext {
  canvas: { width: number; height: number; background: string };
  selectedObjectIds: string[];
  enteredGroupId: string | null;
  lastCreatedObjectId: string | null;
  /** What "it / this / that" means right now (computed by the browser, never guessed). */
  pronounTargets: string[];
  objects: ContextObject[];
}

/** A question the agent asked and what the user answered. */
export interface ClarificationTurn {
  question: string;
  answer: string;
}

export interface AgentRequest {
  transcript: string;
  context: EditorContext;
  /** Earlier questions and answers about this same command (at most 3). */
  conversation?: ClarificationTurn[];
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
