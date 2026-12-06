# VoiceCanvas Backend

The FastAPI service behind voice editing. It receives a transcript plus a compact
`EditorContext` and returns an `AgentResponse` with at most one allowlisted operation
(see [`docs/VOICE_BACKEND_PLAN.md`](../docs/VOICE_BACKEND_PLAN.md)). The browser re-validates
and runs that operation through its command engine; the backend never edits anything.

**Status: V-3.** `GET /api/health` and `POST /api/agent/interpret`. Voice can create shapes
and text and change the page background.

## Setup
Requires Python 3.12+ and [uv](https://docs.astral.sh/uv/) (`python -m pip install --user uv`;
if `uv` isn't on your PATH, write `python -m uv` instead of `uv` below).

```bash
cd backend
uv sync                              # creates .venv and installs deps from uv.lock
cp .env.example .env                 # then put your free API key in it
uv run fastapi dev app/main.py       # http://localhost:8000/api/health
```

In dev, the Vite server (`frontend/`, port 5173) proxies `/api` to `localhost:8000`, so the
frontend calls same-origin URLs.

## Database
PostgreSQL 16 runs in Docker (repo root `docker-compose.yml`) on **port 5433**, so it never
clashes with a PostgreSQL installed on 5432:
```bash
docker compose up -d db              # from the repo root
cd backend
uv run alembic upgrade head          # apply migrations
uv run alembic revision --autogenerate -m "what changed"   # after changing app/db/models.py
```
`GET /api/health` reports `"database": "ok"` or `"unavailable"`. Voice works without the
database. `VOICECANVAS_DATABASE_URL` overrides the connection (see `.env.example`).

## The LLM
Any **OpenAI-compatible** chat-completions API works; nothing is tied to one vendor.
Set it in `backend/.env` (see `.env.example`):

| Provider | `VOICECANVAS_LLM_BASE_URL` | `VOICECANVAS_LLM_MODEL` |
|---|---|---|
| Groq (default) | `https://api.groq.com/openai/v1` | `openai/gpt-oss-120b` |
| Google Gemini | `https://generativelanguage.googleapis.com/v1beta/openai/` | a Gemini model ID |
| OpenRouter | `https://openrouter.ai/api/v1` | a model that supports JSON output |

plus `VOICECANVAS_LLM_API_KEY`. Without a key the agent endpoint answers 503 with setup
instructions; `VOICECANVAS_LLM_PROVIDER=fake` answers "not supported" to everything.
Free tiers are rate-limited, and some (e.g. Gemini's free tier) may use prompts to improve
their models; don't speak anything private.

## API
`POST /api/agent/interpret` with `{ "transcript": "...", "context": { "canvas": { "width", "height", "background" } } }`
returns one of:
```json
{ "status": "ready", "operations": [ { "operation": "shape.create", "parameters": { "shape": "rectangle", "width": 350, "height": 400, "fill": "#FF0000" } } ] }
{ "status": "unsupported", "message": "..." }
{ "status": "clarification_required", "clarificationQuestion": "...", "options": [ { "id": "...", "label": "..." } ] }
```
Errors are `{ "detail": "<plain message>" }`: 413 too long, 422 malformed, 429 too many
requests (here or at the provider), 502 provider problem (key, model, outage), 503 no key,
504 too slow. Logs carry a request ID, status and timing, never the transcript.

## Accounts
`/api/auth/*` (email + password; `docs/PERSISTENCE_PLAN.md`, P-2):
- `POST /api/auth/register {email, password}` → 201 `{id, email}` and the session cookie
- `POST /api/auth/login {email, password}` → 200 `{id, email}` and the cookie
- `POST /api/auth/logout` → 204 (the session is deleted on the server)
- `GET /api/auth/me` → `{"account": {id, email}}` or `{"account": null}`

The session is an httpOnly cookie `vc_session` (30 days, extended while used; `Secure` when
`VOICECANVAS_APP_ENV=production` or `VOICECANVAS_COOKIE_SECURE=true`). Every POST/PUT/DELETE
must come from an allowed `Origin` or carry `X-VoiceCanvas: 1`. Errors are plain
`{"detail": ...}`; with the database down these answer 503 and the rest of the app works.

## Designs
`/api/designs` (signed in; `docs/PERSISTENCE_PLAN.md`, P-3). Someone else's design answers 404.
- `GET /api/designs` → `{"designs": [{id, name, width, height, updatedAt, revision, hasThumbnail}]}`, newest `updatedAt` first
- `GET /api/designs/{id}` → `{summary, project}` with `ETag: "<revision>"`
- `PUT /api/designs/{id} {"project": <.vcanvas object>}` without `If-Match` → 201 `{summary}` (create; 409 `{detail, revision}` when the id is taken)
- the same with `If-Match: "<revision>"` → 200 `{summary}` (update; 409 `{detail, revision}` when the design changed meanwhile, 404 when missing)
- `DELETE /api/designs/{id}` → 204 (the thumbnail goes too)
- `PUT /api/designs/{id}/thumbnail` (raw PNG or JPEG body, ≤ 512 KB) → 204; `GET` → the image

Only the envelope is checked (format, version ≤ 4, the document's id equal to the address, name,
page size, `updatedAt`). Version 4 is the packed form the browser stores (P-5): each asset is
`"image": "sha256:<hex>"`, and every image it refers to must have been uploaded to the account
first (422 "Some of this design's images haven't been uploaded yet."). Bodies over `VOICECANVAS_MAX_DESIGN_BYTES` (50 MB) answer 413. Limits:
`VOICECANVAS_MAX_DESIGNS` (200 per account, 403 past it), `VOICECANVAS_DESIGN_WRITES_PER_MINUTE`
(120 saves/deletes per account, 429), `VOICECANVAS_MAX_THUMBNAIL_BYTES`.

## Images
Uploaded images are kept once per account, by the SHA-256 of their bytes, in S3-compatible
object storage (`docs/PERSISTENCE_PLAN.md`, P-5). In development that is VersityGW in Docker
(MinIO no longer publishes images), serving a plain directory on **port 9000**:
```bash
docker compose up -d storage         # from the repo root; creates the bucket `voicecanvas`
```
In production it is Cloudflare R2, by settings only: `VOICECANVAS_STORAGE_ENDPOINT_URL`,
`VOICECANVAS_STORAGE_PUBLIC_URL` (the host browsers use, when it differs), `..._BUCKET`,
`..._ACCESS_KEY`, `..._SECRET_KEY`, `..._REGION` (`auto` for R2). The bucket must allow the app's
origin for CORS PUT and GET.

Image bytes never pass through this server. The browser uploads and downloads with
presigned URLs (5 minutes) signed for one key, type, size and SHA-256, so storage refuses
other bytes. Objects are keyed `images/<owner id>/<sha256>`. Everything is signed in and
owner-scoped; storage or database down answers 503.
- `POST /api/images/missing {"hashes": [...]}` (≤ 500) → `{"missing": [...]}`
- `POST /api/images/{hash}/upload {mime, size}` → `{"exists": true}`, or `{"exists": false, url, headers}`: PUT the bytes to `url` with exactly `headers` (413 over `VOICECANVAS_MAX_IMAGE_BYTES`, 10 MB)
- `POST /api/images/{hash}/confirm` → 204 once storage holds exactly those bytes (422 otherwise, and a mismatching object is deleted)
- `GET /api/images/{hash}` → 302 to a presigned download URL (404 when it isn't yours)

## Measuring accuracy (golden set)
`shared/golden/golden.json` holds ~100 commands with what a correct answer looks like
(built by `shared/golden/build_golden.py`). The test suite checks the set itself without a
model. To measure your configured model (spends free-tier quota, ~100 requests, a few
minutes; never part of the tests):
```bash
python -m uv run python -m evals.run_golden                # everything
python -m uv run python -m evals.run_golden --only position --only multi
python -m uv run python -m evals.run_golden --delay 4      # slower, for tighter limits
```
It prints each case and writes a Markdown report to `backend/evals/reports/` (git-ignored):
accuracy per category, every failure with what was expected and what came back, latency
and tokens.

## Limits and logs
- Per client: 20 agent requests per minute (`VOICECANVAS_RATE_LIMIT_PER_MINUTE`); for
  everyone: 1000 per UTC day (`VOICECANVAS_DAILY_REQUEST_BUDGET`).
- A server error or dropped connection at the provider is retried once; auth, model and
  rate-limit errors never are.
- One log line per command: `agent_request request_id=… status=… outcome=… ms=… attempts=…
  prompt_tokens=… completion_tokens=… ops=…`. What people say is never logged unless
  `VOICECANVAS_LOG_TRANSCRIPTS=true` (local debugging only). `VOICECANVAS_LOG_LEVEL`
  defaults to INFO.

## Checks
```bash
uv run pytest          # database tests need `docker compose up -d db`, else they skip
uv run ruff check .
uv run ruff format --check .
uv run mypy            # app, tests and evals
```
`shared/fixtures/agent/*.json` are the contract examples; pytest validates them here and
Vitest runs them through the frontend's engine.

## Layout
```
app/main.py                       create_app(settings, provider?, engine?, object_store?): CORS, errors, routers
app/db/                           async engine, session dependency, Base, models (users, sessions, designs, images)
app/api/designs.py                /api/designs/* (P-3); app/designs/envelope.py checks what is saved
app/api/images.py                 /api/images/* (P-5)
app/storage/objects.py            ObjectStore: S3-compatible (boto3) and in-memory for tests
app/auth/                         passwords (Argon2id), cookie sessions, same-origin guard
app/api/auth.py                   /api/auth/* (register, login, logout, me)
migrations/                       Alembic (async env; versions/)
app/config.py                     Settings (env prefix VOICECANVAS_, .env)
app/api/health.py                 GET /api/health
app/api/agent.py                  POST /api/agent/interpret (limits, timeout, error messages)
app/api/rate_limit.py             in-memory per-IP limiter
app/agent/schemas.py              the contract (Pydantic): request, operations, responses
app/agent/prompt.py               the system prompt (static) and the per-request message
app/agent/service.py              interpret(): call, validate, retry once, refuse the rest
app/agent/providers/              LLMProvider interface, OpenAI-compatible and fake providers
tests/                            pytest
```

## Rules
- LLM API keys stay server-side only.
- Validate all incoming requests; rate-limit; enforce size limits.
- Never execute LLM-generated code; only return structured, allowlisted operations.
  The browser re-validates every operation and stays the final authority.
- Errors returned to clients are plain language, never stack traces.
