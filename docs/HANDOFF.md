# Handoff: voice done, persistence P-1 to P-3 done (2026-12-01)

**Start a new session by reading** `CLAUDE.md`, this file and [`PERSISTENCE_PLAN.md`](PERSISTENCE_PLAN.md). The next milestone, P-4 (sync), has no detailed plan yet: write one in plan mode and get approval. The previous handoff, written at the end of the manual editor phase, is in git history at commit `ff92e78`.

## Where things stand
- **Branch:** `feat/voice-agent`. It is not merged to `main` and not pushed.
- **Voice phase:** V-1 to V-7 are done ([`VOICE_BACKEND_PLAN.md`](VOICE_BACKEND_PLAN.md)). V-8 (streaming and WebSockets) was left for later.
- **Cloud persistence phase:** P-1 (database foundation), P-2 (accounts) and P-3 (designs API) are done. **Next is P-4 (sync with the browser drafts).** P-5 (images in object storage) and P-6 (readiness) follow.
- **Commits on the branch** (oldest first):

| Commit | Milestone |
|---|---|
| `ff92e78` | docs: voice and backend plan, manual editor handoff |
| `d0676e9` | V-1: backend skeleton |
| `8d25465` | V-2: push-to-talk voice bar |
| `0e76134` | V-3: first voice commands via a free LLM |
| `a22df63` | V-4: references and clarification |
| `7ac7b89` | V-5: voice can use the editor's commands |
| `f0760ec` | V-6: positions and multi-step commands |
| `1799fa9` | V-7: hardening and golden-set evaluation |
| `1d61446` | P-1: database foundation |
| `dfef7d4` | P-2: accounts with email and password |
| `b06cf2f` | docs: handoff and P-3 plan |
| (next commit) | P-3: designs API |

## Running it locally (Windows)
1. **Start the database:** start Docker Desktop, then run `docker compose up -d db` from the repo root. This is PostgreSQL 16 on **port 5433**. A native PostgreSQL 18 service already uses 5432; leave it alone.
2. **Start the backend:** `uv` is not on PATH, so always call it as `python -m uv`. If the shell has `backend/.venv` activated, `python` is the venv's (no uv in it): use `C:\Users\ks190\anaconda3\python.exe -m uv` instead.
   ```bash
   cd backend
   python -m uv sync
   python -m uv run alembic upgrade head
   python -m uv run fastapi dev app/main.py   # :8000
   ```
3. **Start the frontend:** `cd frontend && npm run dev`. Vite proxies `/api` to :8000.
4. **Secrets:** `backend/.env` holds the Groq API key (`VOICECANVAS_LLM_*`). It is git-ignored; **never commit it**.

## Verification at this handoff

| Check | Result |
|---|---|
| Backend `pytest` (PostgreSQL running) | 411 passed |
| `ruff check`, `ruff format --check`, `mypy` (strict) | clean |
| Frontend `npx tsc -b` and `npm run lint` | clean |
| `npm test` | 1128 unit tests |
| `npm run build` | OK |
| `npx playwright test` | 35/35 (about 14 min) |
| Live check (throw-away database, server on :8765) | create 201 `"1"`, update 200 `"2"`, stale 409 with revision 2, other account 404, thumbnail round trip, delete 204 |

## What exists
- **Voice:**
  - The browser side is a chain: the Web Speech API (`SpeechService`), then the `voiceReducer` state machine, then `AgentClient`, which calls `POST /api/agent/interpret`.
  - The backend sends the request to an OpenAI-compatible LLM (Groq by default; JSON mode, Pydantic validation, one retry, unknown IDs rejected).
  - Back in the browser, `runAgentOperations` applies the result through `dispatchCommand` / `dispatchBatch` with origin `voice`.
  - The editor context carries `pronounTargets`. Clarification uses buttons.
  - Agent fixtures are in `shared/fixtures/agent/`. The golden set (107 cases) is in `shared/golden/`, and `python -m uv run python -m evals.run_golden` runs it.
- **Database** (`backend/app/db/`):
  - SQLAlchemy 2.1 async with asyncpg; Alembic migrations in `backend/migrations/` (head `8c4e1f7a2d93`). `test_models_match_the_migrations` fails when a model changes without a migration.
  - `GET /api/health` reports the database status.
