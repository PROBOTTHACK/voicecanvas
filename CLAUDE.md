# CLAUDE.md — VoiceCanvas

Read this first every session. Deeper detail lives in `docs/`.

## What this is
VoiceCanvas is a **voice-first, agentic graphic design editor** (web). Users speak commands ("Create a red rectangle 350x400", "make it blue", "center the heading") and can also edit manually. It is a real design editor with a structured document model — **not a chatbot with a canvas attached**.

## Current stage
**Sprint 1 — Frontend foundation.** Build the editor only: layout, Fabric.js canvas, rectangle/circle/text, select/move/resize/rotate, fill color, background, layers + properties panels, Zustand sync.
Do NOT build in Sprint 1 unless explicitly asked: LLM integration, speech recognition, FastAPI endpoints, database, agent workflows.
Sprint 1 and the **Editor Expansion** phase (EX-1 to EX-16) are complete: the manual editor is done and merged to `main` (EX-17 multiple pages is deferred). Next is **voice + backend**, planned in `docs/VOICE_BACKEND_PLAN.md` (milestones V-1 to V-8); read `docs/HANDOFF.md` first. Each milestone needs explicit approval. On `feat/voice-agent`: V-1 (backend skeleton), V-2 (push-to-talk, voice bar) and V-3 (agent contract, free OpenAI-compatible LLM, voice creates shapes/text/background) and V-4 (editor context, references like "it" / "the heading", clarification buttons) V-5, V-6 and V-7 (hardening and the golden set) are committed: the voice plan is complete. **Current phase: cloud persistence**, planned in `docs/PERSISTENCE_PLAN.md` (P-1 to P-6); P-1 (database foundation) is committed; P-2 (accounts: email + password, cookie sessions, sign-in dialog and account menu) is committed; P-3 (designs API: owner-scoped, revisioned `/api/designs`) is committed; P-4 (sync: designs saved to the account in the background, upload offer, conflicted copies, status on Home) is committed. P-5 (images stored once by hash in object storage; drafts and account designs packed) is committed. **Current: demo-ready voice** (D-1 to D-4): measured with the real model, prompt fixes, spoken replies, `docs/DEMO.md`. After that, P-6 (readiness), not yet planned in detail; start from `docs/HANDOFF.md`.
Never claim a feature is implemented/tested unless it was actually built and verified.

## Stack (do not change without explaining why)
- Frontend: React, TypeScript, Vite, Tailwind CSS v4 (`@tailwindcss/vite`), Fabric.js, Zustand, Lucide React
- Backend: Python, FastAPI, PostgreSQL (SQLAlchemy 2 async + Alembic), Cloudflare R2 (VersityGW in development; MinIO no longer publishes Docker images); WebSockets later
- Speech (Sprint 2): Browser Web Speech API behind a swappable service interface
- AI (Sprint 2+): Cloud LLM behind a provider abstraction (no vendor lock-in)

## Non-negotiable architecture rules
1. **The normalized document model is the source of truth.** Fabric.js only renders/interacts. Never treat Fabric objects as the document.
2. Document model must not import or depend on Fabric.js.
3. A dedicated **Fabric adapter** syncs model <-> canvas. Associate via stable object IDs. Avoid update loops (guard flag / origin tagging).
4. Every object has a stable unique ID. Never identify objects by array index, layer position, name, or Fabric identity.
5. **All edits go through the command engine** (manual and voice alike). One state, no separate voice/manual paths.
6. The LLM only proposes structured operations from an **allowlisted command registry**. It never generates executable code, never touches Fabric, never bypasses validation.
7. Validate every operation (registry -> schema -> params -> target resolution) before executing.
8. Ambiguous references ("make it blue" with 3 candidates) -> ask for clarification; never guess randomly.
9. Commands must be undoable/redoable.
10. Spatial math (center, align, relative offsets) is computed **deterministically by the command engine**, not by the LLM.
11. Coordinates: pixels, origin top-left, y grows downward; store top-left x/y + width/height. Default canvas 1080x1080.

