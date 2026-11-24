/**
 * Arrangement (EX-5): layer order (buttons, shortcuts, Layers drag-and-drop and
 * Alt+arrows) checked by real pixels at an overlap; hide/show (not drawn, not
 * clickable, not box-selectable, deselected); lock/unlock (no move/resize/
 * reorder/delete, styling allowed); align and distribute exact in the model and
 * on the canvas, including a rotated object; undo/redo.
 */
import { test, type Page } from "@playwright/test";
import {
  allIdentity,
  center,
  check,
  checkConsoleClean,
  clickDoc,
  clickEmpty,
  eq,
  f2,
  mouseDrag,
  near,
  noEntry,
  oneEntry,
  openEditor,
  pixel,
  renderedOk,
  sleep,
  snap,
  toClient,
  trackConsole,
  type Snap,
} from "./helpers.ts";

const RED = [239, 68, 68, 255];
const BLUE = [59, 130, 246, 255];
const GREEN = [34, 197, 94, 255];
const WHITE = [255, 255, 255, 255];
const OVERLAP: [number, number] = [380, 280]; // inside A, B and C (away from any selection border)
const ONLY_B: [number, number] = [530, 200]; // inside B, outside the other shapes' bounding boxes (Fabric hit-tests boxes)

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const row = (page: Page, id: string) => page.locator(`[aria-label='Layers'] li[data-object-id='${id}']`);
const rendered = (page: Page) => page.evaluate(() => window.__voicecanvasDebug__!.renderedObjectIds());

/** Visual (rotated) bounds from the model, computed independently of the app. */
function bounds(s: Snap, id: string) {
  const o = s.objects[id];
  const r = (o.r * Math.PI) / 180;
  const hw = (o.w * Math.abs(Math.cos(r)) + o.h * Math.abs(Math.sin(r))) / 2;
  const hh = (o.w * Math.abs(Math.sin(r)) + o.h * Math.abs(Math.cos(r))) / 2;
  const [cx, cy] = center(o);
  return { left: cx - hw, right: cx + hw, top: cy - hh, bottom: cy + hh };
}

async function scene(page: Page) {
  await openEditor(page);
  const ids = await page.evaluate(async () => {
    const { dispatchCommand } = await import("/src/features/commands/dispatch.ts");
    type Command = Parameters<typeof dispatchCommand>[0]["command"];
    const run = (command: Command) => dispatchCommand({ command, origin: "ui" }).targetIds[0];
    // Bottom to top: T, A, B, C.
    const T = run({ operation: "text.create", parameters: { text: "Arrange me", x: 100, y: 700, width: 400, fontSize: 40 } });
    return {
      T,
      A: run({ operation: "shape.create", parameters: { shape: "rectangle", x: 100, y: 100, width: 300, height: 200, fill: "#EF4444" } }),
      B: run({ operation: "shape.create", parameters: { shape: "rectangle", x: 250, y: 180, width: 300, height: 200, fill: "#3B82F6" } }),
      C: run({ operation: "shape.create", parameters: { shape: "circle", x: 300, y: 220, width: 200, height: 200, fill: "#22C55E" } }),
    };
  });
  await sleep(900);
  return ids;
}

