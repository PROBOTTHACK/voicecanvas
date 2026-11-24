/**
 * Zoom and pan (EX-4). The view never changes the document, its revision or
 * the undo history. Zooming at the pointer keeps the document point under it
 * exactly; Space-drag and middle-drag pan without selecting, moving or
 * transforming anything and cancel safely; the page is drawn and clipped
 * correctly; gestures and on-canvas text editing stay exact when zoomed and
 * panned; high-DPI rendering and render time are checked.
 */
import { test, type Page } from "@playwright/test";
import {
  applyView,
  center,
  check,
  checkConsoleClean,
  clickDoc,
  clickEmpty,
  eq,
  f2,
  handleClient,
  mouseDrag,
  near,
  oneEntry,
  pageBox,
  RECT_FILL,
  renderedOk,
  select,
  setupScene,
  sleep,
  snap,
  toClient,
  toDoc,
  trackConsole,
  worldPoint,
  type Snap,
} from "./helpers.ts";

interface ViewInfo {
  zoom: number;
  panX: number;
  panY: number;
  width: number;
  height: number;
}
const view = (page: Page): Promise<ViewInfo> => page.evaluate(() => window.__voicecanvasDebug__!.view());
const mode = (page: Page) => page.evaluate(async () => (await import("/src/store/viewportStore.ts")).useViewportStore.getState().mode);
const zoomLabel = async (page: Page) => (await page.getByLabel("Zoom level").textContent())?.trim();
const workspace = async (page: Page) => (await page.locator("main[aria-label='Canvas workspace']").boundingBox())!;
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

/** RGBA of a rendered canvas layer at a client point (device pixels; transparent outside the page). */
async function clientPixel(page: Page, x: number, y: number, layer: "lower" | "upper" = "lower"): Promise<number[]> {
  return page.evaluate(
    ([x, y, layer]) => {
      const c = document.querySelector<HTMLCanvasElement>(`canvas.${layer}-canvas`)!;
      const r = c.getBoundingClientRect();
      const dpr = window.devicePixelRatio;
      return [...c.getContext("2d")!.getImageData(Math.round((x - r.left) * dpr), Math.round((y - r.top) * dpr), 1, 1).data];
    },
    [x, y, layer] as const,
  );
}

/** Ctrl+wheel `steps` times at a client point (negative delta = zoom in). */
async function ctrlWheel(page: Page, x: number, y: number, deltaY: number, steps = 1) {
  await page.mouse.move(x, y);
  await page.keyboard.down("Control");
  for (let i = 0; i < steps; i++) await page.mouse.wheel(0, deltaY);
  await page.keyboard.up("Control");
  await sleep(150);
}

/** Average ms of one full synchronous render over 100 renders (one render is below the timer's resolution). */
async function averageRender(page: Page): Promise<number> {
  return page.evaluate(() => {
    const start = performance.now();
    for (let i = 0; i < 100; i++) window.__voicecanvasDebug__!.timeRender();
    return (performance.now() - start) / 100;
  });
}

/** Adds `count` shapes and texts across the page through the dispatcher (performance scene). */
async function addObjects(page: Page, count: number) {
  await page.evaluate(async (count) => {
    const { dispatchCommand } = await import("/src/features/commands/dispatch.ts");
    for (let i = 0; i < count; i++) {
      const x = (i * 97) % 1000;
      const y = (i * 61) % 1000;
      const command =
        i % 4 === 3
          ? ({ operation: "text.create", parameters: { text: `Label ${i}`, x, y, width: 160, fontSize: 18 } } as const)
          : ({ operation: "shape.create", parameters: { shape: i % 2 ? "circle" : "rectangle", x, y, width: 60, height: 40, stroke: "#111111", strokeWidth: 2 } } as const);
      dispatchCommand({ command, origin: "ui" });
    }
  }, count);
  await sleep(1500);
}

/** The document, revision and history are exactly as before (view-only changes). */
function untouched(label: string, before: Snap, s: Snap) {
  check(`${label}: document, revision and history untouched`, s.past === before.past && s.future === before.future && s.revision === before.revision && eq(s.objects, before.objects) && eq(s.order, before.order));
}

