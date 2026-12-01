# P-3: Designs API (detailed plan, built 2026-12-01)

Part of [`PERSISTENCE_PLAN.md`](PERSISTENCE_PLAN.md). Written 2026-12-01, approved and built the same day. **Corrections made while building:** the envelope mirrors what the browser accepts on open (`validateDocument.ts`), so a document id is any string of 1–200 characters (column `String(200)`, not uuid), width and height are any number in (0, 10000] (column `Double`), and `updatedAt` is any string ≤ 100, stored verbatim as text. A create on a taken id answers 409 with `revision` too, and a wrong thumbnail `Content-Type` answers 415. See `PERSISTENCE_PLAN.md` (P-3) for what was built.

## Context
P-2 gave each person an account (cookie session, `current_user`, `require_same_origin`). P-3 adds the server side for keeping designs in that account: a table and a small REST API, scoped to the owner, with revisions so two tabs can't silently overwrite each other. The browser doesn't use it yet. P-4 plugs it in behind `DraftStorage` with sync and conflict handling. That keeps P-3 testable on its own.

## Rules (from the phase plan)
- **The browser stays the authority on content.** The server stores the `.vcanvas` project object as-is and checks only its envelope, ownership, size and revision. The browser validates on open, exactly as for files (`validateDocument.ts`).
- Every query is filtered by the owner. Someone else's design answers **404** (not 403), so its existence isn't revealed.
- The voice agent keeps working when the database is down. Design routes answer a calm 503, as auth does.

## Backend

