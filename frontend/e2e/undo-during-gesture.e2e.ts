/**
 * Undo/redo that changes the selection during a gesture. Restoring another
 * object's selection mid-gesture discards Fabric's active object, which ends
 * the transform under the adapter's model guard. The dragged/resized object
 * must be put back to the model (no leftover position/scale), with no history
 * entry of its own.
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
  oneEntry,
  renderedOk,
  select,
  setupScene,
  sleep,
  snap,
  toClient,
  trackConsole,
  type ClientPoint,
} from "./helpers.ts";

const ids2name = (ids: string[], names: Record<string, string>) => ids.map((id) => names[id] ?? id);

async function healthy(page: Page, tag: string, label: string, id: string, names: Record<string, string>) {
  // The canvas still works afterwards: a fresh drag of `id` is exactly one object.move.
  await select(page, id);
  const before = await snap(page);
  const [cx, cy] = toClient(before, ...center(before.objects[id]));
  await mouseDrag(page, [cx, cy], [cx + 20, cy + 10]);
  const s = await snap(page);
  oneEntry(`${tag}: ${label}: canvas healthy afterwards (fresh drag)`, before, s, "object.move");
  check(`${tag}: ${label}: fresh drag rendered = model`, renderedOk(s, id) && allIdentity(s), ids2name(s.selected, names).join(","));
}

async function undoSuite(page: Page, tag: string, viewport: { width: number; height: number }) {
  await page.setViewportSize(viewport);
  const { R, C, T } = await setupScene(page);
  const names: Record<string, string> = { [R]: "R", [C]: "C", [T]: "T" };
  const z = (await snap(page)).scale;
  check(`${tag}: zoom`, true, `scale ${z.toFixed(3)}`);

  /** An entry whose selection is C: resize C a little (selectionBefore = selectionAfter = [C]). */
  async function entryOnC() {
    await select(page, C);
    const s = await snap(page);
    const h = handleClient(s, C, "mr");
    await mouseDrag(page, h, [h[0] + 30, h[1]]);
  }

  /**
   * Runs a gesture on R (or the R+C group) with `key` pressed mid-way, then checks that the
   * history step was applied exactly once, the gesture added nothing, everything rendered
   * matches the model with an identity transform, the restored selection stands in both the
   * store and Fabric, and nothing keeps re-rendering.
   */
  async function interrupted(
    label: string,
    { from, key, expectSelected, gestureIds }: { from: ClientPoint; key: string; expectSelected: string[]; gestureIds: string[] },
  ) {
    const before = await snap(page);
    await mouseDrag(page, from, [from[0] + 70, from[1] + 50], {
      path: [[from[0] + 35, from[1] + 25]],
      midAction: () => page.keyboard.press(key),
    });
    await sleep(200);
    const s = await snap(page);
    const undo = key === "Control+z";
    check(
      `${tag}: ${label}: history step applied once, gesture added no entry`,
      undo ? s.past === before.past - 1 && s.future === before.future + 1 : s.past === before.past + 1 && s.future === before.future - 1,
      `past ${before.past}->${s.past}, future ${before.future}->${s.future}`,
    );
    check(
      `${tag}: ${label}: all objects rendered = model, identity`,
      [R, C, T].every((id) => renderedOk(s, id)) && allIdentity(s),
      gestureIds
        .map(
          (id) =>
            `${names[id]} model c(${center(s.objects[id]).map(f2)}) fabric c(${f2(s.geometry[id].centerX)},${f2(s.geometry[id].centerY)}) s${f2(s.geometry[id].scaleX)}`,
        )
        .join(" | "),
    );
    check(
      `${tag}: ${label}: restored selection in store and Fabric`,
      eq(s.selected, expectSelected) && eq(s.active, expectSelected),
      `store ${ids2name(s.selected, names)} fabric ${ids2name(s.active, names)}`,
    );
    check(`${tag}: ${label}: no gesture left active`, (await page.evaluate(() => window.__voicecanvasDebug__!.gestureActive())) === false);
    const rev = s.revision;
    await sleep(500);
    const later = await snap(page);
    check(`${tag}: ${label}: no render/sync loop, no late entries`, later.revision === rev && later.past === s.past && later.future === s.future);
  }

  // 1. Move R; Ctrl+Z undoes C's entry -> selection becomes [C]
  await entryOnC();
  await select(page, R);
  let s = await snap(page);
  await interrupted("undo during move", { from: toClient(s, ...center(s.objects[R])), key: "Control+z", expectSelected: [C], gestureIds: [R] });

  // 2. Move R; Ctrl+Shift+Z redoes C's entry -> selection becomes [C]
  await select(page, R);
  s = await snap(page);
  await interrupted("redo during move", { from: toClient(s, ...center(s.objects[R])), key: "Control+Shift+Z", expectSelected: [C], gestureIds: [R] });

  // 3. Resize R (br, scale); Ctrl+Z undoes C's entry
  await select(page, R);
  s = await snap(page);
  await interrupted("undo during resize", { from: handleClient(s, R, "br"), key: "Control+z", expectSelected: [C], gestureIds: [R] });

  // 4. Resize R (mr, side); Ctrl+Shift+Z redoes C's entry
  await select(page, R);
  s = await snap(page);
  await interrupted("redo during side resize", { from: handleClient(s, R, "mr"), key: "Control+Shift+Z", expectSelected: [C], gestureIds: [R] });

  // 5. Group drag R+C; Ctrl+Z undoes an entry whose selection is T (group released mid-drag)
  {
    await select(page, T);
    const st = await snap(page);
    const [tx, ty] = toClient(st, ...center(st.objects[T]));
    await mouseDrag(page, [tx, ty], [tx + 15, ty]); // entry with selection [T]
    await select(page, R);
    await clickDoc(page, ...center((await snap(page)).objects[C]), ["Shift"]);
    s = await snap(page);
    check(`${tag}: group R+C selected`, eq(s.active, [R, C]), ids2name(s.active, names).join(","));
    await interrupted("undo during group move", { from: toClient(s, ...center(s.objects[R])), key: "Control+z", expectSelected: [T], gestureIds: [R, C] });
  }

  // 6. Control: undo that keeps the selection (R's own entry) is still discarded as stale
  {
    await select(page, R);
    s = await snap(page);
    const h = handleClient(s, R, "mr");
    await mouseDrag(page, h, [h[0] + 25, h[1]]); // R's own entry, selection [R]
    s = await snap(page);
    await interrupted("undo of own entry during resize (stale)", { from: handleClient(s, R, "br"), key: "Control+z", expectSelected: [R], gestureIds: [R] });
  }

  await healthy(page, tag, "after interrupted gestures", R, names);
}

test("undo/redo during a gesture restores the model and selection without stale entries", async ({ page }) => {
  const log = trackConsole(page);
  await undoSuite(page, "zoom A", { width: 1440, height: 900 });
  await undoSuite(page, "zoom B", { width: 1100, height: 700 });
  checkConsoleClean(log);
});
