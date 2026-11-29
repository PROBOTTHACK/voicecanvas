/**
 * Selection (VC-004a): click, Shift+click, marquee, Escape, Layers panel and
 * Properties stay in sync with the store and Fabric; selection never creates
 * history; undo/redo restore the selection recorded with each entry.
 */
import { test, type Page } from "@playwright/test";
import { check, checkConsoleClean, eq, openEditor, sleep, trackConsole, type Modifier } from "./helpers.ts";

interface SelectionSnap {
  revision: number;
  past: number;
  selected: string[];
  active: string[];
  layersSelected: string[];
  objects: { id: string; type: string; x: number; y: number }[];
  properties: string | null;
  propertiesText: string;
  upperInk: number;
  accentPx: number;
  textareas: number;
  scale: number;
}

/** READ-ONLY snapshot of the running app, including accent-colored pixels (selection borders). */
async function snap(page: Page): Promise<SelectionSnap> {
  return page.evaluate(async () => {
    const { useEditorStore } = await import("/src/store/editorStore.ts");
    const { flattenLeaves } = await import("/src/features/document/tree.ts");
    const s = useEditorStore.getState();
    const upper = document.querySelector<HTMLCanvasElement>("canvas.upper-canvas")!;
    const d = upper.getContext("2d")!.getImageData(0, 0, upper.width, upper.height).data;
    let ink = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i]) ink++;
    const lower = document.querySelector<HTMLCanvasElement>("canvas.lower-canvas")!;
    const ld = lower.getContext("2d")!.getImageData(0, 0, lower.width, lower.height).data;
    let accent = 0; // selection borders are drawn on the lower canvas (controls layer when not transforming)
    // Accent-tinted (incl. antialiased border pixels): blue clearly dominant over red and green.
    for (let i = 0; i < ld.length; i += 4) if (ld[i + 2] - ld[i] > 40 && ld[i + 2] - ld[i + 1] > 40) accent++;
    return {
      revision: s.documentRevision,
      past: s.history.past.length,
      selected: [...s.selectedObjectIds],
      active: window.__voicecanvasDebug__!.activeObjectIds(),
      layersSelected: [...document.querySelectorAll<HTMLElement>("[data-object-id]")]
        .filter((li) => li.getAttribute("aria-selected") === "true")
        .map((li) => li.dataset.objectId!),
      objects: flattenLeaves(s.document).map((o) => ({ id: o.id, type: o.type, x: o.x, y: o.y })),
      properties: document.querySelector('aside[aria-label="Properties"] h2')?.textContent ?? null,
      propertiesText: document.querySelector('aside[aria-label="Properties"]')?.textContent ?? "",
      upperInk: ink,
      accentPx: accent,
      textareas: document.querySelectorAll("textarea").length,
      scale: window.__voicecanvasDebug__!.view().zoom,
    };
  });
}

/** Document point -> client point via the live canvas element. */
async function toScreen(page: Page, x: number, y: number): Promise<[number, number]> {
  return page.evaluate(
    ([dx, dy]) => {
      const r = document.querySelector("canvas.upper-canvas")!.getBoundingClientRect();
      const { zoom: k, panX, panY } = window.__voicecanvasDebug__!.view();
      return [r.left + panX + dx * k, r.top + panY + dy * k] as [number, number];
    },
    [x, y] as const,
  );
}

async function clickDoc(page: Page, x: number, y: number, modifiers: Modifier[] = []) {
  const [cx, cy] = await toScreen(page, x, y);
  for (const m of modifiers) await page.keyboard.down(m);
  await page.mouse.click(cx, cy);
  for (const m of modifiers) await page.keyboard.up(m);
  await sleep(60);
}

async function dragDoc(page: Page, from: [number, number], to: [number, number]) {
  const [ax, ay] = await toScreen(page, ...from);
  const [bx, by] = await toScreen(page, ...to);
  await page.mouse.move(ax, ay);
  await page.mouse.down();
  await page.mouse.move((ax + bx) / 2, (ay + by) / 2, { steps: 5 });
  await page.mouse.move(bx, by, { steps: 5 });
  await page.mouse.up();
  await sleep(80);
}

