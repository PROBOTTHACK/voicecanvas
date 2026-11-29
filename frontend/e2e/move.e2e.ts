/**
 * Move (VC-004b): dragging single objects and multi-selections commits one
 * relative `object.move` by exactly the screen delta / zoom; no-op gestures,
 * Escape and Ctrl+Z mid-drag leave no stale state.
 */
import { test, type Page } from "@playwright/test";
import { check, checkConsoleClean, eq, near, openEditor, pixel, sleep, trackConsole, type Modifier } from "./helpers.ts";

interface MoveBox {
  type: string;
  x: number;
  y: number;
  w: number;
  h: number;
  r: number;
}
interface MoveSnap {
  revision: number;
  past: number;
  future: number;
  selected: string[];
  active: string[];
  gestureActive: boolean;
  order: string[];
  objects: Record<string, MoveBox>;
  textMetrics: Record<string, { id: string; width: number; height: number; left: number; top: number }>;
  scale: number;
}

/** READ-ONLY snapshot of the running app. */
async function snap(page: Page): Promise<MoveSnap> {
  return page.evaluate(async () => {
    const { useEditorStore } = await import("/src/store/editorStore.ts");
    const { flattenLeaves } = await import("/src/features/document/tree.ts");
    const s = useEditorStore.getState();
    const hook = window.__voicecanvasDebug__!;
    const metrics = Object.fromEntries(hook.renderedTextMetrics().map((m) => [m.id, m]));
    return {
      revision: s.documentRevision,
      past: s.history.past.length,
      future: s.history.future.length,
      selected: [...s.selectedObjectIds],
      active: hook.activeObjectIds(),
      gestureActive: hook.gestureActive(),
      order: s.document.objects.map((o) => o.id),
      objects: Object.fromEntries(flattenLeaves(s.document).map((o) => [o.id, { type: o.type, x: o.x, y: o.y, w: o.width, h: o.height, r: o.rotation }])),
      textMetrics: metrics,
      scale: window.__voicecanvasDebug__!.view().zoom,
    };
  });
}

/** Document point -> integer client point (what the mouse actually uses). */
async function toScreen(page: Page, x: number, y: number): Promise<[number, number]> {
  return page.evaluate(
    ([dx, dy]) => {
      const r = document.querySelector("canvas.upper-canvas")!.getBoundingClientRect();
      const { zoom: k, panX, panY } = window.__voicecanvasDebug__!.view();
      return [Math.round(r.left + panX + dx * k), Math.round(r.top + panY + dy * k)] as [number, number];
    },
    [x, y] as const,
  );
}

/** Drags with the real mouse; returns the expected document delta from the actual screen delta. */
async function drag(
  page: Page,
  from: [number, number],
  by: [number, number],
  { modifiers = [], midAction }: { modifiers?: Modifier[]; midAction?: () => Promise<void> } = {},
) {
  const scale = (await snap(page)).scale;
  const [ax, ay] = await toScreen(page, ...from);
  const [bx, by2] = await toScreen(page, from[0] + by[0], from[1] + by[1]);
  for (const m of modifiers) await page.keyboard.down(m);
  await page.mouse.move(ax, ay);
  await page.mouse.down();
  await page.mouse.move(ax + (bx - ax) / 2, ay + (by2 - ay) / 2, { steps: 6 });
  if (midAction) await midAction();
  await page.mouse.move(bx, by2, { steps: 6 });
  await page.mouse.up();
  for (const m of modifiers) await page.keyboard.up(m);
  await sleep(150);
  return { dx: (bx - ax) / scale, dy: (by2 - ay) / scale };
}

async function click(page: Page, x: number, y: number, modifiers: Modifier[] = []) {
  const [cx, cy] = await toScreen(page, x, y);
  for (const m of modifiers) await page.keyboard.down(m);
  await page.mouse.click(cx, cy);
  for (const m of modifiers) await page.keyboard.up(m);
  await sleep(80);
}

const center = (o: MoveBox): [number, number] => [o.x + o.w / 2, o.y + o.h / 2];
const RECT_FILL = [99, 102, 241, 255];
const CIRCLE_FILL = [34, 197, 94, 255];

