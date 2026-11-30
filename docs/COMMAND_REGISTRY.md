# Command Registry (allowlist)

Logical names; payload schemas must stay consistent app-wide. **Not all in Sprint 1.**

| Group | Operations |
|---|---|
| Shape | `shape.create` `shape.update` `shape.delete` `shape.duplicate` (rectangle, circle) |
| Text | `text.create` `text.update` `text.change_font` `text.change_weight` `text.change_spacing` |
| Transform | `object.move` `object.resize` `object.rotate` `object.scale` `object.change_opacity` |
| Style | `object.change_fill` `object.change_stroke` `object.change_stroke_width` `object.change_corner_radius` |
| Selection | `selection.select` `selection.deselect` `selection.select_all` |
| Layout | `layout.align` `layout.center` `layout.distribute` `layout.position` |
| Group | `group.create` `group.ungroup` `group.add_object` `group.remove_object` |
| Layer | `layer.bring_to_front` `layer.send_to_back` `layer.move_forward` `layer.move_backward` |
| Document | `document.set_background` `document.resize` `document.rename` |
| History | `history.undo` `history.redo` |

## Example
```json
{
  "operation": "shape.create",
  "parameters": { "shape": "rectangle", "width": 350, "height": 400, "fill": "#FF0000", "cornerRadius": 16 }
}
```

