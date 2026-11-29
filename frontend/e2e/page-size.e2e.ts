/**
 * Page size (EX-15). A rectangle, a text and a group on a 1080 × 1080 page.
 * Through the Page size dialog (Properties → Document → Resize): Instagram
 * story with "Scale content to fit" off (same sizes, shifted by half the
 * change, one history entry, the view re-fits, the canvas draws the taller
 * page), undo restores it exactly; A4 with it on (scaled by 794/1080 and
 * centered); the exported PNG has the new size; an invalid custom size shows
 * the message and changes nothing; the swap button and Escape. At two window
 * sizes plus 175% panned (the resize re-fits the view).
 */
import { readFileSync } from "node:fs";
import { test, type Page } from "@playwright/test";
import { applyView, check, checkConsoleClean, clickEmpty, eq, near, openEditor, pixel, sleep, snap, trackConsole, type Box } from "./helpers.ts";

const GREEN = [34, 197, 94, 255];
const WHITE = [255, 255, 255, 255];

async function buildScene(page: Page) {
  return page.evaluate(async () => {
    const { dispatchCommand } = await import("/src/features/commands/dispatch.ts");
    const { useEditorStore } = await import("/src/store/editorStore.ts");
    const run = (operation: string, parameters: unknown) => {
      const result = dispatchCommand({ command: { operation, parameters }, origin: "ui" } as never);
      if (result.status !== "success") throw new Error(`${operation}: ${result.message}`);
    };
    const last = () => useEditorStore.getState().document.objects.at(-1)!.id;
    const add = (operation: string, parameters: unknown) => (run(operation, parameters), last());
    const rect = add("shape.create", { shape: "rectangle", x: 100, y: 100, width: 200, height: 200 });
    run("object.change_fill", { objectIds: [rect], fill: "#22C55E" });
    const text = add("text.create", { text: "Resize me", x: 400, y: 500, width: 400, fontSize: 60 });
    const a = add("shape.create", { shape: "circle", x: 700, y: 800, width: 100, height: 100 });
    const b = add("shape.create", { shape: "rectangle", x: 850, y: 800, width: 100, height: 100 });
    const group = add("group.create", { objectIds: [a, b] });
    return { rect, text, a, b, group };
  });
}

const pageState = (page: Page) =>
  page.evaluate(async () => {
    const { useEditorStore } = await import("/src/store/editorStore.ts");
    const { useViewportStore } = await import("/src/store/viewportStore.ts");
    const { document } = useEditorStore.getState();
    const { fitView } = await import("/src/utils/viewport.ts");
    const { container, view, mode } = useViewportStore.getState();
    const fit = fitView(container, document);
    return { width: document.width, height: document.height, mode, container, zoom: view!.zoom, panX: view!.panX, panY: view!.panY, fit };
  });

