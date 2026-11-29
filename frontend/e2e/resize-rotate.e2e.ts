/**
 * Resize and rotate (VC-004c): handles per type, anchors stay fixed (also when
 * rotated), text is width-only with its measured height amended into the same
 * entry, no-op gestures, Escape and Ctrl+Z mid-gesture, undo/redo exactness.
 */
import { test, type Page } from "@playwright/test";
import {
  allIdentity,
  applyView,
  center,
  check,
  checkConsoleClean,
  clickDoc,
  clickEmpty,
  eq,
  f2,
  handleClient,
  mouseDrag,
  near,
  nearPt,
  noEntry,
  oneEntry,
  pixel,
  ptStr,
  RECT_FILL,
  renderedOk,
  rotateBy,
  rotateVec,
  select,
  setupScene,
  sleep,
  snap,
  toClient,
  toDoc,
  trackConsole,
  worldPoint,
  type ClientPoint,
} from "./helpers.ts";

interface ZoomedView {
  zoom: number;
  dx: number;
  dy: number;
}
const ZOOM_C: ZoomedView = { zoom: 1.75, dx: -40.5, dy: 17.25 };

async function suite(page: Page, tag: string, viewport: { width: number; height: number }, view?: ZoomedView) {
  await page.setViewportSize(viewport);
  const { R, C, T, T2 } = await setupScene(page);
  if (view) await applyView(page, view.zoom, view.dx, view.dy);
  let s0 = await snap(page);
  check(`${tag}: zoom`, true, `scale ${s0.scale.toFixed(3)}`);
  const z = s0.scale;
  const tolPx = 1.5 / z; // one rounded screen pixel each way, in document px

  // --- Handles per type
  await select(page, R);
  let s = await snap(page);
  check(
    `${tag}: rectangle shows 8 resize handles + rotation`,
    eq([...s.activeControls].sort(), ["bl", "br", "mb", "ml", "mr", "mt", "mtr", "tl", "tr"]),
    s.activeControls.join(","),
  );
  await select(page, T);
  s = await snap(page);
  check(`${tag}: text shows only ml, mr, rotation`, eq([...s.activeControls].sort(), ["ml", "mr", "mtr"]), s.activeControls.join(","));
  await select(page, R);
  await clickDoc(page, ...center(s.objects[C]), ["Shift"]);
  s = await snap(page);
  check(
    // EX-8a: a multi-selection resizes and rotates as one (multi-transform.e2e.ts covers the gestures).
    `${tag}: multi-selection shows exactly the 8 resize handles + rotation`,
    eq(s.active, [R, C]) && eq([...s.activeControls].sort(), ["bl", "br", "mb", "ml", "mr", "mt", "mtr", "tl", "tr"]),
    `active ${s.active.length}, controls ${s.activeControls.join(",")}`,
  );

  // --- Rectangle: side handle (width only)
  await select(page, R);
  let before = await snap(page);
  let o0 = before.objects[R];
  {
    const from = handleClient(before, R, "mr");
    const to: ClientPoint = [from[0] + 60, from[1]];
    await mouseDrag(page, from, to);
    s = await snap(page);
    const o = s.objects[R];
    const expectedW = toDoc(s, to[0], to[1]).x - o0.x;
    check(
      `${tag}: rect mr drag: width = pointer (Δ/zoom), x/y/height unchanged`,
      near(o.w, expectedW, tolPx) && o.x === o0.x && o.y === o0.y && o.h === o0.h,
      `w ${f2(o0.w)}->${f2(o.w)} (exp ${f2(expectedW)})`,
    );
    oneEntry(`${tag}: rect mr`, before, s, "object.resize");
    check(`${tag}: rect mr: rendered = model, identity transform`, renderedOk(s, R) && allIdentity(s));
    check(`${tag}: rect stays selected after resize`, eq(s.selected, [R]) && eq(s.active, [R]));
  }

  // --- Rectangle: corner (proportional), tl anchored
  before = await snap(page);
  o0 = before.objects[R];
  {
    const from = handleClient(before, R, "br");
    const k = 50;
    const to: ClientPoint = [from[0] + Math.round((k * o0.w) / o0.h), from[1] + k];
    const tl0 = worldPoint(o0, -0.5, -0.5);
    await mouseDrag(page, from, to);
    s = await snap(page);
    const o = s.objects[R];
    const tl = worldPoint(o, -0.5, -0.5);
    check(`${tag}: rect br drag: top-left corner fixed`, nearPt(tl, tl0, 0.05), `${ptStr(tl0)} -> ${ptStr(tl)}`);
    check(
      `${tag}: rect br drag: proportional & grew by ≈ pointer Δ/zoom`,
      near(o.w / o.h, o0.w / o0.h, 0.01) && near(o.w - o0.w, (to[0] - from[0]) / z, 2 * tolPx),
      `${f2(o0.w)}x${f2(o0.h)} -> ${f2(o.w)}x${f2(o.h)}`,
    );
    oneEntry(`${tag}: rect br`, before, s, "object.resize");
    check(`${tag}: rect br: rendered = model, identity transform`, renderedOk(s, R) && allIdentity(s));
  }

  // --- Circle: tl corner, br anchored
  await select(page, C);
  before = await snap(page);
  o0 = before.objects[C];
  {
    const from = handleClient(before, C, "tl");
    const to: ClientPoint = [from[0] - 30, from[1] - 30];
    const br0 = worldPoint(o0, 0.5, 0.5);
    await mouseDrag(page, from, to);
    s = await snap(page);
    const o = s.objects[C];
    check(
      `${tag}: circle tl drag: bottom-right fixed, grew`,
      nearPt(worldPoint(o, 0.5, 0.5), br0, 0.05) && o.w > o0.w && o.h > o0.h,
      `${f2(o0.w)} -> ${f2(o.w)}`,
    );
    oneEntry(`${tag}: circle tl`, before, s, "object.resize");
    check(`${tag}: circle: rendered = model, identity transform`, renderedOk(s, C) && allIdentity(s));
  }

  // --- Rotate rectangle
  await select(page, R);
  before = await snap(page);
  o0 = before.objects[R];
  {
    const expected = await rotateBy(page, R, 35);
    s = await snap(page);
    const o = s.objects[R];
    check(`${tag}: rotate rect: rotation follows pointer`, near(o.r, expected, 0.1), `${f2(o.r)}° vs ${f2(expected)}°`);
    check(
      `${tag}: rotate rect: x/y/w/h unchanged (center pivot, unrotated top-left)`,
      o.x === o0.x && o.y === o0.y && o.w === o0.w && o.h === o0.h,
    );
    oneEntry(`${tag}: rotate rect`, before, s, "object.rotate");
    check(`${tag}: rotate rect: rendered = model, identity transform`, renderedOk(s, R) && allIdentity(s));
    check(`${tag}: rotate rect: center pixel still the rectangle`, eq(await pixel(page, ...center(o)), RECT_FILL));
  }

  // --- Resize the rotated rectangle (br; rotated top-left anchored)
  before = await snap(page);
  o0 = before.objects[R];
  {
    const from = handleClient(before, R, "br");
    const dir = rotateVec(o0.w, o0.h, o0.r); // along the rotated diagonal
    const len = Math.hypot(dir.x, dir.y);
    const to: ClientPoint = [from[0] + Math.round((dir.x / len) * 70), from[1] + Math.round((dir.y / len) * 70)];
    const tl0 = worldPoint(o0, -0.5, -0.5);
    await mouseDrag(page, from, to);
    s = await snap(page);
    const o = s.objects[R];
    check(
      `${tag}: rotated rect br drag: rotated top-left corner fixed on screen`,
      nearPt(worldPoint(o, -0.5, -0.5), tl0, 0.05),
      `${ptStr(tl0)} -> ${ptStr(worldPoint(o, -0.5, -0.5))}`,
    );
    check(
      `${tag}: rotated rect: rotation unchanged, grew`,
      o.r === o0.r && o.w > o0.w && o.h > o0.h,
      `${f2(o0.w)}x${f2(o0.h)} -> ${f2(o.w)}x${f2(o.h)}`,
    );
    oneEntry(`${tag}: rotated rect br`, before, s, "object.resize");
    check(`${tag}: rotated rect: model x/y = rendered center − size/2`, renderedOk(s, R) && allIdentity(s));

    // Undo/redo of the rotated resize
    const after = s.objects[R];
    await clickEmpty(page); // deselect, to prove selection is restored
    await page.keyboard.press("Control+z");
    await sleep(150);
    s = await snap(page);
    check(
      `${tag}: undo restores exact size/position/rotation and selection`,
      eq(s.objects[R], o0) && eq(s.selected, [R]) && eq(s.active, [R]) && s.past === before.past,
    );
    check(`${tag}: after undo: rendered = model`, renderedOk(s, R) && allIdentity(s));
    await page.keyboard.press("Control+Shift+Z");
    await sleep(150);
    s = await snap(page);
    check(`${tag}: redo reapplies exactly, no extra entries`, eq(s.objects[R], after) && s.past === before.past + 1 && s.future === 0);
  }

  // --- Rect side-handle shrink: corner radius clamps
  {
    before = await snap(page);
    o0 = before.objects[R];
    await select(page, R);
    const b2 = await snap(page);
    const from = handleClient(b2, R, "mb");
    const dirUp = rotateVec(0, -1, o0.r);
    const dist = (o0.h - 30) * z;
    const to: ClientPoint = [Math.round(from[0] + dirUp.x * dist), Math.round(from[1] + dirUp.y * dist)];
    await mouseDrag(page, from, to);
    s = await snap(page);
    const o = s.objects[R];
    check(
      `${tag}: corner radius clamped to half the smaller side`,
      o.cr! <= Math.min(o.w, o.h) / 2 + 1e-9 && o.h < o0.h,
      `h ${f2(o0.h)}->${f2(o.h)}, radius ${o0.cr}->${f2(o.cr!)}`,
    );
    check(`${tag}: rect mb: rendered = model, identity transform`, renderedOk(s, R) && allIdentity(s));
  }

  // --- Flip attempt: drag br far past tl
  await select(page, C);
  before = await snap(page);
  {
    const from = handleClient(before, C, "br");
    const o = before.objects[C];
    const to: ClientPoint = [from[0] - Math.round(o.w * z * 1.6), from[1] - Math.round(o.h * z * 1.6)];
    await mouseDrag(page, from, to);
    s = await snap(page);
    const g = s.geometry[C];
    check(
      `${tag}: drag past the opposite corner: no flip, positive size`,
      s.objects[C].w > 0 && s.objects[C].h > 0 && !g.flipX && !g.flipY && renderedOk(s, C) && allIdentity(s),
      `${f2(s.objects[C].w)}x${f2(s.objects[C].h)}`,
    );
  }

  // --- No-op gestures
  await select(page, R);
  before = await snap(page);
  {
    const h = handleClient(before, R, "br");
    await page.mouse.move(h[0], h[1]);
    await page.mouse.down();
    await page.mouse.up();
    await sleep(150);
    s = await snap(page);
    noEntry(`${tag}: click a handle without moving`, before, s);
    // Grab offset preserved: returning to the press pixel is a true no-op.
    await mouseDrag(page, h, h, { path: [[h[0] + 40, h[1] + 30]] });
    s = await snap(page);
    noEntry(`${tag}: resize handle away and back`, before, s);
    check(`${tag}: drag-and-return: rendered = model, identity transform`, renderedOk(s, R) && allIdentity(s));
    const beforeRotate = await snap(page);
    const m = handleClient(beforeRotate, R, "mtr");
    await mouseDrag(page, m, m, { path: [[m[0] + 50, m[1] + 20]] });
    s = await snap(page);
    noEntry(`${tag}: rotate away and back (relative to the press point)`, beforeRotate, s);
  }

  // --- Escape mid-resize and mid-rotate
  before = await snap(page);
  {
    const h = handleClient(before, R, "br");
    await mouseDrag(page, h, [h[0] + 80, h[1] + 60], { path: [[h[0] + 40, h[1] + 30]], midAction: () => page.keyboard.press("Escape") });
    s = await snap(page);
    noEntry(`${tag}: Escape mid-resize`, before, s);
    check(
      `${tag}: Escape mid-resize: selection kept, rendered = model, identity`,
      eq(s.selected, [R]) && eq(s.active, [R]) && renderedOk(s, R) && allIdentity(s),
    );
    await rotateBy(page, R, 40, { midAction: () => page.keyboard.press("Escape") });
    s = await snap(page);
    noEntry(`${tag}: Escape mid-rotate`, before, s);
    check(`${tag}: Escape mid-rotate: selection kept, rendered = model, identity`, eq(s.selected, [R]) && renderedOk(s, R) && allIdentity(s));
  }

  // --- Ctrl+Z mid-resize (stale)
  before = await snap(page);
  {
    const h = handleClient(before, R, "br");
    await mouseDrag(page, h, [h[0] + 70, h[1] + 50], { path: [[h[0] + 35, h[1] + 25]], midAction: () => page.keyboard.press("Control+z") });
    s = await snap(page);
    check(
      `${tag}: Ctrl+Z mid-resize: undo applied, stale resize discarded`,
      s.past === before.past - 1 && s.future === before.future + 1,
      `past ${before.past}->${s.past}`,
    );
    const undone = await page.evaluate(async () => {
      const { useEditorStore } = await import("/src/store/editorStore.ts");
      const { flattenLeaves } = await import("/src/features/document/tree.ts");
      return flattenLeaves(useEditorStore.getState().history.future[0].before).map((o) => [o.id, o.x, o.y, o.width, o.height, o.rotation] as [string, number, number, number, number, number]);
    });
    check(
      `${tag}: Ctrl+Z mid-resize: document equals the undone state`,
      undone.every(([id, x, y, w, h2, r]) => eq([s.objects[id].x, s.objects[id].y, s.objects[id].w, s.objects[id].h, s.objects[id].r], [x, y, w, h2, r])),
    );
    check(`${tag}: after stale resize: all rendered = model, identity`, [R, C, T, T2].every((id) => renderedOk(s, id)) && allIdentity(s));
    await page.keyboard.press("Control+Shift+Z");
    await sleep(150);
  }

  // --- Text: mr narrower (right handle; left edge fixed; height re-measured; one undo step)
  await select(page, T);
  await sleep(300);
  before = await snap(page);
  o0 = before.objects[T];
  {
    const from = handleClient(before, T, "mr");
    const to: ClientPoint = [from[0] - Math.round(330 * z), from[1]];
    await mouseDrag(page, from, to);
    await sleep(900); // measurement settles
    s = await snap(page);
    const o = s.objects[T];
    const expectedW = Math.max(toDoc(s, to[0], to[1]).x - o0.x, 0);
    check(
      `${tag}: text mr: width = pointer (Δ/zoom), x/y unchanged`,
      near(o.w, expectedW, tolPx) && o.x === o0.x && o.y === o0.y,
      `w ${f2(o0.w)}->${f2(o.w)} (exp ${f2(expectedW)})`,
    );
    check(`${tag}: text mr: height re-measured (more lines) and = rendered`, o.h > o0.h && near(s.geometry[T].height, o.h, 0.5), `h ${f2(o0.h)}->${f2(o.h)}`);
    check(
      `${tag}: text resize + height sync = ONE history entry`,
      s.past === before.past + 1 && s.headOp === "object.resize",
      `past ${before.past}->${s.past}, rev ${before.revision}->${s.revision}`,
    );
    check(`${tag}: text: rendered = model, identity`, renderedOk(s, T) && allIdentity(s));
    const after = s.objects[T];
    const rev = s.revision;
    await sleep(600);
    check(`${tag}: text: revision stable after settle`, (await snap(page)).revision === rev);

    await clickEmpty(page);
    await page.keyboard.press("Control+z");
    await sleep(600);
    s = await snap(page);
    check(
      `${tag}: one undo restores text width AND height and selection`,
      eq(s.objects[T], o0) && eq(s.selected, [T]) && s.past === before.past,
      `${f2(s.objects[T].w)}x${f2(s.objects[T].h)}`,
    );
    check(`${tag}: after undo: no new entry or sync`, s.past === before.past && renderedOk(s, T));
    await page.keyboard.press("Control+Shift+Z");
    await sleep(600);
    s = await snap(page);
    check(
      `${tag}: redo restores the measured height; no extra entries`,
      eq(s.objects[T], after) && s.past === before.past + 1 && s.future === 0 && renderedOk(s, T),
    );
  }

  // --- Text: ml (left handle; right edge fixed)
  before = await snap(page);
  o0 = before.objects[T];
  {
    const from = handleClient(before, T, "ml");
    const to: ClientPoint = [from[0] - Math.round(120 * z), from[1]];
    await mouseDrag(page, from, to);
    await sleep(900);
    s = await snap(page);
    const o = s.objects[T];
    check(
      `${tag}: text ml: right edge fixed, y fixed, wider`,
      near(o.x + o.w, o0.x + o0.w, 0.02) && o.y === o0.y && o.w > o0.w,
      `right ${f2(o0.x + o0.w)} -> ${f2(o.x + o.w)}`,
    );
    check(`${tag}: text ml: one entry, rendered = model`, s.past === before.past + 1 && renderedOk(s, T) && allIdentity(s));
  }

  // --- Text squeezed below the minimum
  before = await snap(page);
  o0 = before.objects[T];
  {
    const from = handleClient(before, T, "mr");
    const leftClient = toClient(before, o0.x + 3, 0)[0];
    await mouseDrag(page, from, [leftClient, from[1]]);
    await sleep(900);
    s = await snap(page);
    const o = s.objects[T];
    check(
      `${tag}: text squeezed: width ≥ 20 = rendered (longest word), x fixed`,
      o.w >= 20 && near(s.geometry[T].width, o.w, 0.5) && o.x === o0.x,
      `w ${f2(o.w)}, rendered ${f2(s.geometry[T].width)}`,
    );
    check(`${tag}: text squeezed: one entry (no width-growth sync entry)`, s.past === before.past + 1 && renderedOk(s, T));
    await page.keyboard.press("Control+z");
    await sleep(600);
  }

  // --- Rotated text: rotate, then resize from each side; anchor edge fixed on screen
  await select(page, T2);
  before = await snap(page);
  {
    const expected = await rotateBy(page, T2, 30);
    await sleep(600);
    s = await snap(page);
    check(
      `${tag}: rotate text: rotation follows pointer, box unchanged`,
      near(s.objects[T2].r, expected, 0.1) && s.objects[T2].x === before.objects[T2].x && s.objects[T2].w === before.objects[T2].w,
      `${f2(s.objects[T2].r)}°`,
    );
    oneEntry(`${tag}: rotate text`, before, s, "object.rotate");
  }
  const sides: [string, string, number, number][] = [
    ["right handle", "mr", -0.5, -150],
    ["left handle", "ml", 0.5, 110],
  ];
  for (const [side, key, ux, dist] of sides) {
    before = await snap(page);
    o0 = before.objects[T2];
    const from = handleClient(before, T2, key);
    const dir = rotateVec(1, 0, o0.r); // the box's local x axis on screen
    const to: ClientPoint = [Math.round(from[0] + dir.x * dist * z), Math.round(from[1] + dir.y * dist * z)];
    const top0 = worldPoint(o0, ux, -0.5);
    const bottom0 = worldPoint(o0, ux, 0.5);
    await mouseDrag(page, from, to);
    await sleep(900);
    s = await snap(page);
    const o = s.objects[T2];
    const top = worldPoint(o, ux, -0.5);
    const down = rotateVec(0, o.h, o.r);
    check(`${tag}: rotated text ${side}: anchor edge top fixed on screen (after height sync)`, nearPt(top, top0, 0.05), `${ptStr(top0)} -> ${ptStr(top)}`);
    check(
      `${tag}: rotated text ${side}: anchor edge runs down from the same point`,
      nearPt(worldPoint(o, ux, 0.5), { x: top0.x + down.x, y: top0.y + down.y }, 0.05) &&
        (o.h === o0.h ? nearPt(worldPoint(o, ux, 0.5), bottom0, 0.05) : true),
    );
    check(
      `${tag}: rotated text ${side}: rotation unchanged, width changed, height re-measured`,
      o.r === o0.r && o.w !== o0.w && near(s.geometry[T2].height, o.h, 0.5),
      `w ${f2(o0.w)}->${f2(o.w)}, h ${f2(o0.h)}->${f2(o.h)}`,
    );
    check(
      `${tag}: rotated text ${side}: one entry, rendered = model`,
      s.past === before.past + 1 && s.headOp === "object.resize" && renderedOk(s, T2) && allIdentity(s),
    );
  }
  // Undo the last rotated-text resize: one step restores it
  {
    const b = await snap(page);
    await page.keyboard.press("Control+z");
    await sleep(600);
    s = await snap(page);
    check(`${tag}: undo rotated text resize: one step, rendered = model`, s.past === b.past - 1 && renderedOk(s, T2));
    await page.keyboard.press("Control+Shift+Z");
    await sleep(600);
  }

  // --- VC-004b regression inside this scene: single + group drag after transforms
  await select(page, R);
  before = await snap(page);
  {
    const [ax, ay] = toClient(before, ...center(before.objects[R]));
    await mouseDrag(page, [ax, ay], [ax + 40, ay + 25]);
    s = await snap(page);
    const o = s.objects[R];
    const o1 = before.objects[R];
    check(
      `${tag}: drag rotated/resized rect: moves only, by Δ/zoom`,
      near(o.x - o1.x, 40 / z, 0.02) && near(o.y - o1.y, 25 / z, 0.02) && o.w === o1.w && o.h === o1.h && o.r === o1.r,
    );
    oneEntry(`${tag}: drag after transforms`, before, s, "object.move");
  }
  await select(page, C);
  s0 = await snap(page);
  await clickDoc(page, ...center(s0.objects[T2]), ["Shift"]);
  before = await snap(page);
  {
    const [ax, ay] = toClient(before, ...center(before.objects[C]));
    await mouseDrag(page, [ax, ay], [ax - 30, ay + 20]);
    s = await snap(page);
    const d = (id: string, k: "x" | "y") => s.objects[id][k] - before.objects[id][k];
    check(
      `${tag}: group drag (circle + rotated text): same delta, one entry, still grouped`,
      eq(before.active, [C, T2]) &&
        near(d(C, "x"), d(T2, "x"), 1e-6) &&
        near(d(C, "y"), d(T2, "y"), 1e-6) &&
        near(d(C, "x"), -30 / z, 0.02) &&
        s.past === before.past + 1 &&
        eq(s.active, [C, T2]),
    );
    check(`${tag}: after group drag: rendered = model`, renderedOk(s, C) && renderedOk(s, T2) && allIdentity(s));
  }

  // --- Stability
  const r1 = (await snap(page)).revision;
  await sleep(900);
  check(`${tag}: no sync loop (revision stable)`, (await snap(page)).revision === r1);
}

test("resize and rotate: anchors, text width + measured height, no-ops, Escape, stale undo", async ({ page }) => {
  const log = trackConsole(page);
  await suite(page, "zoom A", { width: 1440, height: 900 });
  await suite(page, "zoom B", { width: 1100, height: 700 });
  // Zoomed in (175%) with a fractional pan: a large window so the whole page stays in view.
  await suite(page, "zoom C (175%, panned)", { width: 2560, height: 2000 }, ZOOM_C);
  checkConsoleClean(log);
});