test("selection stays in sync across canvas, store, Fabric, Layers and Properties", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const log = trackConsole(page);
  await openEditor(page);

  // Setup (via the app's own dispatcher): three non-overlapping objects.
  const ids = await page.evaluate(async () => {
    const { dispatchCommand } = await import("/src/features/commands/dispatch.ts");
    type Command = Parameters<typeof dispatchCommand>[0]["command"];
    const run = (command: Command) => dispatchCommand({ command, origin: "ui" }).targetIds[0];
    return {
      rect: run({ operation: "shape.create", parameters: { shape: "rectangle", x: 80, y: 80, width: 300, height: 200 } }),
      circle: run({ operation: "shape.create", parameters: { shape: "circle", x: 700, y: 100, width: 200, height: 200 } }),
      text: run({ operation: "text.create", parameters: { text: "Hello", x: 100, y: 700, width: 600 } }),
    };
  });
  await sleep(800); // text measurement settles
  const base = await snap(page);
  const R = ids.rect;
  const C = ids.circle;
  const T = ids.text;
  const centers: Record<string, [number, number]> = { [R]: [230, 180], [C]: [800, 200], [T]: [200, 730] };

  async function selectionChecks(tag: string) {
    let s: SelectionSnap;
    await clickDoc(page, 1000, 1000);
    const unselectedAccent = (await snap(page)).accentPx; // includes the accent-colored rectangle fill
    const agree = (x: SelectionSnap, expected: string[]) =>
      eq(x.selected, expected) && eq(x.active, expected) && eq(x.layersSelected, [...expected].reverse());

    for (const [id, type, label] of [
      [R, "rectangle", "Rectangle"],
      [C, "circle", "Circle"],
      [T, "text", "Text"],
    ]) {
      await clickDoc(page, ...centers[id]);
      s = await snap(page);
      check(`${tag}: click selects ${type} (store = Fabric = Layers)`, agree(s, [id]), JSON.stringify(s.selected));
      check(`${tag}: Properties shows ${label}`, s.properties === label, String(s.properties));
      const borderPx = s.accentPx - unselectedAccent;
      check(`${tag}: ${type} selection border drawn (vs. unselected)`, borderPx > 50, `+${borderPx} accent px`);
    }

    await clickDoc(page, 1000, 1000);
    s = await snap(page);
    check(`${tag}: click on empty canvas clears selection`, agree(s, []) && s.properties === "Document");

    await clickDoc(page, ...centers[R]);
    await clickDoc(page, ...centers[C], ["Shift"]);
    s = await snap(page);
    check(`${tag}: Shift+click adds circle -> [rect, circle]`, agree(s, [R, C]), JSON.stringify(s.selected));
    await clickDoc(page, ...centers[T], ["Shift"]);
    s = await snap(page);
    check(`${tag}: Shift+click adds text -> all three types`, agree(s, [R, C, T]) && s.propertiesText.includes("3 objects selected"), JSON.stringify(s.selected));
    await clickDoc(page, ...centers[C], ["Shift"]);
    s = await snap(page);
    check(`${tag}: Shift+click removes circle -> [rect, text]`, agree(s, [R, T]), JSON.stringify(s.selected));

    await page.keyboard.press("Escape");
    s = await snap(page);
    check(`${tag}: Escape clears selection`, agree(s, []));

    await dragDoc(page, [20, 20], [1000, 400]); // marquee over rect + circle, not text
    s = await snap(page);
    check(`${tag}: marquee selects rect + circle (mixed types)`, agree(s, [R, C]), JSON.stringify(s.selected));
    await clickDoc(page, 1000, 1000);
    await dragDoc(page, [40, 40], [450, 760]); // marquee over rect + text
    s = await snap(page);
    check(`${tag}: marquee selects rect + text (mixed types)`, agree(s, [R, T]), JSON.stringify(s.selected));

    await page.click(`[data-object-id="${T}"] button`);
    s = await snap(page);
    check(`${tag}: Layers click selects text; Fabric follows`, agree(s, [T]));
    await page.click(`[data-object-id="${R}"] button`, { modifiers: ["Shift"] });
    s = await snap(page);
    check(`${tag}: Layers Shift+click adds rect; Fabric group follows`, agree(s, [R, T]));
    await page.click(`[data-object-id="${C}"] button`);
    s = await snap(page);
    check(`${tag}: Layers click replaces selection with circle`, agree(s, [C]));

    // Since EX-1, double-clicking a text opens Fabric's editor (a hidden
    // textarea); Escape without changes closes it and records nothing.
    await page.mouse.dblclick(...(await toScreen(page, ...centers[T])));
    s = await snap(page);
    check(`${tag}: double-click on text opens the text editor`, s.textareas === 1);
    await page.keyboard.press("Escape");
    s = await snap(page);
    check(`${tag}: Escape closes the unchanged editor`, s.textareas === 0 && eq(s.selected, [T]));

    s = await snap(page);
    check(
      `${tag}: selection-only changes added no history and kept the revision`,
      s.revision === base.revision && s.past === base.past,
      `rev ${base.revision}->${s.revision}, past ${base.past}->${s.past}`,
    );
  }

  await selectionChecks("zoom A");
  const scaleA = (await snap(page)).scale;
  await page.setViewportSize({ width: 1100, height: 700 });
  await sleep(300);
  const scaleB = (await snap(page)).scale;
  check("second zoom level differs", Math.abs(scaleA - scaleB) > 0.1, `${scaleA.toFixed(3)} -> ${scaleB.toFixed(3)}`);
  await selectionChecks("zoom B");
  await page.setViewportSize({ width: 1440, height: 900 });
  await sleep(300);

  // Undo/redo restore selection (only objects that exist).
  await clickDoc(page, ...centers[R]);
  await page.click('button[aria-label="Circle"]'); // C2 at center; entry: before [R], after [R]
  let s = await snap(page);
  const C2 = s.objects.at(-1)!.id;
  check("create keeps current selection", eq(s.selected, [R]));
  await clickDoc(page, 540, 540); // select C2
  await clickDoc(page, ...centers[R], ["Shift"]); // [R, C2]
  s = await snap(page);
  check("selected [rect, new circle]", eq(s.selected, [R, C2]), JSON.stringify(s.selected));
  await page.click('button[aria-label="Text"]'); // entry: before [R, C2], after [R, C2]
  await sleep(800);
  await page.keyboard.press("Escape");
  s = await snap(page);
  check("Escape cleared before undo", eq(s.selected, []));
  await page.keyboard.press("Control+z"); // undo text create -> restore [R, C2]
  s = await snap(page);
  check("undo restores selection from before the command", eq(s.selected, [R, C2]) && eq(s.active, [R, C2]), JSON.stringify(s.selected));
  await page.keyboard.press("Control+z"); // undo C2 create -> its selectionBefore was [R]
  s = await snap(page);
  check(
    "undo removing an object restores only valid selection",
    eq(s.selected, [R]) && eq(s.active, [R]) && !s.objects.some((o) => o.id === C2),
    JSON.stringify(s.selected),
  );
  await page.keyboard.press("Control+Shift+z"); // redo C2 -> selectionAfter [R]
  s = await snap(page);
  check("redo restores selection from after the command", eq(s.selected, [R]) && eq(s.active, [R]) && s.objects.some((o) => o.id === C2));
  await page.keyboard.press("Control+Shift+z"); // redo text -> selectionAfter [R, C2]
  await sleep(800);
  s = await snap(page);
  check("redo restores multi-selection", eq(s.selected, [R, C2]) && eq(s.active, [R, C2]), JSON.stringify(s.active));

  const r1 = (await snap(page)).revision;
  await sleep(800);
  check("no sync loop (revision stable)", (await snap(page)).revision === r1);
  checkConsoleClean(log);
});
