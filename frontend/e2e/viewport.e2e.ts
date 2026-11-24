/**
 * Canvas (viewport) resizing: when the browser window changes size, the
 * 1080x1080 canvas re-fits, nothing is written to the document or history,
 * the selection survives, and gestures afterwards stay document-exact.
 */
import { test } from "@playwright/test";
import {
  center,
  check,
  checkConsoleClean,
  eq,
  f2,
  handleClient,
  mouseDrag,
  near,
  nearPt,
  oneEntry,
  renderedOk,
  select,
  setupScene,
  sleep,
  snap,
  toClient,
  trackConsole,
  worldPoint,
  type ClientPoint,
} from "./helpers.ts";

const VIEWPORTS = [
  { width: 1100, height: 700 },
  { width: 1680, height: 1050 },
  { width: 900, height: 640 },
];

test("resizing the window re-fits the canvas without touching the document", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const log = trackConsole(page);
  const { R, C, T, T2 } = await setupScene(page);
  await select(page, R);
  let previousScale = (await snap(page)).scale;

  for (const viewport of VIEWPORTS) {
    const tag = `${viewport.width}x${viewport.height}`;
    const before = await snap(page);
    await page.setViewportSize(viewport);
    await sleep(400);
    let s = await snap(page);
    const box = (await page.locator("canvas.lower-canvas").boundingBox())!;

    check(`${tag}: canvas re-fitted (new zoom)`, !near(s.scale, previousScale, 1e-3), `${f2(previousScale)} -> ${f2(s.scale)}`);
    check(`${tag}: canvas stays square and inside the window`, near(box.width, box.height, 1) && box.x >= 0 && box.y >= 0 && box.x + box.width <= viewport.width && box.y + box.height <= viewport.height, JSON.stringify(box));
    check(`${tag}: no history entry, no revision change, document unchanged`, s.past === before.past && s.revision === before.revision && eq(s.objects, before.objects));
    check(`${tag}: selection kept (store and Fabric)`, eq(s.selected, [R]) && eq(s.active, [R]));
    check(`${tag}: every object rendered = model`, [R, C, T, T2].every((id) => renderedOk(s, id)));
    previousScale = s.scale;

    // A drag after the resize is document-exact at the new zoom.
    let b = s;
    const [cx, cy] = toClient(s, ...center(s.objects[R]));
    await mouseDrag(page, [cx, cy], [cx + 30, cy + 20]);
    s = await snap(page);
    oneEntry(`${tag}: drag after resize`, b, s, "object.move");
    check(
      `${tag}: moved by screen Δ / new zoom`,
      near(s.objects[R].x - b.objects[R].x, 30 / s.scale, 0.02) && near(s.objects[R].y - b.objects[R].y, 20 / s.scale, 0.02),
    );

    // A handle resize after the resize: top-left corner stays fixed.
    b = s;
    const from = handleClient(s, R, "br");
    const to: ClientPoint = [from[0] + 25, from[1] + 15];
    await mouseDrag(page, from, to);
    s = await snap(page);
    oneEntry(`${tag}: resize after window resize`, b, s, "object.resize");
    check(
      `${tag}: resize anchors the top-left, rendered = model`,
      nearPt(worldPoint(s.objects[R], -0.5, -0.5), worldPoint(b.objects[R], -0.5, -0.5), 0.05) && s.objects[R].w > b.objects[R].w && renderedOk(s, R),
    );
  }

  const r1 = (await snap(page)).revision;
  await sleep(600);
  check("no sync loop after resizes (revision stable)", (await snap(page)).revision === r1);
  checkConsoleClean(log);
});
