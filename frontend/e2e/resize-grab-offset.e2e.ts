/**
 * Resize started a few pixels off the handle centre: the pointer offset is
 * preserved, so returning to the press pixel is a true no-op and genuine
 * resizes follow the pointer delta exactly (also for rotated objects and text).
 */
import { test, type Page } from "@playwright/test";
import {
  allIdentity,
  applyView,
  check,
  checkConsoleClean,
  eq,
  f2,
  mouseDrag,
  near,
  nearPt,
  noEntry,
  oneEntry,
  openEditor,
  ptStr,
  renderedOk,
  rotateVec,
  select,
  sleep,
  snap,
  trackConsole,
  worldPoint,
  type ClientPoint,
  type Pt,
  type Snap,
} from "./helpers.ts";

interface ZoomedView {
  zoom: number;
  dx: number;
  dy: number;
}
const ZOOM_C: ZoomedView = { zoom: 1.75, dx: -40.5, dy: 17.25 };

/** Exact (unrounded) client position of a handle. */
const exactHandle = (s: Snap, id: string, key: string): Pt => {
  const p = s.geometry[id].controlPoints[key];
  return { x: s.canvasLeft + p.x, y: s.canvasTop + p.y };
};
/**
 * Press point ~3.5 screen px off the handle centre: (2.5, -2.5) in the OBJECT's frame (the 8 px
 * handle square rotates with the object), then rounded to whole client pixels (|local| <= 3.3 < 4).
 */
const OFF: Pt = { x: 2.5, y: -2.5 };
const pressAt = (s: Snap, id: string, key: string, off = OFF): ClientPoint => {
  const e = exactHandle(s, id, key);
  const v = rotateVec(off.x, off.y, s.objects[id].r);
  return [Math.round(e.x + v.x), Math.round(e.y + v.y)];
};
/** Why renderedOk failed (diagnostics). */
const renderDiag = (s: Snap, id: string) => {
  const o = s.objects[id];
  const g = s.geometry[id];
  return `model c(${f2(o.x + o.w / 2)},${f2(o.y + o.h / 2)}) ${f2(o.w)}x${f2(o.h)} r${o.r} | fabric c(${f2(g.centerX)},${f2(g.centerY)}) ${f2(g.width)}x${f2(g.height)} a${f2(g.angle)} s${g.scaleX},${g.scaleY} | sel ${s.selected.length}`;
};
const plus = (p: ClientPoint, dx: number, dy: number): ClientPoint => [p[0] + dx, p[1] + dy];
const dot = (a: Pt, b: Pt) => a.x * b.x + a.y * b.y;

async function setupGrabScene(page: Page) {
  await openEditor(page);
  const ids = await page.evaluate(async () => {
    const { dispatchCommand } = await import("/src/features/commands/dispatch.ts");
    type Command = Parameters<typeof dispatchCommand>[0]["command"];
    const run = (command: Command) => dispatchCommand({ command, origin: "ui" }).targetIds[0];
    const R = run({ operation: "shape.create", parameters: { shape: "rectangle", x: 120, y: 120, width: 300, height: 200, cornerRadius: 24 } });
    const C = run({ operation: "shape.create", parameters: { shape: "circle", x: 700, y: 120, width: 200, height: 200 } });
    const RR = run({ operation: "shape.create", parameters: { shape: "rectangle", x: 160, y: 470, width: 260, height: 160 } });
    run({ operation: "object.rotate", parameters: { objectId: RR, rotation: 30 } });
    const T = run({ operation: "text.create", parameters: { text: "Hello world from the canvas", x: 560, y: 420, width: 420, fontSize: 40 } });
    const TR = run({ operation: "text.create", parameters: { text: "Rotated text box sample", x: 520, y: 760, width: 420, fontSize: 40 } });
    run({ operation: "object.rotate", parameters: { objectId: TR, rotation: 25 } });
    return { R, C, RR, T, TR };
  });
  await sleep(900);
  return ids;
}

