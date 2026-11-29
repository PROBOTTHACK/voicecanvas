/**
 * Pencil (EX-7): freehand strokes become one `shape.create` each. The stored
 * points follow the pointer exactly at any zoom/pan; real pixels show the
 * smoothed stroke in the pencil's color and width, and empty parts of its box
 * stay empty (and click through to what's underneath). Drawing never selects
 * or moves anything; Escape cancels a stroke, then leaves the Pencil;
 * Space-drag still pans; releasing outside the workspace still finishes the
 * stroke; undo/redo; a drawing moves, resizes, rotates and flips with
 * rendered = model.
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
  noEntry,
  oneEntry,
  openEditor,
  pixel,
  renderedOk,
  rotateBy,
  sleep,
  snap,
  toClient,
  toDoc,
  trackConsole,
  type ClientPoint,
  type Pt,
  type Snap,
} from "./helpers.ts";

const WHITE = [255, 255, 255, 255];
const BLUE = [37, 99, 235, 255]; // #2563EB
const tool = (page: Page, name: string) => page.getByRole("toolbar", { name: "Tools" }).getByRole("button", { name, exact: true });

/** A drawing's points in document px (from its box-relative vertices). */
const drawingPoints = (page: Page, id: string): Promise<Pt[]> =>
  page.evaluate(async (id) => {
    const { findLeaf } = await import("/src/features/document/tree.ts");
    const o = findLeaf((await import("/src/store/editorStore.ts")).useEditorStore.getState().document, id)!;
    if (o.type !== "path") return [];
    return o.vertices.map(([vx, vy]) => ({ x: o.x + vx * o.width, y: o.y + vy * o.height }));
  }, id);

const drawingStyle = (page: Page, id: string) =>
  page.evaluate(async (id) => {
    const { findLeaf } = await import("/src/features/document/tree.ts");
    const o = findLeaf((await import("/src/store/editorStore.ts")).useEditorStore.getState().document, id)!;
    return { type: o.type, stroke: o.stroke, strokeWidth: o.strokeWidth };
  }, id);

const toolNow = (page: Page) => page.evaluate(async () => (await import("/src/store/toolStore.ts")).useToolStore.getState().tool);

/** Pixel of the top (interaction) canvas, where the live stroke preview is drawn. */
const previewPixel = (page: Page, x: number, y: number): Promise<number[]> =>
  page.evaluate(
    ([dx, dy]) => {
      const c = document.querySelector<HTMLCanvasElement>("canvas.upper-canvas")!;
      const { zoom, panX, panY } = window.__voicecanvasDebug__!.view();
      const dpr = window.devicePixelRatio;
      return [...c.getContext("2d")!.getImageData(Math.round((panX + dx * zoom) * dpr), Math.round((panY + dy * zoom) * dpr), 1, 1).data];
    },
    [x, y] as const,
  );

/** Distance from p to the polyline. */
function distanceToPolyline(p: Pt, line: Pt[]): number {
  let best = Infinity;
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i];
    const b = line[i + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy)));
  }
  return best;
}

/** Points on the rendered curve (same construction as the renderer: quadratic curves through midpoints). */
function curveSamples(points: Pt[]): Pt[] {
  const samples: Pt[] = [];
  let start = points[0];
  for (let i = 1; i < points.length - 1; i++) {
    const c = points[i];
    const end = { x: (c.x + points[i + 1].x) / 2, y: (c.y + points[i + 1].y) / 2 };
    samples.push({ x: 0.25 * start.x + 0.5 * c.x + 0.25 * end.x, y: 0.25 * start.y + 0.5 * c.y + 0.25 * end.y });
    start = end;
  }
  const last = points[points.length - 1];
  samples.push({ x: (start.x + last.x) / 2, y: (start.y + last.y) / 2 }, points[0], last);
  return samples;
}

async function setField(page: Page, id: string, value: string) {
  const input = page.locator(`#${id}`);
  await input.click();
  await input.fill(value);
  await input.press("Enter");
  await sleep(150);
}

