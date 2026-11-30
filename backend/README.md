# VoiceCanvas Backend

The FastAPI service behind voice editing. It will receive a transcript plus a compact
`EditorContext` and return an `AgentResponse` of allowlisted operations
(see [`docs/VOICE_BACKEND_PLAN.md`](../docs/VOICE_BACKEND_PLAN.md)).

**Status: V-1 (skeleton).** Only `GET /api/health` exists. No LLM yet.

## Setup
Requires Python 3.12+ and [uv](https://docs.astral.sh/uv/) (`python -m pip install --user uv`).

```bash
cd backend
uv sync                              # creates .venv and installs deps from uv.lock
cp .env.example .env                 # optional
uv run fastapi dev app/main.py       # http://localhost:8000/api/health
```

In dev, the Vite server (`frontend/`, port 5173) proxies `/api` to `localhost:8000`, so the
frontend calls same-origin URLs.

## Checks
```bash
uv run pytest
uv run ruff check .
uv run ruff format --check .
uv run mypy app tests
```

## Layout
```
app/main.py        create_app(settings): CORS, error handler, routers
app/config.py      Settings (env prefix VOICECANVAS_, .env)
app/api/health.py  GET /api/health
tests/             pytest
```

## Rules
- LLM API keys stay server-side only.
- Validate all incoming requests; rate-limit; enforce size limits.
- Never execute LLM-generated code; only return structured operations.
  The browser re-validates every operation and stays the final authority.
- Errors returned to clients are plain language, never stack traces.
