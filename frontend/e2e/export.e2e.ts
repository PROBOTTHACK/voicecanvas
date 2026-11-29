/**
 * Export (EX-14). A page with every kind of object (rectangle, star, line,
 * drawing, text, cropped image, icon, a rotated shape, one reaching past the
 * page edge, a hidden object and a hidden group) while an object is selected.
 * PNG 1x/2x, transparent PNG, JPG and SVG are exported through the Export
 * panel; each file is decoded in the page and sampled at document points:
 * equal to the on-screen render, no selection handles, nothing hidden, cut at
 * the page edge. SVG keeps vectors, the crop and the fonts. Export changes no
 * history or save status. At three views (the export ignores zoom and pan).
 */
import { readFileSync } from "node:fs";
import { test, type Page } from "@playwright/test";
import { applyView, check, checkConsoleClean, eq, openEditor, pixel, select, sleep, snap, trackConsole } from "./helpers.ts";

const BG = [245, 245, 220, 255];
const GREEN = [34, 197, 94, 255];

type Point = [number, number];
interface Decoded {
  width: number;
  height: number;
  samples: number[][];
  /** Dark pixels in the text's box. */
  ink: number;
}

/** Builds the scene through the dispatcher; returns the ids that matter. */
async function buildScene(page: Page) {
  return page.evaluate(async () => {
    const { dispatchCommand } = await import("/src/features/commands/dispatch.ts");
    const { useEditorStore } = await import("/src/store/editorStore.ts");
    const { LUCIDE_CATALOG } = await import("/src/features/icons/lucideCatalog.ts");
    const run = (operation: string, parameters: unknown) => {
      const result = dispatchCommand({ command: { operation, parameters }, origin: "ui" } as never);
      if (result.status !== "success") throw new Error(`${operation}: ${result.message}`);
    };
    const last = () => useEditorStore.getState().document.objects.at(-1)!.id;
    const add = (operation: string, parameters: unknown) => (run(operation, parameters), last());

    // A 100 x 100 image: left half red, right half blue.
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 100;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#FF0000";
    ctx.fillRect(0, 0, 50, 100);
    ctx.fillStyle = "#0000FF";
    ctx.fillRect(50, 0, 50, 100);

    run("document.set_background", { color: "#F5F5DC" });
    run("document.rename", { name: "Export: test/1" });
    const rect = add("shape.create", { shape: "rectangle", x: 100, y: 100, width: 200, height: 200 });
    run("object.change_fill", { objectIds: [rect], fill: "#22C55E" });
    const star = add("shape.create", { shape: "star", x: 400, y: 100, width: 200, height: 200 });
    run("object.change_fill", { objectIds: [star], fill: "#A855F7" });
    const line = add("shape.create", { shape: "line", x1: 100, y1: 420, x2: 400, y2: 420 });
    run("object.change_stroke", { objectIds: [line], stroke: "#E11D48", strokeWidth: 12 });
    const path = add("shape.create", { shape: "path", vertices: [[100, 520], [250, 521], [400, 520]], stroke: "#10B981", strokeWidth: 12 });
    const text = add("text.create", { text: "Export", x: 480, y: 380, width: 360, fontSize: 96, fill: "#000000", fontFamily: "Lora Variable", fontWeight: 700 });
    const image = add("image.create", { asset: { name: "halves.png", mime: "image/png", dataUrl: canvas.toDataURL("image/png"), width: 100, height: 100 }, x: 700, y: 100, width: 200, height: 200 });
    run("image.crop", { objectId: image, crop: { x: 50, y: 0, width: 50, height: 100 } });
    const minus = LUCIDE_CATALOG.find((icon) => icon.name === "minus")!;
    const icon = add("icon.create", { icon: "minus", nodes: minus.nodes, x: 800, y: 600, size: 216 });
    run("icon.update", { objectIds: [icon], lineWeight: 4 });
    const rotated = add("shape.create", { shape: "rectangle", x: 400, y: 700, width: 200, height: 100, rotation: 45 });
    run("object.change_fill", { objectIds: [rotated], fill: "#0EA5E9" });
    const edge = add("shape.create", { shape: "rectangle", x: 980, y: 980, width: 200, height: 200 });
    run("object.change_fill", { objectIds: [edge], fill: "#F97316" });
    const hidden = add("shape.create", { shape: "rectangle", x: 100, y: 700, width: 200, height: 200 });
    run("object.change_fill", { objectIds: [hidden], fill: "#FF00FF" });
    run("object.set_visible", { objectIds: [hidden], visible: false });
    const inGroupA = add("shape.create", { shape: "rectangle", x: 700, y: 850, width: 60, height: 60 });
    const inGroupB = add("shape.create", { shape: "rectangle", x: 780, y: 850, width: 60, height: 60 });
    run("object.change_fill", { objectIds: [inGroupA, inGroupB], fill: "#FF00FF" });
    const group = add("group.create", { objectIds: [inGroupA, inGroupB] });
    run("object.set_visible", { objectIds: [group], visible: false });
    const doc = useEditorStore.getState().document;
    const box = (id: string) => {
      const o = doc.objects.find((object) => object.id === id) as { x: number; y: number; width: number; height: number };
      return { x: o.x, y: o.y, w: o.width, h: o.height };
    };
    return { rect, star, line, path, text, image, icon, rotated, edge, textBox: box(text), imageBox: box(image) };
  });
}

