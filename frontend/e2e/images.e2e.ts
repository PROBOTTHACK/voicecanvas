/**
 * Images from the device (EX-12a). Upload through the Uploads panel (a
 * thumbnail appears), click it to add the image centered with its
 * proportions (pixels show it), drop a thumbnail or a file on the canvas
 * (placed at the drop point), paste an image (centered). An image moves,
 * resizes (corners keep proportions, edges stretch), rotates and flips with
 * one command each, rendered = model; "Original size" resets it. Wrong
 * types and too-large files are refused; a used upload can't be removed. A
 * huge image is scaled down to 4096 px. Save + Open and a reload keep the
 * images. Undo/redo all the way.
 */
import { readFile } from "node:fs/promises";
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

const RED = [255, 0, 0, 255];

/** A solid-color image file made in the page (canvas -> PNG/JPEG), as a buffer for `setInputFiles`. */
async function makeImage(page: Page, width: number, height: number, color: string, mime: "image/png" | "image/jpeg") {
  const base64 = await page.evaluate(
    ([w, h, c, m]) => {
      const canvas = document.createElement("canvas");
      canvas.width = w as number;
      canvas.height = h as number;
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = c as string;
      ctx.fillRect(0, 0, w as number, h as number);
      return canvas.toDataURL(m as string, 1).split(",")[1];
    },
    [width, height, color, mime] as const,
  );
  return Buffer.from(base64, "base64");
}

const images = (page: Page) =>
  page.evaluate(async () => {
    const { useEditorStore } = await import("/src/store/editorStore.ts");
    const tree = await import("/src/features/document/tree.ts");
    const d = useEditorStore.getState().document;
    return {
      objects: tree.flattenLeaves(d).filter((o) => o.type === "image").map((o) => ({ id: o.id, assetId: (o as { assetId: string }).assetId, name: o.name ?? null })),
      assets: Object.values(d.assets).map((a) => ({ id: a.id, name: a.name, mime: a.mime, width: a.width, height: a.height })),
    };
  });

/** Dispatches a drop of `items` at document point (x, y): files (base64 + type) or an Uploads asset ID. */
async function dropAt(page: Page, s: Snap, x: number, y: number, payload: { files?: { name: string; type: string; base64: string }[]; assetId?: string }) {
  const [cx, cy] = toClient(s, x, y);
  await page.evaluate(
    ({ cx, cy, payload }) => {
      const dt = new DataTransfer();
      for (const f of payload.files ?? []) {
        const bytes = Uint8Array.from(atob(f.base64), (ch) => ch.charCodeAt(0));
        dt.items.add(new File([bytes], f.name, { type: f.type }));
      }
      if (payload.assetId) dt.setData("application/x-voicecanvas-asset", payload.assetId);
      const target = document.querySelector("main[aria-label='Canvas workspace']")!;
      for (const type of ["dragover", "drop"]) target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, clientX: cx, clientY: cy, dataTransfer: dt }));
    },
    { cx, cy, payload },
  );
  await sleep(500);
}

/** Deletes an object through the dispatcher (an inserted image isn't selected, so Delete wouldn't reach it). */
const remove = (page: Page, id: string) =>
  page.evaluate(async (id) => {
    const { dispatchCommand } = await import("/src/features/commands/dispatch.ts");
    dispatchCommand({ command: { operation: "object.delete", parameters: { objectIds: [id] } }, origin: "ui" });
  }, id);

