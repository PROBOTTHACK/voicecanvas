# Cloud Persistence Plan

The plan for the phase after voice (V-1 to V-7, branch `feat/voice-agent`): accounts, designs saved on the server, and images in object storage, synced with the browser drafts from EX-16. Written 2026-11-30. Each milestone gets its own detailed plan and approval before it is built, as before.

## Where we start
- Every design lives only in one browser: IndexedDB through the `DraftStorage` interface (`frontend/src/features/persistence/storage.ts`: `indexedDbStorage` in the app, `memoryStorage` in tests), as the `.vcanvas` project text (format v3) plus a thumbnail.
- Uploaded images are data URLs inside the document (`document.assets`).
- The backend (FastAPI) serves the voice agent and has no database.

## Decisions
- **Sign-in:** email and password, built into the backend (Argon2 hashes, httpOnly session cookies). No outside auth service. Password reset by email can come later.
- **Database:** PostgreSQL through SQLAlchemy 2 (async, asyncpg) with Alembic migrations. In development and tests it runs in Docker (`docker compose up -d db`) on **port 5433**, so it never clashes with a PostgreSQL already installed on 5432.
- **Object storage:** S3-compatible. In development, VersityGW in Docker (`docker compose up -d storage`, port 9000), because MinIO no longer publishes Docker images. Cloudflare R2 later, by settings only (no account yet).

## Rules for the whole phase
- **The browser stays the authority on document content.** Designs are stored as the same validated `.vcanvas` project text, and the browser validates on open exactly as for files (`validateDocument.ts`). The server checks the envelope (format, version, size), ownership and revisions.
- **One save path.** Cloud storage plugs in behind the existing `DraftStorage` interface. The command engine and the document model don't change.
- **Offline keeps working.** IndexedDB stays as the local copy; the cloud is added, not substituted.
- **Voice doesn't depend on the database.** The agent endpoint works with the database down.
- **Security:** secrets only in `backend/.env`; passwords hashed with Argon2; sessions in httpOnly, `SameSite=Lax` cookies; every mutating request checked for the same origin; per-user limits.

## Milestones
| # | Milestone | Size |
|---|---|---|
| P-1 | Database foundation | S |
| P-2 | Accounts | M |
| P-3 | Designs API | M |
| P-4 | Sync with the browser drafts | L |
| P-5 | Images to object storage | M |
| P-6 | Readiness | M |