async function grabSuite(page: Page, tag: string, viewport: { width: number; height: number }, view?: ZoomedView) {
  await page.setViewportSize(viewport);
  const { R, C, RR, T, TR } = await setupGrabScene(page);
  if (view) await applyView(page, view.zoom, view.dx, view.dy);
  const s0 = await snap(page);
  const z = s0.scale;
  check(`${tag}: zoom`, true, `scale ${z.toFixed(3)}`);
  const tol = 0.02; // document px; rounding is 0.01

  /** Away (two waypoints) and back to the exact press pixel: must be a true no-op. */
  async function awayAndBack(id: string, key: string, label: string) {
    await select(page, id);
    const before = await snap(page);
    const p = pressAt(before, id, key);
    await mouseDrag(page, p, p, { path: [plus(p, 45, 30), plus(p, -20, 50)] });
    const s = await snap(page);
    noEntry(`${tag}: ${label} ${key} off-centre away and back`, before, s);
    check(`${tag}: ${label} ${key}: rendered = model, identity`, renderedOk(s, id) && allIdentity(s) && eq(s.selected, [id]), renderDiag(s, id));
  }

  // --- 1. No-op: every shape handle family, circle, rotated shape, text, rotated text
  for (const key of ["br", "tl", "mr", "mb"]) await awayAndBack(R, key, "rect");
  for (const key of ["tr", "ml"]) await awayAndBack(C, key, "circle");
  for (const key of ["br", "mr", "mt"]) await awayAndBack(RR, key, "rotated rect");
  for (const key of ["mr", "ml"]) await awayAndBack(T, key, "text");
  for (const key of ["mr", "ml"]) await awayAndBack(TR, key, "rotated text");

  // --- 2. No jump on the first 1 px move (live Fabric state mid-gesture), then Escape cancels
  {
    await select(page, R);
    const before = await snap(page);
    const p = pressAt(before, R, "mr");
    await page.mouse.move(...p);
    await page.mouse.down();
    await page.mouse.move(p[0] + 1, p[1]);
    await sleep(50);
    const mid = await snap(page);
    const g = mid.geometry[R];
    const dw = g.width * g.scaleX - before.objects[R].w;
    check(`${tag}: rect mr first 1 px move: +1 screen px (no jump by the 3 px grab offset)`, near(dw, 1 / z, 0.01), `Δw ${f2(dw * z)} screen px`);
    await page.keyboard.press("Escape");
    await page.mouse.up();
    await sleep(150);
    const s = await snap(page);
    noEntry(`${tag}: Escape after off-centre grab`, before, s);
    check(`${tag}: Escape: rendered = model, identity, selection kept`, renderedOk(s, R) && allIdentity(s) && eq(s.selected, [R]));
  }

  // --- 3. Genuine resizes started off-centre
  {
    // Rect side: width grows by exactly the pointer delta / zoom; left edge fixed.
    const before = await snap(page);
    const o0 = before.objects[R];
    const p = pressAt(before, R, "mr");
    await mouseDrag(page, p, plus(p, 60, 0));
    const s = await snap(page);
    const o = s.objects[R];
    check(
      `${tag}: rect mr genuine off-centre: Δw = 60/zoom, x/y/h fixed`,
      near(o.w - o0.w, 60 / z, tol) && o.x === o0.x && o.y === o0.y && o.h === o0.h,
      `Δw ${f2(o.w - o0.w)} (exp ${f2(60 / z)})`,
    );
    oneEntry(`${tag}: rect mr genuine`, before, s, "object.resize");
    check(`${tag}: rect mr genuine: rendered = model, identity`, renderedOk(s, R) && allIdentity(s));

    // Undo/redo restore exactly
    await page.keyboard.press("Control+z");
    await sleep(150);
    let u = await snap(page);
    check(`${tag}: undo restores the exact box`, eq(u.objects[R], o0) && u.past === before.past && renderedOk(u, R));
    await page.keyboard.press("Control+Shift+z");
    await sleep(150);
    u = await snap(page);
    check(`${tag}: redo reapplies exactly, no extra entries`, eq(u.objects[R], o) && u.past === before.past + 1 && renderedOk(u, R));
  }
  {
    // Rect corner (proportional): scale = (|x|+|y| distance) ratio; top-left fixed.
    const before = await snap(page);
    const o0 = before.objects[R];
    const p = pressAt(before, R, "br");
    await mouseDrag(page, p, plus(p, 50, 30));
    const s = await snap(page);
    const o = s.objects[R];
    const k = (o0.w + o0.h + 80 / z) / (o0.w + o0.h);
    check(
      `${tag}: rect br genuine off-centre: proportional by pointer delta, top-left fixed`,
      near(o.w, o0.w * k, tol) && near(o.h, o0.h * k, tol) && o.x === o0.x && o.y === o0.y,
      `${f2(o0.w)}x${f2(o0.h)} -> ${f2(o.w)}x${f2(o.h)} (exp ${f2(o0.w * k)}x${f2(o0.h * k)})`,
    );
    oneEntry(`${tag}: rect br genuine`, before, s, "object.resize");
  }
  {
    // Circle bottom side -> ellipse; top edge fixed.
    await select(page, C);
    const before = await snap(page);
    const o0 = before.objects[C];
    const p = pressAt(before, C, "mb");
    await mouseDrag(page, p, plus(p, 0, 40));
    const s = await snap(page);
    const o = s.objects[C];
    check(
      `${tag}: circle mb genuine off-centre: ellipse, Δh = 40/zoom, top fixed`,
      near(o.h - o0.h, 40 / z, tol) && o.w === o0.w && o.y === o0.y,
      `h ${f2(o0.h)} -> ${f2(o.h)}`,
    );
    oneEntry(`${tag}: circle mb genuine`, before, s, "object.resize");
    check(`${tag}: circle: rendered = model, identity`, renderedOk(s, C) && allIdentity(s));
  }
  {
    // Rotated rect side: width grows by the pointer delta projected on its local x axis; left-mid point fixed.
    await select(page, RR);
    const before = await snap(page);
    const o0 = before.objects[RR];
    const axis = { x: Math.cos((o0.r * Math.PI) / 180), y: Math.sin((o0.r * Math.PI) / 180) };
    const p = pressAt(before, RR, "mr");
    const d: ClientPoint = [Math.round(axis.x * 70), Math.round(axis.y * 70) + 6]; // slightly off-axis too
    await mouseDrag(page, p, plus(p, ...d));
    const s = await snap(page);
    const o = s.objects[RR];
    const expected = dot({ x: d[0], y: d[1] }, axis) / z;
    check(
      `${tag}: rotated rect mr genuine off-centre: Δw = projected delta`,
      near(o.w - o0.w, expected, tol) && o.h === o0.h && o.r === o0.r,
      `Δw ${f2(o.w - o0.w)} (exp ${f2(expected)})`,
    );
    check(
      `${tag}: rotated rect mr: left-mid anchor fixed on screen`,
      nearPt(worldPoint(o, -0.5, 0), worldPoint(o0, -0.5, 0), tol),
      `${ptStr(worldPoint(o0, -0.5, 0))} -> ${ptStr(worldPoint(o, -0.5, 0))}`,
    );
    oneEntry(`${tag}: rotated rect mr genuine`, before, s, "object.resize");
    check(`${tag}: rotated rect: rendered = model, identity`, renderedOk(s, RR) && allIdentity(s));
  }
  {
    // Text ml: width-only; right edge and top fixed; height re-measured; one entry (sync amended).
    await select(page, T);
    const before = await snap(page);
    const o0 = before.objects[T];
    const p = pressAt(before, T, "ml");
    await mouseDrag(page, p, plus(p, 80, 0));
    await sleep(300);
    const s = await snap(page);
    const o = s.objects[T];
    check(
      `${tag}: text ml genuine off-centre: Δw = -80/zoom, right edge & top fixed`,
      near(o.w - o0.w, -80 / z, tol) && near(o.x + o.w, o0.x + o0.w, tol) && o.y === o0.y,
      `w ${f2(o0.w)} -> ${f2(o.w)}`,
    );
    check(`${tag}: text ml: height re-measured = rendered`, near(s.geometry[T].height, o.h, 0.5), `h ${f2(o0.h)} -> ${f2(o.h)}`);
    oneEntry(`${tag}: text ml genuine (resize + sync)`, before, s, "object.resize");
    await page.keyboard.press("Control+z");
    await sleep(200);
    const u = await snap(page);
    check(`${tag}: text: one undo restores width and height`, eq(u.objects[T], o0) && u.past === before.past && renderedOk(u, T));
  }
  {
    // Rotated text ml: right-top corner fixed on screen after the height sync.
    await select(page, TR);
    const before = await snap(page);
    const o0 = before.objects[TR];
    const axis = { x: Math.cos((o0.r * Math.PI) / 180), y: Math.sin((o0.r * Math.PI) / 180) };
    const p = pressAt(before, TR, "ml");
    const d: ClientPoint = [Math.round(axis.x * 90), Math.round(axis.y * 90)]; // inward
    await mouseDrag(page, p, plus(p, ...d));
    await sleep(300);
    const s = await snap(page);
    const o = s.objects[TR];
    const expected = -dot({ x: d[0], y: d[1] }, axis) / z;
    check(
      `${tag}: rotated text ml genuine off-centre: Δw = projected delta`,
      near(o.w - o0.w, expected, tol) && o.r === o0.r,
      `Δw ${f2(o.w - o0.w)} (exp ${f2(expected)}), h ${f2(o0.h)} -> ${f2(o.h)}`,
    );
    check(
      `${tag}: rotated text ml: top-right anchor fixed on screen (after height sync)`,
      nearPt(worldPoint(o, 0.5, -0.5), worldPoint(o0, 0.5, -0.5), tol),
      `${ptStr(worldPoint(o0, 0.5, -0.5))} -> ${ptStr(worldPoint(o, 0.5, -0.5))}`,
    );
    oneEntry(`${tag}: rotated text ml genuine`, before, s, "object.resize");
    check(`${tag}: rotated text: rendered = model, identity`, renderedOk(s, TR) && allIdentity(s));
  }
  const r1 = (await snap(page)).revision;
  await sleep(400);
  check(`${tag}: no sync loop (revision stable)`, (await snap(page)).revision === r1);
}

test("resize grabbed off the handle centre keeps the pointer offset", async ({ page }) => {
  const log = trackConsole(page);
  await grabSuite(page, "zoom A", { width: 1440, height: 900 });
  await grabSuite(page, "zoom B", { width: 1100, height: 700 });
  // Zoomed in (175%) with a fractional pan: a large window so the whole page stays in view.
  await grabSuite(page, "zoom C (175%, panned)", { width: 2560, height: 2000 }, ZOOM_C);
  checkConsoleClean(log);
});