test("zoom and pan: exact pointer zoom, controls, shortcuts, panning, page, gestures and text at any view", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const log = trackConsole(page);
  const { R, C, T } = await setupScene(page);
  const start = await snap(page);
  const fitted = await view(page);
  let s: Snap;
  let v: ViewInfo;

  // --- Fit (initial)
  {
    const ws = await workspace(page);
    const box = pageBox(start);
    check("starts fitted: page centered, 48px padding on the limiting axis, Fit pressed", (await mode(page)) === "fit" && near(box.y - ws.y, 48, 1) && near(box.x - ws.x, ws.x + ws.width - (box.x + box.width), 1) && (await button(page, "Fit").getAttribute("aria-pressed")) === "true", JSON.stringify(box));
    check("zoom label shows the fit zoom", (await zoomLabel(page)) === `${Math.round(fitted.zoom * 100)}%`);
  }

  // --- Ctrl+wheel zoom keeps the exact document point under the pointer
  {
    const [px, py] = toClient(start, 380, 300); // inside R
    const docBefore = toDoc(start, px, py);
    await ctrlWheel(page, px, py, -100, 4);
    s = await snap(page);
    const docAfter = toDoc(s, px, py);
    check("Ctrl+wheel zooms in", s.scale > start.scale * 1.5, `${f2(start.scale)} -> ${f2(s.scale)}`);
    check("Ctrl+wheel: document point under the pointer unchanged (exact)", near(docAfter.x, docBefore.x, 1e-6) && near(docAfter.y, docBefore.y, 1e-6), `(${docBefore.x}, ${docBefore.y}) -> (${docAfter.x}, ${docAfter.y})`);
    check("Ctrl+wheel: the rectangle is still drawn under the pointer", eq(await clientPixel(page, px, py), RECT_FILL));
    untouched("Ctrl+wheel", start, s);
    check("Ctrl+wheel switches to manual mode", (await mode(page)) === "manual" && (await button(page, "Fit").getAttribute("aria-pressed")) === "false");
    const zoomed = s.scale;
    await ctrlWheel(page, px, py, 100, 4);
    s = await snap(page);
    const back = toDoc(s, px, py);
    check("Ctrl+wheel back out: symmetric, same point still under the pointer", near(s.scale, start.scale, 1e-9) && near(back.x, docBefore.x, 1e-6) && near(back.y, docBefore.y, 1e-6), `${f2(zoomed)} -> ${s.scale}`);
  }

  // --- Buttons and shortcuts
  await button(page, "Zoom in").click();
  v = await view(page);
  check("Zoom in button: next preset", near(v.zoom, 0.75, 1e-9) || near(v.zoom, 0.67, 1e-9), String(v.zoom));
  check("zoom label follows", (await zoomLabel(page)) === `${Math.round(v.zoom * 100)}%`);
  await button(page, "Zoom out").click();
  check("Zoom out button: previous preset", (await view(page)).zoom < v.zoom);
  {
    const before = await snap(page);
    const ws = await workspace(page);
    const centerDoc = toDoc(before, ws.x + ws.width / 2, ws.y + ws.height / 2);
    await button(page, "100%").click();
    s = await snap(page);
    const after = toDoc(s, ws.x + ws.width / 2, ws.y + ws.height / 2);
    check("100% button: zoom exactly 1, view center kept", s.scale === 1 && near(after.x, centerDoc.x, 0.75) && near(after.y, centerDoc.y, 0.75), `(${f2(centerDoc.x)}, ${f2(centerDoc.y)}) -> (${f2(after.x)}, ${f2(after.y)})`);
  }
  await button(page, "Fit").click();
  check("Fit button: back to the exact fitted view", eq(await view(page), fitted));
  await page.keyboard.press("Control+=");
  check("Ctrl+= zooms in", (await view(page)).zoom > fitted.zoom);
  await page.keyboard.press("Control+-");
  await page.keyboard.press("Control+-");
  check("Ctrl+- zooms out", (await view(page)).zoom < fitted.zoom);
  await page.keyboard.press("Shift+0");
  check("Shift+0 = 100%", (await view(page)).zoom === 1);
  await page.keyboard.press("Shift+1");
  check("Shift+1 = fit", eq(await view(page), fitted) && (await mode(page)) === "fit");
  untouched("buttons and shortcuts", start, await snap(page));

  // Shortcuts never interfere with typing
  await select(page, R);
  await page.locator("#geometry-x").click();
  await page.locator("#geometry-x").press("End");
  await page.keyboard.type("!"); // Shift+1 on a US layout: key "!", code Digit1
  await page.keyboard.press("Space");
  check("Shift+1 and Space in a field type characters, view unchanged", (await page.locator("#geometry-x").inputValue()) === "120! " && eq(await view(page), fitted), await page.locator("#geometry-x").inputValue());
  await page.locator("#geometry-x").press("Escape");
  await clickEmpty(page);

  // --- Wheel pans; the page can't be lost
  {
    const ws = await workspace(page);
    await page.mouse.move(ws.x + 300, ws.y + 300);
    v = await view(page);
    await page.mouse.wheel(0, 120);
    await sleep(100);
    let w = await view(page);
    check("plain wheel pans vertically", near(w.panY, v.panY - 120, 1e-9) && w.panX === v.panX && w.zoom === v.zoom, `${v.panY} -> ${w.panY}`);
    await page.keyboard.down("Shift");
    await page.mouse.wheel(0, 80);
    await page.keyboard.up("Shift");
    await sleep(100);
    const h = await view(page);
    check("Shift+wheel pans horizontally", near(h.panX, w.panX - 80, 1e-9) && h.panY === w.panY, `${w.panX} -> ${h.panX}`);
    for (let i = 0; i < 40; i++) await page.mouse.wheel(0, 400);
    await sleep(100);
    w = await view(page);
    const box = pageBox(await snap(page));
    check("panning can't lose the page (>= 64px stays in view)", box.y + box.height >= ws.y + 64 - 0.5 && box.y + box.height <= ws.y + 64 + 0.5, JSON.stringify(box));
    untouched("wheel pan", start, await snap(page));
  }
  // 100% centered on the page (fit first: the wheel left the page at the edge of the view).
  await page.keyboard.press("Shift+1");
  await page.keyboard.press("Shift+0");

  // --- Space+drag pans; never selects, moves or transforms
  {
    await page.keyboard.press("Escape"); // clear the selection (document 1070,1070 is off screen at 100%)
    const before = await snap(page);
    const v0 = await view(page);
    const [rx, ry] = toClient(before, ...center(before.objects[R]));
    await page.keyboard.down(" ");
    await mouseDrag(page, [rx, ry], [rx + 90, ry + 60]);
    await page.keyboard.up(" ");
    s = await snap(page);
    const v1 = await view(page);
    check("Space+drag over an object pans by the drag", near(v1.panX - v0.panX, 90, 1e-9) && near(v1.panY - v0.panY, 60, 1e-9), `${v1.panX - v0.panX}, ${v1.panY - v0.panY}`);
    check("Space+drag: nothing selected (store and Fabric)", eq(s.selected, []) && eq(s.active, []));
    untouched("Space+drag", before, s);

    await select(page, R);
    const sel = await snap(page);
    const [hx, hy] = handleClient(sel, R, "br");
    await page.keyboard.down(" ");
    await mouseDrag(page, [hx, hy], [hx + 50, hy + 40]); // on a resize handle
    const [ex, ey] = toClient(await snap(page), 950, 450);
    await mouseDrag(page, [ex, ey], [ex - 120, ey - 30]); // on an empty page area: no marquee
    await page.keyboard.up(" ");
    s = await snap(page);
    check("Space+drag on a handle or empty area: no resize, no marquee, selection kept", eq(s.selected, [R]) && eq(s.active, [R]) && renderedOk(s, R));
    untouched("Space+drag on handles", sel, s);
  }

  // --- Middle-button drag pans; never selects or moves
  {
    await page.keyboard.press("Escape");
    const before = await snap(page);
    const v0 = await view(page);
    const [cx, cy] = toClient(before, ...center(before.objects[C]));
    await page.mouse.move(cx, cy);
    await page.mouse.down({ button: "middle" });
    await page.mouse.move(cx - 70, cy + 35, { steps: 6 });
    await page.mouse.up({ button: "middle" });
    await sleep(150);
    s = await snap(page);
    const v1 = await view(page);
    check("middle-drag pans", near(v1.panX - v0.panX, -70, 1e-9) && near(v1.panY - v0.panY, 35, 1e-9));
    check("middle-drag: nothing selected", eq(s.selected, []) && eq(s.active, []));
    untouched("middle-drag", before, s);
  }

  // --- Space-pan cancels safely: window blur, release outside the workspace
  {
    const before = await snap(page);
    const [rx, ry] = toClient(before, ...center(before.objects[R]));
    await page.keyboard.down(" ");
    await page.mouse.move(rx, ry);
    await page.mouse.down();
    await page.mouse.move(rx + 20, ry + 20, { steps: 3 });
    await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    const atBlur = await view(page);
    await page.mouse.move(rx + 120, ry + 90, { steps: 4 });
    await page.mouse.up();
    await page.keyboard.up(" ");
    check("window blur ends the pan (later moves don't pan)", eq(await view(page), atBlur));
    await clickDoc(page, ...center((await snap(page)).objects[R]));
    s = await snap(page);
    check("after blur, pan mode is off: a click selects again", eq(s.selected, [R]));
    untouched("blur during pan", before, s);

    await page.keyboard.press("Escape");
    const ws = await workspace(page);
    await page.keyboard.down(" ");
    await page.mouse.move(rx, ry);
    await page.mouse.down();
    await page.mouse.move(ws.x + ws.width + 150, ry, { steps: 6 }); // over the Properties panel
    await page.mouse.up(); // released outside the workspace
    const released = await view(page);
    await page.mouse.move(rx - 100, ry - 100, { steps: 4 });
    check("release outside the workspace ends the drag", eq(await view(page), released));
    await page.keyboard.up(" ");
    // That drag panned the page far to the right: fit it back in view, then click.
    await page.keyboard.press("Shift+1");
    await clickDoc(page, ...center((await snap(page)).objects[C]));
    check("after an outside release, a click selects again", eq((await snap(page)).selected, [C]));
  }

  // --- Space while editing text on the canvas types a space (no pan)
  {
    await select(page, T);
    const before = await snap(page);
    const v0 = await view(page);
    await page.keyboard.press("Enter");
    await page.keyboard.type("a b");
    await page.keyboard.press("Escape");
    await sleep(900);
    s = await snap(page);
    const text = await page.evaluate(async (id) => {
      const o = (await import("/src/store/editorStore.ts")).useEditorStore.getState().document.objects.find((x) => x.id === id);
      return o?.type === "text" ? o.text : null;
    }, T);
    check("Space while editing text types a space; view unchanged", text === "a b" && eq(await view(page), v0));
    oneEntry("edit with spaces", before, s, "text.update");
  }

  // --- Page drawing and clipping
  {
    await page.keyboard.press("Shift+1");
    const id = await page.evaluate(async () => {
      const { dispatchCommand } = await import("/src/features/commands/dispatch.ts");
      return dispatchCommand({ command: { operation: "shape.create", parameters: { shape: "rectangle", x: 1000, y: 700, width: 150, height: 150 } }, origin: "ui" }).targetIds[0];
    });
    await sleep(200);
    s = await snap(page);
    const inside = toClient(s, 1040, 760);
    const outside = toClient(s, 1130, 760);
    check("object part on the page is drawn", eq(await clientPixel(page, ...inside), RECT_FILL));
    // Past the page only the page's soft drop shadow may show (semi-transparent black), never the opaque rectangle.
    const past = await clientPixel(page, ...outside);
    check("object part past the page is clipped", past[3] < 200 && !eq(past, RECT_FILL), past.join(","));
    check("empty page area shows the background", eq(await clientPixel(page, ...toClient(s, 540, 1000)), [255, 255, 255, 255]));
    await select(page, id);
    s = await snap(page);
    const [hx, hy] = handleClient(s, id, "br"); // at document (1150, 850): past the page's right edge
    const lower = await clientPixel(page, hx, hy, "lower");
    const upper = await clientPixel(page, hx, hy, "upper");
    check("handles past the page are still drawn (opaque handle)", lower[3] === 255 || upper[3] === 255, `lower ${lower.join(",")} upper ${upper.join(",")}`);
    await page.keyboard.press("Delete");
    await sleep(200);
  }

  // --- Gestures and text editing exact at 175% with a pan
  {
    await page.setViewportSize({ width: 2560, height: 2000 }); // the whole page fits at 175%
    await sleep(300);
    await applyView(page, 1.75, -40.5, 17.25);
    v = await view(page);
    check("view at 175% with a fractional pan", v.zoom === 1.75 && !Number.isInteger(v.panX), JSON.stringify(v));
    await select(page, R);
    let before = await snap(page);
    const [ax, ay] = toClient(before, ...center(before.objects[R]));
    await mouseDrag(page, [ax, ay], [ax + 70, ay - 35]);
    s = await snap(page);
    oneEntry("175%: drag", before, s, "object.move");
    check("175%: drag moves by screen Δ / zoom", near(s.objects[R].x - before.objects[R].x, 70 / 1.75, 0.02) && near(s.objects[R].y - before.objects[R].y, -35 / 1.75, 0.02) && renderedOk(s, R));
    before = s;
    const tl0 = worldPoint(before.objects[R], -0.5, -0.5);
    const from = handleClient(before, R, "br");
    await mouseDrag(page, from, [from[0] + 52, from[1] + 35]);
    s = await snap(page);
    oneEntry("175%: resize", before, s, "object.resize");
    const tl = worldPoint(s.objects[R], -0.5, -0.5);
    check("175%: resize keeps the opposite corner fixed, rendered = model", near(tl.x, tl0.x, 0.05) && near(tl.y, tl0.y, 0.05) && s.objects[R].w > before.objects[R].w && renderedOk(s, R));

    // Caret placement: double-click inside a word at this view and replace it.
    await select(page, T);
    await page.evaluate(async (id) => {
      const { dispatchCommand } = await import("/src/features/commands/dispatch.ts");
      dispatchCommand({ command: { operation: "text.update", parameters: { objectId: id, text: "Alpha Beta Gamma" } }, origin: "ui" });
    }, T);
    await sleep(900);
    s = await snap(page);
    // Where "Beta" is: the browser's own text metrics in the text's font (left-aligned, no letter spacing).
    const inBeta = await page.evaluate(async (id) => {
      const text = (await import("/src/store/editorStore.ts")).useEditorStore.getState().document.objects.find((x) => x.id === id);
      if (text?.type !== "text") return null;
      const ctx = document.createElement("canvas").getContext("2d")!;
      ctx.font = `${text.fontStyle ?? "normal"} ${text.fontWeight} ${text.fontSize}px "${text.fontFamily}"`;
      return { x: text.x + ctx.measureText("Alpha Be").width, y: text.y + (text.fontSize * (text.lineHeight ?? 1.16)) / 2 };
    }, T);
    const betaPoint = toClient(s, inBeta!.x, inBeta!.y);
    await page.mouse.dblclick(...betaPoint);
    await sleep(150);
    await page.keyboard.type("Delta");
    await page.keyboard.press("Escape");
    await sleep(900);
    const edited = await page.evaluate(async (id) => {
      const x = (await import("/src/store/editorStore.ts")).useEditorStore.getState().document.objects.find((y) => y.id === id);
      return x?.type === "text" ? x.text : null;
    }, T);
    check("175%: double-click selects the word under the pointer (caret placement exact)", edited === "Alpha Delta Gamma", String(edited));
  }

  // --- Window resize: manual keeps zoom and center; fit re-fits
  {
    const ws = await workspace(page);
    const before = await snap(page);
    const centerDoc = toDoc(before, ws.x + ws.width / 2, ws.y + ws.height / 2);
    await page.setViewportSize({ width: 1800, height: 1200 });
    await sleep(400);
    s = await snap(page);
    const ws2 = await workspace(page);
    const after = toDoc(s, ws2.x + ws2.width / 2, ws2.y + ws2.height / 2);
    check("manual mode: resize keeps zoom and the center point", s.scale === 1.75 && near(after.x, centerDoc.x, 0.5) && near(after.y, centerDoc.y, 0.5), `(${f2(centerDoc.x)}, ${f2(centerDoc.y)}) -> (${f2(after.x)}, ${f2(after.y)})`);
    await page.keyboard.press("Shift+1");
    await page.setViewportSize({ width: 1300, height: 820 });
    await sleep(400);
    s = await snap(page);
    const ws3 = await workspace(page);
    const box = pageBox(s);
    check("fit mode: resize re-fits", (await mode(page)) === "fit" && near(box.y - ws3.y, 48, 1), JSON.stringify(box));
  }

  // --- Performance at high zoom (fit vs 800%), DPR 1, with a heavier scene (200 extra objects)
  {
    await addObjects(page, 200);
    await page.keyboard.press("Shift+1");
    const fitMs = await averageRender(page);
    await applyView(page, 8);
    const highMs = await averageRender(page);
    check("render time at fit and at 800% stays interactive (< 16 ms per frame)", fitMs < 16 && highMs < 16, `fit ${f2(fitMs)} ms, 800% ${f2(highMs)} ms`);
    console.log(`render time (DPR 1, ${(await snap(page)).order.length} objects): fit ${f2(fitMs)} ms, 800% ${f2(highMs)} ms`);
  }

  check("the whole navigation test changed the document only through its edits", (await snap(page)).past >= start.past);
  checkConsoleClean(log);
});