test("dragging moves objects by exactly the pointer delta, one entry per gesture", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const log = trackConsole(page);
  await openEditor(page);

  // Setup via the app's dispatcher: three non-overlapping objects.
  const { R, C, T } = await page.evaluate(async () => {
    const { dispatchCommand } = await import("/src/features/commands/dispatch.ts");
    type Command = Parameters<typeof dispatchCommand>[0]["command"];
    const run = (command: Command) => dispatchCommand({ command, origin: "ui" }).targetIds[0];
    return {
      R: run({ operation: "shape.create", parameters: { shape: "rectangle", x: 80, y: 80, width: 300, height: 200 } }),
      C: run({ operation: "shape.create", parameters: { shape: "circle", x: 700, y: 100, width: 200, height: 200 } }),
      T: run({ operation: "text.create", parameters: { text: "Hello", x: 100, y: 700, width: 600 } }),
    };
  });
  await sleep(800);
  const LABEL: Record<string, string> = { [R]: "rectangle", [C]: "circle", [T]: "text" };

  async function renderedMatches(id: string) {
    const s = await snap(page);
    const o = s.objects[id];
    if (o.type === "text") {
      const m = s.textMetrics[id];
      return near(m.left, o.x, 0.01) && near(m.top, o.y, 0.01);
    }
    const fill = o.type === "rectangle" ? RECT_FILL : CIRCLE_FILL;
    return eq(await pixel(page, ...center(o)), fill);
  }

  async function singleDrags(tag: string, by: [number, number]) {
    for (const id of [R, C, T]) {
      await click(page, 1040, 1040); // clear: start from an unselected object
      const before = await snap(page);
      const o0 = before.objects[id];
      const expected = await drag(page, center(o0), by);
      const s = await snap(page);
      const o = s.objects[id];
      const others = Object.keys(before.objects).filter((k) => k !== id);
      check(
        `${tag}: drag unselected ${LABEL[id]} moves it by screen Δ / zoom`,
        near(o.x - o0.x, expected.dx, 0.02) && near(o.y - o0.y, expected.dy, 0.02),
        `Δ(${(o.x - o0.x).toFixed(2)}, ${(o.y - o0.y).toFixed(2)}) vs (${expected.dx.toFixed(2)}, ${expected.dy.toFixed(2)})`,
      );
      check(
        `${tag}: ${LABEL[id]} size/rotation, IDs, order, others unchanged`,
        o.w === o0.w && o.h === o0.h && o.r === o0.r && eq(s.order, before.order) && others.every((k) => eq(s.objects[k], before.objects[k])),
      );
      check(
        `${tag}: ${LABEL[id]} drag = exactly one entry and one revision`,
        s.past === before.past + 1 && s.revision === before.revision + 1,
        `past ${before.past}->${s.past}, rev ${before.revision}->${s.revision}`,
      );
      check(`${tag}: ${LABEL[id]} selected after drag`, eq(s.selected, [id]) && eq(s.active, [id]));
      check(`${tag}: ${LABEL[id]} rendered at model position`, await renderedMatches(id));
    }
  }

  async function groupDrag(tag: string, by: [number, number]) {
    const s0 = await snap(page);
    await click(page, ...center(s0.objects[R]));
    await click(page, ...center(s0.objects[C]), ["Shift"]);
    await click(page, ...center(s0.objects[T]), ["Shift"]);
    const before = await snap(page);
    check(`${tag}: mixed multi-selection of 3`, eq(before.selected, [R, C, T]) && eq(before.active, [R, C, T]));
    const expected = await drag(page, center(before.objects[R]), by);
    const s = await snap(page);
    const d = (id: string, k: "x" | "y") => s.objects[id][k] - before.objects[id][k];
    const same = [R, C, T].every((id) => near(d(id, "x"), d(R, "x"), 1e-6) && near(d(id, "y"), d(R, "y"), 1e-6));
    check(
      `${tag}: group drag moves all by the same delta (relative offsets exact)`,
      same,
      [R, C, T].map((id) => `${d(id, "x").toFixed(2)},${d(id, "y").toFixed(2)}`).join(" | "),
    );
    check(`${tag}: group delta = screen Δ / zoom`, near(d(R, "x"), expected.dx, 0.02) && near(d(R, "y"), expected.dy, 0.02));
    check(`${tag}: group drag = exactly one entry`, s.past === before.past + 1 && s.revision === before.revision + 1);
    check(`${tag}: group remains selected`, eq(s.selected, [R, C, T]) && eq(s.active, [R, C, T]), JSON.stringify(s.active.length));
    for (const id of [R, C, T]) check(`${tag}: group member ${LABEL[id]} rendered at model position`, await renderedMatches(id));
    return { before, after: s };
  }

  // ---- Zoom A
  await singleDrags("zoom A", [120, 60]);
  const g = await groupDrag("zoom A", [50, 40]);

  // Undo / redo of the group drag
  await page.keyboard.press("Control+z");
  await sleep(120);
  let s = await snap(page);
  check("undo group drag restores exact positions", [R, C, T].every((id) => eq(s.objects[id], g.before.objects[id])));
  check("undo restores the group selection", eq(s.selected, [R, C, T]) && eq(s.active, [R, C, T]));
  for (const id of [R, C, T]) check(`after undo: ${LABEL[id]} rendered at model`, await renderedMatches(id));
  await page.click('button[aria-label="Redo"]');
  await sleep(120);
  s = await snap(page);
  check("redo group drag reapplies exact positions", [R, C, T].every((id) => eq(s.objects[id], g.after.objects[id])));

  // No-op gestures
  await click(page, 1040, 1040);
  let before = await snap(page);
  await click(page, ...center(before.objects[R]));
  s = await snap(page);
  check("click without movement: no entry", s.past === before.past && s.revision === before.revision && eq(s.objects, before.objects));

  before = await snap(page);
  {
    const [ax, ay] = await toScreen(page, ...center(before.objects[R]));
    await page.mouse.move(ax, ay);
    await page.mouse.down();
    await page.mouse.move(ax + 120, ay + 80, { steps: 6 });
    await page.mouse.move(ax, ay, { steps: 6 });
    await page.mouse.up();
    await sleep(150);
  }
  s = await snap(page);
  check("drag away and back to the start: no entry", s.past === before.past && s.revision === before.revision && eq(s.objects, before.objects));
  check("drag-and-return: rendered at model", await renderedMatches(R));

  // Escape mid-drag
  before = await snap(page);
  await drag(page, center(before.objects[C]), [150, 90], { midAction: () => page.keyboard.press("Escape") });
  s = await snap(page);
  check("Escape mid-drag: no entry, position unchanged", s.past === before.past && s.revision === before.revision && eq(s.objects, before.objects));
  check("Escape mid-drag: selection kept (Escape consumed by the gesture)", eq(s.selected, [C]) && eq(s.active, [C]), JSON.stringify(s.selected));
  check("Escape mid-drag: circle rendered back at model", await renderedMatches(C));
  check("gesture state cleared after mouse up", s.gestureActive === false);
  await page.keyboard.press("Escape");
  s = await snap(page);
  check("Escape without a drag still clears selection", eq(s.selected, []) && eq(s.active, []));

  // Ctrl+Z mid-drag -> stale gesture discarded
  before = await snap(page);
  await drag(page, center(before.objects[T]), [100, -100], { midAction: () => page.keyboard.press("Control+z") });
  s = await snap(page);
  check(
    "Ctrl+Z mid-drag: undo applied, stale move discarded (no new entry)",
    s.past === before.past - 1 && s.future === before.future + 1,
    `past ${before.past}->${s.past}, future ${before.future}->${s.future}`,
  );
  const undoneDoc = await page.evaluate(async () => {
    const { useEditorStore } = await import("/src/store/editorStore.ts");
    const { flattenLeaves } = await import("/src/features/document/tree.ts");
    const st = useEditorStore.getState();
    return flattenLeaves(st.history.future[0].before).map((o) => [o.id, o.x, o.y] as [string, number, number]);
  });
  check("Ctrl+Z mid-drag: document equals the undone state", undoneDoc.every(([id, x, y]) => s.objects[id].x === x && s.objects[id].y === y));
  for (const id of [R, C, T]) check(`after stale drag: ${LABEL[id]} rendered at model`, await renderedMatches(id));
  await page.keyboard.press("Control+Shift+z");
  await sleep(120);

  // Text: no re-measure on move
  before = await snap(page);
  await click(page, 1040, 1040);
  await drag(page, center(before.objects[T]), [40, 30]);
  await sleep(900);
  s = await snap(page);
  check(
    "text drag: revision +1 only (no layout re-sync)",
    s.revision === before.revision + 1 && s.objects[T].h === before.objects[T].h && s.objects[T].w === before.objects[T].w,
  );

  // ---- Zoom B
  await page.setViewportSize({ width: 1100, height: 700 });
  await sleep(300);
  const scaleB = (await snap(page)).scale;
  check("zoom B active", scaleB < 0.5, scaleB.toFixed(3));
  await singleDrags("zoom B", [-90, 70]);
  await groupDrag("zoom B", [-60, -45]);

  // Stability
  const r1 = (await snap(page)).revision;
  await sleep(900);
  s = await snap(page);
  check("no sync loop (revision stable after settle)", s.revision === r1);
  checkConsoleClean(log);
});
