/**
 * Groups (EX-8b). Ctrl/Cmd+G groups the selection; clicking any leaf then
 * selects the whole group, which moves, resizes, rotates and flips as one
 * (one command per gesture; rendered = model for every leaf). Double-click
 * enters a group, Escape leaves it. Layers shows a tree (expand/collapse, eye
 * and lock on group rows, child rows select the child). A hidden group is not
 * drawn and can't be clicked; a locked group has no handles. Align and layer
 * order treat a group as one object. Ctrl/Cmd+Shift+G ungroups. Undo/redo all
 * the way back and forward.
 */
import { test, type Page } from "@playwright/test";
import {
  activeHandleClient,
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
  oneEntry,
  openEditor,
  pixel,
  RECT_FILL,
  renderedOk,
  sleep,
  snap,
  toClient,
  trackConsole,
  type ClientPoint,
  type Snap,
} from "./helpers.ts";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const layerRow = (page: Page, id: string) => page.locator(`[aria-label='Layers'] li[data-object-id='${id}']`);

/** The document tree as nested IDs ({ groupId: [...] }), bottom to top. */
const treeOf = (page: Page) =>
  page.evaluate(async () => {
    const { useEditorStore } = await import("/src/store/editorStore.ts");
    type Node = string | { [id: string]: Node[] };
    type Obj = { id: string; type: string; children?: Obj[] };
    const walk = (list: Obj[]): Node[] => list.map((o) => (o.type === "group" ? { [o.id]: walk(o.children!) } : o.id));
    return walk(useEditorStore.getState().document.objects as Obj[]);
  });

/** Visual bounds of an object (a group's are computed from its leaves). */
const boundsOf = (page: Page, id: string) =>
  page.evaluate(async (id) => {
    const { useEditorStore } = await import("/src/store/editorStore.ts");
    const tree = await import("/src/features/document/tree.ts");
    return tree.objectBounds(tree.findObject(useEditorStore.getState().document, id)!);
  }, id);

const ids = (s: Snap) => [...s.selected];

async function scene(page: Page) {
  await openEditor(page);
  const created = await page.evaluate(async () => {
    const { dispatchCommand } = await import("/src/features/commands/dispatch.ts");
    type Command = Parameters<typeof dispatchCommand>[0]["command"];
    const run = (command: Command) => dispatchCommand({ command, origin: "ui" }).targetIds[0];
    return {
      A: run({ operation: "shape.create", parameters: { shape: "rectangle", x: 100, y: 100, width: 200, height: 100 } }),
      B: run({ operation: "shape.create", parameters: { shape: "rectangle", x: 400, y: 260, width: 120, height: 120 } }),
      T: run({ operation: "text.create", parameters: { text: "Grouped text", x: 120, y: 420, width: 300, fontSize: 40 } }),
      C: run({ operation: "shape.create", parameters: { shape: "rectangle", x: 700, y: 700, width: 100, height: 100 } }),
    };
  });
  await sleep(400);
  return created;
}

