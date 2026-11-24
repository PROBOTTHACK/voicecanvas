/**
 * Delete (VC-004d): Delete/Backspace and the Properties button remove the
 * selection in one undoable step; text fields keep Backspace; deleting during a
 * drag or before a text is measured leaves no stale state.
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
  renderedOk,
  select,
  setupScene,
  sleep,
  snap,
  toClient,
  trackConsole,
  type Snap,
} from "./helpers.ts";

const rendered = async (page: Page) => page.evaluate(() => window.__voicecanvasDebug__!.renderedObjectIds());
const layerRows = async (page: Page) =>
  page.$$eval("[aria-label='Layers'] li[data-object-id]", (els) => els.map((e) => (e as HTMLElement).dataset.objectId!));
/** Store order (bottom->top) equals Fabric order; Layers lists the same objects. */
async function consistent(page: Page, s: Snap) {
  const r = await rendered(page);
  const rows = await layerRows(page);
  return eq(r, s.order) && eq([...rows].sort(), [...s.order].sort()) && s.order.every((id) => renderedOk(s, id)) && allIdentity(s);
}

async function deleteSuite(page: Page, tag: string, viewport: { width: number; height: number }) {
  await page.setViewportSize(viewport);
  const { R, C, T, T2 } = await setupScene(page);
  const N: Record<string, string> = { [R]: "R", [C]: "C", [T]: "T", [T2]: "T2" };
  const names = (ids: string[]) => ids.map((id) => N[id] ?? id).join(",");
  const s0 = await snap(page);
  check(`${tag}: zoom`, true, `scale ${s0.scale.toFixed(3)}`);
  const fullOrder = s0.order;

  // 1. Delete key: single object
  await select(page, C);
  let before = await snap(page);
  await page.keyboard.press("Delete");
  await sleep(200);
  let s = await snap(page);
  oneEntry(`${tag}: Delete key (C)`, before, s, "object.delete");
  check(
    `${tag}: Delete: C gone from store, Fabric and Layers; order of the rest kept`,
    eq(
      s.order,
      fullOrder.filter((id) => id !== C),
    ) && (await consistent(page, s)),
    names(s.order),
  );
  check(`${tag}: Delete: selection cleared (store and Fabric)`, eq(s.selected, []) && eq(s.active, []));

  // 2. Undo / redo
  await page.keyboard.press("Control+z");
  await sleep(250);
  s = await snap(page);
  check(
    `${tag}: undo restores C: same ID, layer position, geometry, selection`,
    eq(s.order, fullOrder) &&
      eq(s.objects[C], before.objects[C]) &&
      eq(s.selected, [C]) &&
      eq(s.active, [C]) &&
      (await consistent(page, s)) &&
      s.past === before.past,
  );
  await page.keyboard.press("Control+Shift+Z");
  await sleep(250);
  s = await snap(page);
  check(`${tag}: redo deletes C again, no extra entries`, !s.order.includes(C) && s.past === before.past + 1 && s.future === 0 && (await consistent(page, s)));
  await page.keyboard.press("Control+z");
  await sleep(250);

  // 3. Backspace: multi-selection (group) in one step
  await select(page, R);
  await clickDoc(page, ...center((await snap(page)).objects[T2]), ["Shift"]);
  before = await snap(page);
  check(`${tag}: group R+T2 selected`, eq(before.active, [R, T2]), names(before.active));
  await page.keyboard.press("Backspace");
  await sleep(250);
  s = await snap(page);
  oneEntry(`${tag}: Backspace group delete (one step)`, before, s, "object.delete");
  check(
    `${tag}: group delete: R and T2 gone, rest consistent`,
    eq(
      s.order,
      fullOrder.filter((id) => id !== R && id !== T2),
    ) &&
      (await consistent(page, s)) &&
      eq(s.selected, []) &&
      eq(s.active, []),
    names(s.order),
  );
  await page.keyboard.press("Control+z");
  await sleep(300);
  s = await snap(page);
  check(
    `${tag}: undo group delete: both back, positions/order/selection exact`,
    eq(s.order, fullOrder) &&
      eq(s.objects[R], before.objects[R]) &&
      eq(s.objects[T2], before.objects[T2]) &&
      eq(s.selected, [R, T2]) &&
      eq(s.active, [R, T2]) &&
      (await consistent(page, s)),
  );

  // 4. Properties panel button
  await select(page, T);
  before = await snap(page);
  const button = page.getByRole("button", { name: /^Delete/ });
  check(`${tag}: Properties shows an enabled Delete button`, (await button.count()) === 1 && (await button.isEnabled()));
  await button.click();
  await sleep(250);
  s = await snap(page);
  oneEntry(`${tag}: Properties Delete button (T)`, before, s, "object.delete");
  check(
    `${tag}: button: T gone, consistent, panel back to Document`,
    !s.order.includes(T) && (await consistent(page, s)) && (await page.getByRole("button", { name: /^Delete/ }).count()) === 0,
  );
  await page.keyboard.press("Control+z");
  await sleep(300);

  // 5. Delete key with focus on a Layers row (not a text field) deletes that selection
  await page.locator(`[aria-label='Layers'] li[data-object-id='${C}'] button`).first().click();
  await sleep(100);
  before = await snap(page);
  check(`${tag}: Layers row click selects C`, eq(before.selected, [C]));
  await page.keyboard.press("Delete");
  await sleep(250);
  s = await snap(page);
  oneEntry(`${tag}: Delete with Layers row focused`, before, s, "object.delete");
  await page.keyboard.press("Control+z");
  await sleep(300);

  // 6. Backspace while typing in a text field never deletes (nothing selected -> Document panel)
  await clickDoc(page, 1070, 1070);
  before = await snap(page);
  const hex = page.locator("#background-hex");
  await hex.click();
  await hex.press("End");
  await hex.press("Backspace");
  await sleep(150);
  s = await snap(page);
  noEntry(`${tag}: Backspace in the background hex field`, before, s);
  check(`${tag}: hex field edited by Backspace`, (await hex.inputValue()).length === 6, await hex.inputValue());
  await hex.press("Escape");
  await page
    .locator("body")
    .click({ position: { x: 5, y: 5 } })
    .catch(() => {});
  await sleep(100);

  // 7. Delete during an active drag: the object is deleted; the drag commits nothing
  await select(page, R);
  before = await snap(page);
  {
    const [cx, cy] = toClient(before, ...center(before.objects[R]));
    await mouseDrag(page, [cx, cy], [cx + 80, cy + 40], { path: [[cx + 40, cy + 20]], midAction: () => page.keyboard.press("Delete") });
    await sleep(250);
    s = await snap(page);
    check(
      `${tag}: Delete mid-drag: exactly one entry (object.delete), no move`,
      s.past === before.past + 1 && s.headOp === "object.delete",
      `past ${before.past}->${s.past} head ${s.headOp}`,
    );
    check(
      `${tag}: Delete mid-drag: R gone, consistent, no gesture active`,
      !s.order.includes(R) && (await consistent(page, s)) && !(await page.evaluate(() => window.__voicecanvasDebug__!.gestureActive())),
    );
    await page.keyboard.press("Control+z");
    await sleep(300);
    s = await snap(page);
    check(`${tag}: undo restores R at its pre-drag position`, eq(s.objects[R], before.objects[R]) && (await consistent(page, s)));
  }

  // 8. Delete a text whose measurement is still pending (created + deleted in one tick)
  {
    before = await snap(page);
    const id = await page.evaluate(async () => {
      const { dispatchCommand } = await import("/src/features/commands/dispatch.ts");
      const { deleteSelection } = await import("/src/features/commands/deleteSelection.ts");
      const { setSelection } = await import("/src/features/selection/selection.ts");
      const created = dispatchCommand({
        command: { operation: "text.create", parameters: { text: "Pending measurement text box", x: 100, y: 900, width: 300, fontSize: 36 } },
        origin: "ui",
      }).targetIds[0];
      setSelection([created]);
      deleteSelection();
      return created;
    });
    await sleep(900);
    s = await snap(page);
    check(
      `${tag}: pending-measurement text deleted: create + delete only, no late sync`,
      s.past === before.past + 2 && s.headOp === "object.delete" && !s.order.includes(id) && (await consistent(page, s)),
      `past ${before.past}->${s.past}`,
    );
    await page.keyboard.press("Control+z");
    await sleep(900);
    s = await snap(page);
    check(`${tag}: undo brings the text back, measured and rendered = model`, s.order.includes(id) && renderedOk(s, id) && (await consistent(page, s)));
    const rev = s.revision;
    await sleep(500);
    check(`${tag}: no sync loop after delete/undo`, (await snap(page)).revision === rev);
  }

  // 9. Nothing selected: Delete does nothing
  await clickDoc(page, 1070, 1070);
  before = await snap(page);
  await page.keyboard.press("Delete");
  await sleep(150);
  noEntry(`${tag}: Delete with nothing selected`, before, await snap(page));

  // 10. Regression: a fresh drag after all of this is one object.move
  await select(page, C);
  before = await snap(page);
  const [cx, cy] = toClient(before, ...center(before.objects[C]));
  await mouseDrag(page, [cx, cy], [cx + 20, cy + 10]);
  s = await snap(page);
  oneEntry(`${tag}: drag after deletes`, before, s, "object.move");
  check(`${tag}: drag after deletes: consistent`, await consistent(page, s));
}

test("delete: keys and button, undo/redo, text fields, mid-drag and pending measurement", async ({ page }) => {
  const log = trackConsole(page);
  await deleteSuite(page, "zoom A", { width: 1440, height: 900 });
  await deleteSuite(page, "zoom B", { width: 1100, height: 700 });
  checkConsoleClean(log);
});
