# Voice and Backend Plan

The reference plan for the next branch: push-to-talk, speech-to-text, the FastAPI agent service and the first voice-created shapes. It is written on 2026-11-30, when the manual editor (Editor Expansion EX-1 to EX-16) is finished and merged to `main`.

Each milestone below still gets its own detailed plan and approval before it is built, the same way the Editor Expansion milestones did. Estimates are rough.

## What does not change
The voice path is one more **caller** of the command engine. It adds no second way to edit the document.

```
Properties / canvas / shortcuts ───────────────────────────────┐
                                                                ├─► parsePublicCommand ─► dispatchCommand ─► document model ─► Fabric
Mic ─► SpeechService ─► transcript ─► backend agent ─► ops ─────┘        (origin "voice", checked against AI_OPERATION_ALLOWLIST)
```

These rules from `CLAUDE.md` constrain every milestone here:
- The LLM only **proposes** structured operations from the allowlist. It never writes code, never touches Fabric and never edits state.
- **The browser is the final authority.** Every operation from the backend goes through `parsePublicCommand` and `dispatchCommand({ origin: "voice" })`, exactly as UI commands do. The backend's own validation only makes requests fail early; it is not what keeps the document safe.
- **Geometry is computed by the engine, never by the LLM.** The LLM says "top-right" or "30 px below the heading", and the engine works out the x and y.
- **Ambiguous references lead to a clarification question.** The engine never guesses.
- Voice edits are **undoable** like any other edit. One utterance becomes one undo step.
- API keys live **only on the server**.

## Target architecture