async function arrangeSuite(page: Page, tag: string, viewport: { width: number; height: number }) {
  await page.setViewportSize(viewport);
  const { A, B, C, T } = await scene(page);
  const N: Record<string, string> = { [A]: "A", [B]: "B", [C]: "C", [T]: "T" };
  const names = (ids: string[]) => ids.map((id) => N[id] ?? id).join(",");
  let before: Snap;
  let s: Snap;

  /** One action = one entry of `op`; then model order, Fabric order and the pixel on top all agree. */
  async function orderStep(label: string, op: string, action: () => Promise<void>, expected: string[], topColor: number[]) {
    const b = await snap(page);
    await action();
    await sleep(200);
    const after = await snap(page);
    oneEntry(`${tag}: ${label}`, b, after, op);
    const px = await pixel(page, ...OVERLAP);
    check(
      `${tag}: ${label}: order ${names(expected)} in model and canvas, right shape on top`,
      eq(after.order, expected) && eq(await rendered(page), after.order) && eq(px, topColor),
      `${names(after.order)} / ${px.join(",")}`,
    );
    return after;
  }

  check(`${tag}: initial order T,A,B,C (C on top)`, eq((await snap(page)).order, [T, A, B, C]) && eq(await pixel(page, ...OVERLAP), GREEN));

  // --- Panel buttons (A selected)
  await clickDoc(page, 130, 130); // only A there
  s = await orderStep("Bring to front", "layer.bring_to_front", () => button(page, "Bring to front").click(), [T, B, C, A], RED);
  check(`${tag}: A still selected after reordering`, eq(s.selected, [A]) && eq(s.active, [A]));
  await orderStep("Send backward", "layer.move_backward", () => button(page, "Send backward").click(), [T, B, A, C], GREEN);
  await orderStep("Send to back", "layer.send_to_back", () => button(page, "Send to back").click(), [A, T, B, C], GREEN);
  await orderStep("Bring forward", "layer.move_forward", () => button(page, "Bring forward").click(), [T, A, B, C], GREEN);
  before = await snap(page);
  await button(page, "Bring to front").click();
  await button(page, "Bring to front").click(); // already at the front: no-op
  await sleep(150);
  s = await snap(page);
  check(`${tag}: to front twice = one entry (the second is a no-op)`, s.past === before.past + 1 && eq(s.order, [T, B, C, A]));

  // --- Shortcuts (A selected, at the front)
  await orderStep("Ctrl+[", "layer.move_backward", () => page.keyboard.press("Control+BracketLeft"), [T, B, A, C], GREEN);
  await orderStep("Ctrl+]", "layer.move_forward", () => page.keyboard.press("Control+BracketRight"), [T, B, C, A], RED);
  await orderStep("Ctrl+Shift+[", "layer.send_to_back", () => page.keyboard.press("Control+Shift+BracketLeft"), [A, T, B, C], GREEN);
  await orderStep("Ctrl+Shift+]", "layer.bring_to_front", () => page.keyboard.press("Control+Shift+BracketRight"), [T, B, C, A], RED);

  // --- Multi-selection keeps its relative order and stays selected
  await clickEmpty(page);
  await clickDoc(page, ...ONLY_B);
  await clickDoc(page, 130, 130, ["Shift"]); // B + A
  before = await snap(page);
  check(`${tag}: A+B selected`, eq([...before.active].sort(), [A, B].sort()), `active ${names(before.active)}, store ${names(before.selected)}`);
  s = await orderStep("send A+B to back", "layer.send_to_back", () => button(page, "Send to back").click(), [B, A, T, C], GREEN);
  check(`${tag}: A+B still selected (store and Fabric) after reordering`, eq([...s.selected].sort(), [A, B].sort()) && eq([...s.active].sort(), [A, B].sort()) && allIdentity(s));
  await orderStep("bring A+B to front", "layer.bring_to_front", () => button(page, "Bring to front").click(), [T, C, B, A], RED);

  // --- Layers panel: drag and drop, Alt+arrows
  await clickEmpty(page);
  s = await orderStep("drag C's row above A's row", "layer.move_to", () => row(page, C).dragTo(row(page, A), { targetPosition: { x: 40, y: 3 } }), [T, B, A, C], GREEN);
  await orderStep("drag C's row below B's row", "layer.move_to", () => row(page, C).dragTo(row(page, B), { targetPosition: { x: 40, y: 29 } }), [T, C, B, A], RED);
  await row(page, B).locator("button").first().click();
  await orderStep("Alt+ArrowUp on B's row", "layer.move_forward", () => page.keyboard.press("Alt+ArrowUp"), [T, C, A, B], BLUE);
  check(`${tag}: focus stays on B's row after Alt+ArrowUp`, await page.evaluate((id) => document.activeElement?.closest("li")?.getAttribute("data-object-id") === id, B));
  await orderStep("Alt+ArrowDown", "layer.move_backward", () => page.keyboard.press("Alt+ArrowDown"), [T, C, B, A], RED);

  // --- Hide / show
  before = await snap(page);
  await row(page, B).hover(); // toggles show on hover
  await row(page, B).getByRole("button", { name: /^Hide / }).click();
  await sleep(150);
  s = await snap(page);
  const hiddenId = (await page.evaluate(async () => (await import("/src/store/editorStore.ts")).useEditorStore.getState().document.objects.filter((o) => !o.visible).map((o) => o.id)))[0];
  check(`${tag}: eye hides B (one entry)`, hiddenId === B && s.past === before.past + 1 && s.headOp === "object.set_visible", `${hiddenId}`);
  check(`${tag}: hidden B not drawn`, eq(await pixel(page, ...ONLY_B), WHITE), (await pixel(page, ...ONLY_B)).join(","));
  await clickDoc(page, ...ONLY_B);
  s = await snap(page);
  check(`${tag}: hidden B not clickable`, !s.selected.includes(B) && !s.active.includes(B));
  {
    const [x0, y0] = toClient(s, 560, 200);
    await mouseDrag(page, [x0, y0], toClient(s, 450, 360)); // marquee over B's exposed area
  }
  s = await snap(page);
  check(`${tag}: hidden B not box-selectable`, !s.selected.includes(B) && !s.active.includes(B), names(s.selected));
  await row(page, B).locator("button").first().click();
  check(`${tag}: hidden B not selectable from Layers`, !(await snap(page)).selected.includes(B));
  check(`${tag}: hidden row shows its eye toggle pressed`, (await row(page, B).getByRole("button", { name: /^Show / }).getAttribute("aria-pressed")) === "true");
  before = await snap(page);
  await row(page, B).getByRole("button", { name: /^Show / }).click();
  await sleep(150);
  s = await snap(page);
  oneEntry(`${tag}: eye shows B`, before, s, "object.set_visible");
  check(`${tag}: B drawn again`, eq(await pixel(page, ...ONLY_B), BLUE));
  await clickDoc(page, ...ONLY_B);
  before = await snap(page);
  check(`${tag}: B selected before Ctrl+Shift+H`, eq(before.selected, [B]));
  await page.keyboard.press("Control+Shift+H");
  await sleep(150);
  s = await snap(page);
  oneEntry(`${tag}: Ctrl+Shift+H`, before, s, "object.set_visible");
  check(`${tag}: hiding deselects B (store and Fabric)`, eq(s.selected, []) && eq(s.active, []));
  await page.keyboard.press("Control+z");
  await sleep(200);
  s = await snap(page);
  check(`${tag}: undo shows B and restores its selection`, eq(s.selected, [B]) && eq(await pixel(page, ...ONLY_B), BLUE));

  // --- Lock / unlock
  await clickDoc(page, 130, 130);
  before = await snap(page);
  await button(page, "Lock").click();
  await sleep(150);
  s = await snap(page);
  oneEntry(`${tag}: Lock button`, before, s, "object.set_locked");
  check(`${tag}: locked: Unlock offered, arrange buttons and geometry disabled, row not draggable`,
    (await button(page, "Unlock").count()) === 1 &&
      (await button(page, "Bring to front").isDisabled()) &&
      (await button(page, "Align left edges").isDisabled()) &&
      (await page.locator("#geometry-x").isDisabled()) &&
      (await row(page, A).getAttribute("draggable")) === "false" &&
      (await row(page, A).getByRole("button", { name: /^Unlock / }).getAttribute("aria-pressed")) === "true",
  );
  before = await snap(page);
  {
    const [ax, ay] = toClient(before, 130, 130);
    await mouseDrag(page, [ax, ay], [ax + 60, ay + 40]);
  }
  await page.keyboard.press("Delete");
  await page.keyboard.press("Control+Shift+BracketLeft");
  await sleep(150);
  noEntry(`${tag}: locked A: drag, Delete and reorder shortcut do nothing`, before, await snap(page));
  await page.locator("#fill-hex").click();
  await page.locator("#fill-hex").fill("#B91C1C");
  await page.locator("#fill-hex").press("Enter");
  await sleep(150);
  oneEntry(`${tag}: locked A can still be restyled`, before, await snap(page), "object.change_fill");
  before = await snap(page);
  await page.keyboard.press("Control+Shift+L");
  await sleep(150);
  s = await snap(page);
  oneEntry(`${tag}: Ctrl+Shift+L unlocks`, before, s, "object.set_locked");
  check(`${tag}: unlocked: Lock offered again`, (await button(page, "Lock").count()) === 1 && (await page.locator("#geometry-x").isEnabled()));
  await page.keyboard.press("Control+z"); // unlock
  await page.keyboard.press("Control+z"); // fill
  await page.keyboard.press("Control+z"); // lock
  await sleep(200);

  // --- Align (several -> each other; one -> page), including a rotated object
  await page.evaluate(async (id) => {
    const { dispatchCommand } = await import("/src/features/commands/dispatch.ts");
    dispatchCommand({ command: { operation: "object.rotate", parameters: { objectId: id, rotation: 30 } }, origin: "ui" });
  }, B);
  await sleep(200);
  await clickEmpty(page);
  {
    s = await snap(page);
    const [x0, y0] = toClient(s, 60, 60);
    await mouseDrag(page, [x0, y0], toClient(s, 600, 480)); // marquee: A, B, C
  }
  before = await snap(page);
  check(`${tag}: A, B (rotated), C selected`, eq([...before.selected].sort(), [A, B, C].sort()), names(before.selected));
  const unionLeft = Math.min(...[A, B, C].map((id) => bounds(before, id).left));
  await button(page, "Align left edges").click();
  await sleep(200);
  s = await snap(page);
  oneEntry(`${tag}: Align left`, before, s, "layout.align");
  check(
    `${tag}: Align left: every visual left edge at the group's left`,
    [A, B, C].every((id) => near(bounds(s, id).left, unionLeft, 0.01)) && [A, B, C].every((id) => renderedOk(s, id)) && allIdentity(s),
    [A, B, C].map((id) => f2(bounds(s, id).left)).join(" "),
  );
  check(`${tag}: Align left: only positions changed (size, rotation kept)`, [A, B, C].every((id) => s.objects[id].w === before.objects[id].w && s.objects[id].r === before.objects[id].r && s.objects[id].y === before.objects[id].y));
  await page.keyboard.press("Control+z");
  await sleep(200);
  s = await snap(page);
  check(`${tag}: undo restores the positions exactly`, eq(s.objects, before.objects));

  // Distribute: three objects, equal gaps, outermost fixed
  before = s;
  await button(page, "Distribute horizontally").click();
  await sleep(200);
  s = await snap(page);
  const sortedIds = [A, B, C].sort((p, q) => bounds(before, p).left - bounds(before, q).left);
  const gaps = [bounds(s, sortedIds[1]).left - bounds(s, sortedIds[0]).right, bounds(s, sortedIds[2]).left - bounds(s, sortedIds[1]).right];
  oneEntry(`${tag}: Distribute horizontally`, before, s, "layout.distribute");
  check(
    `${tag}: Distribute: equal gaps, outermost fixed, rendered = model`,
    near(gaps[0], gaps[1], 0.02) && eq(s.objects[sortedIds[0]], before.objects[sortedIds[0]]) && eq(s.objects[sortedIds[2]], before.objects[sortedIds[2]]) && [A, B, C].every((id) => renderedOk(s, id)),
    `gaps ${gaps.map(f2).join(", ")}`,
  );
  await clickDoc(page, 130, 130);
  await clickDoc(page, ...center((await snap(page)).objects[C]), ["Shift"]);
  check(`${tag}: Distribute disabled for two objects`, await button(page, "Distribute horizontally").isDisabled());

  // One object aligns to the page
  await clickEmpty(page);
  await clickDoc(page, ...center((await snap(page)).objects[T]));
  before = await snap(page);
  await button(page, "Align horizontal centers").click();
  await sleep(200);
  s = await snap(page);
  oneEntry(`${tag}: align one object to the page`, before, s, "layout.align");
  check(`${tag}: text centered on the page`, near(s.objects[T].x + s.objects[T].w / 2, 540, 0.01) && renderedOk(s, T), f2(s.objects[T].x));

  const rev = s.revision;
  await sleep(500);
  s = await snap(page);
  check(`${tag}: no sync loop; canvas order = model order; everything rendered = model`, s.revision === rev && eq(await rendered(page), s.order) && s.order.every((id) => renderedOk(s, id)));
}

test("arrange: layer order, Layers drag/keys, hide, lock, align and distribute", async ({ page }) => {
  const log = trackConsole(page);
  await arrangeSuite(page, "zoom A", { width: 1440, height: 900 });
  await arrangeSuite(page, "zoom B", { width: 1100, height: 700 });
  checkConsoleClean(log);
});
