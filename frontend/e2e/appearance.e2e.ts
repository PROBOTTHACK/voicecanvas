/**
 * Appearance and geometry panel (EX-3): editable X/Y/W/H/rotation, opacity,
 * corner radius, stroke (color, width, solid/dashed/dotted, add/remove), flip,
 * the Rounded rectangle tool, the locking rule, and canvas gestures on flipped
 * objects (move, resize with the opposite corner fixed, off-centre no-op,
 * rotate, flipped text width).
 */
import { test, type Page } from "@playwright/test";
import {
  allIdentity,
  center,
  check,
  checkConsoleClean,
  clickDoc,
  eq,
  f2,
  handleClient,
  mouseDrag,
  near,
  nearPt,
  noEntry,
  oneEntry,
  pixel,
  ptStr,
  renderedOk,
  rotateBy,
  select,
  setupScene,
  sleep,
  snap,
  toClient,
  trackConsole,
  worldPoint,
  type ClientPoint,
  type Snap,
} from "./helpers.ts";

interface Look {
  opacity: number;
  stroke?: string;
  strokeWidth?: number;
  strokeStyle?: string;
  cornerRadius?: number;
  flipX?: boolean;
  flipY?: boolean;
}

/** Model appearance of every object. */
async function looks(page: Page): Promise<Record<string, Look>> {
  return page.evaluate(async () => {
    const { useEditorStore } = await import("/src/store/editorStore.ts");
    return Object.fromEntries(
      useEditorStore.getState().document.objects.map((o) => [
        o.id,
        {
          opacity: o.opacity,
          stroke: o.stroke,
          strokeWidth: o.strokeWidth,
          strokeStyle: o.strokeStyle,
          cornerRadius: o.type === "rectangle" ? o.cornerRadius : undefined,
          flipX: o.flipX,
          flipY: o.flipY,
        },
      ]),
    );
  });
}

/** Fabric renders the model's appearance (opacity, stroke, dash pattern, corner radius). */
function lookRendered(s: Snap, look: Look, id: string): boolean {
  const a = s.geometry[id].appearance;
  const width = look.stroke ? (look.strokeWidth ?? 1) : 0;
  const dash = look.strokeStyle === "dashed" ? [3 * width, 2 * width] : look.strokeStyle === "dotted" ? [0, 2 * width] : null;
  return (
    a.opacity === look.opacity &&
    a.stroke === (look.stroke ?? null) &&
    a.strokeWidth === width &&
    eq(a.strokeDashArray, dash) &&
    (look.cornerRadius === undefined || a.cornerRadius === look.cornerRadius)
  );
}

async function setField(page: Page, id: string, value: string) {
  const input = page.locator(`#${id}`);
  await input.click();
  await input.fill(value);
  await input.press("Enter");
  await sleep(200);
}
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

/** TEST-ONLY: lock/unlock directly in the store (the lock UI comes with EX-5). */
async function setLocked(page: Page, id: string, locked: boolean) {
  await page.evaluate(
    async ([id, locked]) => {
      const { useEditorStore } = await import("/src/store/editorStore.ts");
      const s = useEditorStore.getState();
      useEditorStore.setState({ document: { ...s.document, objects: s.document.objects.map((o) => (o.id === id ? { ...o, locked } : o)) } });
    },
    [id, locked] as const,
  );
  await sleep(150);
}