## Implemented operations (parameters)
| Operation | Parameters | Notes |
|---|---|---|
| `shape.create` | `shape` (rectangle\|circle\|triangle\|polygon\|star\|line\|path). Box shapes: optional `x, y, width, height, rotation, opacity, fill, stroke, strokeWidth, strokeStyle`; rectangle `cornerRadius`; polygon `sides` (3–12, default 6); star `points` (3–12, default 5), `innerRadius` (0.1–0.9 of the outer, default 0.5). Line: `x1, y1, x2, y2` (default: horizontal 300 px, centered), `stroke`, `strokeWidth` (≥ 1, default 4), `strokeStyle`, `opacity`; no box/rotation/fill params. Path (freehand drawing): `vertices` (2–5000 `[x, y]` document px), `stroke`, `strokeWidth` (≥ 1, default 4), `strokeStyle`, `opacity`; no box/rotation/fill params. | Centered when x/y omitted. Triangle/polygon/star outlines fill their box exactly. A line is stored as a box: width = length, height = stroke width, rotation = angle. `strokeStyle` stored only when not solid. A path's points are simplified by the engine (Ramer–Douglas–Peucker, 0.5 px) and stored relative to their bounding box (`vertices` in [0, 1]), so resizing stretches the drawing; a single point becomes a 1×1 dot. Lines and paths have no fill, and their stroke can't be removed. |
| `text.create` | optional `text, x, y, width, rotation, opacity, fill, fontFamily, fontSize, fontWeight, fontStyle, textAlign, lineHeight, letterSpacing, underline, linethrough` | Height is measured by the renderer. `textAlign`: left, center, right, justify. Decorations are stored only when true. |
| `document.set_background` | `color` (#RGB/#RRGGBB) | |
| `document.resize` | `width`, `height` (whole px, 16–10000), optional `scaleContent: boolean` (default false) | Page size (EX-15), one undo step; the same size = no-op. The content stays centered: without `scaleContent` every object keeps its size and moves by half the size change; with it everything is scaled uniformly by min(W'/W, H'/H) (sizes, font sizes and letter spacing, stroke widths, corner radii, line thickness) and centered. Locked and grouped objects follow. Presets (`features/document/pageSizes.ts`) are UI data: the command takes only pixels. UI only for now. |
| `object.move` | `objectIds: string[]`, `dx`, `dy` (document px) | Relative translation; same delta for all targets; atomic; zero delta = no-op. Allowed from UI and canvas gestures (not yet from voice). |
| `object.resize` | `objectId`, `width?`, `height?` (shapes only), `x?`, `y?` (both or neither) | Absolute box: top-left of the UNROTATED box + size, rounded to 0.01 px. Omitted values are computed by the engine (V-5, for voice): without x/y the center stays put (a text keeps its top); without width or height that side keeps its size; at least one size is required. Rotation untouched. Text is width-only (`height` rejected; measured height amends the same history entry); min 1 px (text 20 px), max 10000 px; rectangle corner radius clamped to half the smaller side. Unchanged box = no-op. UI + canvas only. |
| `object.rotate` | `objectId`, `rotation` (degrees) | Absolute clockwise degrees about the center, rounded to 0.01 and normalized to [0, 360). x/y/size untouched. Same angle = no-op. UI + canvas only. |
| `object.delete` | `objectIds: string[]` | Deletes shapes and text in one atomic, undoable step; remaining objects keep IDs and layer order; deleted IDs leave the selection; undo restores IDs, layer positions and selection. Any locked target rejects the whole command. UI (Delete/Backspace, Properties button) and canvas (a text box emptied by on-canvas editing); not voice. Replaces the shape-only `shape.delete` name above for Sprint 1. |
| `object.change_fill` | `objectIds: string[]`, `fill` (#RGB/#RRGGBB) | Sets the same fill on shapes and text in one atomic, undoable step; stored as uppercase #RRGGBB. Hex only (named colors are resolved to hex before reaching the engine). Every target already that color = no-op. Locked objects may be recolored (locking blocks move/resize/rotate/delete, not styling). Fill never affects text layout (no re-measure). Selection unchanged. UI (Properties fill field) and voice (V-4: "make it blue"). |
| `object.change_stroke` | `objectIds: string[]` + at least one of `stroke` (hex, or `null` to remove), `strokeWidth` (0–1000), `strokeStyle` (solid\|dashed\|dotted) | Rectangles and circles (other targets reject the command). Adding a color to a shape without a stroke gives it width 2; width/style alone need an existing stroke. Solid is stored as absence. Allowed on locked shapes. UI only. Replaces `object.change_stroke` + `object.change_stroke_width` above. |
| `object.change_opacity` | `objectIds: string[]`, `opacity` (0–1) | Any objects, one step. Allowed on locked objects. UI only (panel shows 0–100%). |
| `object.change_corner_radius` | `objectIds: string[]`, `cornerRadius` (px ≥ 0) | Rectangles only; each clamped to half its smaller side. Allowed on locked rectangles. UI only. |
| `object.flip` | `objectIds: string[]`, `axis` (horizontal\|vertical) | Toggles `flipX`/`flipY` per object, mirroring it about its own center (position, size, rotation unchanged; flags stored only while set). A geometric change: any locked target rejects the command. UI only. |
| `object.set_locked` | `objectIds: string[]`, `locked` (boolean) | Lock or unlock; always allowed. Locked objects can't be moved, resized, rotated, flipped, reordered, aligned, distributed, deleted or have their text edited; styling stays allowed. UI only. |
| `object.set_visible` | `objectIds: string[]`, `visible` (boolean) | Hide or show; allowed on locked objects. Hidden objects aren't drawn and can't be selected (canvas, marquee or Layers); hiding deselects them. UI only. |
| `layer.bring_to_front` / `layer.send_to_back` | `objectIds: string[]` | Targets to the top / bottom, keeping their relative order. Locked targets reject. UI only. |
| `layer.move_forward` / `layer.move_backward` | `objectIds: string[]` | Each target one step past the next non-target (contiguous targets move together). No-op at the end. Locked targets reject. UI only. |
| `layer.move_to` | `objectId`, `index` (whole number, 0 = bottom) | Final layer position (Layers drag-and-drop). Locked rejects. UI only. |
| `layout.align` | `objectIds: string[]`, `align` (left\|center\|right\|top\|middle\|bottom) | Several objects align to their combined visual (rotated) bounding box; one object aligns to the page. Translation only, rounded to 0.01 px. Locked targets reject. UI only. |
| `layout.distribute` | `objectIds: string[]` (3+), `axis` (horizontal\|vertical) | Equal gaps between visual bounding boxes; the first and last (by leading edge) stay. Translation only. Locked targets reject. UI only. |
| `shape.update` | `objectIds: string[]` + `sides` (polygons) and/or `points`, `innerRadius` (stars) | Polygon sides / star points and depth, one step for several shapes. A field a target doesn't have rejects the command. Styling: allowed on locked shapes. UI only. |
| `line.set_endpoints` | `objectId`, `x1, y1, x2, y2` | A line's ends; the engine derives length, angle and center (thickness = stroke width). Locked rejects; zero length rejected. UI + canvas (end handle drags). |
| `text.change_format` | `objectIds: string[]` + at least one of `fontFamily, fontSize, fontWeight, fontStyle, underline, linethrough, textAlign, lineHeight, letterSpacing` | Whole-object formatting for one or more texts in one atomic, undoable step; only given fields change. Same rules as `text.create` (registered font; weight/style must exist in it). Changing only the family falls back to the nearest available weight (ties heavier) and upright style. Non-text targets reject the command. Locked text may be formatted. Layout fields are re-measured into the same entry. Nothing changes = no-op. UI only (Typography panel, Ctrl/Cmd+B/I/U). Replaces `text.change_font`, `text.change_weight`, `text.change_spacing`. |
| `selection.scale` | `objectIds: string[]`, `sx`, `sy?` (defaults to `sx`), `originX?`, `originY?` (both or neither; default: the center of the targets' combined visual bounds, V-5) | Scales several objects as one about the fixed point (document px); factors 0.001–1000. Positions and sizes scale, rotations are kept; text scales its font size and letter spacing (proportional only; a stretch changes only its width); lines scale by their ends and keep their thickness; stroke widths and corner radii keep their size (radii clamped). A stretch (`sx` ≠ `sy`) is rejected when an object is rotated at an angle (the model has no skew); quarter turns and lines are fine. Every result is checked against the size/position/font limits before anything changes. Locked rejects. UI + canvas (multi-selection handles). |
| `selection.rotate` | `objectIds: string[]`, `angle` (degrees, clockwise), `cx?`, `cy?` | Rotates several objects as one about (cx, cy), by default the center of their combined visual bounds: each center orbits the pivot and each rotation adds `angle` (normalized). Locked rejects. UI + canvas (multi-selection rotation handle). |
| `selection.flip` | `objectIds: string[]`, `axis` (horizontal\|vertical) | Mirrors several objects as one across the middle of their combined visual bounds: each center is reflected, its flip toggled and its rotation negated (the exact mirror image). Locked rejects. UI only (the panel's flip buttons with several objects selected; one object still uses `object.flip`). |
| `group.create` | `objectIds: string[]` (2+) | Groups the objects: they must share one parent (the root or the same group) and none may be locked, itself or through a containing group. The new group takes the layer position of the topmost of them, keeps their relative order, and becomes the selection. Leaves are untouched. "Grouped N objects." UI only. |
| `group.ungroup` | `objectIds: string[]` (groups only) | Each group's children take its place in the same order and become the selection; a hidden group's children stay hidden. A locked group (or one inside a locked group) rejects. Nested targets are allowed. UI only. |
| `document.rename` | `name: string` | The project name, trimmed, 1–100 characters; empty is rejected ("The project name can't be empty."); the same name is a no-op. UI only. |
| `object.rename` | `objectId`, `name: string` | A layer name for any object (groups and nested objects too), trimmed, at most 100 characters. An empty name removes the custom name, so the automatic label (the type, or a text's content) is shown again. Allowed on locked objects (a name isn't geometry). Same name = no-op. UI only. |
| `image.create` | `asset` (a new upload: `name, mime, dataUrl, width, height`) **or** `assetId` (an existing upload); optional `x, y` (top-left) **or** `cx, cy` (center); optional `width` + `height`; `rotation?` | Adds an image object, and with `asset` the upload, in one undoable step (undo removes an upload it added). Asset rules: MIME in PNG/JPEG/WebP/GIF (no SVG), `dataUrl` = `data:<mime>;base64,` + base64 only, at most 14 M characters, natural size 1–4096 px per side, unknown fields rejected. Without a size the image is fitted within 60% of the page with its proportions (never enlarged); without a position it is centered (spatial math in the engine). Named after its file. UI only. |
| `image.crop` | `objectId`, `crop` (`{ x, y, width, height }` in the original image's px, or `null` to reset) | Shows only that part of the image. The engine computes the new box: same scale (box px per source px), and the content both crops share stays exactly in place (rotation and flip included). The crop must lie inside the image and keep at least 1 px each way; a crop covering the whole image is stored as none; unchanged = no-op. Rejected for locked images and non-images. UI and canvas (the on-canvas crop mode sends it when applied). |
| `icon.create` | `icon` (library name), `nodes` (the drawing: SVG elements in the 24-unit grid), optional `x, y` **or** `cx, cy`, `size?`, `color?`, `rotation?` | Adds a library icon. The drawing is validated (only path, circle, rect, line, ellipse, polyline, polygon; numeric attributes in -100..124; path data of path commands and numbers only, at most 4000 characters; 1–60 elements) and stored in the document. Default size: a square of 20% of the page's smaller side, centered (engine placement); color #111111, line weight 2. Named after the icon ("Shopping cart"). UI only. |
| `icon.update` | `objectIds`, `color?`, `lineWeight?` (0.25–6, grid units) | Restyles icons; a group expands to the icons inside it. Styling: allowed on locked icons. Same values = no-op. UI only. |
| `asset.delete` | `assetId` | Removes an upload; rejected while any object uses it ("This image is used in the design."). Deleting an image object keeps its upload. UI only. |
| `text.update` | `objectId`, `text` | Replaces one text object's content (multi-line allowed, whitespace kept). Non-blank, max 5000 characters; an emptied text box is deleted with `object.delete` instead. Locked text is rejected. Formatting, x/y, width and rotation unchanged; the renderer re-measures the height and amends it into the same history entry. Same text = no-op. UI + canvas (one per on-canvas editing session); not voice yet. |

**Voice (V-3 to V-5).** `AI_OPERATION_ALLOWLIST` (`features/commands/permissions.ts`) allows from the voice origin: `shape.create` (box shapes), `text.create`, `document.set_background`, `object.change_fill` (V-4) and, since V-5, `object.change_stroke`, `object.change_opacity`, `object.change_corner_radius`, `shape.update`, `object.move`, `object.rotate`, `selection.rotate`, `object.resize`, `selection.scale`, `object.flip`, `selection.flip`, `text.update`, `text.change_format`, `object.delete`, `object.rename`, the four `layer.*` reorders, `layout.align`, `layout.distribute`, `group.create`, `group.ungroup`, `document.resize` and `document.rename`. Never for voice: `object.set_locked`, `object.set_visible`, `image.*`, `icon.*`, `asset.delete`, `line.set_endpoints`, `layer.move_to`. "Undo" / "redo" by voice are agent intents (`history.undo` / `history.redo`) that the browser maps to its own undo/redo. Everything else is rejected for voice with "That action isn't available from voice commands yet."; the rest of this paragraph still applies: every other operation is rejected for voice with "That action isn't available from voice commands yet." The backend's schemas (`backend/app/agent/schemas.py`) mirror this list and the parameter limits; the browser's validation stays the authority.

**Export is not a command (EX-14).** Exporting PNG/JPG/SVG only reads the document, so it has no registry entry, no undo step and no validation stage; it can be offered to voice later as a read-only action.

**Icons (EX-13).** Icons have no fill or stroke: `object.change_fill` on an icon is rejected ("Icons have no fill; change their color instead."); their look is `color` + `lineWeight` (`icon.update`).

**Images (EX-12a).** Images have no fill and no stroke: `object.change_fill` on an image is rejected ("Images have no fill."), `object.change_stroke` with "Only shapes have a stroke."; a group containing images skips them for styling. Geometry, opacity, flip, lock, visibility, layer order, groups, rename and delete work as for shapes.

**Groups as targets (EX-8b).** Any `objectIds`/`objectId` may name a group anywhere in the tree (or one of its descendants directly).
- *As one object:* `object.move` (every leaf moves by the delta), `layout.align` / `layout.distribute` (the group's visual box, computed from its leaves), `object.delete` (the group and everything in it; a group left empty is removed), `object.set_locked` / `object.set_visible` (the group's own flag), and layer order (`layer.*` move a target among its siblings only; targets in different parents are each reordered in their own list; `layer.move_to`'s index is within the parent's list).
- *Expanded to leaves:* styling (`object.change_fill`, `change_stroke`, `change_opacity`, `change_corner_radius`, `text.change_format`, `shape.update`) applies to the descendants that support it and skips the rest; rejected only when none does. `selection.scale` / `rotate` / `flip` transform the group's leaves (a group has no box of its own).
- *Rejected:* `object.resize`, `object.rotate` and `object.flip` with a group ("A group is resized and rotated as a whole selection...").
- *Locks are inherited:* a geometric edit (move, resize, rotate, flip, line ends, delete, text content, layer order, align, distribute, selection transforms) is rejected when the target is locked, is inside a locked group, or (for a group) contains a locked object. Styling stays allowed, as on locked objects.

Internal (never public / never in the AI allowlist): `text.sync_layout`.

## Validation
Reject: unknown operation, missing params, negative/zero dimensions, out-of-limit sizes, invalid colors, unsupported types, unknown/deleted object IDs, invalid group relationships. Enforce sane canvas/object limits.

## Errors
Human-readable:
- "The rectangle's width must be greater than zero."
- "I couldn't find an object to move. Select an object or tell me which one you mean."
Never expose stack traces/internals.

## Execution result
Should carry: operation ID, target IDs, status, user-facing message.

## Reliability
Avoid duplicate creation on repeated execution; never corrupt document on failure (execute atomically, roll back on error).
