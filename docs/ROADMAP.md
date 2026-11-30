# Roadmap

Plan, not a fixed commitment: reassess estimates as complexity appears. Each milestone is approved separately before it is implemented.

**Direction (2026-11-24): complete the manual design editor first, then build voice and AI on top of it.** Manual and voice editing share one command engine and one document model:

```
Properties / canvas / shortcuts ──┐
                                  ├─► command engine ─► document model ─► Fabric (render only)
Voice agent (later) ──────────────┘
```

| Phase | Focus |
|---|---|
| Sprint 1 — Editor Foundation | Done: setup, editor UI, Fabric integration, rectangle/circle/text, select/move/resize/rotate/delete, fill and background, layers + properties, undo/redo, unit + E2E tests (VC-001…VC-005) |
| **Editor Expansion** | Manual editing capabilities, milestones below |
| Voice Infrastructure | Starts after the Editor Expansion baseline: push-to-talk UI, speech recognition (Web Speech API behind a service interface), transcription, FastAPI comms, cloud LLM, structured command generation, first voice-created rectangle |
| AI Command Engine | The voice allowlist grows gradually from the existing commands; property modification, error handling, execution feedback |
| Spatial Intelligence | Object references, context-aware selection, relative positioning ("make it blue", "move it next to the title") |
| Typography & design AI | Typography and layout recommendations |
| Persistence backend | FastAPI + PostgreSQL + Cloudflare R2 (local save/open comes earlier, in EX-11) |
| Polish | Complex voice instructions, ambiguity handling, error recovery, UI polish, performance, public prototype |

## Editor Expansion milestones
In dependency and priority order. Each ships with unit tests and a Playwright spec, keeps every earlier suite green, and is committed separately.

| # | Milestone | Size |
|---|---|---|
| EX-1 | On-canvas text editing (double-click, cursor, range selection, multi-line): **done** | L |
| EX-2 | Text formatting (font, size, weight, italic, underline, alignment incl. justify, line height, letter spacing, color): **done**, with 8 bundled Google Fonts (Inter, Roboto, Montserrat, Playfair Display, Lora, Oswald, JetBrains Mono, Caveat) | M |
| EX-3 | Appearance and geometry panel (stroke color/width/style, opacity, corner radius, flip, editable X/Y/W/H/rotation, rounded-rectangle preset): **done** | M |
| EX-4 | Canvas navigation (zoom in/out, fit, reset, Ctrl/Cmd+wheel, Space+drag pan): **done** | M |
| EX-5 | Arrangement (layer reordering, lock/visibility UI, align, distribute): **done** | M |
| EX-6 | New shapes (triangle, polygon, star, line): **done** | L |
| EX-7 | Freehand pencil: **done** | M |
| EX-8 | Groups and multi-object resize/rotate (8a multi-object resize/rotate/flip: **done**; 8b groups: **done**) | XL |
| EX-9 | Snapping and alignment guides (page and object edges/centers, guides, toggle, Alt to skip): **done** | M |
| EX-10 | Renaming: project name, object and layer names: **done** | S |
| EX-11 | Save and reopen projects (schema version + migrations, local file + autosave): **done** | M |
| EX-12 | Images from your device: Uploads panel (pick, drag-and-drop, paste) and cropping: **done** (12a + 12b) | L |
| EX-13 | Icon library: Lucide line icons, searchable panel, recolorable vector icons: **done** | M |
| EX-14 | Export PNG/JPG/SVG from the Export panel (PDF needs a dependency): **done** | S–M |
| EX-15 | Page size: presets (social, print at 96 px/in, presentation, ratios), custom size, orientation swap, "Scale content to fit": **done** | M |
| EX-16 | Home dashboard: drafts kept in this browser (thumbnails, open, rename, duplicate, delete), create a design from a size: **done** | M |
| EX-17 | Multiple pages / artboards: **deferred** (the manual editor is complete without it, 2026-11-30) | L |

**Proposed baseline before voice:** EX-1 to EX-13 — all **done** (2026-11-29; still to be confirmed as the baseline; order agreed 2026-11-29: renaming, save/reopen, images, icons). Open decisions are listed with the roadmap proposal: per-object vs per-range text formatting, command granularity, locked-text content editing, deleting emptied text, font set, and the exact baseline.

**Manual editor complete (2026-11-30):** EX-1 to EX-16, merged to `main`. Voice and the backend follow [`VOICE_BACKEND_PLAN.md`](VOICE_BACKEND_PLAN.md) (V-1 to V-8); state at handoff in [`HANDOFF.md`](HANDOFF.md). On `feat/voice-agent`: V-1 to V-7 committed (the voice plan is complete). **Cloud persistence** follows [`PERSISTENCE_PLAN.md`](PERSISTENCE_PLAN.md): P-1 and P-2 (accounts) committed; P-3 (designs API) planned in [`P3_DESIGNS_API_PLAN.md`](P3_DESIGNS_API_PLAN.md), awaiting approval.

## Voice first milestone
Say "Create a red rectangle with width 350 and height 400 pixels" and see it appear. Support only a small command set first.
