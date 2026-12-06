# P-5: Images in object storage (detailed plan, built 2026-12-06)

Part of [`PERSISTENCE_PLAN.md`](PERSISTENCE_PLAN.md). Written 2026-12-02, approved and built 2026-12-06.

**As built, two changes from this plan:**
- MinIO no longer publishes Docker images, so development storage is VersityGW. It is the `storage` service in `docker-compose.yml`: port 9000, no console, and the bucket is a directory created at start, so there is no `minio-init`.
- The live check found a P-4 race in the sync engine's start, which was fixed (see `DECISIONS.md`).

## Context
**The problem.** Uploaded images live inside each design as base64 data URLs (`document.assets[*].dataUrl`, `frontend/src/types/document.ts`). Since P-4, every save of a design with photos re-uploads megabytes: a 10 MB photo is about 13 MB of JSON on every edit, and it counts against the 50 MB design limit. A duplicated design stores the same images twice, both in the browser and in the account.

**The goal.**
- Each image is stored **once, by content hash** (SHA-256): in this browser's IndexedDB, and in the account in object storage (MinIO in development, Cloudflare R2 later, by settings only).
- Designs then carry only small references, so a save is a few KB.

## Approach: pack images at the storage boundary (no model change)
The phase plan said "file format v4". The better fit is to change only the **stored** form of a design:
- the in-memory document, the commands (`image.create`), Fabric rendering (`services/canvas/imageCache.ts`), the Uploads panel, export and `.vcanvas` files all stay exactly as they are (data URLs, format v3, self-contained files);
- only drafts in IndexedDB and designs in the account are **packed**: format 4, where each asset has `"image": "sha256:<64 hex>"` instead of `dataUrl`.

**Trade-off:** memory still holds the data URLs while a design is open, as it does today. In exchange, the riskiest parts of the editor don't change and there is no file-format migration. `PROJECT_VERSION` stays 3 for files; the packed version is a separate constant.

### Frontend
1. **`features/images/imageStore.ts`:** `ImageStore { has, get, put }`, keyed by hash.
   - The IndexedDB version gets store `images` (database version 3 → 4, `features/persistence/storage.ts`); an in-memory version exists for tests.
   - The hash is computed with `crypto.subtle.digest("SHA-256")` on the decoded bytes.
2. **`features/persistence/packing.ts`:**
   - `packProject(text, store)`: v3 text → packed text, with the image bytes put in the store. The same image in two designs is stored once.
   - `unpackProject(text, store, fetchMissing?)`: packed text → v3 text, or null when an image can't be found.
   - `placeholderUnpack(text)`: refs → valid empty data URLs (`data:<mime>;base64,` passes `assetRules.ts`), so a packed design can be validated with `parseProject` without loading images.
   - Older v3 draft text passes through unchanged and is packed the next time it's saved (a lazy migration).
3. **`imageStorage(inner, store, fetchMissing)`**, a `DraftStorage` wrapper:
   - `save` packs and `load` unpacks;
   - `load` fetches missing images from the account when signed in.
   - `main.tsx` becomes `syncingStorage(imageStorage(indexedDbStorage, …), syncNotes)`. `drafts.ts`, autosave and routing still see v3 text, and duplicating a design dedupes its images for free.
4. **`services/designs/imagesClient.ts`:** `missing(hashes)`, `upload(hash, blob)` (ask for a presigned URL, PUT straight to storage with the SHA-256 checksum, then confirm) and `download(hash)`. Same conventions as `designsClient.ts`.
5. **Sync engine** (`features/sync/syncEngine.ts`; it keeps using the raw, packed storage plus the image store):
   - **Before** `create` or `update`, it collects the design's hashes, asks which are `missing`, and uploads those first, one at a time.
   - **After** a download, it fetches images this browser lacks.
   - It validates downloaded designs with `placeholderUnpack`, then `parseProject`.
   - Image failures follow the existing retry and problem rules.
6. **Opening a design whose images can't be loaded** (offline, never downloaded) shows "Some images in this design couldn't be loaded. Try again when you're online." instead of opening it broken.

### Backend
1. **`docker-compose.yml`:** a `minio` service (API on 9000, console on 9001, named volume, `MINIO_API_CORS_ALLOW_ORIGIN` set to the dev origins) and a one-shot `minio-init` (`mc mb`) that creates the bucket `voicecanvas`.
2. **Settings:** `storage_endpoint_url`, `storage_public_url` (what browsers use for presigned URLs), `storage_bucket`, `storage_access_key`, `storage_secret_key` (SecretStr) and `storage_region` (`auto` for R2), with MinIO defaults for development. New dependency: `boto3` (the S3 client, which works with MinIO and R2); its blocking calls run in a thread.
3. **`app/storage/objects.py`:** an `ObjectStore` interface (`presign_put`, `presign_get`, `head`) with an S3 version and an in-memory fake for tests. Object keys are `images/<owner_id>/<sha256>`, so each account's images are separate.
4. **Table `images`** (`owner_id` with FK and CASCADE, `hash` char(64), `mime`, `size_bytes`, `created_at`; primary key owner + hash) and a migration.
5. **Endpoints** (`app/api/images.py`; signed in, `require_same_origin`, owner-scoped, a calm 503 through `database_errors`):

