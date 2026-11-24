# Sprint 1 — Frontend Foundation (~7 days)

Frontend only. **No AI, speech, backend, or DB.** Don't add AI just to look complete.

## VC-001 Project Initialization (P0)
- `git init`; create Vite React-TS app; install deps; configure Tailwind v4; create folder structure; initial document types; Zustand setup; confirm dev server.

## VC-002 Editor Interface (P0)
- Header, left toolbar, central canvas workspace, right properties panel, layers panel, responsive layout, dark design system.

## VC-003 Canvas Integration (P0)
- Init Fabric.js; 1080x1080 canvas; background; rectangle/circle/text creation; render objects from document state.

## VC-004 Object Manipulation (P0)
- Select, move, resize, rotate, fill color; sync selected IDs with Zustand; sync Fabric transforms to document.

## VC-005 Testing & Cleanup (P1)
- Test shape/text creation, selection changes, move, resize, rotate, color, canvas resize; TypeScript checks; fix warnings; document setup.

## Definition of Done
- App starts without errors; workspace renders; 1080x1080 canvas
- Create rectangles, circles, text
- Select, move, resize, rotate, recolor objects
- Canvas background changeable
- Layers and selection synchronized
- Document state consistent with Fabric
- TypeScript checks pass

## Status (2026-11-24)
| Ticket | Status |
|---|---|
| VC-001 Project initialization | Done |
| VC-002 Editor interface | Done |
| VC-003 Canvas integration | Done |
| VC-004 Object manipulation | Done: select (004a), move (004b), resize + rotate (004c), delete (004d), fill color (004e) |
| VC-005 Testing & cleanup | Done: unit tests (Vitest) + end-to-end browser tests (Playwright) in `frontend/e2e/` |

### Definition of Done: evidence
| Item | Proven by |
|---|---|
| App starts without errors; workspace renders; 1080x1080 canvas | `e2e/smoke.e2e.ts` (and the console checks in every spec) |
| Create rectangles, circles, text | `e2e/smoke.e2e.ts` (toolbar), unit tests `engine.test.ts` |
| Select, move, resize, rotate, recolor | `selection`, `move`, `resize-rotate`, `resize-grab-offset`, `fill` E2E specs; handler unit tests |
| Canvas background changeable | `e2e/smoke.e2e.ts`, `e2e/fill.e2e.ts`, unit tests |
| Layers and selection synchronized | `e2e/selection.e2e.ts`, `e2e/delete.e2e.ts` |
| Document state consistent with Fabric | every E2E spec compares the model with Fabric's rendered geometry, fill and pixels |
| Canvas (viewport) resize | `e2e/viewport.e2e.ts` |
| TypeScript checks pass | `npx tsc -b` (app, config and E2E projects) |

Also beyond the original scope: undo/redo with selection restore, delete. Next: the Editor Expansion phase (see `ROADMAP.md`).

## Recommended order
1. Vite React-TS 2. Tailwind 3. Document types 4. Zustand 5. EditorLayout 6. EditorHeader 7. Left toolbar 8. CanvasStage 9. Fabric 10. Shape creation 11. Text creation 12. Selection/transforms 13. PropertiesPanel 14. LayersPanel 15. Tests + cleanup

## Setup
```bash
mkdir voicecanvas && cd voicecanvas && git init
npm create vite@latest frontend -- --template react-ts
mkdir backend docs
cd frontend && npm install
npm install fabric zustand lucide-react
npm install -D tailwindcss @tailwindcss/vite
```
`vite.config.ts`:
```ts
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
export default defineConfig({ plugins: [react(), tailwindcss()] });
```
`src/index.css`:
```css
@import "tailwindcss";
* { box-sizing: border-box; }
body { margin: 0; font-family: Inter, sans-serif; background: #111111; }
```
Verify package versions/compatibility on install.

## Commit sequence
`chore: initialize VoiceCanvas frontend` -> `feat: build editor workspace` -> `feat: integrate Fabric.js canvas` -> `feat: implement shape creation` -> `feat: implement text objects` -> `feat: add object selection and manipulation` -> `feat: synchronize editor state` -> `test: add canvas interaction tests`