test("high-DPI: crisp backing store at 2x, exact pointer zoom, render time", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const page = await context.newPage();
  const log = trackConsole(page);
  const { R } = await setupScene(page);
  const sizes = await page.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>("canvas.lower-canvas")!;
    const r = c.getBoundingClientRect();
    return { backing: [c.width, c.height], css: [r.width, r.height], dpr: window.devicePixelRatio };
  });
  check("2x: the canvas backing store is 2x its CSS size (crisp)", sizes.dpr === 2 && sizes.backing[0] === sizes.css[0] * 2 && sizes.backing[1] === sizes.css[1] * 2, JSON.stringify(sizes));
  const start = await snap(page);
  const [px, py] = toClient(start, ...center(start.objects[R]));
  const docBefore = toDoc(start, px, py);
  await ctrlWheel(page, px, py, -100, 6);
  const s = await snap(page);
  const docAfter = toDoc(s, px, py);
  check("2x: Ctrl+wheel keeps the document point under the pointer", near(docAfter.x, docBefore.x, 1e-6) && near(docAfter.y, docBefore.y, 1e-6));
  check("2x: the rectangle is drawn under the pointer", eq(await clientPixel(page, px, py), RECT_FILL));
  untouched("2x zoom", start, s);
  await addObjects(page, 200);
  await page.keyboard.press("Shift+1");
  const fitMs = await averageRender(page);
  await applyView(page, 8);
  const highMs = await averageRender(page);
  check("2x: render time at fit and at 800% stays interactive (< 16 ms per frame)", fitMs < 16 && highMs < 16, `fit ${f2(fitMs)} ms, 800% ${f2(highMs)} ms`);
  console.log(`render time (DPR 2, ${(await snap(page)).order.length} objects): fit ${f2(fitMs)} ms, 800% ${f2(highMs)} ms`);
  checkConsoleClean(log);
  await context.close();
});