### P-1 — Database foundation (S) — built 2026-11-30
- `docker-compose.yml` (repo root) with `db` (`postgres:16-alpine`, port 5433, named volume).
- `app/db/`: the async engine (created with the app, connects lazily, disposed on shutdown), a session dependency, the declarative `Base` with constraint naming conventions, `models.py` (empty until P-2).
- Alembic (`backend/alembic.ini`, `backend/migrations/`, async env using the app's `database_url`) with an empty baseline revision.
- `GET /api/health` reports `"database": "ok" | "unavailable"`.
- Test harness: a throw-away database per test module, migrated and dropped; skipped with a visible reason when PostgreSQL isn't running.

### P-2 — Accounts (M) — built 2026-11-30
- Tables `users` (email, Argon2 hash) and `sessions` (hashed token, expiry); migration.
- `POST /api/auth/register`, `/login`, `/logout`, `GET /api/auth/me` (`{"account": … | null}`: signed out isn't an error); login rate limit; generic errors that don't reveal whether an email exists.
- Built with: sessions of 30 days, extended while in use (token in an httpOnly `SameSite=Lax` cookie `vc_session` on `/api`, only its SHA-256 stored, `Secure` in production); passwords 8–200 characters, Argon2id; same-origin check on every state-changing request (`Origin` in `cors_origins`, else header `X-VoiceCanvas: 1`); 10 sign-ins per minute per IP, 5 wrong passwords per 15 minutes per email, 5 sign-ups per hour per IP; a calm 503 when the database is down.
- Frontend: a sign-in / create-account dialog and an account menu in the header; signed-out use stays exactly as today.

### P-3 — Designs API (M) — built 2026-12-01 (plan: [`P3_DESIGNS_API_PLAN.md`](P3_DESIGNS_API_PLAN.md))
- Tables `designs` (primary key owner + document id; name, width, height, `updated_at` = the document's `updatedAt` verbatim, `revision`, the project object as JSONB, `size_bytes`, `saved_at`) and `design_thumbnails` (apart, so listings never load images; cascades with the design); migration `8c4e1f7a2d93`.
- `GET /api/designs` (summaries, newest first), `GET/PUT/DELETE /api/designs/{id}`, `PUT` without `If-Match` creates (201; 409 when the id is taken), with `If-Match: "<revision>"` updates (409 with the current revision when stale), thumbnail upload/download (PNG or JPEG, ≤ 512 KB, magic bytes checked); every query scoped to the owner, someone else's design answers 404.
- Built with: envelope checks only (`app/designs/envelope.py`), mirroring what the browser accepts on open, so the server never refuses a design the browser would open. This corrected three points of the detailed plan: a document id is any string of 1–200 characters (not a UUID), the page size any number in (0, 10000] (not whole pixels from 16), and `updatedAt` any string ≤ 100 (stored as text). Bodies ≤ 50 MB, refused with 413 before parsing; NaN/Infinity, NUL and unpaired surrogates refused (PostgreSQL can't store them). 200 designs per account (403 past it), 120 writes per minute per account (429), a calm 503 when the database is down.
- Frontend: `services/designs/designsClient.ts` only (`DesignConflictError` with the current revision, `DesignsError` with the status); no visible change until P-4.

### P-4 — Sync (L) — built 2026-12-01
- **Sync layer:**
  - `syncingStorage` wraps `DraftStorage`: IndexedDB first, then the account's sync engine is told. `drafts.ts`, autosave and the command engine are unchanged.
  - Per-draft sync records live in a new IndexedDB store, `sync` (database version 3): `{accountId, revision, dirty, thumbnailDirty, deleted, problem}`.
- **Engine** (`features/sync/syncEngine.ts`):
  - It uploads one design at a time, about 2 s after a change, and right away when the page is hidden.
  - It downloads after sign-in, when Home shows, and when the window regains focus.
  - Everything downloaded goes through `parseProject`.
  - The design open in the editor is never replaced or removed.
- **Conflicts:** a stale save (409) keeps the account's version as a new design, "Name (conflicted copy)", and saves this browser's version over the original. Nothing is lost.
- **Deletes:** deleting leaves a tombstone until the server confirms. A design deleted elsewhere is removed here if it's unchanged, and saved again if it was changed here.
- **Failures:** offline, 429 and 5xx retry after 2, 5, 15, then 60 s, and again on `online`. A 401 signs out. 413, 403 and 422 show the server's message on the card.
- **Decided with the user:**
  - Signing out keeps every design in this browser.
  - Drafts made while signed out reach the account only after a one-time question on Home ("Save the N designs in this browser to your account?"). The answer is remembered per account in `localStorage`.
  - Designs created while signed in upload by themselves, including one created as the app opens, before the account check answers.
- **Switching accounts:** a draft whose record belongs to another account counts as "only in this browser". The same id in the signed-in account is linked, and the newer `updatedAt` wins.
- **UI:**
  - Home: a status icon on each card (In your account, Saving…, Only in this browser, Offline, Not saved and why), a new subtitle, and the offer banner.
  - The editor header shows a quiet status.
  - Nothing changes when signed out.

### P-5 — Images to object storage (M) — built 2026-12-06 (plan: [`P5_IMAGES_PLAN.md`](P5_IMAGES_PLAN.md))
- **Packed at the storage boundary** instead of a file format v4: files and export keep embedding images (format 3). Only stored drafts and account designs are format 4, with `"image": "sha256:<hex>"` per asset.
  - Frontend: `features/images/imageStore.ts` (IndexedDB store `images`, database version 4), `features/persistence/packing.ts` and the `imageStorage` wrapper (`DraftStorage`), `services/designs/imagesClient.ts`. The sync engine uploads missing images before a design and fetches them after a download.
  - A design whose images can't be loaded (offline, never downloaded) isn't opened: Home says "Some images in this design couldn't be loaded. Try again when you're online."
- **Backend:** table `images` (owner + hash; migration `c5d2a9e47b10`), `/api/images` (`missing`, presigned `upload` with the SHA-256 checksum signed in, `confirm` after reading the object back, `GET` as a 302), and `ObjectStore` (boto3, in-memory for tests). The designs envelope accepts version 4 only when every image is in the account.
- **Storage in development** is VersityGW, not MinIO (see Decisions), as the `storage` service in `docker-compose.yml`.
- **Fixed on the way:** a P-4 race where a design saved while the sync engine started was treated as waiting for the upload offer, so its later saves never reached the account.

### P-6 — Readiness (M)
- R2 by settings; account deletion with all its data; per-user quotas (designs, storage); backup and deployment notes.

## Open decisions
1. ~~Session length~~ (P-2: 30 days, sliding). "Remember me" and password reset by email are left for later.
2. Whether design versions (history on the server) are needed beyond the latest revision.
3. The deployment target (only needed before a public prototype).