### Model and migration (`app/db/models.py`, Alembic autogenerate, reviewed)
- **`designs` table:**
  - `owner_id` uuid, FK `users.id` ON DELETE CASCADE;
  - `id` uuid, the document's id, primary key **(owner_id, id)**, so two accounts can hold the same document id (for example after both open the same file);
  - `name` (≤ 100);
  - `width` and `height` (int);
  - `project` (JSONB, the whole project file object);
  - `size_bytes` (int);
  - `revision` (int, 1 on create);
  - `created_at` (server);
  - `updated_at` (the document's `updatedAt`, used for ordering);
  - `saved_at` (server time of the last write).
  - Index on `(owner_id, updated_at desc)`.
- **`design_thumbnails` table:**
  - `owner_id` and `design_id`, with a composite FK to `designs` ON DELETE CASCADE;
  - `content_type` (`image/png` or `image/jpeg`);
  - `data` (bytea, ≤ 512 KB);
  - `updated_at`.
  - It is a separate table so listings never load images.

### Envelope checks (`app/designs/envelope.py`)
These mirror `frontend/src/features/persistence/projectFile.ts`.
- **The project:**
  - it must be an object with `format == "voicecanvas"`;
  - `version` must be an int with 1 ≤ version ≤ 3 (`PROJECT_VERSION`), so a newer version is refused;
  - `savedAt` must be a string;
  - `document` must be an object.
- **`document`:**
  - `document.id` must equal the URL id;
  - `document.name` must be a string of at most 100 characters (`MAX_NAME_LENGTH`, `features/commands/handlers/rename.ts`);
  - `width` and `height` must be integers from 16 to 10000 (`PAGE_MIN_SIDE` and `PAGE_MAX_SIDE`, `features/document/pageSizes.ts`);
  - `updatedAt` must be a string.
- The summary columns are taken **from the document** and never trusted from a separate field, so the summary and the content can't disagree.
- **The body** must be ≤ 50 MB (`MAX_PROJECT_FILE_SIZE`). Check `Content-Length` first and stream-limit the read, so an oversized body is refused before parsing. Answer 413 with "This design is too large to save (limit 50 MB)."
- Every failure is a plain 422 sentence, such as "This isn't a VoiceCanvas design."

### Endpoints (`app/api/designs.py`)
The router has prefix `/designs` and dependencies `require_same_origin` and `current_user`.

| Method and path | Behaviour |
|---|---|
| `GET /api/designs` | `{"designs": [{id, name, width, height, updatedAt, revision, hasThumbnail}]}`, newest `updatedAt` first |
| `GET /api/designs/{id}` | `{summary, project}` and the header `ETag: "<revision>"`; 404 when missing or not yours |
| `PUT /api/designs/{id}` (no `If-Match`) | Create: 201 `{summary}` with the ETag. 409 if it already exists. |
| `PUT /api/designs/{id}` with `If-Match: "<rev>"` | Update when the revision matches: 200, revision + 1. Stale: 409 `{"detail": "This design was changed somewhere else.", "revision": <current>}`. Missing: 404. |
| `DELETE /api/designs/{id}` | 204, and the thumbnail goes too. 404 when missing. |
| `PUT /api/designs/{id}/thumbnail` | Raw body with `Content-Type` `image/png` or `image/jpeg`, ≤ 512 KB, magic bytes checked: 204. 404 if the design is missing. |
| `GET /api/designs/{id}/thumbnail` | The image with `Cache-Control: private, no-cache`; 404 when there is none |

- **Request body for PUT:** `{"project": <project file object>}`. The summary comes from `project.document`.
- **Update atomicity:** a single `UPDATE … WHERE owner_id=? AND id=? AND revision=? RETURNING revision`. When no row comes back, a follow-up select tells 404 apart from 409.

### Limits and settings (`app/config.py`)
- `max_designs` (200 per account). Creating past the cap answers 403 with "You've reached the limit of 200 designs. Delete some to save new ones."
- A per-user write limiter (`RateLimiter`, 120 per minute) on PUT and DELETE; above it, answer 429.
- The 503 handling reuses `database_errors()` from `app/api/auth.py`. Move it to a shared module (for example `app/api/errors.py`).

### Tests (`backend/tests/test_designs.py`, real database through the P-1 harness)
- **Flows and ownership:**
  - create, get (ETag), list order, update with the right `If-Match` (revision 2), delete;
  - owner scoping: user B gets 404 on A's design (get, put and delete), B's list is empty, and B can create the same id independently;
  - a stale `If-Match` answers 409 with the current revision, and the stored content is unchanged;
  - a create on an existing id answers 409.
- **Envelope and size:**
  - envelope rejections: wrong format, newer version, an id that doesn't match the URL, a bad size, a long name, a missing document;
  - the 413 on an oversized body (use a small test cap through settings).
- **Thumbnails:**
  - a wrong type and a fake PNG (bad magic) are refused;
  - an oversized one is refused;
  - round trip;
  - removed together with the design.
- **Guards:**
  - signed out answers 401;
  - a foreign Origin answers 403;
  - the design cap (a small test value);
  - the rate limit;
  - database down answers 503;
  - deleting a user cascades to their designs.

## Frontend (client only; the UI comes in P-4)
- **`services/designs/designsClient.ts`:**
  - `list()`, `get(id)`, `create(id, project)`, `update(id, project, revision)`, `remove(id)`, `thumbnail(id)`, `putThumbnail(id, blob)`;
  - the same conventions as `accountClient.ts`: `credentials: "same-origin"`, `X-VoiceCanvas: 1`, plain messages;
  - `DesignConflictError` with `revision`;
  - `DesignsError` with `status` (0 = network, 401 = signed out).
- `designsClient.test.ts` with a mocked fetch: URLs, methods, headers, ETag/If-Match quoting, 409 → conflict error, 401, network failure.
- No visible change; signed-out use stays identical.

## Docs
- `PERSISTENCE_PLAN.md`: P-3 marked built, with its decisions.
- `DECISIONS.md`: composite key, 404 for other owners, envelope-only checks, revisions and ETag.
- `ARCHITECTURE.md`: the designs API.
- `TESTING.md`.
- `backend/README.md`: the designs endpoints.
- `CLAUDE.md` stage line.
- `HANDOFF.md` state.

## Verification
- **Full regression:** see "Working agreements" in `HANDOFF.md`.
- **Live check on a throw-away database**, with curl and a cookie jar on a spare port:
  - register;
  - PUT create (201, `ETag "1"`);
  - GET;
  - PUT with `If-Match: "1"` (200, `"2"`);
  - PUT with `If-Match: "1"` again (409 with revision 2);
  - a second account gets 404;
  - thumbnail upload and download;
  - DELETE (204).
  - Drop the database afterwards.
