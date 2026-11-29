/**
 * Snapping and alignment guides (EX-9). A drag that ends within 6 screen px of
 * another object's edge, or of the page center, lands exactly on it (one
 * `object.move`); a pink guide shows during the drag and is gone afterwards.
 * A group snaps as one box. Alt skips snapping; the toolbar toggle turns it
 * off. A resize handle snaps its edge (one `object.resize`, anchor fixed).
 * Escape mid-drag cancels (nothing committed, guides cleared). Undo/redo.
 */
import { test, type Page } from "@playwright/test";
import {
  applyView,
  check,
  checkConsoleClean,
  clickDoc,
  clickEmpty,
  eq,
  f2,
  handleClient,
  mouseDrag,
  near,
  oneEntry,
  openEditor,
  renderedOk,
  sleep,
  snap,
  toClient,
  trackConsole,
  type ClientPoint,
  type Snap,
} from "./helpers.ts";

const guides = (page: Page) => page.evaluate(() => window.__voicecanvasDebug__!.snapGuides());
const toggle = (page: Page) => page.getByRole("button", { name: "Snap to objects", exact: true });

async function scene(page: Page) {
  await openEditor(page, { snapping: true });
  const ids = await page.evaluate(async () => {
    const { dispatchCommand } = await import("/src/features/commands/dispatch.ts");
    type Command = Parameters<typeof dispatchCommand>[0]["command"];
    const run = (command: Command) => dispatchCommand({ command, origin: "ui" }).targetIds[0];
    return {
      A: run({ operation: "shape.create", parameters: { shape: "rectangle", x: 100, y: 100, width: 200, height: 100 } }),
      B: run({ operation: "shape.create", parameters: { shape: "rectangle", x: 500, y: 640, width: 100, height: 100 } }),
      D: run({ operation: "shape.create", parameters: { shape: "rectangle", x: 820, y: 880, width: 120, height: 80 } }),
    };
  });
  await sleep(300);
  return ids;
}

/** Client drag that would move `id` by (dx, dy) document px without snapping, starting at a point inside it. */
function dragBy(s: Snap, id: string, dx: number, dy: number, inset = 20): [ClientPoint, ClientPoint] {
  const o = s.objects[id];
  const from = toClient(s, o.x + inset, o.y + inset);
  return [from, [Math.round(from[0] + dx * s.scale), Math.round(from[1] + dy * s.scale)]];
}

