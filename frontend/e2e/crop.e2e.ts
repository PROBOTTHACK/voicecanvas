/**
 * Image cropping (EX-12b). A 400x200 test image: left half red, right half
 * blue. Double-click opens crop mode (ghost + frame); dragging the frame's
 * right handle to the middle and pressing Enter is one `image.crop` that
 * keeps the left half exactly in place (pixels: red stays, blue is gone).
 * Dragging inside the frame moves the crop window (Done applies). Escape
 * cancels. Reset crop shows the whole image again around the kept part. A
 * rotated image keeps its content in place. A locked image can't be
 * cropped; a click outside applies. Save -> Open keeps the crop. Undo/redo.
 */
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type Page } from "@playwright/test";
import { applyView, check, checkConsoleClean, clickDoc, clickEmpty, eq, mouseDrag, near, newProjectFromHeader, oneEntry, openEditor, pixel, renderedOk, setLocked, sleep, snap, toClient, trackConsole, type ClientPoint, type Snap } from "./helpers.ts";

const RED = [255, 0, 0, 255];
const BLUE = [0, 0, 255, 255];
const WHITE = [255, 255, 255, 255];

const session = (page: Page) => page.evaluate(() => window.__voicecanvasDebug__!.cropSession());
const cropOf = (page: Page, id: string) =>
  page.evaluate(async (id) => {
    const { useEditorStore } = await import("/src/store/editorStore.ts");
    const { findLeaf } = await import("/src/features/document/tree.ts");
    const image = findLeaf(useEditorStore.getState().document, id);
    return image && image.type === "image" ? (image.crop ?? null) : undefined;
  }, id);

/** Client point of a crop frame handle. */
async function cropHandle(page: Page, key: string): Promise<ClientPoint> {
  return page.evaluate((key) => {
    const p = window.__voicecanvasDebug__!.cropHandlePoints()![key];
    const canvas = document.querySelector("canvas.upper-canvas")!.getBoundingClientRect();
    return [Math.round(canvas.left + p.x), Math.round(canvas.top + p.y)] as [number, number];
  }, key);
}

async function doubleClickDoc(page: Page, s: Snap, x: number, y: number) {
  const [cx, cy] = toClient(s, x, y);
  await page.mouse.dblclick(cx, cy);
  await sleep(150);
}

