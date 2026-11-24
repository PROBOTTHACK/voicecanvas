/**
 * On-canvas text editing (EX-1): double-click or Enter starts editing; typing,
 * range replacement and new lines happen in Fabric; ending the session commits
 * exactly one `text.update` (or `object.delete` for an emptied box), with the
 * measured height amended into the same entry. The model is untouched while
 * typing, and external changes to the edited text cancel the session.
 */
import { test, type Page } from "@playwright/test";
import {
  allIdentity,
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

interface ZoomedView {
  zoom: number;
  dx: number;
  dy: number;
}
const ZOOM_C: ZoomedView = { zoom: 1.75, dx: -40.5, dy: 17.25 };

const editingId = (page: Page) => page.evaluate(() => window.__voicecanvasDebug__!.editingObjectId());

async function texts(page: Page): Promise<Record<string, string>> {
  return page.evaluate(async () => {
    const { useEditorStore } = await import("/src/store/editorStore.ts");
    return Object.fromEntries(useEditorStore.getState().document.objects.flatMap((o) => (o.type === "text" ? [[o.id, o.text]] : [])));
  });
}

/** Rendered top-left of a text (absolute), for checking the anchor while typing. */
async function renderedTopLeft(page: Page, id: string) {
  return page.evaluate((id) => {
    const m = window.__voicecanvasDebug__!.renderedTextMetrics().find((metric) => metric.id === id)!;
    return { x: m.left, y: m.top, h: m.height };
  }, id);
}

/** Double-clicks a document point with the real mouse. */
async function dblclickDoc(page: Page, x: number, y: number) {
  const s = await snap(page);
  const [cx, cy] = toClient(s, x, y);
  await page.mouse.dblclick(cx, cy);
  await sleep(150);
}

/** TEST-ONLY: lock/unlock directly in the store (there is no lock command yet). */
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

const SETTLE = 900; // text measurement after a commit

async function editingSuite(page: Page, tag: string, viewport: { width: number; height: number }, view?: ZoomedView) {
  await page.setViewportSize(viewport);
  const { R, T, T2 } = await setupScene(page);
  if (view) await applyView(page, view.zoom, view.dx, view.dy);
  const original = await texts(page);
  let before: Snap;
  let s: Snap;

  // 1. Double-click a word: editing starts with that word selected; typing replaces it.
  await select(page, T);
  before = await snap(page);
  await dblclickDoc(page, 150, 548); // on "Hello"
  check(`${tag}: double-click starts editing the text`, (await editingId(page)) === T);
  await page.keyboard.type("Howdy");
  await sleep(150);
  s = await snap(page);
  check(`${tag}: while typing: no entry, no revision, model text unchanged`, s.past === before.past && s.revision === before.revision && (await texts(page))[T] === original[T]);
  await page.keyboard.press("Escape");
  await sleep(SETTLE);
  s = await snap(page);
  oneEntry(`${tag}: Escape commits the edit`, before, s, "text.update");
  check(`${tag}: the double-clicked word was replaced`, (await texts(page))[T] === original[T].replace("Hello", "Howdy"), (await texts(page))[T]);
  check(`${tag}: editing ended, text still selected, rendered = model`, (await editingId(page)) === null && eq(s.selected, [T]) && eq(s.active, [T]) && renderedOk(s, T) && allIdentity(s));
  check(`${tag}: position and width unchanged`, s.objects[T].x === before.objects[T].x && s.objects[T].y === before.objects[T].y && s.objects[T].w === before.objects[T].w);

  // 2. Enter starts editing with everything selected; multi-line content; top-left fixed while typing.
  before = await snap(page);
  await page.keyboard.press("Enter");
  await sleep(150);
  check(`${tag}: Enter starts editing the selected text`, (await editingId(page)) === T);
  await page.keyboard.type("First line");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Second line");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Third line");
  await sleep(150);
  const live = await renderedTopLeft(page, T);
  check(
    `${tag}: while typing new lines the box grows downward (top-left stays at the model's x/y)`,
    near(live.x, before.objects[T].x, 0.01) && near(live.y, before.objects[T].y, 0.01),
    `top-left (${f2(live.x)}, ${f2(live.y)}) vs model (${f2(before.objects[T].x)}, ${f2(before.objects[T].y)})`,
  );
  s = await snap(page);
  check(`${tag}: still no entry while typing`, s.past === before.past && s.revision === before.revision);
  await clickEmpty(page); // click empty canvas: commits and deselects
  await sleep(SETTLE);
  s = await snap(page);
  oneEntry(`${tag}: click outside commits (one entry, height amended into it)`, before, s, "text.update");
  check(`${tag}: Enter replaced all text; three lines`, (await texts(page))[T] === "First line\nSecond line\nThird line", JSON.stringify((await texts(page))[T]));
  check(
    `${tag}: measured height grew and = rendered; x/y/width unchanged`,
    s.objects[T].h > before.objects[T].h && renderedOk(s, T) && s.objects[T].x === before.objects[T].x && s.objects[T].y === before.objects[T].y && s.objects[T].w === before.objects[T].w,
    `h ${f2(before.objects[T].h)} -> ${f2(s.objects[T].h)}`,
  );
  check(`${tag}: selection cleared by the outside click`, eq(s.selected, []) && (await editingId(page)) === null);
  const multiline = s.objects[T];

  // 3. Undo/redo restore text AND measured height exactly (one step each).
  await page.keyboard.press("Control+z");
  await sleep(SETTLE);
  s = await snap(page);
  check(`${tag}: undo restores the previous text and height`, (await texts(page))[T] === original[T].replace("Hello", "Howdy") && eq(s.objects[T], before.objects[T]) && renderedOk(s, T) && s.past === before.past);
  await page.keyboard.press("Control+Shift+Z");
  await sleep(SETTLE);
  s = await snap(page);
  check(`${tag}: redo reapplies text and height, no extra entries`, eq(s.objects[T], multiline) && s.past === before.past + 1 && s.future === 0 && renderedOk(s, T));
  const rev = s.revision;
  await sleep(500);
  check(`${tag}: no sync loop after edits`, (await snap(page)).revision === rev);

  // 4. Keys inside the editor: Backspace/Delete edit characters, Ctrl+Z is not a document undo.
  await select(page, T);
  before = await snap(page);
  await page.keyboard.press("Enter"); // edit, all selected
  await page.keyboard.press("End");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Home");
  await page.keyboard.press("Delete");
  await page.keyboard.press("Control+z");
  await sleep(150);
  s = await snap(page);
  check(
    `${tag}: Backspace/Delete/Ctrl+Z while editing: object kept, no entry, no document undo`,
    s.order.includes(T) && s.past === before.past && s.future === before.future && (await editingId(page)) === T,
  );
  await page.keyboard.press("Escape");
  await sleep(SETTLE);
  s = await snap(page);
  oneEntry(`${tag}: character edits commit as one entry`, before, s, "text.update");
  await page.keyboard.press("Escape");
  s = await snap(page);
  check(`${tag}: Escape after editing clears the selection`, eq(s.selected, []));

  // 5. A session without changes adds nothing.
  await select(page, T2);
  before = await snap(page);
  await dblclickDoc(page, ...center(before.objects[T2]));
  check(`${tag}: editing T2`, (await editingId(page)) === T2);
  await page.keyboard.press("Escape");
  await sleep(300);
  noEntry(`${tag}: unchanged editing session`, before, await snap(page));

  // 6. Dragging inside the text while editing selects characters; the box doesn't move.
  await dblclickDoc(page, ...center(before.objects[T2]));
  {
    const o = before.objects[T2];
    const a = toClient(before, o.x + 10, o.y + o.h / 2);
    const b = toClient(before, o.x + o.w * 0.6, o.y + o.h / 2);
    await mouseDrag(page, a, b);
  }
  s = await snap(page);
  check(`${tag}: drag inside edited text: no move, still editing`, s.past === before.past && eq(s.objects[T2], before.objects[T2]) && (await editingId(page)) === T2);
  await page.keyboard.type("X");
  await page.keyboard.press("Escape");
  await sleep(SETTLE);
  s = await snap(page);
  oneEntry(`${tag}: drag-selected range replaced`, before, s, "text.update");
  check(`${tag}: replaced range is shorter than the original`, (await texts(page))[T2].length < original[T2].length && (await texts(page))[T2].includes("X"), JSON.stringify((await texts(page))[T2]));

  // 7. Clicking another object while editing commits, then selects that object.
  before = await snap(page);
  await page.keyboard.press("Enter");
  await page.keyboard.type("Committed by clicking R");
  await clickDoc(page, ...center(before.objects[R]));
  await sleep(SETTLE);
  s = await snap(page);
  oneEntry(`${tag}: click another object commits`, before, s, "text.update");
  check(`${tag}: R selected afterwards, text committed`, eq(s.selected, [R]) && (await texts(page))[T2] === "Committed by clicking R" && (await editingId(page)) === null);

  // 8. Moving focus to a Properties control commits before that control acts.
  await select(page, T2);
  before = await snap(page);
  await page.keyboard.press("Enter");
  await page.keyboard.type("Committed by focus");
  await page.locator("#fill-hex").click();
  await sleep(SETTLE);
  s = await snap(page);
  oneEntry(`${tag}: focusing a Properties field commits`, before, s, "text.update");
  check(`${tag}: committed text, editing over`, (await texts(page))[T2] === "Committed by focus" && (await editingId(page)) === null);
  await page.locator("#fill-hex").press("Escape");

  // 9. The Undo button while editing: the edit is committed first, then undone.
  await select(page, T2);
  before = await snap(page);
  await page.keyboard.press("Enter");
  await page.keyboard.type("Undone by the button");
  await page.getByRole("button", { name: /^Undo/ }).click();
  await sleep(SETTLE);
  s = await snap(page);
  check(
    `${tag}: Undo button mid-edit: edit committed then undone (text back, one redo step)`,
    (await texts(page))[T2] === "Committed by focus" && s.past === before.past && s.future === 1 && renderedOk(s, T2),
    `past ${before.past}->${s.past}, future ${s.future}`,
  );
  await page.keyboard.press("Control+Shift+Z");
  await sleep(SETTLE);
  check(`${tag}: redo brings the button-committed edit back`, (await texts(page))[T2] === "Undone by the button");

  // 10. Emptying the text deletes the box (one entry); undo brings it back exactly.
  await select(page, T2);
  before = await snap(page);
  await page.keyboard.press("Enter"); // all selected
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Escape");
  await sleep(400);
  s = await snap(page);
  oneEntry(`${tag}: emptied text`, before, s, "object.delete");
  check(`${tag}: emptied text box deleted, selection cleared, consistent`, !s.order.includes(T2) && eq(s.selected, []) && s.order.every((id) => renderedOk(s, id)));
  await page.keyboard.press("Control+z");
  await sleep(SETTLE);
  s = await snap(page);
  check(`${tag}: undo restores the text box exactly`, eq(s.objects[T2], before.objects[T2]) && (await texts(page))[T2] === "Undone by the button" && renderedOk(s, T2) && eq(s.selected, [T2]));

  // 11. Locked text: no editing (double-click or Enter).
  await setLocked(page, T2, true);
  await select(page, T2);
  before = await snap(page);
  await dblclickDoc(page, ...center(before.objects[T2]));
  await page.keyboard.press("Enter");
  await sleep(150);
  check(`${tag}: locked text never enters editing`, (await editingId(page)) === null);
  noEntry(`${tag}: locked text`, before, await snap(page));
  await setLocked(page, T2, false);

  // 12. Multi-selection: double-click and Enter don't edit.
  await select(page, T);
  await clickDoc(page, ...center((await snap(page)).objects[T2]), ["Shift"]);
  before = await snap(page);
  await dblclickDoc(page, ...center(before.objects[T2]));
  await page.keyboard.press("Enter");
  await sleep(150);
  check(`${tag}: no editing from a multi-selection`, (await editingId(page)) === null && eq(before.active, [T, T2]));
  noEntry(`${tag}: multi-selection double-click`, before, await snap(page));

  // 13. An external change to the edited text (e.g. a future voice command) cancels the session.
  await select(page, T2);
  before = await snap(page);
  await page.keyboard.press("Enter");
  await page.keyboard.type("This typing is discarded");
  await page.evaluate(async (id) => {
    const { dispatchCommand } = await import("/src/features/commands/dispatch.ts");
    dispatchCommand({ command: { operation: "text.update", parameters: { objectId: id, text: "Changed elsewhere" } }, origin: "ui" });
  }, T2);
  await sleep(SETTLE);
  s = await snap(page);
  check(
    `${tag}: external change cancels editing; only that change is recorded`,
    (await editingId(page)) === null && s.past === before.past + 1 && (await texts(page))[T2] === "Changed elsewhere" && renderedOk(s, T2),
    `past ${before.past}->${s.past}, text ${JSON.stringify((await texts(page))[T2])}`,
  );
  // ...and deleting it mid-edit (another path) removes it with nothing left behind.
  before = await snap(page);
  await select(page, T2);
  await page.keyboard.press("Enter");
  await page.keyboard.type("gone");
  await page.evaluate(async (id) => {
    const { dispatchCommand } = await import("/src/features/commands/dispatch.ts");
    dispatchCommand({ command: { operation: "object.delete", parameters: { objectIds: [id] } }, origin: "ui" });
  }, T2);
  await sleep(400);
  s = await snap(page);
  check(`${tag}: deleted mid-edit: one entry, editing over, consistent`, s.past === before.past + 1 && !s.order.includes(T2) && (await editingId(page)) === null && s.order.every((id) => renderedOk(s, id)));
  await page.keyboard.press("Control+z");
  await sleep(SETTLE);

  // 14. Rotated text: edit adds a line; the unrotated top-left stays the model's x/y.
  await page.evaluate(async (id) => {
    const { dispatchCommand } = await import("/src/features/commands/dispatch.ts");
    dispatchCommand({ command: { operation: "object.rotate", parameters: { objectId: id, rotation: 30 } }, origin: "ui" });
  }, T2);
  await sleep(SETTLE);
  await select(page, T2);
  before = await snap(page);
  await page.keyboard.press("Enter");
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("on a rotated box");
  await page.keyboard.press("Escape");
  await sleep(SETTLE);
  s = await snap(page);
  oneEntry(`${tag}: rotated text edit`, before, s, "text.update");
  check(
    `${tag}: rotated text: x/y/width/rotation unchanged, taller, rendered = model`,
    s.objects[T2].x === before.objects[T2].x && s.objects[T2].y === before.objects[T2].y && s.objects[T2].w === before.objects[T2].w && s.objects[T2].r === 30 && s.objects[T2].h > before.objects[T2].h && renderedOk(s, T2),
  );

  // 15. Regression: a drag after all of this is one exact object.move.
  await select(page, R);
  before = await snap(page);
  const [cx, cy] = toClient(before, ...center(before.objects[R]));
  await mouseDrag(page, [cx, cy], [cx + 20, cy + 10]);
  s = await snap(page);
  oneEntry(`${tag}: drag after editing`, before, s, "object.move");
  check(`${tag}: everything consistent at the end`, s.order.every((id) => renderedOk(s, id)) && allIdentity(s));
}

test("on-canvas text editing: one entry per session, model untouched while typing", async ({ page }) => {
  const log = trackConsole(page);
  await editingSuite(page, "zoom A", { width: 1440, height: 900 });
  await editingSuite(page, "zoom B", { width: 1100, height: 700 });
  // Zoomed in (175%) with a fractional pan: a large window so the whole page stays in view.
  await editingSuite(page, "zoom C (175%, panned)", { width: 2560, height: 2000 }, ZOOM_C);
  checkConsoleClean(log);
});