async function appearanceSuite(page: Page, tag: string, viewport: { width: number; height: number }) {
  await page.setViewportSize(viewport);
  const { R, C, T, T2 } = await setupScene(page);
  let before: Snap;
  let s: Snap;
  let l: Record<string, Look>;

  /** One panel action = one entry of `op`; then the given check on the model. */
  async function step(label: string, op: string, action: () => Promise<void>, ok: (s: Snap, l: Record<string, Look>) => boolean, settle = 200) {
    const b = await snap(page);
    await action();
    await sleep(settle);
    const after = await snap(page);
    const lk = await looks(page);
    oneEntry(`${tag}: ${label}`, b, after, op);
    check(`${tag}: ${label}: result, rendered = model`, ok(after, lk) && Object.keys(lk).every((id) => lookRendered(after, lk[id], id) && renderedOk(after, id)) && allIdentity(after));
    return { before: b, after };
  }

  // --- Geometry fields (single object)
  await select(page, R);
  let r = await step("X field", "object.move", () => setField(page, "geometry-x", "200"), (x) => x.objects[R].x === 200 && x.objects[R].y === 120);
  await step("Y field", "object.move", () => setField(page, "geometry-y", "150.5"), (x) => x.objects[R].y === 150.5 && x.objects[R].x === 200);
  await step("W field (top-left fixed)", "object.resize", () => setField(page, "geometry-w", "320"), (x) => x.objects[R].w === 320 && x.objects[R].x === 200 && x.objects[R].y === 150.5);
  await step("H field", "object.resize", () => setField(page, "geometry-h", "180"), (x) => x.objects[R].h === 180 && x.objects[R].w === 320);
  await step("Rotation field", "object.rotate", () => setField(page, "geometry-rotation", "30"), (x) => x.objects[R].r === 30 && x.objects[R].x === 200);
  check(`${tag}: panel shows the new geometry`, (await page.locator("#geometry-x").inputValue()) === "200" && (await page.locator("#geometry-rotation").inputValue()) === "30");
  before = await snap(page);
  await setField(page, "geometry-x", "abc");
  noEntry(`${tag}: X = abc`, before, await snap(page));
  check(`${tag}: X = abc shows an error`, (await page.locator("#geometry-x-error").textContent()) === "X must be a number.");
  await page.locator("#geometry-x").press("Escape");
  await page.keyboard.press("Control+z"); // rotation
  await sleep(200);
  s = await snap(page);
  check(`${tag}: undo of the rotation field restores 0°`, s.objects[R].r === 0 && renderedOk(s, R));
  await page.keyboard.press("Control+Shift+Z");
  await sleep(200);

  await select(page, T);
  r = await step("text W field (width only, height re-measured)", "object.resize", () => setField(page, "geometry-w", "300"), (x) => x.objects[T].w === 300 && x.objects[T].x === 120, 900);
  check(`${tag}: narrower text re-measured taller`, r.after.objects[T].h > r.before.objects[T].h, `h ${f2(r.before.objects[T].h)} -> ${f2(r.after.objects[T].h)}`);
  check(`${tag}: text H is read-only (no input)`, (await page.locator("#geometry-h").count()) === 0);

  // --- Opacity
  await select(page, R);
  await step("opacity 40%", "object.change_opacity", () => setField(page, "opacity", "40"), (_x, lk) => lk[R].opacity === 0.4);
  {
    const px = await pixel(page, ...center((await snap(page)).objects[R]));
    check(`${tag}: 40% opaque rectangle blends with the white canvas`, near(px[0], 255 - 0.4 * (255 - 99), 3) && near(px[2], 255 - 0.4 * (255 - 241), 3), px.join(","));
  }
  await select(page, C);
  await clickDoc(page, ...center((await snap(page)).objects[T2]), ["Shift"]);
  check(`${tag}: mixed opacity shows Mixed`, (await page.locator("#opacity").inputValue()) === "100");
  await step("opacity for circle + text", "object.change_opacity", () => setField(page, "opacity", "70"), (_x, lk) => lk[C].opacity === 0.7 && lk[T2].opacity === 0.7);
  check(`${tag}: no geometry fields for a multi-selection`, (await page.locator("#geometry-x").count()) === 0);
  check(`${tag}: no corner radius for circle + text`, (await page.locator("#corner-radius").count()) === 0);

  // --- Corner radius
  await select(page, R);
  await step("corner radius 40", "object.change_corner_radius", () => setField(page, "corner-radius", "40"), (_x, lk) => lk[R].cornerRadius === 40);
  await step("corner radius clamped to half the smaller side", "object.change_corner_radius", () => setField(page, "corner-radius", "999"), (x, lk) => lk[R].cornerRadius === Math.min(x.objects[R].w, x.objects[R].h) / 2);
  await select(page, C);
  check(`${tag}: no corner radius for a circle`, (await page.locator("#corner-radius").count()) === 0);

  // --- Stroke
  check(`${tag}: circle without stroke offers Add stroke`, (await button(page, "Add stroke").count()) === 1);
  await step("Add stroke", "object.change_stroke", () => button(page, "Add stroke").click(), (_x, lk) => lk[C].stroke === "#111111" && lk[C].strokeWidth === 2);
  await step("stroke width 8", "object.change_stroke", () => setField(page, "stroke-width", "8"), (_x, lk) => lk[C].strokeWidth === 8);
  {
    const o = (await snap(page)).objects[C];
    // On the edge at 45° (the selection border touches the circle only at its top/bottom/left/right).
    const px = await pixel(page, o.x + o.w / 2 + (o.w / 2) * Math.SQRT1_2, o.y + o.h / 2 - (o.h / 2) * Math.SQRT1_2);
    check(`${tag}: stroke drawn on the circle's edge`, px[0] < 120 && px[1] < 120, px.join(","));
  }
  await step("dashed", "object.change_stroke", () => button(page, "Dashed").click(), (_x, lk) => lk[C].strokeStyle === "dashed");
  await step("dotted", "object.change_stroke", () => button(page, "Dotted").click(), (_x, lk) => lk[C].strokeStyle === "dotted");
  await step("solid (stored as absence)", "object.change_stroke", () => button(page, "Solid").click(), (_x, lk) => lk[C].strokeStyle === undefined);
  await step("stroke color", "object.change_stroke", () => setField(page, "stroke-hex", "#ff0000"), (_x, lk) => lk[C].stroke === "#FF0000" && lk[C].strokeWidth === 8);
  r = await step("Remove stroke", "object.change_stroke", () => button(page, "Remove stroke").click(), (_x, lk) => lk[C].stroke === undefined && lk[C].strokeWidth === undefined);
  await page.keyboard.press("Control+z");
  await sleep(200);
  l = await looks(page);
  s = await snap(page);
  check(`${tag}: undo brings the red 8px stroke back exactly`, l[C].stroke === "#FF0000" && l[C].strokeWidth === 8 && lookRendered(s, l[C], C));
  await page.keyboard.press("Control+Shift+Z");
  await sleep(200);

  await select(page, T);
  check(`${tag}: no Stroke section for text`, (await page.locator("#stroke-width").count()) === 0 && (await button(page, "Add stroke").count()) === 0);
  await clickDoc(page, ...center((await snap(page)).objects[R]), ["Shift"]);
  await step("Add stroke for text + rectangle (rectangle only)", "object.change_stroke", () => button(page, "Add stroke").click(), (_x, lk) => lk[R].stroke === "#111111" && lk[T].stroke === undefined);

  // --- Flip and gestures on flipped objects (a stroke-free shape: stroked shapes have the
  // documented strokeUniform rounding residual, unrelated to flipping)
  const F = await page.evaluate(async () => {
    const { dispatchCommand } = await import("/src/features/commands/dispatch.ts");
    return dispatchCommand({ command: { operation: "shape.create", parameters: { shape: "rectangle", x: 520, y: 420, width: 260, height: 150, rotation: 30 } }, origin: "ui" }).targetIds[0];
  });
  await sleep(200);
  await select(page, F);
  await step("Flip horizontal", "object.flip", () => button(page, "Flip horizontal").click(), (x, lk) => lk[F].flipX === true && x.geometry[F].flipX && x.objects[F].r === 30);
  {
    before = await snap(page);
    const [ax, ay] = toClient(before, ...center(before.objects[F]));
    await mouseDrag(page, [ax, ay], [ax + 30, ay + 20]);
    s = await snap(page);
    oneEntry(`${tag}: drag flipped rect`, before, s, "object.move");
    check(`${tag}: flipped rect moved by Δ/zoom, flip kept`, near(s.objects[F].x - before.objects[F].x, 30 / s.scale, 0.02) && s.objects[F].fx === true && renderedOk(s, F));
  }
  {
    // Fabric draws a flipped object's handles where they'd be unflipped: dragging br keeps the opposite (top-left) corner fixed.
    before = await snap(page);
    const o0 = before.objects[F];
    const fixed0 = worldPoint(o0, -0.5, -0.5);
    const from = handleClient(before, F, "br");
    await mouseDrag(page, from, [from[0] - 20, from[1] + 25]);
    s = await snap(page);
    const o = s.objects[F];
    oneEntry(`${tag}: resize flipped + rotated rect`, before, s, "object.resize");
    check(`${tag}: flipped resize: opposite corner fixed on screen`, nearPt(worldPoint(o, -0.5, -0.5), fixed0, 0.05), `${ptStr(fixed0)} -> ${ptStr(worldPoint(o, -0.5, -0.5))}`);
    check(`${tag}: flipped resize: rendered = model (flip kept, no scale)`, renderedOk(s, F) && allIdentity(s) && o.fx === true && o.r === o0.r, `${f2(o0.w)}x${f2(o0.h)} -> ${f2(o.w)}x${f2(o.h)}`);
  }
  {
    // Off-centre grab, away and back: still a true no-op on a flipped object.
    before = await snap(page);
    const h = handleClient(before, F, "tr");
    const p: ClientPoint = [h[0] + 2, h[1] - 2];
    await mouseDrag(page, p, p, { path: [[p[0] + 40, p[1] + 30]] });
    noEntry(`${tag}: flipped rect handle away and back`, before, await snap(page));
  }
  {
    before = await snap(page);
    const expected = await rotateBy(page, F, 25);
    s = await snap(page);
    oneEntry(`${tag}: rotate flipped rect`, before, s, "object.rotate");
    check(`${tag}: flipped rotation follows the pointer`, near(s.objects[F].r, expected, 0.1) && renderedOk(s, F), `${f2(s.objects[F].r)} vs ${f2(expected)}`);
  }
  await step("Flip vertical too", "object.flip", () => button(page, "Flip vertical").click(), (x, lk) => lk[F].flipX === true && lk[F].flipY === true && x.geometry[F].flipY);
  await step("Flip horizontal back", "object.flip", () => button(page, "Flip horizontal").click(), (_x, lk) => lk[F].flipX === undefined && lk[F].flipY === true);

  await select(page, T2);
  await step("Flip text horizontally", "object.flip", () => button(page, "Flip horizontal").click(), (_x, lk) => lk[T2].flipX === true);
  {
    before = await snap(page);
    const from = handleClient(before, T2, "mr");
    await mouseDrag(page, from, [from[0] + 60, from[1]]);
    await sleep(900);
    s = await snap(page);
    oneEntry(`${tag}: width-resize flipped text`, before, s, "object.resize");
    check(`${tag}: flipped text resized, re-measured, rendered = model`, s.objects[T2].w !== before.objects[T2].w && renderedOk(s, T2) && allIdentity(s), `w ${f2(before.objects[T2].w)} -> ${f2(s.objects[T2].w)}`);
  }

  // --- Locking: geometry and flip blocked, styling allowed
  await setLocked(page, R, true);
  await select(page, R);
  check(`${tag}: locked: geometry fields and flip disabled`, (await page.locator("#geometry-x").isDisabled()) && (await page.locator("#geometry-w").isDisabled()) && (await button(page, "Flip horizontal").isDisabled()));
  await step("locked: opacity allowed", "object.change_opacity", () => setField(page, "opacity", "55"), (_x, lk) => lk[R].opacity === 0.55);
  await step("locked: corner radius allowed", "object.change_corner_radius", () => setField(page, "corner-radius", "12"), (_x, lk) => lk[R].cornerRadius === 12);
  await step("locked: stroke allowed", "object.change_stroke", () => button(page, "Dashed").click(), (_x, lk) => lk[R].strokeStyle === "dashed");
  await setLocked(page, R, false);

  // --- Rounded rectangle tool
  before = await snap(page);
  await button(page, "Rounded rectangle").click();
  await sleep(200);
  s = await snap(page);
  oneEntry(`${tag}: Rounded rectangle tool`, before, s, "shape.create");
  const RR = s.order.at(-1)!;
  check(`${tag}: rounded rectangle has a 24px radius in model and Fabric`, s.objects[RR].type === "rectangle" && s.objects[RR].cr === 24 && s.geometry[RR].appearance.cornerRadius === 24 && renderedOk(s, RR));

  // --- Stability
  const rev = (await snap(page)).revision;
  await sleep(600);
  s = await snap(page);
  check(`${tag}: no sync loop; everything rendered = model`, s.revision === rev && s.order.every((id) => renderedOk(s, id)) && allIdentity(s));
}

test("appearance and geometry: panel controls, locking, gestures on flipped objects", async ({ page }) => {
  const log = trackConsole(page);
  await appearanceSuite(page, "zoom A", { width: 1440, height: 900 });
  await appearanceSuite(page, "zoom B", { width: 1100, height: 700 });
  checkConsoleClean(log);
});