async function openDialog(page: Page) {
  await clickEmpty(page);
  await page.getByRole("button", { name: "Resize", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Page size" });
  await dialog.waitFor();
  return dialog;
}

async function pick(page: Page, category: string, preset: string, scale: boolean) {
  const dialog = await openDialog(page);
  await dialog.getByRole("tab", { name: category }).click();
  await dialog.getByRole("radio", { name: new RegExp(`^${preset.replace(/[()/]/g, "\\$&")}`) }).click();
  const box = dialog.getByLabel("Scale content to fit");
  if ((await box.isChecked()) !== scale) await box.click();
  await dialog.getByRole("button", { name: "Resize", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
  await sleep(300);
}

/** Width × height of an exported PNG (from its IHDR header). */
async function exportPngSize(page: Page) {
  await page.locator("header").getByRole("button", { name: "Export", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "Export" });
  await panel.getByRole("radio", { name: "PNG" }).click();
  await panel.getByRole("radio", { name: "1×" }).click();
  const [download] = await Promise.all([page.waitForEvent("download"), panel.getByRole("button", { name: "Export", exact: true }).click()]);
  await panel.waitFor({ state: "hidden" });
  const bytes = readFileSync((await download.path())!);
  return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
}

/** The view is the app's own fit of this page (fit never zooms past 100%). */
const fitted = (s: Awaited<ReturnType<typeof pageState>>) => s.mode === "fit" && eq({ zoom: s.zoom, panX: s.panX, panY: s.panY }, s.fit);

async function suite(page: Page, tag: string, viewport: { width: number; height: number }, view?: { zoom: number; dx: number; dy: number }) {
  await page.setViewportSize(viewport);
  await openEditor(page);
  const ids = await buildScene(page);
  if (view) await applyView(page, view.zoom, view.dx, view.dy);
  await sleep(300);
  const before = await snap(page);

  // 1. Instagram story, content not scaled.
  await pick(page, "Social", "Instagram / Facebook story", false);
  let s = await snap(page);
  let p = await pageState(page);
  check(`${tag}: story: the page is 1080 × 1920`, p.width === 1080 && p.height === 1920, `${p.width}×${p.height}`);
  check(`${tag}: story: one history entry (document.resize)`, s.past === before.past + 1 && s.headOp === "document.resize", `${s.past} ${s.headOp}`);
  const shifted = Object.entries(before.objects).every(([id, o]) => eq(s.objects[id], { ...o, y: o.y + 420 } as Box));
  check(`${tag}: story: every object keeps its size, shifted down by 420`, shifted, JSON.stringify(s.objects[ids.rect]));
  check(`${tag}: story: the view re-fits the taller page`, fitted(p), JSON.stringify(p));
  check(`${tag}: story: the canvas draws the moved rectangle and the page's new bottom`, eq(await pixel(page, 200, 620), GREEN) && eq(await pixel(page, 540, 1900), WHITE), `${await pixel(page, 200, 620)} ${await pixel(page, 540, 1900)}`);
  check(`${tag}: story: Properties shows the new size`, (await page.locator("[data-page-size]").textContent()) === "1080 × 1920 px");

  // Undo restores everything exactly.
  await page.locator("header").getByRole("button", { name: "Undo", exact: true }).click();
  await sleep(300);
  s = await snap(page);
  p = await pageState(page);
  check(`${tag}: undo: back to 1080 × 1080 with the same objects`, p.width === 1080 && p.height === 1080 && eq(s.objects, before.objects), `${p.width}×${p.height}`);
  check(`${tag}: undo: the view re-fits`, fitted(p), JSON.stringify(p));

  // 2. A4, content scaled to fit and centered.
  await pick(page, "Print", "A4", true);
  s = await snap(page);
  p = await pageState(page);
  const k = 794 / 1080;
  const dy = (1123 - 1080 * k) / 2;
  const r = s.objects[ids.rect];
  check(`${tag}: A4: the page is 794 × 1123`, p.width === 794 && p.height === 1123);
  check(`${tag}: A4: the rectangle is scaled by 794/1080 and centered vertically`, near(r.w, 200 * k, 0.05) && near(r.x, 100 * k, 0.05) && near(r.y, 100 * k + dy, 0.05), JSON.stringify(r));
  const g = s.objects[ids.b];
  check(`${tag}: A4: the grouped rectangle follows`, near(g.x, 850 * k, 0.05) && near(g.y, 800 * k + dy, 0.05) && near(g.w, 100 * k, 0.05), JSON.stringify(g));
  check(`${tag}: A4: the canvas draws it`, eq(await pixel(page, r.x + r.w / 2, r.y + r.h / 2), GREEN));
  const fontSize = await page.evaluate(async (id) => {
    const { useEditorStore } = await import("/src/store/editorStore.ts");
    const { findLeaf } = await import("/src/features/document/tree.ts");
    return (findLeaf(useEditorStore.getState().document, id) as { fontSize: number }).fontSize;
  }, ids.text);
  check(`${tag}: A4: the text's font size is scaled`, near(fontSize, 60 * k, 0.05), String(fontSize));
  const exported = await exportPngSize(page);
  check(`${tag}: A4: the exported PNG is 794 × 1123`, eq(exported, [794, 1123]), JSON.stringify(exported));

  // 3. An invalid custom size: a message, nothing changes.
  const afterA4 = await snap(page);
  let dialog = await openDialog(page);
  await dialog.getByRole("tab", { name: "Custom" }).click();
  await dialog.getByLabel("Width", { exact: true }).fill("5");
  await dialog.getByRole("button", { name: "Resize", exact: true }).click();
  const alert = (await dialog.getByRole("alert").textContent()) ?? "";
  check(`${tag}: custom: a too-small width is explained`, alert === "The page's width must be at least 16 px.", alert);
  s = await snap(page);
  check(`${tag}: custom: nothing changed`, s.past === afterA4.past && (await pageState(page)).width === 794);

  // 4. Swap and Escape.
  await dialog.getByLabel("Width", { exact: true }).fill("700");
  await dialog.getByLabel("Height", { exact: true }).fill("300");
  await dialog.getByRole("button", { name: "Swap width and height" }).click();
  check(`${tag}: swap: width and height trade places`, (await dialog.getByLabel("Width", { exact: true }).inputValue()) === "300" && (await dialog.getByLabel("Height", { exact: true }).inputValue()) === "700");
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  s = await snap(page);
  check(`${tag}: Escape closes the dialog without a change`, s.past === afterA4.past && (await pageState(page)).height === 1123);

  // 5. A custom size applies (and the current size is marked when reopening).
  dialog = await openDialog(page);
  await dialog.getByRole("tab", { name: "Custom" }).click();
  await dialog.getByLabel("Width", { exact: true }).fill("1200");
  await dialog.getByLabel("Height", { exact: true }).fill("500");
  await dialog.getByLabel("Height", { exact: true }).press("Enter");
  await dialog.waitFor({ state: "hidden" });
  p = await pageState(page);
  check(`${tag}: custom: Enter applies 1200 × 500`, p.width === 1200 && p.height === 500 && fitted(p), JSON.stringify(p));
}

test("page size: presets, scale to fit, custom size, at three views", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "showSaveFilePicker", { value: undefined, configurable: true });
  });
  const log = trackConsole(page);
  await suite(page, "view A", { width: 1440, height: 900 });
  await suite(page, "view B", { width: 1100, height: 700 });
  await suite(page, "view C (175%, panned)", { width: 2560, height: 2000 }, { zoom: 1.75, dx: -40.5, dy: 17.25 });
  checkConsoleClean(log);
});