async function pencilSuite(page: Page, tag: string, viewport: { width: number; height: number }, view?: { zoom: number; dx: number; dy: number }) {
  await page.setViewportSize(viewport);
  await openEditor(page);
  const R = await page.evaluate(async () => {
    const { dispatchCommand } = await import("/src/features/commands/dispatch.ts");
    return dispatchCommand({ command: { operation: "shape.create", parameters: { shape: "rectangle", x: 280, y: 330, width: 40, height: 30 } }, origin: "ui" }).targetIds[0];
  });
  await sleep(200);
  if (view) await applyView(page, view.zoom, view.dx, view.dy);
  let before: Snap;
  let s: Snap;

  // --- P enters the Pencil; settings in the panel
  await clickEmpty(page);
  await page.keyboard.press("p");
  await sleep(100);
  check(`${tag}: P switches to the Pencil (button pressed, Pencil settings shown)`, (await toolNow(page)) === "pencil" && (await tool(page, "Pencil").getAttribute("aria-pressed")) === "true" && (await page.locator("#pencil-width").count()) === 1);
  before = await snap(page);
  await setField(page, "pencil-color", "#2563EB");
  await setField(page, "pencil-width", "8");
  s = await snap(page);
  noEntry(`${tag}: pencil settings are not document edits`, before, s);

  // --- Draw a V: one entry, points follow the pointer, pixels show the stroke
  before = await snap(page);
  const docPath: [number, number][] = [
    [200, 300],
    [300, 500],
    [400, 300],
  ];
  const client = docPath.map(([x, y]) => toClient(before, x, y));
  let previewSeen = false;
  await mouseDrag(page, client[0], client[2], {
    path: [client[1]],
    midAction: async () => {
      previewSeen = (await previewPixel(page, 200, 300))[3] > 0;
    },
  });
  s = await snap(page);
  const V = s.order.at(-1)!;
  oneEntry(`${tag}: a stroke`, before, s, "shape.create");
  check(`${tag}: live preview drawn while dragging`, previewSeen);
  check(`${tag}: preview cleared after the stroke`, (await previewPixel(page, 200, 300))[3] === 0);
  check(`${tag}: drawing uses the pencil settings, nothing selected`, eq(await drawingStyle(page, V), { type: "path", stroke: "#2563EB", strokeWidth: 8 }) && s.selected.length === 0 && s.active.length === 0);
  {
    const stored = await drawingPoints(page, V);
    const pointer = client.map(([cx, cy]) => toDoc(s, cx, cy));
    const tolerance = 1 / s.scale + 0.51; // client px rounding + simplification
    const worst = Math.max(...stored.map((p) => distanceToPolyline(p, pointer)));
    check(
      `${tag}: stored points lie on the pointer path (within 1 screen px)`,
      worst <= tolerance && near(stored[0].x, pointer[0].x, 0.01) && near(stored.at(-1)!.y, pointer[2].y, 0.01),
      `worst ${f2(worst)} > ${f2(tolerance)}`,
    );
    check(`${tag}: the bottom corner is kept`, stored.some((p) => Math.hypot(p.x - pointer[1].x, p.y - pointer[1].y) <= tolerance), stored.map((p) => `${f2(p.x)},${f2(p.y)}`).join(" "));
    const colors = await Promise.all(curveSamples(stored).map((p) => pixel(page, p.x, p.y)));
    check(`${tag}: pixels along the stroke are the pencil color`, colors.every((c) => eq(c, BLUE)), colors.map((c) => c.join(",")).join(" | "));
  }
  check(`${tag}: inside the box, off the stroke: empty page`, eq(await pixel(page, 300, 310), WHITE));
  check(`${tag}: rendered = model`, renderedOk(s, V) && renderedOk(s, R));

  // --- A stroke that starts on an object neither selects nor moves it
  before = await snap(page);
  {
    const from = toClient(before, 300, 345);
    await mouseDrag(page, from, toClient(before, 450, 380));
  }
  s = await snap(page);
  oneEntry(`${tag}: stroke starting on a rectangle`, before, s, "shape.create");
  check(`${tag}: the rectangle didn't move and nothing is selected`, eq(s.objects[R], before.objects[R]) && s.selected.length === 0);
  await page.keyboard.press("Control+z");
  await sleep(150);
  s = await snap(page);
  check(`${tag}: undo removes the stroke`, s.order.length === before.order.length && s.future === 1);

  // --- Escape cancels a stroke mid-drag (and keeps the Pencil); Escape again -> Select
  before = await snap(page);
  {
    const from = toClient(before, 600, 200);
    await mouseDrag(page, from, toClient(before, 700, 260), { path: [toClient(before, 650, 230)], midAction: () => page.keyboard.press("Escape") });
  }
  s = await snap(page);
  noEntry(`${tag}: Escape mid-stroke`, before, s);
  check(`${tag}: Escape mid-stroke clears the preview, Pencil still on`, (await previewPixel(page, 600, 200))[3] === 0 && (await toolNow(page)) === "pencil");

  // --- Space-drag pans while the Pencil is on, and doesn't draw
  before = await snap(page);
  {
    const from = toClient(before, 600, 600);
    await page.keyboard.down(" ");
    await mouseDrag(page, from, [from[0] + 50, from[1] + 30]);
    await page.keyboard.up(" ");
  }
  s = await snap(page);
  noEntry(`${tag}: Space-drag with the Pencil`, before, s);
  check(`${tag}: Space-drag panned`, near(s.pageLeft - before.pageLeft, 50, 0.01) && near(s.pageTop - before.pageTop, 30, 0.01), `${f2(s.pageLeft - before.pageLeft)}, ${f2(s.pageTop - before.pageTop)}`);

  // --- Releasing outside the workspace still finishes the stroke
  before = await snap(page);
  {
    const from = toClient(before, 120, 700);
    const outside: ClientPoint = [4, from[1] + 20]; // over the left sidebar
    await mouseDrag(page, from, outside, { path: [toClient(before, 60, 720)] });
  }
  s = await snap(page);
  oneEntry(`${tag}: stroke released outside the workspace`, before, s, "shape.create");
  {
    const stored = await drawingPoints(page, s.order.at(-1)!);
    check(`${tag}: the stroke follows the pointer past the canvas edge`, stored.at(-1)!.x < 0, f2(stored.at(-1)!.x));
  }
  await page.keyboard.press("Control+z");
  await sleep(150);

  await page.keyboard.press("Escape");
  await sleep(100);
  check(`${tag}: Escape (no stroke) leaves the Pencil`, (await toolNow(page)) === "select" && (await tool(page, "Select").getAttribute("aria-pressed")) === "true");

  // --- Selecting: the gap clicks through; the stroke selects the drawing
  await clickDoc(page, 300, 345);
  s = await snap(page);
  check(`${tag}: click inside the drawing's box but off its stroke selects the rectangle underneath`, eq(s.selected, [R]), s.selected.join(","));
  await clickEmpty(page);
  await clickDoc(page, 252, 400);
  s = await snap(page);
  check(`${tag}: click on the stroke selects the drawing`, eq(s.selected, [V]), s.selected.join(","));
  check(
    `${tag}: drawing panel: stroke without Remove, no Fill, H editable`,
    (await page.locator("#fill-hex").count()) === 0 && (await page.getByRole("button", { name: "Remove stroke", exact: true }).count()) === 0 && (await page.locator("#geometry-h").count()) === 1,
  );

  // --- Resize, flip, rotate, move: rendered = model
  before = await snap(page);
  {
    const from = handleClient(before, V, "br");
    await mouseDrag(page, from, [from[0] + 40, from[1] + 40]); // corner handles scale proportionally
  }
  s = await snap(page);
  oneEntry(`${tag}: resize drawing`, before, s, "object.resize");
  check(
    `${tag}: resized drawing: top-left kept, rendered = model`,
    near(s.objects[V].x, before.objects[V].x, 0.05) && near(s.objects[V].y, before.objects[V].y, 0.05) && s.objects[V].w > before.objects[V].w && renderedOk(s, V),
    `before ${JSON.stringify(before.objects[V])} after ${JSON.stringify(s.objects[V])} fabric ${JSON.stringify(s.geometry[V])}`,
  );
  before = await snap(page);
  await page.getByRole("button", { name: "Flip horizontal", exact: true }).click();
  await sleep(150);
  s = await snap(page);
  oneEntry(`${tag}: flip drawing`, before, s, "object.flip");
  check(`${tag}: flipped drawing rendered = model`, renderedOk(s, V));
  before = await snap(page);
  await rotateBy(page, V, 30);
  s = await snap(page);
  oneEntry(`${tag}: rotate drawing`, before, s, "object.rotate");
  check(`${tag}: rotated drawing rendered = model`, renderedOk(s, V) && s.objects[V].r !== 0, f2(s.objects[V].r));
  before = await snap(page);
  {
    const [cx, cy] = toClient(before, before.objects[V].x + before.objects[V].w / 2, before.objects[V].y + before.objects[V].h / 2);
    // Drag the selected drawing by its box (Fabric moves an active object from anywhere inside its box).
    await mouseDrag(page, [cx, cy], [cx + 30, cy + 20]);
  }
  s = await snap(page);
  oneEntry(`${tag}: move drawing`, before, s, "object.move");
  check(`${tag}: moved drawing rendered = model`, renderedOk(s, V));

  // --- Inserting a shape while the Pencil is on returns to Select
  await page.keyboard.press("p");
  await sleep(80);
  await tool(page, "Star").click();
  await sleep(150);
  check(`${tag}: inserting a shape returns to Select`, (await toolNow(page)) === "select");

  // --- Undo everything, redo everything
  const final = (await snap(page)).objects;
  while ((await snap(page)).past > 1) await page.keyboard.press("Control+z");
  await sleep(150);
  s = await snap(page);
  check(`${tag}: undo back to the rectangle only`, eq(s.order, [R]));
  while ((await snap(page)).future > 0) await page.keyboard.press("Control+Shift+Z");
  await sleep(150);
  s = await snap(page);
  check(`${tag}: redo restores every drawing exactly`, eq(s.objects, final) && renderedOk(s, V));
}

test("pencil: freehand drawing", async ({ page }) => {
  const log = trackConsole(page);
  await pencilSuite(page, "zoom A", { width: 1440, height: 900 });
  await pencilSuite(page, "zoom B", { width: 1100, height: 700 });
  await pencilSuite(page, "zoom C (175%, panned)", { width: 2560, height: 2000 }, { zoom: 1.75, dx: -40.5, dy: 17.25 });
  checkConsoleClean(log);
});
