# VoiceCanvas

A voice-first, AI-powered graphic design editor. Speak what you want; a validated command engine builds it on the canvas. Manual editing and voice share one document.

> **Status:** the manual editor is complete (Sprint 1 + Editor Expansion EX-1 to EX-16). Next: voice and the FastAPI agent backend, see [`docs/VOICE_BACKEND_PLAN.md`](docs/VOICE_BACKEND_PLAN.md) and the handoff in [`docs/HANDOFF.md`](docs/HANDOFF.md). On `feat/voice-agent`: the voice bar (hold **M**, click the mic, or type) and the FastAPI agent. Voice can create shapes and text, change the background (V-3) and recolour what's on the page, understanding "it", "the heading" or "the red circle" and asking which one when it isn't clear (V-4), and use almost every editing command: borders, opacity, corners, move, rotate, resize, flip, text and fonts, delete, layers, align, group, page size, undo and redo (V-5), place things ("top-right corner", "30 px below the heading") and do several things in one command as one undo step (V-6). V-7 adds limits, retries, privacy-safe logs and a golden set of ~100 commands to measure how well your model understands them (`backend/README.md`), using any free OpenAI-compatible LLM (Groq by default; Gemini, OpenRouter) set in `backend/.env`. Backend setup: [`backend/README.md`](backend/README.md).

## Quick start
```bash
git clone <repo-url> voicecanvas
cd voicecanvas/frontend
npm install
npm run dev
```

## Run frontend + backend locally
```bash
# Database (Docker, PostgreSQL on port 5433), once per session
docker compose up -d db
cd backend && python -m uv run alembic upgrade head && cd ..

# Terminal 1 (backend, http://localhost:8000/api/health)
cd backend
python -m uv sync            # or `uv sync` if uv is on PATH
python -m uv run fastapi dev app/main.py

# Terminal 2 (frontend, http://localhost:5173; /api is proxied to :8000)
cd frontend
npm run dev
```
Put a free LLM API key in `backend/.env` first (`cp backend/.env.example backend/.env`, see [`backend/README.md`](backend/README.md)). Use Chrome or Edge for voice (Firefox has no Web Speech API). **Privacy:** in Chrome and Edge the browser sends your audio to Google or Microsoft to turn it into text; typing works without it.

## Tests
```bash
cd frontend
npm test            # unit tests (Vitest)
npm run test:e2e    # end-to-end browser tests (Playwright; needs Google Chrome)
```
See [`docs/TESTING.md`](docs/TESTING.md).

## Stack
React · TypeScript · Vite · Tailwind CSS v4 · Fabric.js · Zustand · Lucide
Backend: FastAPI · PostgreSQL (SQLAlchemy + Alembic) · any OpenAI-compatible LLM · Web Speech API. Planned: Cloudflare R2, WebSockets

## Core idea
`AI proposes -> command engine validates & executes -> document model stores truth -> Fabric.js renders`

## Repo layout
```
frontend/   React editor
backend/    FastAPI service (later)
docs/       product + architecture docs
CLAUDE.md   instructions for AI coding assistants
```

## Docs
See [`docs/`](docs/): PRODUCT_SPEC, ARCHITECTURE, COMMAND_REGISTRY, SPRINT_1, ROADMAP, TESTING, DESIGN_SYSTEM, DECISIONS, VOICE_BACKEND_PLAN, HANDOFF.

## Git workflow
`main` holds the finished manual editor. One feature branch per phase (the manual editor was `feat/sprint-1-editor`; voice comes on its own branch), small meaningful commits (`chore:`, `feat:`, `test:`).
