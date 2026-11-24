# EX-8b plan: groups (handoff)

Written 2026-11-25 at the end of a session, so work can resume in a new one.

## Where things stand

- Branch `feat/sprint-1-editor`. Last commit: `6799ac1 feat: freehand pencil` (EX-7).
- **EX-8a is built and verified but NOT committed. It is waiting for the user's review.**
  - What 8a does: resizing, rotating and flipping several objects as one.
  - Commands: `selection.scale`, `selection.rotate` and `selection.flip`.
  - Code: `features/document/multiTransform.ts` and `features/commands/handlers/selectionTransform.ts`.
  - Selection fields in the panel, and the adapter's `restoreModelPoses` fix.
  - When approved, commit it as `feat: resize, rotate and flip several objects`. Never push or merge.
  - Verified: tsc, lint and build clean; 686/686 unit tests.
  - Browser tests: all 19 specs pass. The last full run had 18 passing; the 19th was `resize-rotate`, whose outdated "multi-selection has no handles" check was updated to the new behaviour, and that spec then passed when re-run on its own.
- **Approved decisions for EX-8** (user said "yes" to all four):
  1. Two commits: 8a, then 8b.
  2. Groups are a **tree**, with bounds computed from the children (not stored).
  3. Scaling rule:
     - corners scale proportionally;
     - edge handles appear only when every rotation is a multiple of 90° (lines are always allowed);
     - strokes, line thickness and corner radius keep their size.
  4. **Deferred to later:**
     - group opacity;
     - dragging objects into or out of groups in Layers, along with `group.add_object` and `group.remove_object`.
- **Workflow rules:**
  - The user approves each plan.
  - After implementing, run the full regression and report changed files, results and git status.
  - **Commit only after the user approves.** Never push or merge.
  - End commit messages with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
  - Don't weaken existing assertions. Only update an assertion when the behaviour change is intended, and say so.

## 8b scope

### Model (`types/document.ts`)
- New `GroupObject`:
  - fields: `{ id, type: "group", name?, visible, locked, children: CanvasObject[] }`;
  - `children` are ordered bottom to top;
  - **no stored x/y/width/height/rotation**, and no opacity in 8b.
- `CanvasObject` becomes the leaf union plus `GroupObject`. Add a `LeafObject` type for code that needs a box. The compiler will flag every place that assumes all objects have a box; fix each one.
- Nested groups are allowed.
- New pure tree helpers (`features/document/tree.ts`, Fabric-free, unit-tested):
  - `findObject(doc, id)`, `parentOf(doc, id)` and `siblingsOf`;
  - `walkObjects` and `flattenLeaves(object | doc)`, the leaves in render order;
  - `replaceObject(doc, id, next)` and `mapLeaves`;
  - `groupBounds(group)`, the union of the descendants' `visualBounds`;
  - `effectiveLocked(id)` and `effectiveVisible(id)`, which take ancestors into account.
- About 40 places in the source use `document.objects.find/filter/map/...` directly (count found with grep). Move them onto the helpers. Root-level layer order stays `document.objects`.

### Commands
- `group.create { objectIds }`:
  - at least 2 objects, all with the same parent, none locked;
  - the new group takes the position of the topmost of them, and their relative order is kept;
  - the new group is selected; message "Grouped N objects.".
- `group.ungroup { objectIds }` (groups only):
  - the children take the group's place in the same order;
  - the selection becomes those children;
  - locked groups are rejected.
- Commands that already exist, applied to a group:
  - **move, align, distribute, layer order, delete, lock, set visibility:** act on the group as one unit. Layer commands work within the group's parent.
  - **resize, rotate, flip:** resolve to the group's leaves and use the 8a math:
    - the panel and canvas send `selection.*` with the leaf IDs;
    - `object.resize`/`object.rotate` with a group ID are rejected with a clear message.
  - **styling** (fill, stroke, opacity, corner radius, text format, shape update): expand to the descendants that support it. The panel shows "Mixed" where values differ.