async function imageSuite(page: Page, tag: string, viewport: { width: number; height: number }, view?: { zoom: number; dx: number; dy: number }) {
  await page.setViewportSize(viewport);
  await openEditor(page);
  if (view) await applyView(page, view.zoom, view.dx, view.dy);
  const start = await snap(page);
  const redPng = await makeImage(page, 400, 200, "#FF0000", "image/png");
  const greenJpg = await makeImage(page, 300, 300, "rgb(0,200,0)", "image/jpeg");
  await page.getByRole("tab", { name: "Uploads" }).click();

  // --- Upload through the panel: thumbnail, no object yet
  let before = await snap(page);
  await page.getByLabel("Choose images to upload").setInputFiles({ name: "red.png", mimeType: "image/png", buffer: redPng });
  await sleep(500);
  let s = await snap(page);
  let model = await images(page);
  oneEntry(`${tag}: upload`, before, s, "image.create");
  check(`${tag}: upload: one asset, one image named after the file`, model.assets.length === 1 && model.objects.length === 1 && model.objects[0].name === "red", JSON.stringify(model));
  check(`${tag}: upload: a thumbnail in the panel`, (await page.locator("[aria-label='Uploaded images'] li").count()) === 1);
  const R = model.objects[0].id;
  const asset = model.assets[0];
  check(`${tag}: upload: natural size and type kept`, asset.width === 400 && asset.height === 200 && asset.mime === "image/png");
  // Fitted within 60% of the 1080 page (648): 400x200 fits as is, centered.
  check(`${tag}: inserted centered at its natural size`, eq([s.objects[R].x, s.objects[R].y, s.objects[R].w, s.objects[R].h], [340, 440, 400, 200]), JSON.stringify(s.objects[R]));
  check(`${tag}: image pixels drawn`, eq(await pixel(page, ...center(s.objects[R])), RED) && renderedOk(s, R));

  // --- Click the thumbnail: the same image added again (one asset, two objects)
  before = s;
  await page.getByRole("button", { name: "Add red", exact: true }).click();
  await sleep(300);
  s = await snap(page);
  model = await images(page);
  oneEntry(`${tag}: thumbnail click`, before, s, "image.create");
  check(`${tag}: thumbnail click reuses the upload`, model.assets.length === 1 && model.objects.length === 2 && model.objects.every((o) => o.assetId === asset.id));
  const R2 = model.objects[1].id;
  await remove(page, R2);

  // --- Drop the thumbnail at a point; drop a file from the device at a point
  before = await snap(page);
  await dropAt(page, before, 250, 250, { assetId: asset.id });
  s = await snap(page);
  model = await images(page);
  const dropped = model.objects.at(-1)!.id;
  oneEntry(`${tag}: thumbnail drop`, before, s, "image.create");
  check(`${tag}: thumbnail drop: centered on the drop point`, near(s.objects[dropped].x + s.objects[dropped].w / 2, 250, 0.5 / s.scale + 0.01) && near(s.objects[dropped].y + s.objects[dropped].h / 2, 250, 0.5 / s.scale + 0.01) && dropped !== R2);
  before = s;
  await dropAt(page, s, 800, 800, { files: [{ name: "green.jpg", type: "image/jpeg", base64: greenJpg.toString("base64") }] });
  s = await snap(page);
  model = await images(page);
  const G = model.objects.at(-1)!.id;
  oneEntry(`${tag}: file drop`, before, s, "image.create");
  check(`${tag}: file drop: a new upload, placed at the drop point`, model.assets.length === 2 && near(s.objects[G].x + 150, 800, 0.5 / s.scale + 0.01) && near(s.objects[G].y + 150, 800, 0.5 / s.scale + 0.01));
  check(`${tag}: JPEG pixels drawn`, near((await pixel(page, ...center(s.objects[G])))[1], 200, 8) && (await pixel(page, ...center(s.objects[G])))[0] < 10);

  // --- Paste an image: centered
  before = s;
  await page.evaluate((b64) => {
    const dt = new DataTransfer();
    dt.items.add(new File([Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0))], "pasted.png", { type: "image/png" }));
    document.body.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: dt }));
  }, redPng.toString("base64"));
  await sleep(500);
  s = await snap(page);
  model = await images(page);
  const P = model.objects.at(-1)!.id;
  oneEntry(`${tag}: paste`, before, s, "image.create");
  check(`${tag}: paste: centered on the page`, eq([s.objects[P].x, s.objects[P].y], [340, 440]) && model.objects.at(-1)!.name === "pasted");
  await remove(page, P);

  // --- Gestures on an image: drag, corner (proportional), edge (stretch), rotate, flip
  await clickEmpty(page);
  s = await snap(page);
  await clickDoc(page, ...center(s.objects[R]));
  before = await snap(page);
  {
    const from = toClient(before, ...center(before.objects[R]));
    await mouseDrag(page, from, [from[0] + 50, from[1] + 30]);
    s = await snap(page);
    oneEntry(`${tag}: drag image`, before, s, "object.move");
    check(`${tag}: drag: moved, size kept, rendered = model`, s.objects[R].w === 400 && near(s.objects[R].x - before.objects[R].x, 50 / s.scale, 0.02) && renderedOk(s, R));
  }
  before = s;
  {
    const from = await activeHandleClient(page, "br");
    await mouseDrag(page, from, [from[0] + 60, from[1] + 10]);
    s = await snap(page);
    oneEntry(`${tag}: corner resize`, before, s, "object.resize");
    check(`${tag}: corner keeps the 2:1 proportions`, s.objects[R].w > 400 && near(s.objects[R].w / s.objects[R].h, 2, 0.01) && renderedOk(s, R), `${f2(s.objects[R].w)}x${f2(s.objects[R].h)}`);
  }
  before = s;
  {
    const from = await activeHandleClient(page, "mb");
    await mouseDrag(page, from, [from[0], from[1] + 40]);
    s = await snap(page);
    oneEntry(`${tag}: edge stretch`, before, s, "object.resize");
    check(`${tag}: edge stretches one way`, s.objects[R].w === before.objects[R].w && s.objects[R].h > before.objects[R].h && renderedOk(s, R));
  }
  await page.getByRole("button", { name: "Original size", exact: true }).click();
  await sleep(150);
  s = await snap(page);
  check(`${tag}: Original size resets to 400x200, top-left kept`, s.objects[R].w === 400 && s.objects[R].h === 200 && s.objects[R].x === before.objects[R].x && s.objects[R].y === before.objects[R].y);
  before = s;
  await rotateBy(page, R, 30);
  s = await snap(page);
  oneEntry(`${tag}: rotate image`, before, s, "object.rotate");
  check(`${tag}: rotate: rendered = model`, s.objects[R].r > 20 && renderedOk(s, R) && eq(await pixel(page, ...center(s.objects[R])), RED));
  before = s;
  await page.getByRole("button", { name: "Flip horizontal", exact: true }).click();
  await sleep(150);
  s = await snap(page);
  oneEntry(`${tag}: flip image`, before, s, "object.flip");
  check(`${tag}: flip: rendered = model`, s.objects[R].fx === true && renderedOk(s, R));
  check(`${tag}: no Fill or Stroke section for an image`, (await page.locator("aside[aria-label='Properties'] h2", { hasText: /^(Fill|Stroke)$/ }).count()) === 0);

  // --- Refusals: wrong type, too large; a used upload can't be removed
  await page.getByLabel("Choose images to upload").setInputFiles([
    { name: "photo.bmp", mimeType: "image/bmp", buffer: Buffer.from("BM") },
    { name: "huge.png", mimeType: "image/png", buffer: Buffer.alloc(11 * 1024 * 1024) },
  ]);
  await sleep(400);
  const alert = (await page.locator("[aria-label='Uploads'] [role='alert']").textContent()) ?? "";
  check(`${tag}: wrong type and too-large files refused with messages`, alert.includes("photo.bmp isn't a supported image") && alert.includes("huge.png is too large (limit 10 MB)"), alert);
  await page.getByRole("button", { name: "Dismiss", exact: true }).click();
  await page.getByRole("button", { name: "Remove red from uploads", exact: true }).click();
  await sleep(150);
  {
    const refusal = (await page.locator("[aria-label='Uploads'] [role='alert']").textContent()) ?? "(no message)";
    const count = (await images(page)).assets.length;
    check(`${tag}: removing a used upload is refused`, refusal.includes("This image is used in the design.") && count === 3, `${refusal} / ${count} uploads`);
  }

  // --- A huge image is scaled down to 4096 px
  const wide = await makeImage(page, 5000, 100, "#0000FF", "image/png");
  await page.getByLabel("Choose images to upload").setInputFiles({ name: "wide.png", mimeType: "image/png", buffer: wide });
  await sleep(800);
  model = await images(page);
  const wideAsset = model.assets.find((a) => a.name === "wide")!;
  check(`${tag}: a 5000 px image is stored at 4096 px, proportions kept`, wideAsset?.width === 4096 && wideAsset.height === 82, JSON.stringify(wideAsset));
  s = await snap(page);
  const W = model.objects.at(-1)!.id;
  check(`${tag}: and inserted fitted within 60% of the page`, near(s.objects[W].w, 648, 0.01));

  // --- Undo all, redo all
  const final = await snap(page);
  const finalModel = await images(page);
  while ((await snap(page)).past > start.past) await page.keyboard.press("Control+z");
  await sleep(200);
  check(`${tag}: undo back to the start: no images, no uploads`, eq(await images(page), { objects: [], assets: [] }));
  while ((await snap(page)).future > 0) await page.keyboard.press("Control+Shift+Z");
  await sleep(300);
  s = await snap(page);
  check(`${tag}: redo everything: same images and uploads`, eq(await images(page), finalModel) && eq(s.objects, final.objects) && renderedOk(s, R));

  // --- Save, reload (autosave), New, Open: the images survive
  const [download] = await Promise.all([page.waitForEvent("download"), page.keyboard.press("Control+s")]);
  const path = join(tmpdir(), `vc-images-${tag.replace(/\W/g, "")}-${Date.now()}.vcanvas`);
  await download.saveAs(path);
  const file = JSON.parse(await readFile(path, "utf8"));
  check(`${tag}: the saved file holds the uploads`, file.version === 2 && Object.keys(file.document.assets).length === 4);
  await sleep(1200);
  await page.reload();
  await page.waitForFunction(() => window.__voicecanvasDebug__ !== undefined);
  if (view) await applyView(page, view.zoom, view.dx, view.dy);
  await sleep(500);
  s = await snap(page);
  check(`${tag}: after a reload the images are back and drawn`, eq(await images(page), finalModel) && eq(await pixel(page, s.objects[G].x + 150, s.objects[G].y + 150).then((p) => p[1] > 150), true));
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "New project", exact: true }).click();
  await sleep(150);
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.keyboard.press("Control+o")]);
  await chooser.setFiles(path);
  await sleep(600);
  s = await snap(page);
  check(`${tag}: Open restores the images with their pixels`, eq(await images(page), finalModel) && renderedOk(s, R) && (await pixel(page, s.objects[G].x + 150, s.objects[G].y + 150))[1] > 150);
}

test("images: upload, insert, drop, paste, edit, limits, undo/redo, save/open", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "showSaveFilePicker", { value: undefined, configurable: true });
    Object.defineProperty(window, "showOpenFilePicker", { value: undefined, configurable: true });
  });
  const log = trackConsole(page);
  await imageSuite(page, "zoom A", { width: 1440, height: 900 });
  await imageSuite(page, "zoom B", { width: 1100, height: 700 });
  await imageSuite(page, "zoom C (175%, panned)", { width: 2560, height: 2000 }, { zoom: 1.75, dx: -40.5, dy: 17.25 });
  checkConsoleClean(log);
});