### Frontend (new folders, no Fabric imports)
| Where | What |
|---|---|
| `src/services/speech/` | `SpeechService` interface (`start`, `stop`, events `partial` / `final` / `error`). `WebSpeechService` (the browser's Web Speech API) and `FakeSpeechService` for tests. Swappable, as `docs/ARCHITECTURE.md` requires. |
| `src/services/agent/` | `AgentClient` interface (`interpret(request): Promise<AgentResponse>`), `HttpAgentClient` (fetch to the backend) and `FakeAgentClient` for unit and e2e tests. |
| `src/features/voice/` | The voice state machine as a discriminated union: `idle`, `listening`, `transcribing`, `processing`, `executing`, `completed`, `failed`, `clarifying`. Also `buildEditorContext(state)` (a compact context, below), `runAgentResponse(response)` (parse, then dispatch, then results) and the reference resolver. |
| `src/store/voiceStore.ts` | Voice state, the last transcript and the last result message. |
| `src/components/voice/` | `VoiceBar`, floating near the bottom of the canvas: a mic button, a waveform while listening, the status line, the clarification prompt and a **text input fallback** (for browsers without Web Speech, and for tests). |

### Backend (`backend/`)
| Where | What |
|---|---|
| `app/main.py` | FastAPI app, CORS for the Vite dev origin, `/api/health`. |
| `app/config.py` | Settings from the environment (`pydantic-settings`): provider, model, API key, limits. `.env` is git-ignored; `.env.example` is committed. |
| `app/agent/schemas.py` | Pydantic models: `AgentRequest`, `EditorContext`, `AgentResponse` and one model for each allowlisted operation. |
| `app/agent/providers/` | `LLMProvider` interface. The `anthropic` implementation uses tool use / structured output so the model can only answer with the operation schemas. A `fake` provider gives deterministic tests. |
| `app/agent/prompt.py` | The system prompt: the allowlist, the reference rules, "ask when unsure", and "never claim a change you did not return". |
| `app/agent/service.py` | `interpret(request) -> AgentResponse`. It calls the provider, validates the operations against the schemas, then either returns `unsupported` with a plain-language message or retries once with the validation error. |
| `app/api/agent.py` | `POST /api/agent/interpret`, with request size limits, a timeout and rate limiting. |
| `tests/` | pytest: schemas, service with the fake provider, API, and a golden utterance set (below). |

Tooling: Python 3.12+, `uv` for dependencies, `ruff` (lint and format), `pytest`, and type checking with `mypy` or `pyright`. In dev the Vite server proxies `/api` to `localhost:8000`, so the frontend calls a same-origin URL.

### Contract
```ts
interface AgentRequest  { transcript: string; context: EditorContext; conversation?: ClarificationTurn[] }
interface AgentResponse {
  status: "ready" | "clarification_required" | "unsupported";
  operations?: VoiceOperation[];           // allowlisted only
  message?: string;                        // user-facing, short
  clarificationQuestion?: string;
  options?: { id: string; label: string }[]; // for "Which one: heading, rectangle or circle?"
}
interface EditorContext {
  documentId: string;
  canvas: { width: number; height: number; background: string };
  selectedObjectIds: string[]; activeGroupId: string | null; lastCreatedObjectId: string | null;
  objects: ContextObject[];                // compact: id, type, name, x, y, width, height, rotation, fill, text (truncated), parentId, locked, visible
  recentOperations: { operation: string; targetIds: string[] }[]; // last ~10
}
```
- **Objects are referred to only by their stable IDs from the context.** The backend never invents IDs; the frontend rejects unknown IDs as it already does.
- The context omits image data, path vertices and icon nodes; it carries type, box and label only. A size limit is enforced on both sides.
- **The contract is tested from both sides.** `shared/fixtures/agent/*.json` holds sample requests and responses. Pytest validates them with Pydantic, and Vitest runs their operations through `parsePublicCommand`. A schema change that only one side knows about fails a test.

### HTTP first, WebSocket later
Start with **one `POST` per utterance**: it is simpler to build, test and rate-limit. The stack's WebSocket comes in V-8, when there is something to stream (progress, partial results, server-side speech). Until then the endpoint shape stays compatible with that change.

## Milestones

| # | Milestone | Size |
|---|---|---|
| V-1 | Backend skeleton | S |
| V-2 | Push-to-talk and speech, frontend only | M |
| V-3 | Agent contract and the first voice command | M |
| V-4 | Context and references ("it", "the heading") with clarification | M |
| V-5 | Growing the allowlist: modify, style, text, layers, delete | M |
| V-6 | Spatial positioning and multi-step utterances | L |
| V-7 | Hardening and evaluation | M |
| V-8 | Streaming over WebSocket (optional) | M |

### V-1 — Backend skeleton (S)
- `backend/` with `pyproject.toml` (uv), FastAPI, `/api/health`, settings, CORS, ruff, pytest and a README with run instructions.
- Vite `server.proxy` for `/api`.
- No LLM yet.
- **Done when:** `uv run pytest` and `ruff` pass, `uv run fastapi dev` serves health, and the frontend dev server reaches it through the proxy.

### V-2 — Push-to-talk and speech, frontend only (M)
- `SpeechService` and `WebSpeechService`:
  - push-to-talk by **holding Space**, but only when the canvas has focus and no text is being edited (Space+drag pan already exists, so this needs a careful choice: a mic button plus a dedicated key such as `V`, decided in the V-2 plan);
  - a click-to-toggle mic button.
- The voice state machine, `VoiceBar`, the waveform while listening, and the transcript shown.
- Typed-text fallback.
- When the browser can't do speech, the mic is disabled with a plain message and typing still works.
- **Privacy note in the UI and docs:** in Chrome, Web Speech sends audio to Google.
- Nothing is executed yet. The transcript only goes to a `FakeAgentClient` that echoes it.
- **Done when:**
  - unit tests cover the state machine, using the fake speech service;
  - an e2e test runs the voice bar through the text fallback (real speech can't be automated reliably).

### V-3 — Agent contract and the first voice command (M)
- **Backend:**
  - schemas, the `LLMProvider` interface, the Anthropic provider and a fake provider;
  - `POST /api/agent/interpret`.
- **Frontend:**
  - `HttpAgentClient`;
  - `runAgentResponse` dispatches with `origin: "voice"`;
  - the status shows the outcome ("Created a red rectangle 350 × 400").
- **Allowlist:** `AI_OPERATION_ALLOWLIST` gets its first entries: `shape.create`, `text.create`, `document.set_background`.
- **Target utterance:** "Create a red rectangle with width 350 and height 400 pixels" → `shape.create { shape: "rectangle", width: 350, height: 400, fill: "#FF0000" }`, centered by the engine.
- **Done when:**
  - fixtures pass on both sides;
  - the backend tests the fake provider for ready, unsupported and invalid-op cases, the last with a retry and then `unsupported`;
  - an e2e test uses a mocked `/api/agent/interpret` (Playwright `route`) and sees the rectangle appear, then undoes it in one step;
  - a manual check with a real key passes.

### V-4 — Context and references (M)
- `buildEditorContext`, compact and size-limited.
- **References:**
  - "it" or "this" means the selection; with no selection, the object just created;
  - "the heading" or "the blue circle" is matched by the LLM against names, types, text and colours, and must return IDs from the context.
- Several candidates → `clarification_required` with options. The VoiceBar shows them as buttons, and the answer goes back with `conversation`.
- This follows the context resolution rules in `docs/PRODUCT_SPEC.md`. It also covers selecting a group versus entering it (`activeGroupId`).
- **Done when:**
  - golden tests cover the reference rules (with the fake provider and fixtures);
  - an e2e test covers "make it blue" with a single selection, and the clarification flow with three candidates.

### V-5 — Growing the allowlist (M) — built 2026-11-30
- **Add, one group at a time, each with fixtures and golden utterances:**
  - `object.change_fill`, `object.change_opacity`, `object.change_stroke`, `object.change_corner_radius`;
  - `object.rotate`, `object.resize`;
  - `text.update`, `text.change_format`;
  - `object.delete`;
  - the `layer.*` operations, `group.create`, `group.ungroup`;
  - `document.resize`, `document.rename`;
  - `history.undo` and `history.redo`, as voice intents mapped to `undo()` and `redo()`.
- **Kept out:** `object.set_locked` and `object.set_visible` until it is decided whether voice may unlock objects. Also `image.*` and `asset.delete`, because voice can't supply files.
- **Done when:** each addition has a fixture, a golden utterance and a permissions unit test.

### V-6 — Spatial positioning and multi-step utterances (L) — built 2026-11-30
- **A new public command, `layout.position`**, available to the UI and voice:
  - `{ objectIds, anchor: "left" | "right" | "top" | "bottom" | "center" | "center_x" | "center_y" | "top_left" | … , relativeTo?: { objectId, side: "above" | "below" | "left_of" | "right_of", gap } , margin? }`;
  - the engine computes the coordinates from effective (rotated) bounding boxes, as in the formulas in `docs/ARCHITECTURE.md`;
  - "Move it 50 px to the right" stays `object.move { dx: 50 }`.
- **A new atomic batch,** so "add a heading and center it" is **one undo step** that rolls back completely on any failure:
  - the engine applies several operations in one transaction;
  - an operation may refer to an object created earlier in the same batch, through a placeholder (`"$1"`) that the engine fills in with the real ID.
- **Done when:**
  - unit tests cover each anchor and relation, including rotated objects;
  - batch rollback and undo are tested;
  - an e2e test covers "put it 30 pixels below the heading".

### V-7 — Hardening and evaluation (M) — built 2026-11-30
- **Rate limits:** per IP, plus a global budget.
- **Size limits:** transcript length and context size.
- **Timeouts:** the provider timeout leads to a friendly "That took too long, try again".
- **Cost:**
  - the static part of the prompt (the allowlist and rules) is placed before the per-request context so that provider prompt caching can be used;
  - usage is logged per request.
- **Logging:**
  - no transcripts or document content in logs by default (opt-in for debugging);
  - structured logs with request IDs.
- **Golden set:** around 100 utterances with expected operations.
  - It runs in CI against the fake provider (for parsing and validation).
  - It runs on demand against the real model (an accuracy report, never a CI gate).
- **UX:** a clear error for every failure, a "Didn't catch that" for empty transcripts, and no claim of changes that were not executed.

### V-8 — Streaming over WebSocket (optional, M)
- **`/ws/agent`:** progress events (`processing`, `executing n/m`), cancellation, and room for server-side speech-to-text if Web Speech turns out to be unreliable.

### After voice: the persistence backend (separate phase, not in this branch)
- PostgreSQL for users, projects and versions, and Cloudflare R2 for images and exports.
- Auth and cloud drafts, synced with the browser drafts from EX-16 using the same `.vcanvas` format.
- It gets its own plan when it starts.

## Open decisions for the V-plans
1. **LLM provider and model.** *Settled in V-3 (2026-11-30):* the user chose a free provider. One `openai_compatible` provider (plain httpx) talks to any OpenAI-compatible chat-completions API; Groq (`openai/gpt-oss-120b`) is the default, Gemini and OpenRouter work by changing `backend/.env`. The model ID comes from config, not code; other providers can be added behind `LLMProvider`.
2. **The push-to-talk key.** Space is already used for panning (see V-2).
3. **Python tooling:** `uv`, recommended, or plain `pip` with `venv`.
4. **Deployment target** for the backend (only needed before a public prototype).
5. **Voice and locked or hidden objects.** Can voice edit locked objects or unlock them? The recommendation is no, matching the UI's rule that locked objects can't be edited.
6. **EX-17, multiple pages.**
   - It is deferred, because the manual editor is considered done without it.
   - If it is built later, `EditorContext` needs a `pageId`.

## Branching
- **Base:** the work starts from `main`, which includes all of EX-1 to EX-16.
- **Branch:** a new branch, for example `feat/voice-agent`.
- **Per milestone:** plan, approval, build, full regression (frontend `tsc -b`, lint, unit, build and Playwright, plus backend ruff and pytest), report, and a commit only after approval.