- Target resolution (`features/commands/targets.ts`):
  - a target inside a locked group counts as locked;
  - a target inside a hidden group can't be selected.
- Selection normalization (`features/selection/selection.ts`):
  - never keep both a group and one of its descendants;
  - drop hidden objects, including those in hidden groups.
- Registry, `types.ts` union, and permissions (UI only: the canvas never creates groups; voice still none).
- `parseCommand.test.ts` operation lists.

### Canvas (adapter)
- **No Fabric `Group`s.** Leaves stay flat Fabric objects keyed by ID, in render order (`flattenLeaves`), so reconcile, text editing and hit-testing keep working.
- Clicking a leaf selects its **outermost** group, unless that group has been "entered":
  - `selectFromCanvas` in `canvasStoreBridge.ts` maps Fabric targets to the selection level;
  - a group selection shows as an `ActiveSelection` around its leaves, and 8a handles its scale and rotate.
- Double-clicking inside a selected group enters it one level and selects the child under the pointer. Escape goes back up to the parent group.
- The "entered group" context is UI state: put it in the selection store, not the document.
- Gestures on a selected group: a move becomes `object.move` with the group ID; scale and rotate become `selection.scale`/`selection.rotate` with the leaf IDs.

### Layers panel
- Tree rows with expand/collapse chevrons, indented by depth.
- Eye and lock icons on group rows.
- Clicking a child row selects that child (entering the group).
- Drag and Alt+↑/↓ reorder **within the same parent only**.

### Shortcuts (`hooks/editorShortcuts.ts`)
- Ctrl/Cmd+G groups and Ctrl/Cmd+Shift+G ungroups. The browser default is prevented only when something happens.
- Ignored while typing or editing text.

### Docs
- `COMMAND_REGISTRY.md`: `group.create` and `group.ungroup`, and how group targets behave.
- `DECISIONS.md`: an EX-8b entry.
- `TESTING.md`: the `groups.e2e.ts` row and the list of specs also run at 175%.
- `ROADMAP.md`: mark EX-8 done.
- `ARCHITECTURE.md`: the data model is now a tree.

## Tests
- **Unit:**
  - the tree helpers;
  - `group.create`/`group.ungroup`: order, nesting, a shared parent required, locked rejections, selection afterwards;
  - group targets for move, align, distribute and layer order;
  - styling expanding to descendants;
  - inherited locked and hidden state;
  - selection normalization;
  - undo/redo restoring the tree exactly;
  - Ctrl+G and Ctrl+Shift+G mapping, including being ignored while typing.
- **Browser (`e2e/groups.e2e.ts`, two zoom levels plus 175% panned, like the other gesture specs):**
  - Ctrl+G, then clicking a child selects the group;
  - a group moves, resizes, rotates and flips as one, with rendered matching the model for every leaf, plus pixel checks;
  - double-click enters a group and Escape leaves it;
  - Layers tree rows, expanding and collapsing, eye and lock icons on groups;
  - a hidden group is not drawn and can't be clicked;
  - a locked group shows no handles;
  - align and layer order with groups;
  - ungroup;
  - undo all the way back and redo all the way forward;
  - the console stays clean.
- **Full regression:** `npx tsc -b`, `npm run lint`, `npm test`, `npm run build`, and `npx playwright test`. The browser suite takes about 9 minutes, so run it in the background.

## Risks
- **The tree refactor touches many files.** Do it first, with no behaviour change, and run the full suite before adding group features.
- **Mapping clicks to the right selection level** (outermost or entered group) must not break marquee and Shift-click multi-select.
- **Text inside a scaled group:** its font scales (8a rule), and the measured height amends the history entry as before.

## First steps when resuming
1. Ask the user for their review of 8a, and commit it once approved.
2. Implement 8b in the order above: tree helpers and refactor → commands → canvas → Layers → shortcuts → tests → docs → full regression.
3. Report changed files, results and git status, then wait for review before committing.
