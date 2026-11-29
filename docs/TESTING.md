# Testing Strategy

## Unit
Rectangle/circle/text creation, position calculation, color & dimension validation, selection, deletion, grouping, undo/redo.

## Integration
Zustand <-> document model; document model <-> Fabric adapter; command engine <-> document state; voice <-> AI service; AI output <-> command validation.

## E2E
1. Open editor 2. Create rectangle 3. Select 4. Change color 5. Move 6. Resize 7. Undo resize 8. Confirm canvas state.
Future voice E2E: press mic -> speak -> transcription -> structured op -> execute -> verify visual result.

## Edge cases
Empty canvas · no selection · multiple selection · deleted object references · invalid dimensions/colors · unsupported voice instructions · ambiguous references · repeated commands · rapid manual+voice interaction · canvas resizing · grouped object manipulation.

## Running the tests
From `frontend/`:
```bash
npm test            # unit tests (Vitest): command engine, handlers, history, selection, Fabric mapping
npm run test:e2e    # end-to-end browser tests (Playwright), needs Google Chrome installed
npx tsc -b          # type check (app, config and E2E projects)
npm run lint        # oxlint
```
`npm run test:e2e` starts the Vite dev server on port 5179 itself (or reuses one already running there). The tests need the dev build: they read the editor through a read-only debug hook (`window.__voicecanvasDebug__`) that production builds do not include. To use Playwright's bundled Chromium instead of Chrome, install it (`npx playwright install chromium`) and set `PW_CHANNEL=chromium`.

