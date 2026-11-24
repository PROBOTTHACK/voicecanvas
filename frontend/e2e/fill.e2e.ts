/**
 * Fill color (VC-004e) and the shared color field: hex entry and picker commit
 * one `object.change_fill` each, multi-selection and "Mixed", invalid input and
 * Escape, edits bound to the objects selected when typing started, locked
 * objects can be recolored, and the background field still works.
 */
import { test, type Page } from "@playwright/test";
import {
  allIdentity,
  center,
  check,
  checkConsoleClean,
  clickDoc,
  eq,
  mouseDrag,
  noEntry,
  oneEntry,
  pixel,
  renderedOk,
  select,
  setupScene,
  sleep,
  snap,
  toClient,
  trackConsole,
  type Snap,
} from "./helpers.ts";

interface Fills {
  model: Record<string, string>;
  rendered: Record<string, string>;
  background: string;
}

/** Model fill vs Fabric fill for every object. */
async function fills(page: Page): Promise<Fills> {
  return page.evaluate(async () => {
    const { useEditorStore } = await import("/src/store/editorStore.ts");
    const model = Object.fromEntries(useEditorStore.getState().document.objects.map((o) => [o.id, o.fill]));
    const rendered = Object.fromEntries(window.__voicecanvasDebug__!.renderedGeometry().map((g) => [g.id, g.fill]));
    return { model, rendered, background: useEditorStore.getState().document.background };
  });
}
const fillsAgree = (f: Fills) =>
  eq(Object.keys(f.model).sort(), Object.keys(f.rendered).sort()) && Object.keys(f.model).every((id) => f.model[id] === f.rendered[id]);