async function snapSuite(page: Page, tag: string, viewport: { width: number; height: number }, view?: { zoom: number; dx: number; dy: number }) {
  await page.setViewportSize(viewport);
  const { A, B, D } = await scene(page);
  if (view) await applyView(page, view.zoom, view.dx, view.dy);
  const initial = await snap(page);
  let before: Snap;
  let s: Snap;
  const all = (snapshot: Snap) => [A, B, D].every((id) => renderedOk(snapshot, id));
  // 3 screen px short of a line, in document px (always inside the 6 px threshold).
  const near3 = 3 / initial.scale;

  check(`${tag}: snapping is on by default`, (await toggle(page).getAttribute("aria-pressed")) === "true");

  // --- A's left edge to 3 screen px short of B's left edge (x = 500): snaps exactly onto it
  await clickEmpty(page);
  before = await snap(page);
  {
    const [from, to] = dragBy(before, A, 500 - near3 - 100, 37);
    await mouseDrag(page, from, to);
    s = await snap(page);
    oneEntry(`${tag}: drag to an edge`, before, s, "object.move");
    check(`${tag}: A's left edge landed exactly on B's left edge`, s.objects[A].x === 500, f2(s.objects[A].x));
    check(`${tag}: no guides after release`, eq(await guides(page), { x: [], y: [] }));
    check(`${tag}: rendered = model`, all(s));
  }

  // --- A guide while dragging near the line; Escape cancels (nothing committed, guides cleared)
  before = await snap(page);
  {
    const [from] = dragBy(before, A, 0, 0);
    await page.mouse.move(...from);
    await page.mouse.down();
    await page.mouse.move(from[0] + 2, from[1] + 40, { steps: 4 });
    const mid = await guides(page);
    check(`${tag}: a guide at x = 500 is shown while dragging near it`, mid.x.includes(500), JSON.stringify(mid));
    await page.keyboard.press("Escape");
    await page.mouse.up();
    await sleep(150);
    s = await snap(page);
    check(`${tag}: Escape mid-drag: no entry, A unchanged`, s.past === before.past && eq(s.objects[A], before.objects[A]), `past ${before.past}->${s.past}`);
    check(`${tag}: Escape mid-drag: guides cleared`, eq(await guides(page), { x: [], y: [] }));
  }

  // --- Page center: B's center to 2 screen px off x = 540
  await clickEmpty(page);
  before = await snap(page);
  {
    const target = 540 - 2 / before.scale - 50; // B's left for that center
    const [from, to] = dragBy(before, B, target - before.objects[B].x, -23);
    await mouseDrag(page, from, to);
    s = await snap(page);
    oneEntry(`${tag}: drag to the page center`, before, s, "object.move");
    check(`${tag}: B centered on the page exactly`, s.objects[B].x + s.objects[B].w / 2 === 540, f2(s.objects[B].x + 50));
  }

  // --- Alt skips snapping
  await clickEmpty(page);
  before = await snap(page);
  {
    const [from, to] = dragBy(before, B, 820 - near3 - before.objects[B].x, 31); // B's left near D's left
    await page.keyboard.down("Alt");
    await mouseDrag(page, from, to);
    await page.keyboard.up("Alt");
    s = await snap(page);
    oneEntry(`${tag}: Alt drag`, before, s, "object.move");
    check(`${tag}: Alt: no snap (B's left stays 3 screen px short of D's)`, near(s.objects[B].x, 820 - near3, 1 / s.scale + 0.01) && s.objects[B].x !== 820, f2(s.objects[B].x));
  }

  // --- The toolbar toggle turns snapping off, and back on
  await toggle(page).click();
  check(`${tag}: toggle shows off`, (await toggle(page).getAttribute("aria-pressed")) === "false");
  await clickEmpty(page);
  before = await snap(page);
  {
    const [from, to] = dragBy(before, A, 820 - near3 - before.objects[A].x, 0);
    await mouseDrag(page, from, to);
    s = await snap(page);
    check(`${tag}: snapping off: A doesn't snap to D's left`, s.objects[A].x !== 820 && near(s.objects[A].x, 820 - near3, 1 / s.scale + 0.01), f2(s.objects[A].x));
  }
  await toggle(page).click();
  check(`${tag}: toggle shows on again`, (await toggle(page).getAttribute("aria-pressed")) === "true");
  await page.keyboard.press("Control+z"); // put A back
  await sleep(150);

  // --- Resize: A's right edge (mr handle) to 3 screen px short of B's left edge
  await clickEmpty(page);
  s = await snap(page);
  await clickDoc(page, s.objects[A].x + 20, s.objects[A].y + 20);
  before = await snap(page);
  {
    const a = before.objects[A];
    const bLeft = before.objects[B].x;
    // Keep the target edge to the right of A's left edge.
    const goal = bLeft > a.x + 40 ? bLeft : before.objects[D].x;
    const from = handleClient(before, A, "mr");
    const dx = (goal - near3 - (a.x + a.w)) * before.scale;
    await mouseDrag(page, from, [Math.round(from[0] + dx), from[1]]);
    s = await snap(page);
    oneEntry(`${tag}: resize to an edge`, before, s, "object.resize");
    check(`${tag}: resize: the right edge landed on the line, the left edge stayed`, near(s.objects[A].x + s.objects[A].w, goal, 0.011) && s.objects[A].x === a.x && s.objects[A].h === a.h, `${f2(s.objects[A].x + s.objects[A].w)} vs ${goal}`);
    check(`${tag}: resize: rendered = model, no guides left`, all(s) && eq(await guides(page), { x: [], y: [] }));
  }

  // --- A group snaps as one box: group A + B, move the group's left edge near D's left
  await clickEmpty(page);
  s = await snap(page);
  await clickDoc(page, s.objects[A].x + 20, s.objects[A].y + 20);
  await clickDoc(page, s.objects[B].x + 20, s.objects[B].y + 20, ["Shift"]);
  await page.keyboard.press("Control+g");
  await sleep(200);
  await clickEmpty(page);
  before = await snap(page);
  {
    const bottom = Math.max(before.objects[A].y + before.objects[A].h, before.objects[B].y + before.objects[B].h);
    // Group's bottom edge to 3 screen px short of the page bottom (1080), x well away from lines.
    const [from, to] = dragBy(before, A, 13, 1080 - near3 - bottom);
    await mouseDrag(page, from, to);
    s = await snap(page);
    oneEntry(`${tag}: drag group`, before, s, "object.move");
    const groupBottom = Math.max(s.objects[A].y + s.objects[A].h, s.objects[B].y + s.objects[B].h);
    check(`${tag}: the group's box snapped to the page bottom`, near(groupBottom, 1080, 1e-6), f2(groupBottom));
    check(`${tag}: both members moved by the same amount`, near(s.objects[A].y - before.objects[A].y, s.objects[B].y - before.objects[B].y, 1e-6) && all(s));
  }

  // --- Undo all, redo all
  const final = await snap(page);
  while ((await snap(page)).past > initial.past) await page.keyboard.press("Control+z");
  await sleep(200);
  s = await snap(page);
  check(`${tag}: undo back to the start`, eq(s.objects, initial.objects) && all(s));
  while ((await snap(page)).future > 0) await page.keyboard.press("Control+Shift+Z");
  await sleep(200);
  s = await snap(page);
  check(`${tag}: redo everything: same final state`, eq(s.objects, final.objects) && all(s));
}

test("snapping: edges, page center, groups, Alt, toggle, resize, Escape, undo/redo", async ({ page }) => {
  const log = trackConsole(page);
  await snapSuite(page, "zoom A", { width: 1440, height: 900 });
  await snapSuite(page, "zoom B", { width: 1100, height: 700 });
  await snapSuite(page, "zoom C (175%, panned)", { width: 2560, height: 2000 }, { zoom: 1.75, dx: -40.5, dy: 17.25 });
  checkConsoleClean(log);
});
