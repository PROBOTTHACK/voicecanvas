# VoiceCanvas

A voice-first, AI-powered graphic design editor. Speak what you want; a validated command engine builds it on the canvas. Manual editing and voice share one document.

> **Status:** the manual editor is complete (Sprint 1 + Editor Expansion EX-1 to EX-16). Next: voice and the FastAPI agent backend, see [`docs/VOICE_BACKEND_PLAN.md`](docs/VOICE_BACKEND_PLAN.md) and the handoff in [`docs/HANDOFF.md`](docs/HANDOFF.md). No AI/voice/backend yet.

## Quick start
```bash
git clone <repo-url> voicecanvas
cd voicecanvas/frontend
npm install
npm run dev
```

## Tests
```bash
cd frontend
npm test            # unit tests (Vitest)
npm run test:e2e    # end-to-end browser tests (Playwright; needs Google Chrome)
```
See [`docs/TESTING.md`](docs/TESTING.md).

## Stack
React · TypeScript · Vite · Tailwind CSS v4 · Fabric.js · Zustand · Lucide
Planned: FastAPI · WebSockets · PostgreSQL · Cloudflare R2 · Web Speech API · Cloud LLM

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