## E2E specs (`frontend/e2e/`)
| Spec | Covers |
|---|---|
| `smoke.e2e.ts` | The E2E flow above, through the real UI only; circles, text, background |
| `selection.e2e.ts` | Click, Shift+click, marquee, Escape, Layers panel; selection never creates history; undo/redo restore selection |
| `move.e2e.ts` | Single and group drags = one exact `object.move`; no-op gestures, Escape and Ctrl+Z mid-drag |
| `resize-rotate.e2e.ts` | Handles per type, fixed anchors (also rotated), text width + measured height in one entry |
| `resize-grab-offset.e2e.ts` | Resizes grabbed off the handle centre follow the pointer exactly |
| `undo-during-gesture.e2e.ts` | Undo/redo pressed mid-gesture: model, selection and history stay consistent |
| `delete.e2e.ts` | Delete/Backspace and the Properties button; text fields; mid-drag; pending text measurement |
| `fill.e2e.ts` | Fill color (hex, picker, multi-selection, Mixed, locked objects); edits stay on the objects selected when typing started; background field |
| `viewport.e2e.ts` | Window resizing re-fits the canvas without touching the document |
| `multi-transform.e2e.ts` | Several objects as one: all handles on a multi-selection; corner scale proportional with the top-left fixed (model, handle, pixels); edge stretch; Escape cancels; rotation about the shared center (same angle for all, distances kept); edge handles hidden and Shift proportional once rotated at an angle; flip mirrors across the combined bounds; a flipped object rotated alone afterwards doesn't jump 180°; selection X/Y/W fields; text font and line thickness in a scaled selection; locked member = no handles; undo/redo — at two zoom levels and 175% panned |
| `groups.e2e.ts` | Groups: Ctrl+G groups (tree, selection, no leaf changed); clicking a child selects the group; one press drags an unselected group, also from the empty space inside its box (every leaf by the same delta, pixels); corner scale, rotation and panel flip of a group (one command each, rendered = model); double-click enters, a click inside selects another child, Escape goes up then clears; Layers tree rows (depth, collapse/expand, child row selects the child); a hidden group isn't drawn or clickable; a locked group has no handles and doesn't move; align a group with an object (shared left edge) and bring a group to front; Ctrl+Shift+G ungroups; undo/redo all the way — at two zoom levels and 175% panned |
| `snapping.e2e.ts` | Snapping: on by default; a drag ending 3 screen px from another object's edge lands exactly on it (one `object.move`), and from the page center too; a guide shows mid-drag and is gone after release; Escape mid-drag commits nothing and clears it; Alt skips snapping; the toolbar toggle turns it off and on; a resize handle snaps its edge (one `object.resize`, the other edge fixed); a group snaps as one box; undo/redo — at two zoom levels and 175% panned |
| `rename.e2e.ts` | Renaming: project name from the header (Enter commits one `document.rename`, Escape cancels, empty refused with a message and the field stays open); layer rename by double-click and group rename by F2 (one `object.rename` each); Layers row and Properties title show the names; the group's collapse button uses its name; an empty layer name restores the automatic label; Delete/Backspace typed in the field delete nothing; names survive ungrouping; undo/redo — at two window sizes |
| `persistence.e2e.ts` | Save and reopen (download / file-input path; the File System Access API is removed by an init script): Ctrl+S downloads `<name>.vcanvas` whose contents parse back to the same document; status Not saved -> Saved -> Unsaved changes (edit) -> Saved (undo); reload restores the autosaved design (model, canvas, header name) with an empty history; New (confirmed) starts empty; Ctrl+O opens the saved file exactly with a fresh history; a broken file shows the object-specific message and changes nothing; message dismissable — at two window sizes |
| `images.e2e.ts` | Images: upload in the Uploads panel (thumbnail, one `image.create`, name/type/natural size kept, centered, pixels drawn); thumbnail click reuses the upload; thumbnail drop and file drop on the canvas place the image at the drop point; paste inserts centered; drag, corner (proportions kept), edge stretch, Original size, rotate, flip: one command each, rendered = model; no Fill/Stroke sections; wrong type and too-large files refused with messages; a used upload can't be removed; a 5000 px image stored at 4096 px; undo/redo all the way; Ctrl+S file holds the uploads; reload (autosave) and Open restore the images with their pixels — at two zoom levels and 175% panned |
| `crop.e2e.ts` | Cropping (half-red / half-blue test image): double-click opens crop mode (session in the debug hook, Done/Cancel shown); dragging the frame's right handle to the middle + Enter = one `image.crop` keeping the left half in place (crop rect, box, pixels: red kept, page white where blue was); dragging inside the frame moves the crop window (Done; pixels follow); Escape cancels (no entry, temporary objects gone); Reset crop restores the whole image around the kept part; a rotated image keeps its content in place; a locked image can't be cropped; a click outside applies; Save -> New -> Open keeps the crop; undo/redo — at two zoom levels and 175% panned |
| `icons.e2e.ts` | Icon library: the Icons tab loads the whole Lucide set (one lazy chunk); 240 shown, Show more adds 240; search "star" ranks Star first; no-results message; clicking Minus adds a 216 px icon centered (line pixel at the center in #111111, white above); Color and Line weight in the Icon section (one `icon.update` each; pixels follow); no Fill/Stroke sections; dropping an icon on the canvas places it at the drop point; corner resize keeps the square, drag and rotate one command each, rendered = model; recoloring a group recolors its icons; Save -> New -> Open keeps icons and pixels; undo/redo — at two zoom levels and 175% panned |
| `pencil.e2e.ts` | Freehand pencil: P/Escape/insert switch tools; pencil settings aren't edits; one `shape.create` per stroke; stored points on the pointer path (within 1 screen px), corner kept; pixels along the smoothed stroke in the pencil color, empty page in the gaps; live preview drawn then cleared; a stroke starting on an object doesn't select or move it; Escape cancels mid-stroke; Space-drag pans; release outside the workspace finishes; click-through in the gaps, the stroke selects; resize/flip/rotate/move rendered = model; undo/redo — at two zoom levels and 175% panned |
| `shapes.e2e.ts` | Triangle, polygon, star, line: toolbar creation; pixels show the outline, not the box; resize/flip/rotate rendered = model; polygon sides and star points/depth; line end handles exactly on the ends (other end fixed, Shift snap, Escape cancels, locked lines don't move); line thickness follows the stroke width; thin-line hit area; align with the new shapes; undo/redo — at two zoom levels and 175% panned |
| `arrange.e2e.ts` | Layer order by buttons, shortcuts, Layers drag-and-drop and Alt+arrows, checked by real pixels at an overlap; hide/show (not drawn, not clickable, not box-selectable, deselected); lock/unlock (no move, reorder or delete; styling allowed); align (incl. a rotated object, and one object to the page) and distribute; undo |
| `navigation.e2e.ts` | Zoom and pan: Ctrl+wheel keeps the document point under the pointer exactly; buttons and shortcuts; wheel/Shift+wheel pan and the page-in-view limit; Space-drag and middle-drag never select/move/resize; pan cancel on blur and on release outside; shortcuts and Space don't interfere with typing; page drawing and clipping (pixels); drag, resize and caret placement at 175% panned; window resize in fit and manual mode; 2× DPI backing store and render time |
| `appearance.e2e.ts` | Geometry fields, opacity, corner radius, stroke (add/remove, color, width, dashed/dotted), flip, Rounded rectangle tool, locking rule; dragging, resizing (opposite corner fixed, off-centre no-op) and rotating flipped objects; flipped text width |
| `fonts.e2e.ts` | Every bundled font: chosen from the panel, its own face loads (no request to Google's font servers), rendered and re-measured; weight/italic fallbacks when switching fonts; the panel offers only what a font has |
| `text-format.e2e.ts` | Every Typography control and Ctrl/Cmd+B/I/U: one entry each, Fabric renders the model's formatting, layout changes re-measured into the same entry; number-field editing; multi-selection, mixed text+shape, locked text; editing then formatting |
| `text-editing.e2e.ts` | On-canvas text editing: double-click/Enter, typing and range replacement, new lines, one entry per session, emptied text deleted, locked/multi-selection, external changes cancel the session |

Each spec runs its scenario at two zoom levels (window sizes) — `resize-rotate`, `resize-grab-offset`, `text-editing`, `shapes`, `pencil`, `multi-transform`, `groups`, `snapping`, `images`, `crop` and `icons` also at 175% with a fractional pan — reports every named check individually (soft assertions) and fails on any console error or warning. `openEditor` always starts from a new empty project (the autosave would otherwise reopen the previous scenario after a reload). Specs other than `snapping` open the editor with snapping off (`openEditor`), since they measure exact pointer deltas. Scenes are set up through the command dispatcher (locking included, via `object.set_locked`); tests only read the store and the debug hook.

## Rule
Never claim code is tested unless tests were actually run.