| Endpoint | Behaviour |
|---|---|
| `POST /api/images/missing {hashes}` | `{missing}` (at most 500 hashes) |
| `POST /api/images/{hash}/upload {mime, size}` | a presigned PUT that requires the `Content-Type`, the size (≤ 10 MB, the editor's `MAX_IMAGE_FILE_SIZE`) and `x-amz-checksum-sha256`, so storage rejects bytes that don't match the hash; `{exists: true}` when already stored |
| `POST /api/images/{hash}/confirm` | HEAD the object (size, type and checksum must match), then record the row; 422 if it isn't there or doesn't match |
| `GET /api/images/{hash}` | 302 to a short-lived presigned GET; 404 when it isn't yours |

6. **Designs envelope** (`app/designs/envelope.py`):
   - Accept version 4.
   - Every v4 asset must carry `image: "sha256:<64 hex>"`, and every hash must be among the owner's confirmed images. Otherwise answer 422: "Some of this design's images haven't been uploaded yet."
   - v3 designs with embedded data URLs are still accepted, and the browser repacks them on the next save.

### Out of scope (P-6)
- Deleting images no design uses any more (garbage collection), and per-account storage quotas.
- R2 credentials and bucket CORS for production.
- Moving thumbnails out of PostgreSQL.

## Tests
- **Frontend unit tests:**
  - packing round trip (v3 → packed → v3 gives the same text), and two designs sharing an image store it once;
  - a missing image makes `unpack` return null, and `fetchMissing` fills it;
  - legacy v3 drafts pass through;
  - the `imageStorage` wrapper;
  - the sync engine uploads missing images before the design (`fakeDesigns.fixture.ts` grows images), downloads images after a design, and stored images aren't uploaded again;
  - `imagesClient` with a fake `fetch`.
- **Backend:**
  - `test_images.py` against the in-memory `ObjectStore`: missing, upload URL, confirm (missing object, wrong size or checksum), owner scoping (404), the 302, 401, foreign origin, and 503;
  - the designs envelope accepts v4 with known hashes and refuses unknown ones;
  - one integration test against real MinIO, skipped with a visible reason when MinIO isn't running, like the PostgreSQL tests.
- **End-to-end:**
  - `sync.e2e.ts` gains an image: one image upload, a small design, and the second browser shows the picture;
  - `fakeDesignsApi` (`e2e/helpers.ts`) grows fake image endpoints (it serves the bytes itself instead of redirecting);
  - `images.e2e.ts` and `export.e2e.ts` must pass unchanged, which shows that files and export still embed the images.

## Docs
`PERSISTENCE_PLAN.md` (P-5 built, plus why images are packed at the storage boundary rather than in a file v4), `DECISIONS.md`, `ARCHITECTURE.md`, `TESTING.md`, `backend/README.md` (MinIO setup and the image endpoints), the stage line in `CLAUDE.md`, `HANDOFF.md` (how to run with MinIO), and the memory.

## Verification
- **Full regression:** see "Working agreements" in `HANDOFF.md`.
- **Live check** with a throw-away database, a throw-away MinIO bucket, a backend on :8766 and Vite on :5199. The user's own server on :8000 is left alone.
  - Start Vite with a config file such as:
    ```js
    import base from "file:///C:/Projects/voicecanvas/frontend/vite.config.ts";
    export default { ...base, root: "C:/Projects/voicecanvas/frontend",
      server: { ...base.server, port: 5199, strictPort: true,
        proxy: { "/api": { target: "http://localhost:8766", changeOrigin: true } } } };
    ```
  - Start the backend with `VOICECANVAS_CORS_ORIGINS='["http://localhost:5199"]'` and the throw-away database and bucket.
  - Drive two browser contexts with a Node script that imports `frontend/node_modules/playwright`, and check:
    - uploading a photo puts one object in MinIO and the design JSON stays small;
    - duplicating the design creates no second object;
    - the second browser shows the photo;
    - opening an image design offline before its images were downloaded shows the plain message;
    - saving a `.vcanvas` file still embeds the photo.
  - Clean up afterwards.
- Report the results. Commit only when the user approves.
