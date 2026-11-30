# Handoff: the manual editor is done (2026-11-30)

**Where things stand:** the manual design editor is complete and merged to `main`. The next branch builds voice and the backend, following [`VOICE_BACKEND_PLAN.md`](VOICE_BACKEND_PLAN.md). Start a new session by reading `CLAUDE.md`, this file, and then that plan.

## State
- **Branch history:** all the work was done on `feat/sprint-1-editor` and fast-forwarded into `main`. The last feature commit is `933cfaa`, "feat: home dashboard and drafts".
- **Code:**
  - Frontend only, in `frontend/`.
  - `backend/` contains just a README.
  - Nothing calls a network service; everything is stored in the browser.
- **Verification at handoff:**

  | Check | Result |
  |---|---|
  | `npx tsc -b` | 0 errors |
  | `npm run lint` | clean |
  | `npm test` | 857 unit tests in 53 files |
  | `npm run build` | OK (main chunk about 430 kB, Fabric in its own chunk) |
  | `npx playwright test` | 29 tests in 28 spec files pass (about 12–13 min) |

## What the editor does
Sprint 1 plus Editor Expansion EX-1 to EX-16 (details in `docs/ROADMAP.md` and `docs/DECISIONS.md`):
- **Shapes:** rectangle (with rounded corners), circle, triangle, polygon, star, line, freehand pencil. Select, move, resize, rotate, flip, multi-select transforms and groups.
- **Text:**
  - on-canvas editing;
  - full formatting with 8 bundled fonts.
- **Appearance:** fill, stroke (colour, width, style), opacity and corner radius; X/Y/W/H/rotation fields.
- **Navigation:** zoom, fit, pan, snapping guides.
- **Arrangement:** layers, lock and visibility, align and distribute.
- **Naming:** project, object and layer names.
- **Images:** upload, drag-and-drop, paste and crop.
- **Icons:** the Lucide icon library, recolourable.
- **Export:** PNG, JPG and SVG, rendered from the model.
- **Page size:** social, print (96 px per inch), presentation and ratio presets, plus custom sizes, an orientation swap and "Scale content to fit".
- **Home dashboard:**
  - drafts with thumbnails, kept in IndexedDB v2;
  - open, rename, duplicate and delete a draft;
  - create a design from a size;
  - hash routes `#/`, `#/design/<id>` and `#/new`.
- **Projects:** save and open `.vcanvas` files (versioned schema with migrations), and autosave.

**Deliberately not built (left for later):**
- EX-17 (multiple pages);
- PDF export and exporting only the selection;
- cloud storage;
- collaboration.

## Code map (frontend/src)
| Path | Role |
|---|---|
| `types/document.ts` | The document model, the **source of truth**; Fabric-free |
| `features/commands/` | The command engine. **The voice work builds on this layer.** |
| `features/commands/types.ts` | Typed commands |
| `features/commands/registry.ts` | Public operations |
| `features/commands/parseCommand.ts` | Validates untrusted input: `parsePublicCommand` |
| `features/commands/dispatch.ts` | `dispatchCommand`, `dispatchInternal`, `loadDocument`, `undo` and `redo` |
| `features/commands/permissions.ts` | `AI_OPERATION_ALLOWLIST` (still empty) and the operations allowed per origin |
| `features/commands/handlers/` | One handler per operation, each with unit tests |
| `features/…` | Fabric-free feature logic: `document` (page sizes), `selection`, `viewport`, `tools`, `images`, `icons`, `export`, `persistence` (file format, drafts, autosave), `app` (routes) |
| `services/canvas/` | Everything that touches Fabric: `FabricCanvasAdapter.ts` (model ↔ canvas sync), `exportScene.ts`, `thumbnail.ts`, `gestures.ts` |
| `store/` | Zustand stores: editor, tool, viewport, crop |
| `components/` | React UI: `editor`, `canvas`, `properties`, `layers`, `uploads`, `icons`, `home`, `ui` |
| `e2e/` | Playwright specs. `helpers.ts` (`openEditor` starts at `/#/new` and deletes the other drafts) |

## How to work here (kept from this phase)
- **Every milestone:**
  1. plan;
  2. explicit approval;
  3. implement;
  4. full regression: `npx tsc -b`, `npm run lint`, `npm test`, `npm run build`, and `npx playwright test` in the background;
  5. report the changed files, results and git status;
  6. commit **only when the user approves**.
- **Never edit `src/` while Playwright runs.** It uses the dev server, so edits leak into the run.
- **Don't weaken existing assertions.** Fix the cause instead.
- **Commit messages:** use `feat:`, `chore:` or `test:`, and end with the `Co-Authored-By` line.
- **No push or merge** unless asked.
- **Architecture rules** (from `CLAUDE.md`):
  - every edit goes through the command engine;
  - `features/` stays Fabric-free; renderers such as the thumbnail one are injected;
  - objects are identified by stable IDs;
  - user-facing messages are plain language.

## Gotchas learned
- **Windows shell:** long Bash heredocs with quotes sometimes fail. Use the Write tool or a small Python script for multi-line files.
- **e2e race after navigation:** after a button-triggered route change (New project), wait until the hash changes, then two animation frames and about 50 ms, before the next keyboard shortcut. `newProjectFromHeader` in `e2e/helpers.ts` does this. Without it, Ctrl+O's file chooser can time out.
- **Fit zoom is capped at 1.** Tests that check "fit" should compare against `fitView`, not an assumed zoom.
- **`getByLabel("Width")` is ambiguous** (page size versus object). Use `{ exact: true }` or scope the query.
- **Autosave:**
  - debounced at 800 ms, with the thumbnail at 2 s;
  - `loadDocument` (a fresh, empty history) is not counted as an edit;
  - pending saves are flushed before going Home or replacing the document.
- **IndexedDB v2** (`drafts`, `draftFiles`, `thumbnails`): on upgrade, the v1 `autosave/current` record is migrated into the first draft. Any future store change must bump the version and migrate.
- **Lint (oxlint):** it rejects reassigning module variables during render. Keep such values in a ref or a module object updated in event handlers.

## Since this handoff
The voice plan (V-1 to V-7) was built on `feat/voice-agent`. The next phase, cloud persistence, is planned in [`PERSISTENCE_PLAN.md`](PERSISTENCE_PLAN.md).

## Next (at the time of this handoff)
1. Create the voice branch from `main` (for example `feat/voice-agent`).
2. Plan **V-1, the backend skeleton**, from `VOICE_BACKEND_PLAN.md`, and get approval.
3. Settle the open decisions listed in that plan (LLM provider and model, the push-to-talk key, Python tooling) during the V-1 and V-2 plans.
