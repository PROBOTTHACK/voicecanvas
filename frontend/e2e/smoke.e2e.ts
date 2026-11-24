/**
 * Smoke test: the E2E flow from docs/TESTING.md, driven only through the real
 * UI (toolbar, mouse, Properties fields, keyboard). Open editor -> create a
 * rectangle -> select -> change color -> move -> resize -> undo resize ->
 * confirm the document, Fabric and the pixels agree. Also covers the other
 * Sprint 1 basics: circles, text, background, 1080x1080 canvas.
 */
import { test } from "@playwright/test";
import {
  center,
  check,
  checkConsoleClean,
  clickDoc,
  clickEmpty,
  eq,
  handleClient,
  mouseDrag,
  near,
  oneEntry,
  openEditor,
  pageBox,
  pixel,
  renderedOk,
  sleep,
  snap,
  toClient,
  trackConsole,
  type ClientPoint,
} from "./helpers.ts";

const hexOf = (rgba: number[]) =>
  "#" +
  rgba
    .slice(0, 3)
    .map((n) => n.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();

test("smoke: create, select, recolor, move, resize, undo through the real UI", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const log = trackConsole(page);
  await openEditor(page);

  // Editor opens: empty 1080x1080 document, all four regions present.
  let s = await snap(page);
  const doc = await page.evaluate(async () => {
    const { useEditorStore } = await import("/src/store/editorStore.ts");
    const d = useEditorStore.getState().document;
    return { width: d.width, height: d.height, objects: d.objects.length };
  });
  check("document is 1080x1080 and empty", doc.width === 1080 && doc.height === 1080 && doc.objects === 0, JSON.stringify(doc));
  check("workspace regions render", (await page.getByRole("toolbar", { name: "Tools" }).count()) === 1 && (await page.locator('aside[aria-label="Properties"]').count()) === 1 && (await page.locator("[aria-label='Layers']").count()) === 1);
  // The canvas fills the workspace; the 1080x1080 page is drawn inside it, fitted.
  const pageRect = pageBox(s);
  const workspace = (await page.locator("main[aria-label='Canvas workspace']").boundingBox())!;
  check(
    "page is square (1080x1080 scaled to fit) and inside the workspace",
    near(pageRect.width, pageRect.height, 1) && pageRect.x >= workspace.x && pageRect.y >= workspace.y && pageRect.x + pageRect.width <= workspace.x + workspace.width && pageRect.y + pageRect.height <= workspace.y + workspace.height,
    JSON.stringify(pageRect),
  );

  // 1. Create a rectangle with the toolbar
  let before = s;
  await page.getByRole("button", { name: "Rectangle", exact: true }).click();
  await sleep(200);
  s = await snap(page);
  oneEntry("toolbar Rectangle", before, s, "shape.create");
  const R = s.order[0];
  check("rectangle rendered = model, listed in Layers", renderedOk(s, R) && (await page.locator(`[aria-label='Layers'] li[data-object-id='${R}']`).count()) === 1);

  // 2. Select it on the canvas
  await clickDoc(page, ...center(s.objects[R]));
  s = await snap(page);
  check("click selects the rectangle (store, Fabric, Properties)", eq(s.selected, [R]) && eq(s.active, [R]) && (await page.locator('aside[aria-label="Properties"] h2').first().textContent()) === "Rectangle");

  // 3. Change its color in the Properties panel
  before = s;
  const fillHex = page.locator("#fill-hex");
  await fillHex.click();
  await fillHex.fill("#E11D48");
  await fillHex.press("Enter");
  await sleep(200);
  s = await snap(page);
  oneEntry("change color", before, s, "object.change_fill");
  check("rectangle pixels are the new color", hexOf(await pixel(page, ...center(s.objects[R]))) === "#E11D48", hexOf(await pixel(page, ...center(s.objects[R]))));

  // 4. Move it by dragging
  before = s;
  {
    const [cx, cy] = toClient(s, ...center(s.objects[R]));
    await mouseDrag(page, [cx, cy], [cx - 80, cy - 60]);
  }
  s = await snap(page);
  oneEntry("move", before, s, "object.move");
  check(
    "moved by the drag (screen Δ / zoom), size unchanged",
    near(s.objects[R].x - before.objects[R].x, -80 / s.scale, 0.02) && near(s.objects[R].y - before.objects[R].y, -60 / s.scale, 0.02) && s.objects[R].w === before.objects[R].w,
  );
  const moved = s.objects[R];

  // 5. Resize it with the bottom-right handle
  before = s;
  {
    const from = handleClient(s, R, "br");
    const to: ClientPoint = [from[0] + 50, from[1] + 50];
    await mouseDrag(page, from, to);
  }
  s = await snap(page);
  oneEntry("resize", before, s, "object.resize");
  check("resized: larger, top-left fixed, rendered = model", s.objects[R].w > moved.w && s.objects[R].h > moved.h && near(s.objects[R].x, moved.x, 0.05) && near(s.objects[R].y, moved.y, 0.05) && renderedOk(s, R));

  // 6. Undo the resize with Ctrl+Z
  before = s;
  await page.keyboard.press("Control+z");
  await sleep(200);
  s = await snap(page);
  check("undo resize: back to the moved box exactly, one step", eq(s.objects[R], moved) && s.past === before.past - 1);

  // 7. Confirm the canvas state: model, Fabric, pixels, Layers
  check("final: rendered = model, still selected", renderedOk(s, R) && eq(s.selected, [R]) && eq(s.active, [R]));
  check("final: color kept through move/resize/undo", hexOf(await pixel(page, ...center(s.objects[R]))) === "#E11D48");

  // Also create a circle and a text with the toolbar
  before = s;
  await page.getByRole("button", { name: "Circle", exact: true }).click();
  await page.getByRole("button", { name: "Text", exact: true }).click();
  await sleep(900); // text measurement settles (amends the create entry)
  s = await snap(page);
  check("toolbar Circle + Text: two entries, three objects", s.past === before.past + 2 && s.order.length === 3);
  check("all objects rendered = model", s.order.every((id) => renderedOk(s, id)));
  const types = s.order.map((id) => s.objects[id].type);
  check("types in layer order: rectangle, circle, text", eq(types, ["rectangle", "circle", "text"]), types.join(","));
  const layerRows = await page.$$eval("[aria-label='Layers'] li[data-object-id]", (els) => els.length);
  check("Layers lists all three", layerRows === 3);

  // Background is changeable (nothing selected -> Document panel)
  await clickEmpty(page);
  before = await snap(page);
  const bgHex = page.locator("#background-hex");
  await bgHex.click();
  await bgHex.fill("#FDE68A");
  await bgHex.press("Enter");
  await sleep(200);
  s = await snap(page);
  oneEntry("background", before, s, "document.set_background");
  check("background pixels changed", hexOf(await pixel(page, 1075, 1075)) === "#FDE68A", hexOf(await pixel(page, 1075, 1075)));

  checkConsoleClean(log);
});