async function groupSuite(page: Page, tag: string, viewport: { width: number; height: number }, view?: { zoom: number; dx: number; dy: number }) {
  await page.setViewportSize(viewport);
  const { A, B, T, C } = await scene(page);
  if (view) await applyView(page, view.zoom, view.dx, view.dy);
  const initial = await snap(page);
  const initialTree = await treeOf(page);
  let before: Snap;
  let s: Snap;
  const leaves = [A, B, T];
  const allRendered = (snapshot: Snap) => [A, B, T, C].every((id) => renderedOk(snapshot, id));

  // --- Ctrl+G groups the selection
  await clickEmpty(page);
  await clickDoc(page, ...center(initial.objects[A]));
  await clickDoc(page, ...center(initial.objects[B]), ["Shift"]);
  await clickDoc(page, ...center(initial.objects[T]), ["Shift"]);
  before = await snap(page);
  await page.keyboard.press("Control+g");
  await sleep(200);
  s = await snap(page);
  oneEntry(`${tag}: Ctrl+G`, before, s, "group.create");
  const G = s.selected[0];
  check(`${tag}: the new group is selected, its leaves are active`, s.selected.length === 1 && eq([...s.active].sort(), [...leaves].sort()), `${ids(s)} / ${s.active}`);
  check(`${tag}: tree: group at the topmost member's place`, eq(await treeOf(page), [{ [G]: [A, B, T] }, C]), JSON.stringify(await treeOf(page)));
  check(`${tag}: grouping changes no leaf`, eq(s.objects, initial.objects) && allRendered(s));

  // --- Clicking any child selects the group
  await clickEmpty(page);
  await clickDoc(page, ...center(s.objects[B]));
  s = await snap(page);
  check(`${tag}: click on a child selects the whole group`, eq(s.selected, [G]) && eq([...s.active].sort(), [...leaves].sort()), `${ids(s)} / ${s.active}`);

  // --- Drag from an unselected group: one press moves the whole group
  await clickEmpty(page);
  before = await snap(page);
  {
    const from = toClient(before, ...center(before.objects[A]));
    await mouseDrag(page, from, [from[0] + 60, from[1] + 40]);
    s = await snap(page);
    oneEntry(`${tag}: drag group`, before, s, "object.move");
    const dx = s.objects[A].x - before.objects[A].x;
    const dy = s.objects[A].y - before.objects[A].y;
    check(
      `${tag}: drag: every leaf moved by the same delta`,
      near(dx, 60 / s.scale, 0.02) && near(dy, 40 / s.scale, 0.02) && leaves.every((id) => near(s.objects[id].x - before.objects[id].x, dx, 1e-6) && near(s.objects[id].y - before.objects[id].y, dy, 1e-6)),
      `${f2(dx)},${f2(dy)}`,
    );
    check(`${tag}: drag: C untouched, group still selected, rendered = model`, eq(s.objects[C], before.objects[C]) && eq(s.selected, [G]) && allRendered(s));
    check(`${tag}: drag: rectangle pixels at A's new center`, eq(await pixel(page, ...center(s.objects[A])), RECT_FILL));
  }

  // --- Pressing the empty space inside an unselected group's box grabs the group
  await clickEmpty(page);
  before = await snap(page);
  {
    // Between A (right edge ~360 after the drag) and B: inside the group's box, on no object.
    const gx = (before.objects[A].x + before.objects[A].w + before.objects[B].x) / 2;
    const gy = before.objects[A].y + 10;
    const from = toClient(before, gx, gy);
    await mouseDrag(page, from, [from[0] - 30, from[1] + 20]);
    s = await snap(page);
    oneEntry(`${tag}: drag from a gap in the group`, before, s, "object.move");
    check(
      `${tag}: gap drag: the whole group moved and is selected`,
      eq(s.selected, [G]) && leaves.every((id) => near(s.objects[id].x - before.objects[id].x, -30 / s.scale, 0.02)) && allRendered(s),
      `${ids(s)} dx ${f2(s.objects[A].x - before.objects[A].x)}`,
    );
  }

  // --- Corner scale: proportional, one selection.scale
  before = await snap(page);
  {
    const from = await activeHandleClient(page, "br");
    await mouseDrag(page, from, [from[0] + 50, from[1] + 30]);
    s = await snap(page);
    oneEntry(`${tag}: group corner scale`, before, s, "selection.scale");
    const k = s.objects[A].w / before.objects[A].w;
    check(`${tag}: scale: leaves scaled by one factor`, k > 1 && near(s.objects[B].w / before.objects[B].w, k, 1e-3) && near(s.objects[A].h / before.objects[A].h, k, 1e-3), f2(k));
    check(`${tag}: scale: rendered = model, still the group`, allRendered(s) && eq(s.selected, [G]));
  }

  // --- Rotate: one selection.rotate about the group's center
  before = await snap(page);
  {
    const from = await activeHandleClient(page, "mtr");
    const br = await activeHandleClient(page, "br");
    const tl = await activeHandleClient(page, "tl");
    const c: ClientPoint = [(tl[0] + br[0]) / 2, (tl[1] + br[1]) / 2];
    const r = Math.hypot(from[0] - c[0], from[1] - c[1]);
    const path: ClientPoint[] = [10, 20, 30].map((deg) => {
      const a = ((deg - 90) * Math.PI) / 180;
      return [Math.round(c[0] + r * Math.cos(a)), Math.round(c[1] + r * Math.sin(a))];
    });
    await mouseDrag(page, from, path[2], { path: path.slice(0, 2) });
    s = await snap(page);
    oneEntry(`${tag}: group rotate`, before, s, "selection.rotate");
    check(`${tag}: rotate: every leaf turned by the same angle`, s.objects[A].r > 5 && near(s.objects[B].r, s.objects[A].r, 1e-6) && near(s.objects[T].r, s.objects[A].r, 1e-6), f2(s.objects[A].r));
    check(`${tag}: rotate: rendered = model`, allRendered(s));
  }

  // --- Flip from the panel: one selection.flip, bounds unchanged
  before = await snap(page);
  {
    const b0 = await boundsOf(page, G);
    await button(page, "Flip horizontal").click();
    await sleep(200);
    s = await snap(page);
    oneEntry(`${tag}: group flip`, before, s, "selection.flip");
    const b1 = await boundsOf(page, G);
    check(`${tag}: flip: mirrored in place (same bounds)`, near(b0.left, b1.left, 0.05) && near(b0.right, b1.right, 0.05) && near(b0.top, b1.top, 0.05), `${JSON.stringify(b0)} -> ${JSON.stringify(b1)}`);
    check(`${tag}: flip: rendered = model`, allRendered(s) && s.objects[A].fx === true);
  }

  // --- Double-click enters the group, Escape leaves it
  await clickEmpty(page);
  s = await snap(page);
  await clickDoc(page, ...center(s.objects[A]));
  {
    const [cx, cy] = toClient(s, ...center(s.objects[A]));
    await page.mouse.dblclick(cx, cy);
    await sleep(150);
  }
  s = await snap(page);
  check(`${tag}: double-click selects the child under the pointer`, eq(s.selected, [A]) && eq(s.active, [A]), `${ids(s)} / ${s.active}`);
  await clickDoc(page, ...center(s.objects[B]));
  s = await snap(page);
  check(`${tag}: inside the group a click selects another child`, eq(s.selected, [B]), ids(s).join(","));
  await page.keyboard.press("Escape");
  await sleep(100);
  s = await snap(page);
  check(`${tag}: Escape goes back up to the group`, eq(s.selected, [G]), ids(s).join(","));
  await page.keyboard.press("Escape");
  await sleep(100);
  check(`${tag}: Escape again clears the selection`, (await snap(page)).selected.length === 0);

  // --- Layers tree
  check(`${tag}: Layers: group row expanded at depth 0, children at depth 1`, (await layerRow(page, G).getAttribute("aria-expanded")) === "true" && (await layerRow(page, A).getAttribute("data-depth")) === "1");
  await button(page, "Collapse Group").click();
  await sleep(100);
  check(`${tag}: Layers: collapsing hides the child rows`, (await layerRow(page, A).count()) === 0 && (await layerRow(page, G).getAttribute("aria-expanded")) === "false");
  await button(page, "Expand Group").click();
  await sleep(100);
  check(`${tag}: Layers: expanding shows them again`, (await layerRow(page, A).count()) === 1);
  await layerRow(page, B).locator("button").first().click();
  await sleep(100);
  s = await snap(page);
  check(`${tag}: Layers: a child row selects the child`, eq(s.selected, [B]) && eq(s.active, [B]), ids(s).join(","));

  // --- Hidden group: not drawn, can't be clicked
  before = await snap(page);
  await button(page, "Hide Group").click();
  await sleep(200);
  s = await snap(page);
  oneEntry(`${tag}: hide group`, before, s, "object.set_visible");
  check(`${tag}: hidden: nothing selected, A not drawn`, s.selected.length === 0 && !eq(await pixel(page, ...center(s.objects[A])), RECT_FILL));
  await clickDoc(page, ...center(s.objects[A]));
  check(`${tag}: hidden: clicking where it was selects nothing`, (await snap(page)).selected.length === 0);
  await button(page, "Show Group").click();
  await sleep(200);
  s = await snap(page);
  check(`${tag}: shown again: A drawn`, eq(await pixel(page, ...center(s.objects[A])), RECT_FILL));

  // --- Locked group: selectable, no handles, can't be dragged
  await button(page, "Lock Group").click();
  await sleep(150);
  await clickEmpty(page);
  s = await snap(page);
  await clickDoc(page, ...center(s.objects[A]));
  s = await snap(page);
  check(`${tag}: locked group selected without handles`, eq(s.selected, [G]) && s.activeControls.length === 0, s.activeControls.join(","));
  before = s;
  {
    const from = toClient(s, ...center(s.objects[A]));
    await mouseDrag(page, from, [from[0] + 40, from[1]]);
  }
  s = await snap(page);
  check(`${tag}: locked group doesn't move`, s.past === before.past && eq(s.objects, before.objects) && allRendered(s));
  await button(page, "Unlock Group").click();
  await sleep(150);

  // --- Align and layer order with a group
  await clickEmpty(page);
  s = await snap(page);
  await clickDoc(page, ...center(s.objects[A]));
  await clickDoc(page, ...center(s.objects[C]), ["Shift"]);
  s = await snap(page);
  check(`${tag}: group + C selected`, eq([...s.selected].sort(), [G, C].sort()), ids(s).join(","));
  before = s;
  await button(page, "Align left edges").click();
  await sleep(200);
  s = await snap(page);
  oneEntry(`${tag}: align group + C`, before, s, "layout.align");
  const gb = await boundsOf(page, G);
  const cb = await boundsOf(page, C);
  check(`${tag}: align: the group's box and C share their left edge`, near(gb.left, cb.left, 0.02), `${f2(gb.left)} vs ${f2(cb.left)}`);
  check(`${tag}: align: rendered = model`, allRendered(s));
  await clickEmpty(page);
  await clickDoc(page, ...center(s.objects[A]));
  before = await snap(page);
  await page.keyboard.press("Control+Shift+BracketRight");
  await sleep(150);
  s = await snap(page);
  oneEntry(`${tag}: bring group to front`, before, s, "layer.bring_to_front");
  check(`${tag}: layer order: the group moved above C, children in order`, eq(await treeOf(page), [C, { [G]: [A, B, T] }]), JSON.stringify(await treeOf(page)));
  check(`${tag}: layer order: canvas stacking follows the leaves`, eq(s.order, [C, G]) && allRendered(s));

  // --- Ctrl+Shift+G ungroups
  before = await snap(page);
  await page.keyboard.press("Control+Shift+g");
  await sleep(200);
  s = await snap(page);
  oneEntry(`${tag}: Ctrl+Shift+G`, before, s, "group.ungroup");
  check(`${tag}: ungroup: children in place and selected`, eq(await treeOf(page), [C, A, B, T]) && eq(s.selected, [A, B, T]) && eq(s.objects, before.objects) && allRendered(s), `${JSON.stringify(await treeOf(page))} / ${ids(s)}`);

  // --- Undo all, redo all
  const final = await snap(page);
  const finalTree = await treeOf(page);
  while ((await snap(page)).past > initial.past) await page.keyboard.press("Control+z");
  await sleep(200);
  s = await snap(page);
  check(`${tag}: undo back to the start`, eq(s.objects, initial.objects) && eq(await treeOf(page), initialTree) && allRendered(s));
  while ((await snap(page)).future > 0) await page.keyboard.press("Control+Shift+Z");
  await sleep(200);
  s = await snap(page);
  check(`${tag}: redo everything: same final state`, eq(s.objects, final.objects) && eq(await treeOf(page), finalTree) && allRendered(s));
}

test("groups: group, select, transform, enter, layers, hide, lock, align, ungroup", async ({ page }) => {
  const log = trackConsole(page);
  await groupSuite(page, "zoom A", { width: 1440, height: 900 });
  await groupSuite(page, "zoom B", { width: 1100, height: 700 });
  await groupSuite(page, "zoom C (175%, panned)", { width: 2560, height: 2000 }, { zoom: 1.75, dx: -40.5, dy: 17.25 });
  checkConsoleClean(log);
});