/** Decodes an exported file in the page: size, the RGBA at document points (scaled), ink in a box. */
async function decode(page: Page, file: string, mime: string, points: Point[], textBox: { x: number; y: number; w: number; h: number }, docSize = 1080): Promise<Decoded> {
  const base64 = readFileSync(file).toString("base64");
  return page.evaluate(
    async ({ base64, mime, points, textBox, docSize }) => {
      const image = new Image();
      image.src = `data:${mime};base64,${base64}`;
      await image.decode();
      const width = image.naturalWidth;
      const height = image.naturalHeight;
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(image, 0, 0, width, height);
      const k = width / docSize;
      const samples = points.map(([x, y]) => [...ctx.getImageData(Math.floor(x * k), Math.floor(y * k), 1, 1).data]);
      const data = ctx.getImageData(Math.floor(textBox.x * k), Math.floor(textBox.y * k), Math.ceil(textBox.w * k), Math.ceil(textBox.h * k)).data;
      let ink = 0;
      for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 200 && data[i] < 80 && data[i + 1] < 80 && data[i + 2] < 80) ink++;
      return { width, height, samples, ink: ink / (k * k) };
    },
    { base64, mime, points, textBox, docSize },
  );
}

const close = (a: number[], b: number[], tolerance: number) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= tolerance);

/** Opens the panel, picks the options, exports; returns the downloaded file's path and name. */
async function exportFile(page: Page, format: "PNG" | "JPG" | "SVG", { size, transparent }: { size?: "1×" | "2×" | "3×"; transparent?: boolean } = {}) {
  const dialog = page.getByRole("dialog", { name: "Export" });
  if (!(await dialog.isVisible())) await page.locator("header").getByRole("button", { name: "Export", exact: true }).click();
  await dialog.getByRole("radio", { name: format }).click();
  if (size) await dialog.getByRole("radio", { name: size }).click();
  if (transparent !== undefined) {
    const box = dialog.getByLabel("Transparent background");
    if ((await box.isChecked()) !== transparent) await box.click();
  }
  const [download] = await Promise.all([page.waitForEvent("download"), dialog.getByRole("button", { name: "Export", exact: true }).click()]);
  await page.getByRole("dialog", { name: "Export" }).waitFor({ state: "hidden" });
  return { path: (await download.path())!, name: download.suggestedFilename() };
}