- **Accounts** (`backend/app/auth/`, `backend/app/api/auth.py`):
  - `POST /api/auth/register|login|logout`, `GET /api/auth/me`. The last returns `{"account": null}` when signed out; it is never a 401.
  - Passwords use Argon2id.
  - Sessions use the cookie `vc_session`: httpOnly, `SameSite=Lax`, `Path=/api`. It lasts 30 days, sliding, and only its SHA-256 is stored.
  - Every POST/PUT/DELETE needs an allowed `Origin` or `X-VoiceCanvas: 1` (`require_same_origin`).
  - Limits are per IP and per email. When the database is down, these routes answer 503 and the rest of the app keeps working.
  - `current_user` is the dependency to reuse for routes that need an account.
- **Frontend accounts:**
  - `services/account/accountClient.ts`: the client.
  - `store/accountStore.ts`: `unknown | signed-out | signed-in | unavailable`.
  - `features/account/session.ts`.
  - `components/account/AccountMenu.tsx` and `SignInDialog.tsx`, in the header and on Home.
- **Designs API** (`backend/app/api/designs.py`, `backend/app/designs/envelope.py`):
  - Tables `designs` (key owner + document id, project as JSONB, `revision`) and `design_thumbnails`.
  - `GET /api/designs`, `GET|PUT|DELETE /api/designs/{id}` (PUT without `If-Match` creates; with `If-Match: "<rev>"` updates, 409 `{detail, revision}` when stale), `PUT|GET /api/designs/{id}/thumbnail`. Someone else's design is 404.
  - Envelope checks only; they mirror `validateDocument.ts` (ids are text, not UUIDs; page sides any number in (0, 10000]).
  - Frontend: `services/designs/designsClient.ts` (`DesignConflictError`, `DesignsError`); nothing calls it yet.
- **Drafts:** they live only in the browser (IndexedDB behind `DraftStorage` in `frontend/src/features/persistence/storage.ts`). Nothing is saved to the account yet; P-4 plugs `designsClient` in behind `DraftStorage`.
- **Test harness:**
  - Backend tests that need the database create a throw-away database per module, migrate it and drop it (`backend/tests/conftest.py`). They are skipped, with a visible reason, when PostgreSQL is down.
  - End-to-end specs never need a backend. `openEditor` calls `mockSignedOut` (in `frontend/e2e/helpers.ts`), and `account.e2e.ts` fakes `/api/auth/**`.

## Working agreements
- **Workflow:** plan (plan mode), user approval, build, full regression, report, then **commit only when the user says so**. Never push or merge unless asked. Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Full regression** means:
  - backend: `pytest`, `ruff check`, `ruff format --check`, `mypy`;
  - frontend: `npx tsc -b`, `npm run lint`, `npm test`, `npm run build`, and Playwright (run it in the background).
- **Don't run the golden eval with the user's key.** It spends their free quota; they run it themselves.
- **Live checks use a throw-away database.** Create one with `docker compose exec -T db createdb -U voicecanvas <name>`, point a server on a spare port at it, then drop it. Never touch the dev database's data.
- **Keep user details private:** no personal data in requests to outside services.

## Gotchas
- **Windows shell:** long bash heredocs containing quotes break. Write a Python script to a file and run it, or use the edit tools.
- **Console checks in e2e specs:** Chrome logs every failed request. Specs that cause a 4xx or 5xx on purpose remove exactly those console entries before `checkConsoleClean`.
- **Docker:** Docker Desktop may be stopped. Start it with `Start-Process "C:\Program Files\Docker\Docker\Docker Desktop.exe"`.
- **Stray servers:** a uvicorn worker can outlive its parent. Kill it by PID if a port stays busy.
- **SQLAlchemy 2.1:** `Row.tuple()` is deprecated; unpack rows directly.
- **Async sessions and rollback:** a rollback expires loaded objects; reading `user.id` afterwards needs a lazy load, which fails in async (it surfaced as a 503). Capture ids first (the designs router takes only the owner id).
- **One TestClient per app:** each `TestClient` runs its own event loop, and the engine's pool can't be shared across loops. Switch accounts in tests by swapping the session cookie.

## Open decisions
- Whether the server keeps design history beyond the latest revision.
- The deployment target (needed only before a public prototype).
- Cloudflare R2 credentials (there is no account yet; MinIO for now, from P-5).
- Password reset by email, and "remember me".