const hexOf = (rgba: number[]) =>
  "#" +
  rgba
    .slice(0, 3)
    .map((n) => n.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();

async function typeHex(page: Page, value: string, { enter = true, selector = "#fill-hex" } = {}) {
  const hex = page.locator(selector);
  await hex.click();
  await hex.fill(value);
  if (enter) await hex.press("Enter");
  await sleep(150);
}
/** Native color picker: several `input` events (dragging), then one `change` (closed). */
async function pick(page: Page, label: string, value: string, drags = 3) {
  await page.evaluate(
    ([label, value, drags]) => {
      const picker = document.querySelector<HTMLInputElement>(`input[type=color][aria-label="${label}"]`)!;
      for (let i = 0; i < drags; i++) {
        picker.value = "#" + String(i + 1).repeat(6);
        picker.dispatchEvent(new Event("input", { bubbles: true }));
      }
      picker.value = value;
      picker.dispatchEvent(new Event("input", { bubbles: true }));
      picker.dispatchEvent(new Event("change", { bubbles: true }));
    },
    [label, value, drags] as const,
  );
  await sleep(150);
}
/**
 * TEST-ONLY: locks or unlocks an object directly in the store. There is no
 * lock UI or command yet (planned with layer controls); this simulates a
 * locked object so the lock rules can be checked end to end.
 */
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

async function fillSuite(page: Page, tag: string, viewport: { width: number; height: number }) {
  await page.setViewportSize(viewport);
  const { R, C, T } = await setupScene(page);
  const hex = page.locator("#fill-hex");
  let before: Snap;
  let s: Snap;
  let f: Fills;
  let fb: Fills;

  // 1. Hex entry on a rectangle: one entry, model + Fabric + pixels + panel agree
  await select(page, R);
  f = await fills(page);
  check(`${tag}: panel shows the rectangle's fill`, (await hex.inputValue()).toUpperCase() === f.model[R].toUpperCase(), await hex.inputValue());
  before = await snap(page);
  await typeHex(page, "#ff0000");
  s = await snap(page);
  f = await fills(page);
  oneEntry(`${tag}: hex entry (R)`, before, s, "object.change_fill");
  check(`${tag}: R fill = #FF0000 in model and Fabric; others untouched`, f.model[R] === "#FF0000" && fillsAgree(f) && f.model[C] !== "#FF0000");
  const px = hexOf(await pixel(page, ...center(before.objects[R])));
  check(`${tag}: R renders red on the canvas`, px === "#FF0000", px);
  check(`${tag}: selection kept, geometry unchanged`, eq(s.selected, [R]) && eq(s.active, [R]) && eq(s.objects, before.objects) && renderedOk(s, R));
  check(`${tag}: panel shows #FF0000`, (await hex.inputValue()).toUpperCase() === "#FF0000");

  // 2. Circle (hex without #) and text
  await select(page, C);
  before = await snap(page);
  await typeHex(page, "00aa00");
  s = await snap(page);
  f = await fills(page);
  oneEntry(`${tag}: hex without # (C)`, before, s, "object.change_fill");
  check(`${tag}: C normalized to #00AA00, Fabric agrees`, f.model[C] === "#00AA00" && fillsAgree(f));

  await select(page, T);
  before = await snap(page);
  await typeHex(page, "#123");
  await sleep(700);
  s = await snap(page);
  f = await fills(page);
  oneEntry(`${tag}: text recolor (T), no text.sync_layout follows`, before, s, "object.change_fill");
  check(
    `${tag}: T #112233, height/geometry unchanged, rendered ok`,
    f.model[T] === "#112233" && fillsAgree(f) && eq(s.objects[T], before.objects[T]) && renderedOk(s, T),
  );

  // 3. Color picker: many input events, one change -> exactly one entry
  before = await snap(page);
  await pick(page, "Pick fill color", "#336699");
  s = await snap(page);
  f = await fills(page);
  oneEntry(`${tag}: picker change (T)`, before, s, "object.change_fill");
  check(`${tag}: picker result #336699`, f.model[T] === "#336699" && fillsAgree(f));

  // 4. Multi-selection: Mixed, one entry recolors all, group stays selected
  await select(page, R);
  await clickDoc(page, ...center((await snap(page)).objects[C]), ["Shift"]);
  before = await snap(page);
  check(
    `${tag}: group R+C selected; fill shows Mixed`,
    eq(before.active, [R, C]) && (await hex.inputValue()) === "" && (await hex.getAttribute("placeholder")) === "Mixed",
  );
  await typeHex(page, "#654321");
  s = await snap(page);
  f = await fills(page);
  oneEntry(`${tag}: group recolor`, before, s, "object.change_fill");
  check(
    `${tag}: both #654321, group still selected, geometry unchanged`,
    f.model[R] === "#654321" &&
      f.model[C] === "#654321" &&
      fillsAgree(f) &&
      eq(s.active, [R, C]) &&
      eq(s.selected, [R, C]) &&
      eq(s.objects, before.objects) &&
      allIdentity(s),
  );
  check(`${tag}: panel shows the shared color`, (await hex.inputValue()).toUpperCase() === "#654321");
  before = await snap(page);
  await pick(page, "Pick fill color for 2 objects", "#0000ff");
  s = await snap(page);
  oneEntry(`${tag}: group picker`, before, s, "object.change_fill");

  // 5. Undo / redo restore colors on canvas and in the panel
  await page.keyboard.press("Control+z");
  await sleep(250);
  f = await fills(page);
  s = await snap(page);
  check(
    `${tag}: undo restores #654321 (model, Fabric, panel), group kept`,
    f.model[R] === "#654321" && f.model[C] === "#654321" && fillsAgree(f) && (await hex.inputValue()).toUpperCase() === "#654321" && eq(s.active, [R, C]),
  );
  await page.keyboard.press("Control+Shift+Z");
  await sleep(250);
  f = await fills(page);
  check(
    `${tag}: redo reapplies #0000FF`,
    f.model[R] === "#0000FF" && f.model[C] === "#0000FF" && fillsAgree(f) && (await hex.inputValue()).toUpperCase() === "#0000FF",
  );

  // 6. Invalid, Escape, same color
  await select(page, R);
  before = await snap(page);
  await typeHex(page, "#12");
  s = await snap(page);
  check(
    `${tag}: invalid hex: no entry, inline error shown, draft kept`,
    s.past === before.past && s.revision === before.revision && (await page.locator("#fill-hex-error").isVisible()) && (await hex.inputValue()) === "#12",
  );
  await typeHex(page, "#abcdef", { enter: false });
  await hex.press("Escape");
  await sleep(150);
  s = await snap(page);
  f = await fills(page);
  check(
    `${tag}: Escape reverts: no entry, field back to model, error cleared`,
    s.past === before.past &&
      s.revision === before.revision &&
      f.model[R] === "#0000FF" &&
      (await hex.inputValue()).toUpperCase() === "#0000FF" &&
      (await page.locator("#fill-hex-error").count()) === 0,
  );
  await typeHex(page, "#0000ff");
  s = await snap(page);
  check(`${tag}: same color: no entry`, s.past === before.past && s.revision === before.revision);

  // 7. Backspace in the fill field edits text, never deletes the object
  await hex.click();
  await hex.press("End");
  await hex.press("Backspace");
  await sleep(100);
  s = await snap(page);
  check(`${tag}: Backspace in fill field: object kept, no entry`, s.order.includes(R) && s.past === before.past && (await hex.inputValue()).length === 6);
  await hex.press("Escape");
  await sleep(100);

  // 8. Target capture: type, then click ANOTHER object on the canvas
  await select(page, R);
  before = await snap(page);
  fb = await fills(page);
  await typeHex(page, "#abcdef", { enter: false });
  await clickDoc(page, ...center(before.objects[C]));
  await sleep(150);
  s = await snap(page);
  f = await fills(page);
  oneEntry(`${tag}: type then click another object`, before, s, "object.change_fill");
  check(
    `${tag}: only R recolored (not the newly selected C)`,
    f.model[R] === "#ABCDEF" && f.model[C] === fb.model[C] && fillsAgree(f),
    JSON.stringify([f.model[R], f.model[C]]),
  );
  check(`${tag}: C now selected, panel shows C's fill`, eq(s.selected, [C]) && (await hex.inputValue()).toUpperCase() === f.model[C].toUpperCase());

  // 8b. ...then shift-click another object (single -> multi panel)
  await select(page, T);
  before = await snap(page);
  fb = await fills(page);
  await typeHex(page, "#fedcba", { enter: false });
  await clickDoc(page, ...center(before.objects[R]), ["Shift"]);
  await sleep(150);
  s = await snap(page);
  f = await fills(page);
  oneEntry(`${tag}: type then shift-click`, before, s, "object.change_fill");
  check(
    `${tag}: only T recolored, R untouched, selection T+R`,
    f.model[T] === "#FEDCBA" && f.model[R] === fb.model[R] && fillsAgree(f) && eq([...s.selected].sort(), [R, T].sort()),
  );

  // 8c. ...then click empty canvas (field unmounts)
  await select(page, C);
  before = await snap(page);
  fb = await fills(page);
  await typeHex(page, "#0f0f0f", { enter: false });
  await clickDoc(page, 1070, 1070);
  await sleep(150);
  s = await snap(page);
  f = await fills(page);
  oneEntry(`${tag}: type then click empty canvas`, before, s, "object.change_fill");
  check(
    `${tag}: C recolored, nothing else, selection empty`,
    f.model[C] === "#0F0F0F" && f.model[R] === fb.model[R] && f.model[T] === fb.model[T] && fillsAgree(f) && eq(s.selected, []),
  );

  // 9. Locked object: recolor allowed; move and delete still blocked
  await setLocked(page, R, true);
  await select(page, R);
  before = await snap(page);
  check(`${tag}: locked R: fill field enabled`, await hex.isEnabled());
  await typeHex(page, "#00ffff");
  s = await snap(page);
  f = await fills(page);
  oneEntry(`${tag}: recolor locked R`, before, s, "object.change_fill");
  check(`${tag}: locked R is #00FFFF, Fabric agrees`, f.model[R] === "#00FFFF" && fillsAgree(f));
  await page
    .locator("body")
    .click({ position: { x: 5, y: 5 } })
    .catch(() => {});
  await select(page, R);
  before = await snap(page);
  await page.keyboard.press("Delete");
  await sleep(150);
  noEntry(`${tag}: Delete on locked R`, before, await snap(page));
  {
    const [cx, cy] = toClient(before, ...center(before.objects[R]));
    await mouseDrag(page, [cx, cy], [cx + 60, cy + 30]);
  }
  noEntry(`${tag}: drag on locked R`, before, await snap(page));
  await setLocked(page, R, false);

  // 10. Recolor -> drag -> undo twice restores both steps exactly
  await select(page, C);
  const base = await snap(page);
  const baseFills = await fills(page);
  await typeHex(page, "#aa00aa");
  await select(page, C);
  {
    const [cx, cy] = toClient(base, ...center(base.objects[C]));
    await mouseDrag(page, [cx, cy], [cx + 40, cy + 20]);
  }
  s = await snap(page);
  check(`${tag}: recolor + drag = two entries`, s.past === base.past + 2 && s.headOp === "object.move", `past ${base.past}->${s.past} head ${s.headOp}`);
  await page.keyboard.press("Control+z");
  await sleep(250);
  f = await fills(page);
  s = await snap(page);
  check(`${tag}: undo 1: position back, color kept`, eq(s.objects[C], base.objects[C]) && f.model[C] === "#AA00AA" && fillsAgree(f));
  await page.keyboard.press("Control+z");
  await sleep(250);
  f = await fills(page);
  s = await snap(page);
  check(`${tag}: undo 2: original color`, f.model[C] === baseFills.model[C] && fillsAgree(f) && eq(s.objects, base.objects));

  // 11. Background field (shared ColorField) still works; Escape reverts
  await clickDoc(page, 1070, 1070);
  before = await snap(page);
  await typeHex(page, "#eeeeee", { selector: "#background-hex" });
  s = await snap(page);
  oneEntry(`${tag}: background hex`, before, s, "document.set_background");
  check(`${tag}: background #EEEEEE`, (await fills(page)).background === "#EEEEEE");
  before = await snap(page);
  await typeHex(page, "#123456", { enter: false, selector: "#background-hex" });
  await page.locator("#background-hex").press("Escape");
  await sleep(150);
  s = await snap(page);
  check(
    `${tag}: background Escape reverts (no entry, still #EEEEEE)`,
    s.past === before.past && (await fills(page)).background === "#EEEEEE" && (await page.locator("#background-hex").inputValue()).toUpperCase() === "#EEEEEE",
  );
  before = await snap(page);
  await pick(page, "Pick background color", "#dddddd");
  s = await snap(page);
  oneEntry(`${tag}: background picker`, before, s, "document.set_background");
  check(`${tag}: no fill field without a selection`, (await hex.count()) === 0);
  check(`${tag}: everything consistent at the end`, fillsAgree(await fills(page)) && s.order.every((id) => renderedOk(s, id)) && allIdentity(s));
}

test("fill color: hex and picker, multi-selection, target capture, locked objects, background", async ({ page }) => {
  const log = trackConsole(page);
  await fillSuite(page, "zoom A", { width: 1440, height: 900 });
  await fillSuite(page, "zoom B", { width: 1100, height: 700 });
  checkConsoleClean(log);
});
