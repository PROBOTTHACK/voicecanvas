/**
 * Resizing, rotating and flipping several objects as one (EX-8a). Each gesture
 * on a multi-selection is exactly one command (`selection.scale` /
 * `selection.rotate`); the engine recomputes every object and the canvas
 * matches the model. Corners scale proportionally with the opposite corner
 * fixed; edge handles stretch one way and are hidden once an object is rotated
 * at an angle (then Shift can't break proportions either). Text scales its
 * font; lines keep their thickness. Flip mirrors the objects as one. Selection
 * X/Y/W/H fields. Locked members: no handles. Escape cancels. Undo/redo.
 */
import { test, type Page } from "@playwright/test";
import {
  activeHandleClient,
  applyView,
  center,
  check,
  checkConsoleClean,
  clickDoc,
  clickEmpty,
  eq,
  f2,
  mouseDrag,
  near,
  noEntry,
  oneEntry,
  openEditor,
  pixel,
  RECT_FILL,
  renderedOk,
  rotateBy,
  setLocked,
  sleep,
  snap,
  trackConsole,
  type ClientPoint,
  type Snap,
} from "./helpers.ts";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const fontSize = (page: Page, id: string) =>
  page.evaluate(async (id) => {
    const o = (await import("/src/store/editorStore.ts")).useEditorStore.getState().document.objects.find((x) => x.id === id)!;
    return o.type === "text" ? o.fontSize : 0;
  }, id);

async function setField(page: Page, id: string, value: string) {
  const input = page.locator(`#${id}`);
  await input.click();
  await input.fill(value);
  await input.press("Enter");
  await sleep(200);
}

/** Center of the active selection's box, client px (midpoint of its tl and br handles). */
async function selectionCenter(page: Page): Promise<ClientPoint> {
  const tl = await activeHandleClient(page, "tl");
  const br = await activeHandleClient(page, "br");
  return [(tl[0] + br[0]) / 2, (tl[1] + br[1]) / 2];
}

const dist = (s: Snap, a: string, b: string) => {
  const [ax, ay] = center(s.objects[a]);
  const [bx, by] = center(s.objects[b]);
  return Math.hypot(ax - bx, ay - by);
};

async function scene(page: Page) {
  await openEditor(page);
  const ids = await page.evaluate(async () => {
    const { dispatchCommand } = await import("/src/features/commands/dispatch.ts");
    type Command = Parameters<typeof dispatchCommand>[0]["command"];
    const run = (command: Command) => dispatchCommand({ command, origin: "ui" }).targetIds[0];
    return {
      A: run({ operation: "shape.create", parameters: { shape: "rectangle", x: 100, y: 100, width: 200, height: 100 } }),
      B: run({ operation: "shape.create", parameters: { shape: "circle", x: 400, y: 300, width: 100, height: 100 } }),
      T: run({ operation: "text.create", parameters: { text: "Scale me", x: 150, y: 600, fontSize: 40 } }),
      L: run({ operation: "shape.create", parameters: { shape: "line", x1: 600, y1: 150, x2: 800, y2: 250 } }),
    };
  });
  await sleep(300);
  return ids;
}