## Code conventions
- TypeScript everywhere; avoid `any`; use discriminated unions for objects, commands, voice states, results.
- Keep UI, state, business logic, and rendering separate. No big logic in `App.tsx` or React components.
- No AI logic inside the canvas component.
- Modular files; no premature abstractions or extra dependencies. Don't implement future object types early.
- User-facing errors must be understandable ("The rectangle's width must be greater than zero."), never stack traces.
- Preserve existing conventions; don't silently remove functionality; don't touch unrelated files when debugging — find the root cause.

## UI direction
Premium, minimal, dark pro-tool feel. App bg `#111111`, canvas `#FFFFFF`, accent `#6366F1`, success `#22C55E`. Four regions: top header, left sidebar, central canvas, right properties panel; voice bar floats near bottom (Sprint 2). Canvas is the visual focus. See `docs/DESIGN_SYSTEM.md`.

## Working style
- Work incrementally; don't dump the whole app in one response.
- Before a major feature: inspect existing structure, list files to change, consider model/state/Fabric-sync impact and edge cases.
- Recommend one approach and briefly state trade-offs when options exist.
- Give complete files with correct imports when asked; explain install/run/verify steps.
- Don't ask questions already answered in these docs; ask focused questions only for real ambiguity.
- Run `npm run build` / `tsc --noEmit` before calling work done; run tests when they exist.

## Commands
```bash
cd frontend
npm install
npm run dev          # Vite dev server
npm run build        # type-check + production build
npx tsc -b           # type check only (app, config, e2e)
npm run lint         # oxlint
npm test             # unit tests (Vitest)
npm run test:e2e     # end-to-end browser tests (Playwright, needs Chrome)

cd backend           # Python 3.12+, uv
uv sync
uv run fastapi dev app/main.py   # :8000; Vite proxies /api to it
uv run pytest
uv run ruff check . && uv run ruff format --check .
uv run mypy                      # app, tests, evals

docker compose up -d db storage  # PostgreSQL 16 on 5433, image storage on 9000 (repo root)
uv run alembic upgrade head      # migrate (backend/)
python -m uv run python -m evals.run_golden   # on demand: real-model accuracy report
```

## Docs map
- `docs/PRODUCT_SPEC.md` — vision, users, scope, UX, example voice commands
- `docs/ARCHITECTURE.md` — components, data model, sync flow, agent pipeline
- `docs/COMMAND_REGISTRY.md` — allowlisted operations + validation
- `docs/SPRINT_1.md` — tickets VC-001..005, definition of done
- `docs/ROADMAP.md` — sprints/weeks
- `docs/TESTING.md` — test strategy and edge cases
- `docs/DESIGN_SYSTEM.md` — colors, layout, interaction design
- `docs/DECISIONS.md` — engineering decisions log
- `docs/VOICE_BACKEND_PLAN.md` — the voice + backend plan (V-1 to V-8)
- `docs/HANDOFF.md` — current state, how to run, working agreements (read first)
- `docs/P3_DESIGNS_API_PLAN.md` — the designs API plan (P-3, built)
- `docs/P5_IMAGES_PLAN.md` — the images plan (P-5, built)
- `docs/PERSISTENCE_PLAN.md` — the cloud persistence plan (P-1 to P-6)
- `docs/DEMO.md` — the voice demo script, setup checklist and measured accuracy
- `docs/GOOGLE_SIGNIN.md` — setting up "Continue with Google" (Google Cloud Console, env)
- `docs/DEPLOY_RENDER.md` — going live free with no card: Render + Neon (`render.yaml`, images in PostgreSQL)
- `docs/DEPLOY_ORACLE.md` — going live on a server of your own, e.g. Oracle Cloud (Docker Compose, Caddy, `.env.prod`, backups)

## First task for a fresh session
Don't generate the app. Summarize understanding, list main components, confirm stack/constraints, explain how document model / Zustand / Fabric / command engine relate, state current stage, propose the exact first Sprint 1 milestone — then wait for the repo state or an explicit go-ahead.
