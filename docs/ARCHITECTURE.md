# Architecture

## Components
1. **React Editor Interface** — header, toolbar, canvas, panels, voice bar, history. No AI logic.
2. **Document Model** — source of truth; Fabric-independent.
3. **Rendering Engine** — Fabric.js + adapter.
4. **Command Engine** — validates/executes deterministic operations, history.
5. **AI Agent Layer** — NL -> structured ops or clarification.
6. **Voice Processing Layer** — mic capture, speech-to-text, states (swappable provider).
7. **Backend/Persistence** — FastAPI, PostgreSQL, R2 (later).

## Golden rule
**Document model = truth. Fabric.js = renderer/interaction layer.**
Reasons: stable IDs, groups/relationships, command history, AI context, persistence, undo/redo, export config.

## Sync flows
**Command -> canvas:** command engine updates model -> Zustand -> adapter creates/updates/removes Fabric objects -> render.
**Manual -> model:** Fabric event (move/scale/rotate) -> adapter reads new geometry (normalize scale into width/height) -> model updated via store/command -> UI updates.
Use stable IDs, ignore adapter-originated events to prevent loops.

## Data model
```ts
interface CanvasDocument {
  id: string; name: string; width: number; height: number; background: string;
  objects: CanvasObject[]; createdAt: string; updatedAt: string;
}
interface BaseCanvasObject {
  id: string; type: CanvasObjectType;
  x: number; y: number; width: number; height: number;
  rotation: number; opacity: number; visible: boolean; locked: boolean;
  fill: string; stroke?: string; strokeWidth?: number; parentId?: string;
}
interface RectangleObject extends BaseCanvasObject { type: "rectangle"; cornerRadius: number; }
interface CircleObject extends BaseCanvasObject { type: "circle"; }
interface TextObject extends BaseCanvasObject {
  type: "text"; text: string; fontFamily: string; fontSize: number; fontWeight: string;
  fontStyle?: "normal" | "italic"; textAlign?: "left" | "center" | "right";
  lineHeight?: number; letterSpacing?: number;
}
type LeafObject = RectangleObject | CircleObject | TriangleObject | PolygonObject | StarObject | LineObject | PathObject | TextObject;
interface GroupObject {
  id: string; type: "group"; name?: string; visible: boolean; locked: boolean;
  children: CanvasObject[]; // bottom to top; no stored box
}
type CanvasObject = LeafObject | GroupObject;
```
The document also holds `assets: Record<string, ImageAsset>` (uploaded images: name, MIME type, data URL, natural size); an `ImageObject` (a leaf) refers to one by `assetId` (EX-12a) and may show only part of it (`crop`, in source px; EX-12b). An `IconObject` (EX-13) stores a library icon's drawing (`nodes`, SVG elements in a 24-unit grid) with its `color` and `lineWeight`. Every object may carry `name?: string`, a custom layer name (EX-10); without it the UI shows the automatic label (the type, or a text's content).
The document is a tree (EX-8b). Every list (`objects`, a group's `children`) is in layer order, index 0 = bottom. A group's bounds are computed from its leaves; locked/hidden are inherited by everything inside. Lookups and edits go through `features/document/tree.ts` (`findObject`, `parentOf`, `flattenLeaves`, `replaceObjects`, `groupBounds`, `effectiveLocked`...). The canvas renders the leaves only, flat, in render order. Snapping (EX-9) happens in the renderer during a gesture; only the gesture's final position is committed as one ordinary command, which the engine validates like any other. See `types/document.ts` for the full field list. Future: images, SVG — don't pre-build.

## Page size (EX-15)
`document.resize` is an ordinary command (`features/commands/handlers/documentResize.ts`): it changes `document.width/height` and moves (or, with `scaleContent`, uniformly scales with `multiTransform.scaleObject`, then moves) every leaf so the content stays centered. Presets are plain data in `features/document/pageSizes.ts`, shown by `components/ui/PageSizeDialog.tsx`. The viewport follows the model: `followPageSize` (viewport navigation) re-fits whenever the page size changes, whether by the command, undo/redo or opening a project; the Fabric page rectangle already follows `document.width/height`.

## Export (EX-14)
`features/export/exportActions.ts` (Fabric-free) reads the document from the store and hands it to a renderer; `services/canvas/exportScene.ts` draws it on an offscreen Fabric `StaticCanvas` of page size with the editor's own `createFabricObject` (visible leaves only, fonts and images awaited), then `toBlob` (PNG/JPG, `multiplier` = scale) or `toSVG` (custom shapes implement `_toSVG`; `svgFonts.ts` inlines the `@font-face` files the texts use). The file goes through `fileAccess.saveBlob` (Save dialog or download). Export is read-only: it is not a command and never touches history.

## Home and drafts (EX-16)
The address picks the screen (`features/app/location.ts`: `#/` Home, `#/design/<id>`, `#/new`; `features/app/route.ts` follows `hashchange`, one change at a time). Entering the editor opens that draft through `loadDocument` unless it is already the open design; an unknown one goes Home with a message. Every design is a draft (`features/persistence/drafts.ts`): IndexedDB stores `drafts` (summaries for Home), `draftFiles` (the same project file text as Save) and `thumbnails` (PNG, long side 480, rendered by `services/canvas/thumbnail.ts` with the export renderer and injected at startup). Autosave writes the open design under its own document ID; opening a design isn't an edit (only its thumbnail is refreshed); pending work is written before Home shows or another design opens. `App` renders `HomeScreen` or `EditorLayout`.

## Persistence (EX-11)
`features/persistence/` (Fabric-free): `projectFile.ts` (the `.vcanvas` format, version upgrades), `validateDocument.ts` (opened files are untrusted: full schema check), `storage.ts` (`DraftStorage`: IndexedDB in the app, memory in tests; EX-16), `fileAccess.ts` (system Save/Open dialogs or download/file input) and `projectActions.ts` (Save / Save As / Open / New, autosave). A document is only ever replaced through the dispatcher's `loadDocument` (no history entry; history and selection start fresh). The cloud backend (FastAPI, PostgreSQL, R2) comes later and will reuse the same file format.

## State (Zustand)
```ts
interface EditorState {
  document: CanvasDocument;
  selectedObjectIds: string[];
  activeGroupId: string | null;
  lastCreatedObjectId: string | null;
}
```
Later split into: document, selection, canvas, voice, command execution, history, UI. No redundant copies. Fabric instances are never stored as state.

## Agent pipeline
Speech -> text -> intent interpretation -> context retrieval -> structured command -> schema validation -> target resolution -> execution -> model update -> Fabric sync -> render -> feedback.

```ts
interface AgentResponse {
  status: "ready" | "clarification_required" | "unsupported";
  message?: string; operations?: DesignOperation[]; clarificationQuestion?: string;
}
interface EditorContext {
  documentId: string; selectedObjectIds: string[]; activeGroupId: string | null;
  lastCreatedObjectId: string | null; objects: CanvasObject[];
  canvas: { width: number; height: number; background: string };
  recentOperations: DesignOperation[];
}
```
Keep context compact.

## LLM safety
LLM must never: emit executable JS/Python, touch Fabric/browser, modify state unvalidated, bypass registry. It only returns allowlisted structured operations.

## Spatial intelligence
LLM interprets intent; engine computes geometry.
- Center X: `(canvasW - objW) / 2` (1080, 350 -> 365)
- Center Y: `(canvasH - objH) / 2`
- Top-right: `x = canvasW - objW; y = 0`
- Relative: `newX = x + 50`; below heading: `headingY + headingH + 30`
- Rotated objects use effective bounding boxes; honor requested padding/margins.

## Execution pipeline
Receive op -> registry check -> schema -> params -> resolve target -> permission check -> capture previous state -> execute -> update model -> record history -> sync renderer -> return result.

## History
Every edit reversible. Snapshot history OK for small docs; move toward patches/transactions as it grows. Store operation descriptions ("Moved rectangle to the left") and status.

## Voice layer (V-2)
`services/speech/` (`SpeechService` interface; `webSpeechService.ts` wraps the browser's Web Speech API, `fakeSpeechService.ts` scripts it for tests) and `services/agent/` (`AgentClient`; `echoAgentClient.ts` until V-3) are injected at startup by `configureVoice` (`main.tsx`). `features/voice/voiceState.ts` is the pure state machine (idle, listening, transcribing, processing, completed, failed); `voiceController.ts` feeds it speech and agent events, drops events from older sessions and late answers to cancelled requests, and stores the state in `store/voiceStore.ts`. `components/voice/VoiceBar.tsx` floats over the canvas (mic, waveform, live transcript, result line, typed fallback); `hooks/voiceShortcuts.ts` is hold-M push-to-talk. **Agent (V-3):** the controller sends `{ transcript, context, conversation? }`. `buildEditorContext` (`features/voice/editorContext.ts`, V-4) describes the page, the selection, the entered group, the last created object, `pronounTargets` (what "it" means: the selection, else the object just created; computed by the browser, never by the model) and the visible objects bottom to top (id, type, label from `objectLabel`, visual box, main colour, parent group, locked/selected flags; at most 150, the topmost plus the selection; never image data, path points or icon drawings). A `clarification_required` answer opens the `clarifying` voice state: an answer button, typed text or speech resends the original command with the question and answer in `conversation` (at most 3 rounds). The backend refuses any object ID that isn't in the context (retry, then unsupported). V-5: the context also carries the details relative changes need (rotation, opacity, border, corner radius, polygon sides, star points, text font/size/weight/style/alignment, only when not the default); the backend has one Pydantic model per voice operation; `history.undo` / `history.redo` are run by `runAgentOperations` as the editor's own undo/redo. V-6: an answer may carry up to 5 operations; `runAgentOperations` runs them with `dispatchBatch` as one atomic step (one undo), and `"$k"` lets a step name an object created by an earlier one; positions ("top-right corner", "below the heading") are the engine's `layout.position` through `httpAgentClient` to `POST /api/agent/interpret`. The backend (`backend/app/agent/`) asks the LLM for one JSON answer, validates it against Pydantic models of the allowlisted operations, retries once with the validation error, and otherwise answers `unsupported`. In the browser, `runAgentOperations` dispatches a `ready` operation with `dispatchCommand({ origin: "voice" })`, which validates it like any UI command (registry, `AI_OPERATION_ALLOWLIST`, parameters); the status shows the engine's own result message, never the model's words. A cancelled or superseded request never dispatches. One utterance = one operation = one undo step until atomic batches (V-6). The contract is checked from both sides by `shared/fixtures/agent/*.json`.

**Spoken replies (D-3).** `services/speech/speechOutput.ts` (`SpeechOutput`: the browser's `speechSynthesis`, a fake for tests) is injected by `configureVoice({ output, preferences })`. The controller speaks the result, the error, or the question with its options whenever the state machine reaches `completed`, `failed` or `clarifying`, and stops speaking as soon as the mic opens, so the recognizer never hears the app. The reducer stays pure. The voice bar's speaker button (`setSpeakReplies`) mutes it, and the choice is remembered in `localStorage` (`vc.speakReplies`).

## Accounts (P-2)
The backend owns accounts (`backend/app/auth/`, `/api/auth/*`): Argon2id passwords, a session token in an httpOnly cookie (only its hash stored), a same-origin guard on state-changing requests. In the browser, `services/account/accountClient.ts` talks to it, `features/account/session.ts` keeps `store/accountStore.ts` (`unknown | signed-out | signed-in | unavailable`) and `components/account/` shows the header's Sign in button / account menu and the sign-in dialog. The session check runs in the background at startup; nothing else depends on it yet (designs are saved to the account from P-4).

**Sign in with Google.** `GET /api/auth/google/start` redirects to Google (PKCE, state and nonce in a short-lived httpOnly cookie). `GET /api/auth/google/callback` verifies the ID token (`app/auth/google.py`), finds or links the account through `oauth_identities`, sets the normal session cookie and redirects to the app. `/api/auth/me` reports `providers`, which the frontend keeps in `useSignInProviders` (`store/accountStore.ts`); `SignInDialog` shows "Continue with Google" only when it is set up. `features/account/googleSignIn.ts` turns `?signin=…` into a plain message.

## Designs API (P-3)
`/api/designs` (`backend/app/api/designs.py`) keeps designs in the signed-in account: table `designs` keyed by (owner, document id) holding the whole project object as JSONB plus summary columns copied from `project.document`, and `design_thumbnails` beside it. The server checks only the envelope (`backend/app/designs/envelope.py`); content validation stays in the browser (`parseProject` on open). Writes are revisioned (`ETag: "<revision>"`, `If-Match` on update, 409 with the current revision when stale). The browser side is `services/designs/designsClient.ts`, used by the sync layer (P-4).

## Sync (P-4)
- **The working copy stays in this browser.** `main.tsx` configures the drafts with `syncingStorage(indexedDbStorage, syncNotes)`: every write goes to IndexedDB first, then to the sync engine for the signed-in account.
- **`features/sync/syncLifecycle.ts`** runs one engine per signed-in account. It starts on sign-in and stops on sign-out. It downloads when Home shows and on window focus, retries when the browser comes back `online`, and uploads when the page is hidden. It also handles the one-time upload offer.
- **`features/sync/syncEngine.ts`:**
  - It is pure of the DOM and the editor; its parts (client, storage, records, the "is this design open" check) are injected.
  - It keeps a `SyncRecord` per draft in the IndexedDB store `sync`.
  - It uploads one design at a time and downloads by comparing `list()` with the records.
  - It resolves 409s by keeping a conflicted copy.
  - It publishes per-design state to `useSyncStatus`, which Home's `SyncBadge`, the `UploadOffer` banner and the editor header's `SyncLabel` read.

## Images (P-5)
- **Packed at the storage boundary, not in the model.** The document, the commands, Fabric, export and `.vcanvas` files keep images embedded as data URLs (project format 3). Only *stored* designs are packed (format 4, `features/persistence/packing.ts`): each asset holds `"image": "sha256:<hex>"`, and the bytes are kept once in an `ImageStore` (`features/images/imageStore.ts`; the IndexedDB store `images`, database version 4).
- **The storage stack** in `main.tsx` is `syncingStorage(imageStorage(indexedDbStorage, indexedDbImageStore, accountImages), syncNotes)`. `imageStorage` packs on `save` and unpacks on `load`, so `drafts.ts`, autosave and routing still see version 3 text, and a duplicated design shares its images. An image missing here is fetched from the account (`accountImages`, signed in only). If it can't be, `load` throws `ImagesUnavailableError`, and the route shows "Some images in this design couldn't be loaded. Try again when you're online." instead of opening a broken design.
- **The sync engine** reads the raw, packed storage. Before saving a design to the account, it asks `imagesClient.missing` and uploads those images one at a time (presigned PUT straight to object storage). After a download, it fetches the images this browser lacks (best effort). It validates downloads with `readStoredProject` (`placeholderUnpack` + `parseProject`). Drafts from before P-5 are packed when uploaded.
- **Backend:** `backend/app/api/images.py` (table `images`, owner + hash) and `backend/app/storage/objects.py` (`ObjectStore`: S3-compatible through boto3, in-memory for tests). A packed design is accepted only when every image it refers to is in the account.

## Services
Speech provider and LLM provider are interfaces so implementations are swappable.