async function exportSuite(page: Page, tag: string, viewport: { width: number; height: number }, view?: { zoom: number; dx: number; dy: number }) {
  await page.setViewportSize(viewport);
  await openEditor(page);
  const ids = await buildScene(page);
  if (view) await applyView(page, view.zoom, view.dx, view.dy);
  await sleep(500);
  await select(page, ids.rect);
  await sleep(200);

  const img = ids.imageBox;
  const points: Record<string, Point> = {
    background: [50, 50],
    rect: [200, 200],
    star: [500, 200],
    line: [250, 420],
    path: [250, 520],
    imageCenter: [img.x + img.w / 2, img.y + img.h / 2],
    imageLeft: [img.x + 4, img.y + img.h / 2],
    icon: [908, 708],
    rotated: [500, 750],
    edge: [1060, 1060],
    hidden: [200, 800],
    hiddenGroup: [730, 880],
    handle: [99, 99],
  };
  const names = Object.keys(points);
  const list = names.map((name) => points[name]);
  const at = (d: Decoded, name: string) => d.samples[names.indexOf(name)];
  const screen: Record<string, number[]> = {};
  for (const name of names) screen[name] = await pixel(page, ...points[name]);
  check(`${tag}: on screen the selected rectangle shows its handle`, !eq(screen.handle, BG), JSON.stringify(screen.handle));

  const before = await snap(page);
  const saveStatus = await page.locator("[data-save-status]").getAttribute("data-save-status");

  // --- PNG 1x: page size, same pixels as the canvas, no handles, nothing hidden
  const png1 = await exportFile(page, "PNG", { size: "1×", transparent: false });
  check(`${tag}: file named after the project`, png1.name === "Export test 1.png", png1.name);
  const p1 = await decode(page, png1.path, "image/png", list, ids.textBox);
  check(`${tag}: PNG 1x is 1080 x 1080`, p1.width === 1080 && p1.height === 1080, `${p1.width}x${p1.height}`);
  const interior = ["background", "rect", "star", "line", "path", "imageCenter", "imageLeft", "icon", "rotated", "edge"];
  const mismatched = interior.filter((name) => !close(at(p1, name), screen[name], 3));
  check(`${tag}: PNG pixels = on-screen render`, mismatched.length === 0, mismatched.map((n) => `${n} ${at(p1, n)} vs ${screen[n]}`).join("; "));
  check(`${tag}: the crop shows the right (blue) half`, close(at(p1, "imageLeft"), [0, 0, 255, 255], 3) && close(at(p1, "imageCenter"), [0, 0, 255, 255], 3));
  check(`${tag}: no selection handle in the file`, eq(at(p1, "handle"), BG));
  check(`${tag}: hidden object and hidden group left out`, eq(at(p1, "hidden"), BG) && eq(at(p1, "hiddenGroup"), BG));
  check(`${tag}: object past the edge is cut at the page`, eq(at(p1, "edge"), [249, 115, 22, 255]));
  check(`${tag}: text drawn`, p1.ink > 1500, String(Math.round(p1.ink)));

  // --- PNG 2x
  const p2 = await decode(page, (await exportFile(page, "PNG", { size: "2×" })).path, "image/png", list, ids.textBox);
  check(`${tag}: PNG 2x is 2160 x 2160`, p2.width === 2160 && p2.height === 2160);
  check(`${tag}: PNG 2x same colors`, interior.every((name) => close(at(p2, name), at(p1, name), 3)));

  // --- Transparent PNG
  const pt = await decode(page, (await exportFile(page, "PNG", { size: "1×", transparent: true })).path, "image/png", list, ids.textBox);
  check(`${tag}: transparent PNG: no background, objects opaque`, at(pt, "background")[3] === 0 && eq(at(pt, "rect"), GREEN));

  // --- JPG: always opaque (the transparent choice applies to PNG only)
  const pj = await decode(page, (await exportFile(page, "JPG", { size: "1×" })).path, "image/jpeg", list, ids.textBox);
  check(`${tag}: JPG 1080 x 1080, opaque, colors`, pj.width === 1080 && at(pj, "background")[3] === 255 && close(at(pj, "background"), BG, 6) && close(at(pj, "rect"), GREEN, 8));

  // --- SVG: vectors, the crop, the fonts; draws like the PNG
  const svgFile = await exportFile(page, "SVG");
  const svg = readFileSync(svgFile.path, "utf8");
  check(`${tag}: SVG file named .svg`, svgFile.name.endsWith(".svg"));
  check(`${tag}: SVG viewBox is the page`, /viewBox="0 0 1080 1080"/.test(svg) && /width="1080"/.test(svg));
  check(`${tag}: SVG keeps shapes as vectors`, /<polygon /.test(svg) && /<line /.test(svg) && /<path [^>]*d="M /.test(svg) && /<rect /.test(svg));
  check(`${tag}: SVG crop is a viewBox on the image`, /viewBox="50 0 50 100"/.test(svg) && /href="data:image\/png;base64,/.test(svg));
  check(`${tag}: SVG embeds the text's font`, /@font-face \{ font-family: "Lora Variable"/.test(svg) && /src: url\("data:font\/woff2;base64,/.test(svg));
  check(`${tag}: SVG has no hidden objects`, !/rgb\(255,0,255\)/i.test(svg));
  const ps = await decode(page, svgFile.path, "image/svg+xml", list, ids.textBox);
  const svgMismatch = interior.filter((name) => !close(at(ps, name), at(p1, name), 8));
  check(`${tag}: SVG drawn = PNG at the sample points`, svgMismatch.length === 0, svgMismatch.map((n) => `${n} ${at(ps, n)} vs ${at(p1, n)}`).join("; "));
  check(`${tag}: SVG text drawn with the same font (ink within 10%)`, Math.abs(ps.ink - p1.ink) / p1.ink < 0.1, `${Math.round(ps.ink)} vs ${Math.round(p1.ink)}`);

  // --- Export changes nothing
  const after = await snap(page);
  check(
    `${tag}: no history entry, same selection and save status`,
    after.past === before.past && after.future === before.future && after.revision === before.revision && eq(after.selected, before.selected) &&
      (await page.locator("[data-save-status]").getAttribute("data-save-status")) === saveStatus,
  );

  // --- Panel keys: the shortcut opens it, Escape closes it (and keeps the selection)
  await page.keyboard.press("Control+Shift+E");
  check(`${tag}: Ctrl+Shift+E opens the panel`, await page.getByRole("dialog", { name: "Export" }).isVisible());
  check(`${tag}: the last choice is kept`, (await page.getByRole("radio", { name: "SVG" }).getAttribute("aria-checked")) === "true");
  await page.keyboard.press("Escape");
  await sleep(100);
  check(`${tag}: Escape closes it and keeps the selection`, !(await page.getByRole("dialog", { name: "Export" }).isVisible()) && eq((await snap(page)).selected, [ids.rect]));
}

test("export: PNG / JPG / SVG from the model, at three views", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "showSaveFilePicker", { value: undefined, configurable: true });
    Object.defineProperty(window, "showOpenFilePicker", { value: undefined, configurable: true });
  });
  const log = trackConsole(page);
  await exportSuite(page, "zoom A", { width: 1440, height: 900 });
  await exportSuite(page, "zoom B", { width: 1100, height: 700 });
  await exportSuite(page, "zoom C (175%, panned)", { width: 2560, height: 2000 }, { zoom: 1.75, dx: -40.5, dy: 17.25 });
  checkConsoleClean(log);
});
