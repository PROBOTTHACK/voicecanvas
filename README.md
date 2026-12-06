<div align="center">

<br />

<img src="frontend/public/favicon.svg" alt="VoiceCanvas" width="84" height="84" />

# VoiceCanvas

### Design should be *expressed*, not operated.

A voice-first, AI-powered graphic design editor.<br />
Say what you want. A validated command engine builds it on the canvas.<br />
Voice and manual editing share one document, so you can switch between them mid-sentence.

<br />

![React](https://img.shields.io/badge/React_19-111111?style=for-the-badge&logo=react&logoColor=61DAFB)
![TypeScript](https://img.shields.io/badge/TypeScript-111111?style=for-the-badge&logo=typescript&logoColor=3178C6)
![Fabric.js](https://img.shields.io/badge/Fabric.js_7-111111?style=for-the-badge&logoColor=white)
![Tailwind](https://img.shields.io/badge/Tailwind_v4-111111?style=for-the-badge&logo=tailwindcss&logoColor=38BDF8)
![FastAPI](https://img.shields.io/badge/FastAPI-111111?style=for-the-badge&logo=fastapi&logoColor=009688)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL_16-111111?style=for-the-badge&logo=postgresql&logoColor=4169E1)
![License](https://img.shields.io/badge/license-MIT-111111?style=for-the-badge&labelColor=111111&color=6366F1)

<br />

[**What it does**](#-what-it-does) ·
[**Talk to it**](#-talk-to-it) ·
[**Architecture**](#-architecture) ·
[**Under the hood**](#-under-the-hood) ·
[**Run it**](#-run-it) ·
[**Quality**](#-quality-and-numbers)

<br />

</div>

---

## ✦ What it does

VoiceCanvas is a full design editor in the spirit of Figma or Canva, with one big difference: you can **hold a key and talk to it**.

> *"Change the background to light blue."*
> *"Add a heading that says Summer Sale and center it."*
> *"Move the star to the top-right corner and make it twice as big."*
> *"Make the circle red."* → **"Which circle?"** (and a button for each one)

The AI never draws anything itself. It only *proposes* operations from a strict allowlist. The editor checks every one, runs it exactly like a manual edit, and records it in history, so **Ctrl+Z works on voice changes** too.

<br />

<table>
<tr>
<td width="50%" valign="top">

### 🎙️ Voice editing
- Push-to-talk: hold **M**, click the mic, or just type
- Understands **"it"**, **"the heading"**, **"the red circle"**
- **Asks back** when a reference is ambiguous
- **Multi-step commands** run as one atomic undo step
- Smart placement: *"top-right corner"*, *"30 px below the heading"*
- Replies are **spoken aloud** (mutable)
- Works with **any free OpenAI-compatible LLM**

</td>
<td width="50%" valign="top">

### 🎨 Full manual editor
- Shapes: rectangle, circle, triangle, polygon, star, line, freehand pencil
- Rich text with 8 bundled font families
- Images with **on-canvas cropping**, plus an icon library
- Layers panel with drag and drop, groups, lock and hide
- Snapping guides, align and distribute
- Multi-select transform (scale, rotate, flip as one)
- Page-size presets (social, print, presentation, ratios)
- Export to **PNG, JPG and SVG**

</td>
</tr>
<tr>
<td width="50%" valign="top">

### ☁️ Accounts and sync
- Email + password and **Sign in with Google** (PKCE)
- Every design is a **local-first draft** in IndexedDB
- Background sync to your account, with conflict copies
- Offline-tolerant: retries when the connection returns
- Images stored once per account, content-addressed by SHA-256

</td>
<td width="50%" valign="top">

### 🛡️ Built to be trusted
- Argon2id passwords, httpOnly session cookies
- Same-origin guard on every state-changing request
- Rate limits and a daily request budget on the AI endpoint
- **Transcripts are never logged** by default
- Strict CSP, HSTS and a locked-down mic permission in production

</td>
</tr>
</table>

---

## ✦ Talk to it

| | You say | What happens |
|:-:|---|---|
| 1 | *"Change the background to light blue"* | The page turns light blue |
| 2 | *"Add a heading that says Summer Sale"* | A large heading appears |
| 3 | *"Use a handwriting font for the heading"* | It switches to **Caveat** |
| 4 | *"Center it"* | "It" resolves to the heading; the editor computes the geometry |
| 5 | *"Add a yellow star, move it to the top-right corner"* | Two steps, one command |
| 6 | *"Rotate it by 45 degrees"* | Turns about its own centre |
| 7 | *"Make the circle red"* | **"Which circle?"** with one button per circle |
| 8 | *"Make it a LinkedIn post and scale the design to fit"* | Page resizes and the content scales with it |
| 9 | *"Undo"* | Step 8 is gone |
| 10 | *"What's the weather today?"* | A polite "I can't do that" and nothing changes |

**Hold `M` to talk.** Prefer typing? The same bar accepts text and goes through the exact same pipeline.

---

## ✦ Architecture

### The one rule everything follows

```text
   AI proposes   ──►   Command engine validates & executes   ──►   Document model stores truth   ──►   Fabric.js renders
```

The **document model is the single source of truth**. Fabric.js is only a renderer and gesture layer. It never owns state, which is what makes undo/redo, persistence, export, sync and voice all behave the same way.

### System overview

```mermaid
flowchart LR
    subgraph Browser["🖥️ Browser: React + TypeScript"]
        direction TB
        UI["Editor UI<br/>panels · toolbar · layers"]
        VB["Voice bar<br/>mic · transcript · typed fallback"]
        CE["⚙️ Command Engine<br/>registry · permissions · history"]
        DM[("📄 Document Model<br/>Zustand store")]
        FB["🎨 Fabric.js adapter<br/>render + gestures"]
        UI --> CE
        VB --> CE
        CE --> DM
        DM --> FB
        FB -. "gesture → command" .-> CE
    end

    subgraph Edge["🔐 Caddy: automatic HTTPS"]
        PX["reverse proxy"]
    end

    subgraph Server["🐍 FastAPI"]
        direction TB
        AG["Agent service<br/>prompt · schemas · retry"]
        AU["Auth + sessions"]
        DS["Designs API<br/>revisioned (ETag)"]
        IM["Images API<br/>presigned URLs"]
    end

    LLM["🧠 Any OpenAI-compatible LLM<br/>Groq · Gemini · OpenRouter"]
    PG[("🐘 PostgreSQL")]
    S3[("🪣 S3-compatible storage<br/>Cloudflare R2")]

    VB -- "transcript + compact context" --> PX
    UI -- "sync" --> PX
    PX --> AG & AU & DS & IM
    AG <--> LLM
    AU & DS --> PG
    IM --> PG
    IM -. "presigned PUT / GET" .-> S3
    Browser -. "image bytes go straight to storage" .-> S3
```

### A voice command, end to end

```mermaid
sequenceDiagram
    autonumber
    actor U as You
    participant V as Voice bar
    participant B as Backend agent
    participant L as LLM
    participant E as Command engine
    participant C as Canvas

    U->>V: hold M · "make the circle red"
    V->>V: speech → text (browser)
    V->>B: transcript + compact editor context
    B->>L: prompt + allowlisted operation schema
    L-->>B: one JSON answer
    B->>B: validate with Pydantic · reject unknown IDs · retry once
    alt ambiguous
        B-->>V: clarification_required · "Which circle?"
        V-->>U: question + buttons (and spoken aloud)
    else clear
        B-->>V: ready · operations[ ]
        V->>E: dispatch as voice origin
        E->>E: allowlist · schema · target · permission checks
        E->>C: update model → re-render
        E-->>V: result message · one undo step
    end
```

### Two layers of defence for AI output

The model is treated as an **untrusted suggestion engine**. Its output is checked twice, once on each side of the network.

| Layer | Where | What it enforces |
|---|---|---|
| **1. Schema gate** | FastAPI · Pydantic | One strict model per voice operation, unknown IDs refused, a retry with the validation error, otherwise `unsupported` |
| **2. Engine gate** | Browser · command engine | Registry check, **voice allowlist**, parameter validation, target resolution, lock and permission rules |

The LLM **cannot** emit code, touch Fabric or the DOM, modify state directly, or call anything outside the allowlist. And the status line shows the *engine's* result message, never the model's own words, so the app can't claim a change it didn't make.

### Who does the thinking?

```text
  LLM       →  interprets intent       "put it in the corner"  →  layout.position { anchor: top_right }
  Engine    →  computes geometry       x = canvasW − objW,  y = 0   (rotated bounds included)
  Browser   →  resolves "it"           pronounTargets = selection, else last created object
```

The model never does pixel math. Centering, margins, scaling about a pivot, rotated bounding boxes and relative placement are all deterministic engine code.

---

## ✦ Under the hood

### The document is a tree

```ts
CanvasDocument
 ├─ width · height · background · assets{}
 └─ objects[]                    // layer order, index 0 = bottom
     ├─ Rectangle · Circle · Triangle · Polygon · Star
     ├─ Line · Path (freehand) · Text · Image · Icon
     └─ Group { children[] }     // bounds computed; lock/hide inherited
```

Every object has a stable ID, so voice, undo, sync and selection can all point at the same thing.

### One command pipeline for every input

```text
 receive op → registry → schema → params → resolve target → permissions
            → capture previous state → execute → update model → record history → sync renderer
```

Mouse drags, panel fields, keyboard shortcuts and voice all travel the same road. Each source has its own **permission table**, so the canvas can only send what gestures produce, and voice can only send its allowlist (30+ operations: create, style, transform, text, layers, align, group, page size, undo/redo). Voice can't lock, hide or upload by design.

### Frontend layout

```text
frontend/src
├─ features/
│   ├─ commands/      engine · registry · permissions · handlers · atomic batches · history
│   ├─ document/      tree · snapping · arrange · fonts · page-size presets
│   ├─ voice/         state machine · controller · editor-context builder · operation runner
│   ├─ persistence/   .vcanvas format · drafts · image packing · schema validation
│   ├─ sync/          engine · lifecycle · per-design status
│   ├─ images/ · icons/ · export/ · selection/ · viewport/ · tools/ · account/
├─ services/
│   ├─ canvas/        Fabric adapter · export renderer · thumbnails · text measurement
│   ├─ speech/        Web Speech in/out + test fakes
│   ├─ agent/         HTTP client for the backend
│   └─ designs/ · account/
├─ store/             Zustand: editor · voice · viewport · tools · crop · account
└─ components/        canvas · editor · properties · layers · voice · home · account · ui
```

Speech and LLM providers sit behind **interfaces**, so each is swappable (and trivially faked in tests).

### Backend layout

```text
backend/app
├─ agent/       prompt · Pydantic operation schemas · provider interface (OpenAI-compatible, fake)
├─ api/         agent · auth · google_auth · designs · images · blobs · health · rate limits
├─ auth/        Argon2id · sessions · Google OIDC (PKCE, state, nonce)
├─ db/          SQLAlchemy models · async engine · Alembic migrations
├─ designs/     envelope validation
├─ storage/     ObjectStore: S3 / R2, in-memory for tests · database store
└─ maintenance/ orphaned-image garbage collection
```

### Local-first persistence and sync

```mermaid
flowchart LR
    A["✏️ Edit"] --> B[("IndexedDB<br/>drafts · thumbnails · images")]
    B --> C{"Signed in?"}
    C -- "no" --> D["Stays on this device<br/>(or save a .vcanvas file)"]
    C -- "yes" --> E["Sync engine"]
    E -- "ETag / If-Match" --> F[("PostgreSQL<br/>revisioned designs")]
    E -- "missing images only" --> G[("Object storage<br/>sha256 keyed")]
    F -. "409 → keep a conflicted copy" .-> E
```

- **Your browser is always the working copy.** Every write hits IndexedDB first, then the sync engine.
- **Images are packed at the storage boundary.** The document keeps data URLs while you edit; stored designs reference `sha256:<hash>`, so a duplicated design shares its bytes.
- **Uploads never pass through the API server.** The browser PUTs directly to storage with presigned URLs signed for one key, type, size and hash.
- **Opened files are untrusted** and fully schema-validated before they touch the editor.

### Export

Export is read-only and never touches history. The document is redrawn on an **offscreen Fabric canvas at page size** with fonts and images awaited, then written as **PNG / JPG** (with a scale multiplier) or **SVG** (with the used fonts inlined).

---

## ✦ Run it

**Prerequisites:** Node 20+, Python 3.12+, Docker, and Chrome or Edge for voice (Firefox has no Web Speech API).

```bash
git clone <repo-url> voicecanvas && cd voicecanvas
```

**Just the editor** (no backend needed):

```bash
cd frontend
npm install
npm run dev            # → http://localhost:5173
```

**Full stack with voice, accounts and sync:**

```bash
# 1 · Database + image storage (Docker)
docker compose up -d db storage
cd backend && python -m uv run alembic upgrade head && cd ..

# 2 · Backend → http://localhost:8000/api/health
cd backend
cp .env.example .env          # add a free LLM API key
python -m uv sync
python -m uv run fastapi dev app/main.py

# 3 · Frontend → http://localhost:5173  (/api is proxied to :8000)
cd frontend && npm run dev
```

### Pick your LLM

Anything that speaks the OpenAI chat-completions API works. Set it in `backend/.env`:

| Provider | `VOICECANVAS_LLM_BASE_URL` | `VOICECANVAS_LLM_MODEL` |
|---|---|---|
| **Groq** *(default)* | `https://api.groq.com/openai/v1` | `openai/gpt-oss-120b` |
| **Google Gemini** | `https://generativelanguage.googleapis.com/v1beta/openai/` | a Gemini model ID |
| **OpenRouter** | `https://openrouter.ai/api/v1` | any model with JSON output |

> 🔒 **Privacy:** in Chrome and Edge, the browser itself sends your audio to Google or Microsoft for speech-to-text. Typing works without it. Free LLM tiers may use prompts to improve their models, so don't dictate anything private.

### Deploy

Production is one `docker compose` file: **Caddy** (automatic HTTPS) → **FastAPI** + **PostgreSQL** + **S3-compatible storage**, only ports 80 and 443 exposed. It also ships with a Render blueprint, backup and restore scripts, and a secrets generator.

```bash
docker compose --env-file .env.prod -f docker-compose.prod.yml up -d --build
```

---

## ✦ Quality and numbers

<div align="center">

| | |
|:--|:--|
| **~18,000** lines of TypeScript | **~4,300** lines of Python |
| **75** unit-test files (Vitest) | **18** backend test modules (pytest) |
| **31** end-to-end browser specs (Playwright) | **122**-command golden set for the AI |

</div>

```bash
cd frontend && npm test              # unit tests
cd frontend && npm run test:e2e      # browser tests (needs Google Chrome)
cd backend  && uv run pytest         # backend tests
```

### Measuring the AI, not guessing

The agent ships with a **golden set of 122 spoken commands** across 15 categories (creation, transforms, style, text, positioning, references, multi-step, page, history, unsupported requests and prompt-injection attempts). One command runs your configured model against all of them and writes a report: accuracy per category, every failure with expected vs. actual, latency and tokens.

```bash
cd backend
python -m uv run python -m evals.run_golden                  # everything
python -m uv run python -m evals.run_golden --only demo      # the 15-command showcase
```

On the free Groq tier with `gpt-oss-120b`, after prompt and schema fixes, **79 of the 80 cases answered were correct** with no retries, and median latency dropped from **3.1 s to 1.8 s**.

The frontend and backend also agree on the contract through **shared JSON fixtures** that both test suites check from their own side.

### Tech stack

| Layer | Choices |
|---|---|
| **Frontend** | React 19 · TypeScript · Vite · Tailwind CSS v4 · Zustand · Fabric.js 7 · Lucide |
| **Typography** | Inter · Roboto · Montserrat · Playfair Display · Lora · Oswald · JetBrains Mono · Caveat, self-hosted |
| **Backend** | FastAPI · SQLAlchemy (async) · Alembic · Pydantic · Argon2id · boto3 |
| **Data** | PostgreSQL 16 · IndexedDB · S3-compatible storage (VersityGW in dev, Cloudflare R2 in prod) |
| **AI** | Any OpenAI-compatible LLM · Web Speech API for input and output |
| **Ops** | Docker Compose · Caddy · Render blueprint |
| **Tooling** | Vitest · Playwright · pytest · Ruff · oxlint |

---

## ✦ Known limits

- **Push-to-talk, not a live conversation.** No streaming while you speak.
- Voice can't upload images or icons, or lock and hide objects. Those stay manual, on purpose.
- Speech recognition is the browser's own, so it needs a connection and Chrome or Edge.

---

<div align="center">

**MIT licensed** · Built by [Kartik Singh](https://github.com/)

<sub>Speak it. See it. Undo it.</sub>

</div>