async function cropSuite(page: Page, tag: string, viewport: { width: number; height: number }, view?: { zoom: number; dx: number; dy: number }) {
  await page.setViewportSize(viewport);
  await openEditor(page);
  if (view) await applyView(page, view.zoom, view.dx, view.dy);
  // The image, through the real command (400x200 at its natural size, centered: x 340..740, y 440..640).
  const I = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 400;
    canvas.height = 200;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#FF0000";
    ctx.fillRect(0, 0, 200, 200);
    ctx.fillStyle = "#0000FF";
    ctx.fillRect(200, 0, 200, 200);
    const { dispatchCommand } = await import("/src/features/commands/dispatch.ts");
    const result = dispatchCommand({
      command: { operation: "image.create", parameters: { asset: { name: "halves", mime: "image/png", dataUrl: canvas.toDataURL("image/png"), width: 400, height: 200 } } },
      origin: "ui",
    });
    return result.targetIds[0];
  });
  await sleep(400);
  let s = await snap(page);
  check(`${tag}: test image red | blue`, eq(await pixel(page, 440, 540), RED) && eq(await pixel(page, 640, 540), BLUE));

  // --- Double-click: crop mode
  await clickEmpty(page);
  await clickDoc(page, 540, 540);
  await doubleClickDoc(page, s, 540, 540);
  let cs = await session(page);
  check(`${tag}: double-click opens crop mode on the image`, cs?.objectId === I && eq(cs.crop, { x: 0, y: 0, width: 400, height: 200 }), JSON.stringify(cs));
  check(`${tag}: Properties shows Done / Cancel`, (await page.getByRole("button", { name: "Done", exact: true }).count()) === 1);

  // --- Right handle to the middle, Enter: one image.crop, left half kept in place
  let before = await snap(page);
  {
    const from = await cropHandle(page, "mr");
    const to = toClient(before, 540, 540);
    await mouseDrag(page, from, [to[0], from[1]]);
    cs = await session(page);
    check(`${tag}: dragging the handle changes the frame live (still cropping)`, cs !== null && near(cs.crop.width, 200, 1 / before.scale + 0.02), JSON.stringify(cs?.crop));
    await page.keyboard.press("Enter");
    await sleep(200);
  }
  s = await snap(page);
  oneEntry(`${tag}: crop applied`, before, s, "image.crop");
  let crop = await cropOf(page, I);
  check(`${tag}: crop = the left half of the source`, crop !== null && crop !== undefined && crop.x === 0 && crop.y === 0 && near(crop.width, 200, 1 / s.scale + 0.02) && crop.height === 200, JSON.stringify(crop));
  check(`${tag}: box: left edge unchanged, half as wide`, s.objects[I].x === 340 && near(s.objects[I].w, crop!.width, 1e-6) && s.objects[I].h === 200, JSON.stringify(s.objects[I]));
  check(`${tag}: pixels: red kept, blue gone (page white)`, eq(await pixel(page, 440, 540), RED) && eq(await pixel(page, 680, 540), WHITE) && renderedOk(s, I));
  check(`${tag}: crop mode ended`, (await session(page)) === null && eq(s.selected, [I]));

  // --- Drag inside the frame: the crop window moves over the image; Done applies
  await doubleClickDoc(page, s, s.objects[I].x + 100, 540);
  before = await snap(page);
  {
    const from = toClient(before, before.objects[I].x + 100, 540);
    await mouseDrag(page, from, [from[0] + Math.round(100 * before.scale), from[1]]);
    await page.getByRole("button", { name: "Done", exact: true }).click();
    await sleep(200);
  }
  s = await snap(page);
  oneEntry(`${tag}: moved crop window`, before, s, "image.crop");
  crop = await cropOf(page, I);
  const cx = s.objects[I].x;
  check(`${tag}: window moved right by about 100 source px`, crop !== null && crop !== undefined && near(crop.x, 100, 2) && near(crop.width, 200, 1), JSON.stringify(crop));
  check(`${tag}: pixels follow: red then blue inside the box`, eq(await pixel(page, cx + 50, 540), RED) && eq(await pixel(page, cx + 150, 540), BLUE));

  // --- Escape cancels (nothing recorded)
  await doubleClickDoc(page, s, s.objects[I].x + 100, 540);
  before = await snap(page);
  {
    const from = await cropHandle(page, "ml");
    await mouseDrag(page, from, [from[0] + 40, from[1]]);
    await page.keyboard.press("Escape");
    await sleep(150);
  }
  s = await snap(page);
  check(`${tag}: Escape cancels: no entry, image unchanged, temporary objects gone`, s.past === before.past && eq(s.objects[I], before.objects[I]) && (await session(page)) === null && eq(await page.evaluate(() => window.__voicecanvasDebug__!.renderedObjectIds()), [I]));
  check(`${tag}: Escape kept the image selected`, eq(s.selected, [I]));

  // --- Reset crop: the whole image again, around the kept part
  before = s;
  await page.getByRole("button", { name: "Reset crop", exact: true }).click();
  await sleep(200);
  s = await snap(page);
  oneEntry(`${tag}: reset crop`, before, s, "image.crop");
  check(`${tag}: reset: no crop, full box with the content in place`, (await cropOf(page, I)) === null && near(s.objects[I].w, 400, 1e-6) && near(s.objects[I].x, before.objects[I].x - crop!.x, 0.02));
  check(`${tag}: reset: both halves drawn again`, eq(await pixel(page, s.objects[I].x + 100, 540), RED) && eq(await pixel(page, s.objects[I].x + 300, 540), BLUE));

  // --- A rotated image keeps its content in place
  await page.evaluate(async (id) => {
    const { dispatchCommand } = await import("/src/features/commands/dispatch.ts");
    const { findLeaf } = await import("/src/features/document/tree.ts");
    const { useEditorStore } = await import("/src/store/editorStore.ts");
    const image = findLeaf(useEditorStore.getState().document, id)!;
    dispatchCommand({ command: { operation: "object.move", parameters: { objectIds: [id], dx: 340 - image.x, dy: 0 } }, origin: "ui" });
    dispatchCommand({ command: { operation: "object.rotate", parameters: { objectId: id, rotation: 90 } }, origin: "ui" });
  }, I);
  await sleep(200);
  s = await snap(page);
  // Rotated 90° about (540, 540): the red half is above the center, the blue half below.
  check(`${tag}: rotated image: red above, blue below`, eq(await pixel(page, 540, 440), RED) && eq(await pixel(page, 540, 640), BLUE));
  await clickEmpty(page);
  await clickDoc(page, 540, 440);
  await doubleClickDoc(page, s, 540, 440);
  before = await snap(page);
  {
    // The frame's right edge (in the image's own frame) is now at the bottom.
    const from = await cropHandle(page, "mr");
    const to = toClient(before, 540, 540);
    await mouseDrag(page, from, [from[0], to[1]]);
    await page.keyboard.press("Enter");
    await sleep(200);
  }
  s = await snap(page);
  oneEntry(`${tag}: crop of a rotated image`, before, s, "image.crop");
  check(`${tag}: rotated crop: the red half stays where it was, the blue half is gone`, eq(await pixel(page, 540, 440), RED) && eq(await pixel(page, 540, 660), WHITE) && renderedOk(s, I), JSON.stringify(await cropOf(page, I)));

  // --- Locked: no crop; a click outside applies a crop
  await setLocked(page, I, true);
  await clickEmpty(page);
  await clickDoc(page, 540, 440);
  check(`${tag}: a locked image's Crop button is disabled`, await page.getByRole("button", { name: "Crop", exact: true }).isDisabled());
  await doubleClickDoc(page, s, 540, 440);
  check(`${tag}: double-click doesn't crop a locked image`, (await session(page)) === null);
  await setLocked(page, I, false);
  await clickEmpty(page);
  await clickDoc(page, 540, 440);
  await doubleClickDoc(page, s, 540, 440);
  before = await snap(page);
  {
    const from = await cropHandle(page, "ml");
    const to = toClient(before, 540, 400);
    await mouseDrag(page, from, [from[0], to[1]]);
    await clickEmpty(page);
  }
  await sleep(200);
  s = await snap(page);
  oneEntry(`${tag}: a click outside applies the crop`, before, s, "image.crop");
  check(`${tag}: and ends crop mode`, (await session(page)) === null);

  // --- Save -> New -> Open keeps the crop; undo/redo
  const final = await snap(page);
  const finalCrop = await cropOf(page, I);
  const [download] = await Promise.all([page.waitForEvent("download"), page.keyboard.press("Control+s")]);
  const path = join(tmpdir(), `vc-crop-${tag.replace(/\W/g, "")}-${Date.now()}.vcanvas`);
  await download.saveAs(path);
  await newProjectFromHeader(page);
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.keyboard.press("Control+o")]);
  await chooser.setFiles(path);
  await sleep(500);
  s = await snap(page);
  check(`${tag}: Open keeps the crop and its pixels`, eq(await cropOf(page, I), finalCrop) && eq(s.objects[I], final.objects[I]) && eq(await pixel(page, 540, 440), RED) && eq(await pixel(page, 540, 660), WHITE));
  // Opening starts a fresh history: undo/redo a Reset crop on the opened image.
  await clickEmpty(page);
  await clickDoc(page, 540, 440);
  before = await snap(page);
  await page.getByRole("button", { name: "Reset crop", exact: true }).click();
  await sleep(150);
  oneEntry(`${tag}: reset after open`, before, await snap(page), "image.crop");
  await page.keyboard.press("Control+z");
  await sleep(150);
  check(`${tag}: undo restores the crop exactly`, eq(await cropOf(page, I), finalCrop) && eq((await snap(page)).objects[I], final.objects[I]));
  await page.keyboard.press("Control+Shift+Z");
  await sleep(150);
  check(`${tag}: redo resets it again`, (await cropOf(page, I)) === null);
}

test("cropping: crop mode, handles, move, Escape, reset, rotated, locked, click outside, save/open, undo", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "showSaveFilePicker", { value: undefined, configurable: true });
    Object.defineProperty(window, "showOpenFilePicker", { value: undefined, configurable: true });
  });
  const log = trackConsole(page);
  await cropSuite(page, "zoom A", { width: 1440, height: 900 });
  await cropSuite(page, "zoom B", { width: 1100, height: 700 });
  await cropSuite(page, "zoom C (175%, panned)", { width: 2560, height: 2000 }, { zoom: 1.75, dx: -40.5, dy: 17.25 });
  checkConsoleClean(log);
});