async function multiSuite(page: Page, tag: string, viewport: { width: number; height: number }, view?: { zoom: number; dx: number; dy: number }) {
  await page.setViewportSize(viewport);
  const { A, B, T, L } = await scene(page);
  if (view) await applyView(page, view.zoom, view.dx, view.dy);
  const initial = (await snap(page)).objects;
  let before: Snap;
  let s: Snap;

  /** Selects A and B by clicking their current centers. */
  const selectAB = async () => {
    const now = await snap(page);
    await clickEmpty(page);
    await clickDoc(page, ...center(now.objects[A]));
    await clickDoc(page, ...center(now.objects[B]), ["Shift"]);
  };

  // --- Handles on a multi-selection
  await selectAB();
  before = await snap(page);
  check(`${tag}: A+B selected with all 8 handles + rotation`, eq(before.selected, [A, B]) && before.activeControls.length === 9, before.activeControls.join(","));

  // --- Corner: proportional, opposite corner fixed
  {
    const tl0 = await activeHandleClient(page, "tl");
    const from = await activeHandleClient(page, "br");
    await mouseDrag(page, from, [from[0] + 60, from[1] + 30]);
    s = await snap(page);
    oneEntry(`${tag}: corner scale`, before, s, "selection.scale");
    const k = s.objects[A].w / 200;
    check(
      `${tag}: corner: both objects scaled by the same factor, proportionally`,
      k > 1 && near(s.objects[A].h, 100 * k, 0.02) && near(s.objects[B].w, 100 * k, 0.02) && near(s.objects[B].h, 100 * k, 0.02),
      `k ${f2(k)}, A ${f2(s.objects[A].w)}x${f2(s.objects[A].h)}, B ${f2(s.objects[B].w)}x${f2(s.objects[B].h)}`,
    );
    check(`${tag}: corner: the top-left stayed fixed (model and handle)`, near(s.objects[A].x, 100, 0.05) && near(s.objects[A].y, 100, 0.05) && near(s.objects[B].x, 100 + 300 * k, 0.05), `${f2(s.objects[A].x)},${f2(s.objects[A].y)} B.x ${f2(s.objects[B].x)}`);
    const tl1 = await activeHandleClient(page, "tl");
    check(`${tag}: corner: selection reformed with its top-left handle in place`, Math.abs(tl1[0] - tl0[0]) <= 1 && Math.abs(tl1[1] - tl0[1]) <= 1, `${tl0} -> ${tl1}`);
    check(`${tag}: corner: rendered = model, members still selected`, renderedOk(s, A) && renderedOk(s, B) && eq(s.selected, [A, B]));
    check(`${tag}: corner: rectangle pixels at its new center`, eq(await pixel(page, ...center(s.objects[A])), RECT_FILL));
  }

  // --- Edge: stretch one way
  before = await snap(page);
  {
    const from = await activeHandleClient(page, "mr");
    await mouseDrag(page, from, [from[0] + 50, from[1]]);
    s = await snap(page);
    oneEntry(`${tag}: edge stretch`, before, s, "selection.scale");
    const kA = s.objects[A].w / before.objects[A].w;
    const kB = s.objects[B].w / before.objects[B].w;
    check(`${tag}: edge: widths grow by the same factor, heights unchanged`, kA > 1 && near(kA, kB, 1e-3) && s.objects[A].h === before.objects[A].h && s.objects[B].h === before.objects[B].h, `${f2(kA)} / ${f2(kB)}`);
    check(`${tag}: edge: rendered = model`, renderedOk(s, A) && renderedOk(s, B));
  }

  // --- Escape cancels a multi-selection scale
  before = await snap(page);
  {
    const from = await activeHandleClient(page, "br");
    await mouseDrag(page, from, [from[0] + 40, from[1] + 40], { path: [[from[0] + 20, from[1] + 20]], midAction: () => page.keyboard.press("Escape") });
    s = await snap(page);
    noEntry(`${tag}: Escape mid multi-scale`, before, s);
    check(`${tag}: after Escape: rendered = model, still selected`, renderedOk(s, A) && renderedOk(s, B) && eq(s.selected, [A, B]));
  }

  // --- Rotate as one about the selection's center
  before = await snap(page);
  {
    const c = await selectionCenter(page);
    const from = await activeHandleClient(page, "mtr");
    const turn = (deg: number): ClientPoint => {
      const r = (deg * Math.PI) / 180;
      const vx = from[0] - c[0];
      const vy = from[1] - c[1];
      return [Math.round(c[0] + vx * Math.cos(r) - vy * Math.sin(r)), Math.round(c[1] + vx * Math.sin(r) + vy * Math.cos(r))];
    };
    await mouseDrag(page, from, turn(60), { path: [turn(30)] });
    s = await snap(page);
    oneEntry(`${tag}: rotate multi-selection`, before, s, "selection.rotate");
    check(`${tag}: rotate: both rotated by the same angle (~60°)`, near(s.objects[A].r, s.objects[B].r, 0.02) && near(s.objects[A].r, 60, 3), `${f2(s.objects[A].r)} / ${f2(s.objects[B].r)}`);
    check(`${tag}: rotate: their distance is kept (rigid)`, near(dist(s, A, B), dist(before, A, B), 0.05), `${f2(dist(before, A, B))} -> ${f2(dist(s, A, B))}`);
    check(`${tag}: rotate: rendered = model, still selected`, renderedOk(s, A) && renderedOk(s, B) && eq(s.selected, [A, B]));
  }
  check(`${tag}: rotated at an angle: no edge handles`, ["tl", "tr", "bl", "br", "mtr"].every((k) => s.activeControls.includes(k)) && !s.activeControls.some((k) => ["ml", "mr", "mt", "mb"].includes(k)), s.activeControls.join(","));
  before = await snap(page);
  {
    const from = await activeHandleClient(page, "br");
    await page.keyboard.down("Shift");
    await mouseDrag(page, from, [from[0] + 60, from[1] + 10]);
    await page.keyboard.up("Shift");
    s = await snap(page);
    oneEntry(`${tag}: Shift-corner on rotated objects`, before, s, "selection.scale");
    check(`${tag}: Shift can't stretch rotated objects: still proportional`, near(s.objects[A].w / s.objects[A].h, before.objects[A].w / before.objects[A].h, 1e-3) && renderedOk(s, A) && renderedOk(s, B));
  }

  // --- Flip as one
  before = await snap(page);
  await button(page, "Flip horizontal").click();
  await sleep(150);
  s = await snap(page);
  oneEntry(`${tag}: flip multi-selection`, before, s, "selection.flip");
  {
    // The mirror line runs through the middle of the combined visual (rotated) bounds.
    const bounds = [A, B].map((id) => {
      const o = before.objects[id];
      const r = (o.r * Math.PI) / 180;
      const half = (Math.abs(Math.cos(r)) * o.w + Math.abs(Math.sin(r)) * o.h) / 2;
      return [center(o)[0] - half, center(o)[0] + half];
    });
    const axis = (Math.min(...bounds.map((b) => b[0])) + Math.max(...bounds.map((b) => b[1]))) / 2;
    check(
      `${tag}: flip: each center mirrored across the selection's middle, flip set, rotation negated`,
      [A, B].every((id) => near(center(s.objects[id])[0], 2 * axis - center(before.objects[id])[0], 0.02) && s.objects[id].fx === true && near(s.objects[id].r, (360 - before.objects[id].r) % 360, 0.02)) &&
        renderedOk(s, A) &&
        renderedOk(s, B),
      `axis ${f2(axis)}`,
    );
  }

  // --- A flipped object that was in a multi-selection still rotates correctly on its own
  // (Fabric re-derives members' transforms; a rotate commits Fabric's angle).
  await page.evaluate(async (ids) => (await import("/src/features/selection/selection.ts")).setSelection(ids), [A]);
  await sleep(150);
  before = await snap(page);
  {
    const rotation = await rotateBy(page, A, 20); // the angle Fabric shows after the drag
    s = await snap(page);
    oneEntry(`${tag}: rotate a flipped object after a multi-selection`, before, s, "object.rotate");
    check(
      `${tag}: its rotation follows the gesture (about +20°, not 180° off) and the flip is kept`,
      near(s.objects[A].r, rotation, 0.01) && near(s.objects[A].r, (before.objects[A].r + 20) % 360, 3) && s.objects[A].fx === true && renderedOk(s, A),
      `${f2(before.objects[A].r)} -> ${f2(s.objects[A].r)}, fx ${s.objects[A].fx}`,
    );
  }

  // --- Selection fields
  await selectAB();
  before = await snap(page);
  await setField(page, "selection-x", "50");
  s = await snap(page);
  oneEntry(`${tag}: selection X`, before, s, "object.move");
  check(`${tag}: selection X field moves the box`, (await page.locator("#selection-x").inputValue()) === "50", await page.locator("#selection-x").inputValue());
  before = await snap(page);
  await setField(page, "selection-w", "300");
  s = await snap(page);
  oneEntry(`${tag}: selection W`, before, s, "selection.scale");
  check(
    `${tag}: selection W (rotated: proportional), box left kept`,
    // Each object is rounded to 0.01 px, so the combined (rotated) box can shift by a hundredth.
    near(Number(await page.locator("#selection-w").inputValue()), 300, 0.02) && near(Number(await page.locator("#selection-x").inputValue()), 50, 0.02) && renderedOk(s, A) && renderedOk(s, B),
    `${await page.locator("#selection-w").inputValue()} / ${await page.locator("#selection-x").inputValue()}`,
  );

  // --- Text and line in a selection
  await clickEmpty(page);
  await clickDoc(page, ...center(s.objects[T]));
  await clickDoc(page, ...center(s.objects[L]), ["Shift"]);
  await sleep(100);
  before = await snap(page);
  check(`${tag}: text + line selected`, eq(before.selected, [T, L]), before.selected.join(","));
  {
    const size0 = await fontSize(page, T);
    const from = await activeHandleClient(page, "br");
    await mouseDrag(page, from, [from[0] + 40, from[1] + 40]);
    s = await snap(page);
    oneEntry(`${tag}: scale text + line`, before, s, "selection.scale");
    const k = s.objects[T].w / before.objects[T].w;
    check(`${tag}: text font scales with the selection`, k > 1 && near(await fontSize(page, T), size0 * k, 0.02), `k ${f2(k)}, font ${await fontSize(page, T)}`);
    check(`${tag}: line keeps its thickness, length scales`, s.objects[L].h === 4 && near(s.objects[L].w / before.objects[L].w, k, 0.002) && renderedOk(s, L) && renderedOk(s, T));
  }

  // --- A locked member: no handles (selected through the store: the objects overlap by now)
  await setLocked(page, A, true);
  await page.evaluate(async (ids) => (await import("/src/features/selection/selection.ts")).setSelection(ids), [A, B]);
  await sleep(150);
  s = await snap(page);
  check(`${tag}: selection with a locked object has no handles`, eq([...s.selected].sort(), [A, B].sort()) && s.activeControls.length === 0, `${s.selected.join(",")} / ${s.activeControls.join(",")}`);
  check(`${tag}: selection fields disabled when locked`, await page.locator("#selection-w").isDisabled());
  await setLocked(page, A, false);

  // --- Undo all, redo all
  const final = (await snap(page)).objects;
  while ((await snap(page)).past > 4) await page.keyboard.press("Control+z");
  await sleep(200);
  s = await snap(page);
  check(`${tag}: undo back to the start`, eq(s.objects, initial) && [A, B, T, L].every((id) => renderedOk(s, id)));
  while ((await snap(page)).future > 0) await page.keyboard.press("Control+Shift+Z");
  await sleep(200);
  s = await snap(page);
  check(
    `${tag}: redo everything: same final state`,
    eq(s.objects, final) && [A, B, T, L].every((id) => renderedOk(s, id)),
    [A, B, T, L]
      .filter((id) => !eq(s.objects[id], final[id]) || !renderedOk(s, id))
      .map((id) => `${JSON.stringify(final[id])} vs ${JSON.stringify(s.objects[id])} rendered ${renderedOk(s, id)} ${JSON.stringify(s.geometry[id]).slice(0, 300)}`)
      .join(" | ") + ` keys ${eq(Object.keys(s.objects), Object.keys(final))}`,
  );
}

test("multi-selection: resize, rotate and flip several objects as one", async ({ page }) => {
  const log = trackConsole(page);
  await multiSuite(page, "zoom A", { width: 1440, height: 900 });
  await multiSuite(page, "zoom B", { width: 1100, height: 700 });
  await multiSuite(page, "zoom C (175%, panned)", { width: 2560, height: 2000 }, { zoom: 1.75, dx: -40.5, dy: 17.25 });
  checkConsoleClean(log);
});
