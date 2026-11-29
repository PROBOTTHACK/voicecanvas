/**
 * Icon library (EX-13). The Icons tab loads Lucide's icons (one lazy chunk);
 * search finds "star" first; Show more and a no-results message. Clicking
 * "minus" adds a 216 px icon centered (its line drawn at the center in
 * #111111); the Icon section recolors it and changes its line weight (one
 * `icon.update` each, pixels follow). Dragging an icon onto the canvas places
 * it at the drop point. Corner resize keeps proportions; drag and rotate are
 * one command each, rendered = model. Recoloring a group recolors its icon.
 * Save -> Open keeps the icon and its pixels. Undo/redo all the way.
 */
import { tmpdir } from "node:os";
import { join } from "node:path";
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
  newProjectFromHeader,
  oneEntry,
  openEditor,
  pixel,
  renderedOk,
  rotateBy,
  sleep,
  snap,
  toClient,
  trackConsole,
  type Snap,
} from "./helpers.ts";

const INK = [17, 17, 17, 255];
const RED = [255, 0, 0, 255];
const WHITE = [255, 255, 255, 255];

const iconButton = (page: Page, label: string) => page.getByRole("button", { name: `Add ${label} icon`, exact: true });

async function setField(page: Page, id: string, value: string) {
  const input = page.locator(`#${id}`);
  await input.click();
  await input.fill(value);
  await input.press("Enter");
  await sleep(200);
}

async function dropIcon(page: Page, s: Snap, x: number, y: number, name: string) {
  const [cx, cy] = toClient(s, x, y);
  await page.evaluate(
    ({ cx, cy, name }) => {
      const dt = new DataTransfer();
      dt.setData("application/x-voicecanvas-icon", name);
      const target = document.querySelector("main[aria-label='Canvas workspace']")!;
      for (const type of ["dragover", "drop"]) target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, clientX: cx, clientY: cy, dataTransfer: dt }));
    },
    { cx, cy, name },
  );
  await sleep(400);
}

const icons = (page: Page) =>
  page.evaluate(async () => {
    const { useEditorStore } = await import("/src/store/editorStore.ts");
    const { flattenLeaves } = await import("/src/features/document/tree.ts");
    return flattenLeaves(useEditorStore.getState().document)
      .filter((o) => o.type === "icon")
      .map((o) => ({ id: o.id, icon: (o as { icon: string }).icon, color: (o as { color: string }).color, lineWeight: (o as { lineWeight: number }).lineWeight, name: o.name ?? null }));
  });

