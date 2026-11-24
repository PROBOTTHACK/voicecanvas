# Engineering Decisions

1. React + TypeScript + Vite frontend
2. Fabric.js canvas engine
3. Zustand state
4. Tailwind CSS styling
5. Lucide React icons
6. Python + FastAPI backend (planned)
7. PostgreSQL (planned)
8. Cloudflare R2 assets (planned)
9. Web Speech API first for speech
10. Cloud LLM API first for inference (provider-agnostic)
11. Push-to-talk voice
12. Pixel units
13. Default canvas 1080x1080
14. Document model is source of truth
15. Fabric.js is rendering/interaction only
16. AI emits structured operations, never executable code
17. All operations pass through allowlisted command registry
18. Manual and voice edit the same document
19. Every object has a stable unique ID
20. Ambiguity -> clarification, not guessing
21. Commands support undo/redo
22. Sprint 1 is frontend-only
23. No AI/voice before the basic editor is reliable

Change any of these only with a documented reason (add a dated entry below).

## Log
- **2026-11-23 — Fabric.js v7 (not v6).** Latest stable at project start is 7.4. ESM API (`import { Canvas, Rect, ... } from "fabric"`) matches v6, but v7 defaults `originX/originY` to `"center"`; the Fabric adapter must set origins explicitly and never rely on defaults.
- **2026-11-23 — Rotation convention.** Model `x`/`y` is the top-left of the object's *unrotated* box; `rotation` (degrees, clockwise) is applied about the box center (Figma/Canva behaviour). The adapter converts top-left ↔ Fabric center origin.
- **2026-11-23 — Toolchain as scaffolded by create-vite 9.** Vite 8, @vitejs/plugin-react 6, TypeScript 7 (strict by default), oxlint for `npm run lint`. If Vite 8 causes issues, fall back to Vite 7 and log it here.
- **2026-11-23 — Public vs internal commands.** `PublicCommand` (UI/voice-requestable) and `InternalCommand` (trusted, renderer-derived, e.g. `text.sync_layout`) are separate types with separate registries. Internal ops go only through `dispatchInternal` (canvas origin) and are never in the public registry or any AI allowlist.
- **2026-11-23 — AI permissions separate from the UI registry.** `permissions.ts` maps each origin to its allowed public operations. The voice/AI allowlist (`AI_OPERATION_ALLOWLIST`) is explicit and starts empty; an operation reaches the AI only when added there.
- **2026-11-23 — Document revision for stale-result protection.** The store keeps a monotonic `documentRevision` (bumped by commands, internal sync, undo, redo). Internal results carry `basedOnRevision` + `sourceOperationId`; mismatches are skipped. Sync never adds history entries or clears redo; it amends only the entry named by `sourceOperationId`, and only if that entry's snapshot is the measured document.
- **2026-11-23 — Snapshot history.** Every successful public command records exactly one entry (immutable before/after snapshots, 100-entry cap); failed/rejected/skipped commands record none. Undo/redo exist in the dispatcher; UI buttons stay disabled until wired.
- **2026-11-23 — Font registry.** `fontFamily` stays a plain string in the model; `features/document/fonts.ts` registers accepted families with their weights/styles. Only Inter Variable (normal, 100–900) is registered; italic is added once an italic face is bundled.
- **2026-11-23 — Viewport / zoom.** Zoom % = rendered CSS px per document px. `computeViewport` snaps the canvas element to whole pixels and derives `scale = width / docWidth`; that single value drives Fabric's viewport transform (`[s,0,0,s,0,0]`, no pan) and the zoom label. Document coordinates are never scaled; Fabric multiplies the backstore by devicePixelRatio, re-applied when DPR changes.
- **2026-11-23 — Canvas non-interactive until VC-004.** Fabric `selection: false` (objects will be `selectable/evented: false`) until Fabric→model gesture sync exists, so canvas and model can't diverge.
- **2026-11-23 — Background picker commits on native `change`.** Not on `input`, so dragging in the picker doesn't create a history entry per frame.
- **2026-11-23 — Fabric in its own build chunk.** Keeps the main chunk under Vite's 500 kB warning and lets the ~280 kB Fabric chunk cache independently.
- **2026-11-23 — Circles render as Fabric `Ellipse`.** `rx = width/2`, `ry = height/2`, so a non-uniformly resized circle (VC-004) stays representable without changing the model.
- **2026-11-23 — Shape buttons are insert actions, not modes.** Rectangle/Circle dispatch `shape.create` with defaults; the engine centers the shape. Repeated clicks create separate objects (new IDs) at the same spot; offset placement / drag-to-draw may come later. Select remains the only mode.
- **2026-11-23 — Stroke is centered on the edge.** With a center origin, stroke never shifts stored geometry; `strokeUniform` keeps width constant under object scaling.
- **2026-11-23 — Model→Fabric props are pure.** `services/canvas/fabricProps.ts` (type-only Fabric imports) holds all mapping math so it is unit-tested without a canvas; `objectMapping.ts` only instantiates. A Fabric object whose class no longer matches its model type is replaced at the same layer index.
- **2026-11-23 — Dev-only diagnostics hook.** `window.__voicecanvasDebug__.renderedObjectIds()` (read-only, `import.meta.env.DEV` only, stripped from production) lets browser verification inspect the live adapter.
- **2026-11-23 — Inter Variable bundled locally.** `@fontsource-variable/inter` (weights 100–900, normal style; italic file not imported) is the only font. Served from the app's own assets — no CDN. Also used as the UI font, per the design system.
- **2026-11-23 — Text size is renderer-measured.** Fabric computes Textbox size; the adapter measures it after awaiting `document.fonts.load(spec, text)` (unicode subsets load on demand) and syncs it via internal `text.sync_layout`. When fonts finish loading, Fabric's per-family glyph cache is cleared (`cache.clearFontCache`) and text re-laid-out before measuring.
- **2026-11-23 — `text.sync_layout` carries width.** Width only grows (Fabric widens a Textbox for a word longer than the box) and only beyond 0.5 px; never shrinks. Height follows the measurement beyond 0.5 px. x/y (top-left) never change; Fabric positions text from its rendered size so the top-left always equals the model.
- **2026-11-23 — Race-safe measurement.** Each reconcile records the rendered `{revision, sourceOperationId}`; a measurement pass is discarded if any newer reconcile happened while it awaited fonts. The dispatcher's revision/head checks and the per-object layout key reject anything stale that still gets through.
- **2026-11-23 — Text non-editable on canvas.** Textboxes are `editable: false`, non-selectable and non-evented until VC-004+.
- **2026-11-23 — Undo/Redo enabled in the UI.** Header buttons and shortcuts (Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z, Ctrl+Y) call the dispatcher's `undo()`/`redo()`; the store only provides read-only history selectors. Shortcuts are ignored in inputs/textarea/select/contenteditable, during IME composition, with Alt, and when already `defaultPrevented`. `history.undo/redo` stay out of the public registry and AI allowlist for now.
- **2026-11-23 — Selection is editor state (VC-004a).** `features/selection/selection.ts` is the only writer of `selectedObjectIds` besides the dispatcher; selection-only changes never create history entries or change `documentRevision`. IDs are validated, de-duplicated and kept in layer order. Fabric ↔ store selection syncs by document ID; adapter-applied selections run under the model guard so Fabric's selection events are not echoed back.
- **2026-11-23 — Selection recorded in history.** Each document command records `selectionBefore`/`selectionAfter`; undo restores the former, redo the latter, keeping only objects that exist in the restored document.
- **2026-11-23 — Multi-selection never receives model writes while grouped.** ActiveSelection members use group-relative coordinates; before reconcile or text relayout touches a member, the adapter releases the group and re-creates the same selection afterwards. Group resize/rotate are out of scope (move/delete only, VC-004b/d).
- **2026-11-23 — VC-004a interaction locks.** Objects are selectable (accent border, no handles) with movement, scaling and rotation locked until their gesture→command paths exist (VC-004b/c). Skew and flip are locked permanently. Text remains non-editable on canvas.
- **2026-11-23 — Movement is one relative `object.move` per drag (VC-004b).** `object.move { objectIds, dx, dy }`: the engine adds the same delta (rounded to 0.01 px) to every target, so multi-selection keeps relative positions exactly; atomic; zero delta → skipped (no history). The adapter derives `dx/dy` from Fabric's `left/top` minus `transform.original` (scene = document units, zoom-independent, independent of text's rendered size) and commits from `object:modified` in a microtask, outside Fabric's mouse-up handling. Canvas origin may dispatch only `object.move`; voice still nothing.
- **2026-11-23 — Gestures never leave Fabric out of sync.** Escape during a drag cancels via the public `endCurrentTransform()` and is consumed (so it doesn't clear the selection); a gesture whose history head changed mid-drag (e.g. Ctrl+Z) is discarded as stale; any non-success result (skipped/rejected/failed) re-applies the model to the dragged objects. Locked model objects stay selectable but undraggable.
- **2026-11-24 — Resize and rotate are absolute single-object commands (VC-004c).** `object.resize { objectId, x, y, width, height? }` (final unrotated box) and `object.rotate { objectId, rotation }` (absolute degrees about the center). The adapter converts Fabric's final state with pure functions in `services/canvas/gestures.ts`: `x = center.x − w/2`, `y = center.y − h/2` from `getCenterPoint()` and size (shapes: `width × scaleX`), which is exact for any anchor and rotation. Group resize/rotate stay unsupported (group handles hidden and locked).
- **2026-11-24 — Text resizing is width-only.** Textbox shows only `ml`/`mr` (Fabric `resizing`, width) and rotation; its width handles anchor the opposite top corner. x/y come from Fabric's rendered center and re-wrapped height, so the anchor edge stays fixed on screen (also rotated) now and after the measured height lands via `text.sync_layout`, which amends the resize's history entry (one gesture = one undo step). Minimum width 20 px; below it the box grows back on release.
- **2026-11-24 — No Alt-centered transforms.** Fabric `centeredKey: null`, so rotation always pivots on the center (the model's convention). Alt-centered scaling is unavailable for now.
- **2026-11-24 — No leftover Fabric transforms.** Every model → Fabric write sets `scaleX/scaleY = 1`, `skewX/skewY = 0`, `flipX/flipY = false`; completed, cancelled, rejected, no-op and stale gestures all end in that state. Flips are locked (`lockScalingFlip`), skew permanently locked.
- **2026-11-24 — Resize keeps the grab offset; drag-and-return is a no-op.** Fabric's resize handlers are pointer-absolute: the grabbed handle jumps onto the pointer on the first move (up to half the handle hit area, ±4 screen px with a mouse, ≈ ±9 document px at 45% zoom), so a press off the handle centre resized the object and dragging away and back committed a resize. Each resize control now records at mouse-down where inside the handle the press landed (pointer − exact handle point from `getPositionByOrigin`, in scene px, keyed per gesture by Fabric's Transform in a per-control WeakMap) and feeds Fabric's own handler the pointer minus that offset. Anchors (`wrapWithFixedAnchor`), flip lock, Textbox width/re-wrap and zoom independence are untouched; any 1 screen px move still resizes by 1/zoom. Moves and rotations were already relative.
- **2026-11-24 — Delete is one `object.delete` for any object type (VC-004d).** `object.delete { objectIds }` instead of the registry's shape-only `shape.delete`, so shapes and text share one atomic command (one history entry; undo restores the exact objects, layer positions and selection from the snapshot). A locked target rejects the whole command. Triggered from the UI only: Delete/Backspace (ignored in text fields, with Ctrl/Cmd/Alt and during IME) and a Properties panel button, both via `features/commands/deleteSelection.ts`. Canvas gestures and voice may not delete. Deleting during a drag removes the object and the drag commits nothing.
- **2026-11-24 — Known limitation: stroked shapes.** With `strokeUniform`, Fabric's scale formula divides by the *current* stroked size, so its result depends on the pointer path: away-and-back leaves ≈ strokeWidth/size px per 1 px pointer step (2 px stroke on a 300 px side: ~0.007 px, which may round to a 0.01 px resize entry). Not caused by the grab offset (it happens with the pointer exactly on the handle); fixing it means replacing Fabric's scale math. UI-created shapes have no stroke.
- **2026-11-23 — Vitest** added as the test runner (dev dependency, Vite 8 compatible).
- **2026-11-23 — node-canvas install script not approved.** `canvas` is an optional Fabric dependency only used when running Fabric in Node; the browser editor does not need it.