async function iconSuite(page: Page, tag: string, viewport: { width: number; height: number }, view?: { zoom: number; dx: number; dy: number }) {
  await page.setViewportSize(viewport);
  await openEditor(page);
  if (view) await applyView(page, view.zoom, view.dx, view.dy);

  // --- The Icons tab: catalog, search, Show more, no results
  await page.getByRole("tab", { name: "Icons" }).click();
  await page.locator("[aria-label='Icon results'] li[data-icon]").first().waitFor();
  const total = Number(((await page.locator("[aria-label='Icons'] [role='status']").textContent()) ?? "").split(" ")[0]);
  check(`${tag}: the library has the whole Lucide set`, total > 2000, String(total));
  check(`${tag}: 240 shown at first, with Show more`, (await page.locator("[aria-label='Icon results'] li[data-icon]").count()) === 240 && (await page.getByRole("button", { name: /^Show more/ }).count()) === 1);
  await page.getByRole("button", { name: /^Show more/ }).click();
  check(`${tag}: Show more adds 240`, (await page.locator("[aria-label='Icon results'] li[data-icon]").count()) === 480);
  await page.getByLabel("Search icons").fill("star");
  check(`${tag}: search "star": Star first`, (await page.locator("[aria-label='Icon results'] li[data-icon]").first().getAttribute("data-icon")) === "star");
  await page.getByLabel("Search icons").fill("unicornzzz");
  check(`${tag}: no results message`, ((await page.locator("[aria-label='Icons'] [role='status']").textContent()) ?? "").includes("No icons match"));
  await page.getByLabel("Search icons").fill("minus");

  // --- Click "minus": a 216 px icon centered, drawn in #111111
  let before = await snap(page);
  await iconButton(page, "Minus").click();
  await sleep(300);
  let s = await snap(page);
  oneEntry(`${tag}: add icon`, before, s, "icon.create");
  let model = await icons(page);
  const M = model[0].id;
  check(`${tag}: centered 216 px square, named "Minus"`, eq([s.objects[M].x, s.objects[M].y, s.objects[M].w, s.objects[M].h], [432, 432, 216, 216]) && model[0].name === "Minus" && renderedOk(s, M));
  check(`${tag}: the line is drawn at the center, the page above it is white`, eq(await pixel(page, 540, 540), INK) && eq(await pixel(page, 540, 526), WHITE));

  // --- Icon section: color and line weight (one icon.update each)
  await clickEmpty(page);
  await clickDoc(page, 540, 540);
  before = await snap(page);
  await setField(page, "icon-color", "#FF0000");
  s = await snap(page);
  oneEntry(`${tag}: recolor`, before, s, "icon.update");
  check(`${tag}: recolored red`, eq(await pixel(page, 540, 540), RED) && (await icons(page))[0].color === "#FF0000");
  before = s;
  await setField(page, "icon-weight", "4");
  s = await snap(page);
  oneEntry(`${tag}: line weight`, before, s, "icon.update");
  check(`${tag}: a heavier line covers the pixel above the center`, eq(await pixel(page, 540, 526), RED) && (await icons(page))[0].lineWeight === 4);
  check(`${tag}: no Fill or Stroke section for an icon`, (await page.locator("aside[aria-label='Properties'] h2", { hasText: /^(Fill|Stroke)$/ }).count()) === 0);

  // --- Drag an icon onto the canvas: placed at the drop point
  before = await snap(page);
  await dropIcon(page, before, 200, 200, "heart");
  s = await snap(page);
  model = await icons(page);
  const H = model.find((icon) => icon.icon === "heart")!.id;
  oneEntry(`${tag}: drop icon`, before, s, "icon.create");
  check(`${tag}: dropped icon centered on the drop point`, near(s.objects[H].x + 108, 200, 0.5 / s.scale + 0.01) && near(s.objects[H].y + 108, 200, 0.5 / s.scale + 0.01));

  // --- Gestures: corner resize keeps proportions, drag, rotate
  await clickEmpty(page);
  await clickDoc(page, 540, 540);
  before = await snap(page);
  {
    const from = await activeHandleClient(page, "br");
    await mouseDrag(page, from, [from[0] + 60, from[1] + 20]);
    s = await snap(page);
    oneEntry(`${tag}: corner resize`, before, s, "object.resize");
    check(`${tag}: corner keeps the square`, s.objects[M].w > 216 && near(s.objects[M].w, s.objects[M].h, 0.02) && renderedOk(s, M), `${f2(s.objects[M].w)}x${f2(s.objects[M].h)}`);
  }
  before = s;
  {
    const from = toClient(before, ...center(before.objects[M]));
    await mouseDrag(page, from, [from[0] + 40, from[1] + 50]);
    s = await snap(page);
    oneEntry(`${tag}: drag icon`, before, s, "object.move");
    check(`${tag}: drag: rendered = model, line still at the center`, renderedOk(s, M) && eq(await pixel(page, ...center(s.objects[M])), RED));
  }
  before = s;
  await rotateBy(page, M, 45);
  s = await snap(page);
  oneEntry(`${tag}: rotate icon`, before, s, "object.rotate");
  check(`${tag}: rotate: rendered = model`, s.objects[M].r > 30 && renderedOk(s, M) && eq(await pixel(page, ...center(s.objects[M])), RED));

  // --- A group's icon follows the group's recolor
  await clickEmpty(page);
  await clickDoc(page, ...center(s.objects[M]));
  await clickDoc(page, ...center(s.objects[H]), ["Shift"]);
  await page.keyboard.press("Control+g");
  await sleep(200);
  before = await snap(page);
  await setField(page, "icon-color", "#0000FF");
  s = await snap(page);
  oneEntry(`${tag}: recolor group`, before, s, "icon.update");
  check(`${tag}: both icons in the group recolored`, (await icons(page)).every((icon) => icon.color === "#0000FF"));

  // --- Save -> New -> Open keeps the icons; undo/redo
  const final = await snap(page);
  const finalIcons = await icons(page);
  const [download] = await Promise.all([page.waitForEvent("download"), page.keyboard.press("Control+s")]);
  const path = join(tmpdir(), `vc-icons-${tag.replace(/\W/g, "")}-${Date.now()}.vcanvas`);
  await download.saveAs(path);
  await newProjectFromHeader(page);
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.keyboard.press("Control+o")]);
  await chooser.setFiles(path);
  await sleep(500);
  s = await snap(page);
  check(`${tag}: Open keeps the icons and their pixels`, eq(await icons(page), finalIcons) && eq(s.objects, final.objects) && eq(await pixel(page, ...center(s.objects[M])), [0, 0, 255, 255]));
  // Fresh history after Open: undo/redo one restyle there.
  await clickEmpty(page);
  await clickDoc(page, ...center(s.objects[M]));
  before = await snap(page);
  await setField(page, "icon-color", "#00AA00");
  await page.keyboard.press("Control+z");
  await sleep(150);
  check(`${tag}: undo restores the color`, eq(await icons(page), finalIcons));
  await page.keyboard.press("Control+Shift+Z");
  await sleep(150);
  check(`${tag}: redo applies it again`, (await icons(page)).every((icon) => icon.color === "#00AA00"));
}

test("icons: library, search, add, restyle, drop, gestures, groups, save/open, undo", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "showSaveFilePicker", { value: undefined, configurable: true });
    Object.defineProperty(window, "showOpenFilePicker", { value: undefined, configurable: true });
  });
  const log = trackConsole(page);
  await iconSuite(page, "zoom A", { width: 1440, height: 900 });
  await iconSuite(page, "zoom B", { width: 1100, height: 700 });
  await iconSuite(page, "zoom C (175%, panned)", { width: 2560, height: 2000 }, { zoom: 1.75, dx: -40.5, dy: 17.25 });
  checkConsoleClean(log);
});
