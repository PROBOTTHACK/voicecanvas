/**
 * New shapes (EX-6): triangle, polygon, star and line. Toolbar creation; real
 * pixels show the outline (not the box); resize/rotate/flip keep rendered =
 * model; polygon sides and star points/depth from the panel; line end handles
 * (exact on the ends, the other end fixed, Shift snaps to 15°, Escape cancels,
 * locked lines don't move); line stroke width sets its thickness; a thin line
 * is easy to click; align with the new shapes; undo/redo.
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
  handleClient,
  mouseDrag,
  near,
  nearPt,
  noEntry,
  oneEntry,
  openEditor,
  pixel,
  ptStr,
  renderedOk,
  setLocked,
  sleep,
  snap,
  toClient,
  trackConsole,
  worldPoint,
  type ClientPoint,
  type Snap,
} from "./helpers.ts";

const WHITE = [255, 255, 255, 255];
const ORANGE = [245, 158, 11, 255]; // triangle default fill
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const tool = (page: Page, name: string) => page.getByRole("toolbar", { name: "Tools" }).getByRole("button", { name, exact: true });

interface Model {
  type: string;
  sides?: number;
  points?: number;
  innerRadius?: number;
  strokeWidth?: number;
  strokeStyle?: string;
  flipX?: boolean;
  flipY?: boolean;
}
const model = (page: Page, id: string): Promise<Model> =>
  page.evaluate(async (id) => {
    const { findLeaf } = await import("/src/features/document/tree.ts");
    const o = findLeaf((await import("/src/store/editorStore.ts")).useEditorStore.getState().document, id)!;
    return {
      type: o.type,
      sides: o.type === "polygon" ? o.sides : undefined,
      points: o.type === "star" ? o.points : undefined,
      innerRadius: o.type === "star" ? o.innerRadius : undefined,
      strokeWidth: o.strokeWidth,
      strokeStyle: o.strokeStyle,
      flipX: o.flipX,
      flipY: o.flipY,
    };
  }, id);

/** A line's end points from its model box. */
function ends(s: Snap, id: string) {
  const o = s.objects[id];
  const [cx, cy] = center(o);
  const r = (o.r * Math.PI) / 180;
  const hx = (Math.cos(r) * o.w) / 2;
  const hy = (Math.sin(r) * o.w) / 2;
  return { start: { x: cx - hx, y: cy - hy }, end: { x: cx + hx, y: cy + hy } };
}

async function setField(page: Page, id: string, value: string) {
  const input = page.locator(`#${id}`);
  await input.click();
  await input.fill(value);
  await input.press("Enter");
  await sleep(200);
}

async function scene(page: Page) {
  await openEditor(page);
  const ids = await page.evaluate(async () => {
    const { dispatchCommand } = await import("/src/features/commands/dispatch.ts");
    type Command = Parameters<typeof dispatchCommand>[0]["command"];
    const run = (command: Command) => dispatchCommand({ command, origin: "ui" }).targetIds[0];
    return {
      TRI: run({ operation: "shape.create", parameters: { shape: "triangle", x: 60, y: 60, width: 240, height: 210 } }),
      POLY: run({ operation: "shape.create", parameters: { shape: "polygon", x: 380, y: 60, width: 220, height: 220 } }),
      STAR: run({ operation: "shape.create", parameters: { shape: "star", x: 700, y: 60, width: 220, height: 220 } }),
      LINE: run({ operation: "shape.create", parameters: { shape: "line", x1: 120, y1: 520, x2: 520, y2: 640, strokeWidth: 4 } }),
    };
  });
  await sleep(300);
  return ids;
}

async function shapesSuite(page: Page, tag: string, viewport: { width: number; height: number }, view?: { zoom: number; dx: number; dy: number }) {
  await page.setViewportSize(viewport);
  const { TRI, POLY, STAR, LINE } = await scene(page);
  if (view) await applyView(page, view.zoom, view.dx, view.dy);
  let before: Snap;
  let s: Snap;

  s = await snap(page);
  check(`${tag}: all four rendered = model, identity`, [TRI, POLY, STAR, LINE].every((id) => renderedOk(s, id)) && allIdentity(s));

  // --- The outline is drawn, not the box
  check(`${tag}: triangle: apex area filled, top-left box corner empty`, eq(await pixel(page, 180, 80), ORANGE) && eq(await pixel(page, 75, 75), WHITE));
  check(`${tag}: hexagon: box corner empty, center filled`, eq(await pixel(page, 385, 65), WHITE) && !eq(await pixel(page, 490, 170), WHITE));
  check(`${tag}: star: box corner and the notch below the top point empty, center filled`, eq(await pixel(page, 705, 65), WHITE) && eq(await pixel(page, 770, 90), WHITE) && !eq(await pixel(page, 810, 170), WHITE));

  // --- Resize keeps the opposite corner; flip mirrors the outline
  await clickDoc(page, 180, 200);
  before = await snap(page);
  check(`${tag}: triangle selected with 8 handles + rotation`, eq(before.selected, [TRI]) && before.activeControls.length === 9);
  {
    const o0 = before.objects[TRI];
    const tl0 = worldPoint(o0, -0.5, -0.5);
    const from = handleClient(before, TRI, "br");
    await mouseDrag(page, from, [from[0] + 40, from[1] + 30]);
    s = await snap(page);
    oneEntry(`${tag}: resize triangle`, before, s, "object.resize");
    check(`${tag}: triangle resize: top-left fixed, grew, rendered = model`, nearPt(worldPoint(s.objects[TRI], -0.5, -0.5), tl0, 0.05) && s.objects[TRI].w > o0.w && renderedOk(s, TRI), ptStr(worldPoint(s.objects[TRI], -0.5, -0.5)));
  }
  before = await snap(page);
  await button(page, "Flip vertical").click();
  await sleep(150);
  s = await snap(page);
  oneEntry(`${tag}: flip triangle`, before, s, "object.flip");
  check(`${tag}: flipped triangle: the wide edge is now on top (top-left area filled)`, eq(await pixel(page, 85, 70), ORANGE) && renderedOk(s, TRI), (await pixel(page, 85, 70)).join(","));

  // --- Rotate the star
  await clickDoc(page, 810, 170);
  before = await snap(page);
  {
    const from = handleClient(before, STAR, "mtr");
    const [cx, cy] = toClient(before, ...center(before.objects[STAR]));
    await mouseDrag(page, from, [Math.round(cx + (from[1] - cy) * -1), Math.round(cy + (from[0] - cx))], { path: [[Math.round(cx + 60), Math.round(cy - 60)]] });
  }
  s = await snap(page);
  oneEntry(`${tag}: rotate star`, before, s, "object.rotate");
  check(`${tag}: rotated star rendered = model`, renderedOk(s, STAR) && s.objects[STAR].r !== 0, f2(s.objects[STAR].r));

  // --- Panel: star points and depth, polygon sides
  before = await snap(page);
  await setField(page, "star-points", "8");
  await setField(page, "star-depth", "30");
  s = await snap(page);
  const starModel = await model(page, STAR);
  check(`${tag}: star points 8 and inner radius 30% (two entries)`, starModel.points === 8 && starModel.innerRadius === 0.3 && s.past === before.past + 2 && s.headOp === "shape.update" && renderedOk(s, STAR));
  await clickDoc(page, 490, 170);
  before = await snap(page);
  await setField(page, "polygon-sides", "3");
  s = await snap(page);
  oneEntry(`${tag}: polygon sides`, before, s, "shape.update");
  check(
    `${tag}: polygon now has 3 sides; its box corner is still empty`,
    // (395, 100): inside the box, outside the 3-sided outline (apex at the top center), clear of the handles.
    (await model(page, POLY)).sides === 3 && eq(await pixel(page, 395, 100), WHITE) && renderedOk(s, POLY),
    `sides ${(await model(page, POLY)).sides}, corner ${(await pixel(page, 395, 100)).join(",")}`,
  );
  check(`${tag}: no star fields for a polygon`, (await page.locator("#star-points").count()) === 0);

  // --- Line: click near it, handles on the ends, drag an end
  s = await snap(page);
  {
    const e = ends(s, LINE);
    const mid = { x: (e.start.x + e.end.x) / 2, y: (e.start.y + e.end.y) / 2 };
    // 4 screen px off the 4 px line still hits it (6 px hit padding)
    const [mx, my] = toClient(s, mid.x, mid.y);
    await page.mouse.click(mx, my - 5);
    await sleep(100);
  }
  before = await snap(page);
  check(`${tag}: thin line selected by a click 5 screen px off it`, eq(before.selected, [LINE]));
  check(`${tag}: line shows only its two end handles, exactly on its ends`, (() => {
    const e = ends(before, LINE);
    const p1 = handleClient(before, LINE, "p1");
    const p2 = handleClient(before, LINE, "p2");
    const want1 = toClient(before, e.start.x, e.start.y);
    const want2 = toClient(before, e.end.x, e.end.y);
    return eq([...before.activeControls].sort(), ["p1", "p2"]) && Math.abs(p1[0] - want1[0]) <= 1 && Math.abs(p1[1] - want1[1]) <= 1 && Math.abs(p2[0] - want2[0]) <= 1 && Math.abs(p2[1] - want2[1]) <= 1;
  })());
  check(`${tag}: no Fill section and no remove-stroke for a line; H read-only`, (await page.locator("#fill-hex").count()) === 0 && (await button(page, "Remove stroke").count()) === 0 && (await page.locator("#geometry-h").count()) === 0);
  {
    const e0 = ends(before, LINE);
    const from = handleClient(before, LINE, "p2");
    const to: ClientPoint = [from[0] + 60, from[1] + 80];
    await mouseDrag(page, from, to);
    s = await snap(page);
    const e = ends(s, LINE);
    oneEntry(`${tag}: drag the line's end`, before, s, "line.set_endpoints");
    check(`${tag}: start fixed, end moved by the pointer delta / zoom, thickness kept`,
      nearPt(e.start, e0.start, 0.05) && nearPt(e.end, { x: e0.end.x + 60 / s.scale, y: e0.end.y + 80 / s.scale }, 1.5 / s.scale) && s.objects[LINE].h === 4 && renderedOk(s, LINE),
      `${ptStr(e0.end)} -> ${ptStr(e.end)}`);
  }
  before = await snap(page);
  {
    const e0 = ends(before, LINE);
    const from = handleClient(before, LINE, "p1");
    await page.keyboard.down("Shift");
    await mouseDrag(page, from, [from[0] - 37, from[1] + 23]);
    await page.keyboard.up("Shift");
    s = await snap(page);
    oneEntry(`${tag}: Shift-drag the line's start`, before, s, "line.set_endpoints");
    check(`${tag}: Shift snaps the angle to 15° and keeps the other end`, Math.abs(((s.objects[LINE].r % 15) + 15) % 15) < 0.02 || Math.abs((((s.objects[LINE].r % 15) + 15) % 15) - 15) < 0.02, f2(s.objects[LINE].r));
    check(`${tag}: Shift-drag: the end stayed fixed`, nearPt(ends(s, LINE).end, e0.end, 0.05));
  }
  // Escape cancels a line end drag
  before = await snap(page);
  {
    const from = handleClient(before, LINE, "p2");
    await mouseDrag(page, from, [from[0] + 50, from[1]], { path: [[from[0] + 25, from[1]]], midAction: () => page.keyboard.press("Escape") });
    s = await snap(page);
    noEntry(`${tag}: Escape mid line drag`, before, s);
    check(`${tag}: after Escape the line renders at the model`, renderedOk(s, LINE));
  }
  // Stroke width sets the thickness; dashed
  before = await snap(page);
  await setField(page, "stroke-width", "10");
  s = await snap(page);
  oneEntry(`${tag}: line stroke width`, before, s, "object.change_stroke");
  check(`${tag}: line thickness follows the stroke width`, s.objects[LINE].h === 10 && (await model(page, LINE)).strokeWidth === 10 && renderedOk(s, LINE));
  await button(page, "Dashed").click();
  await sleep(150);
  check(`${tag}: dashed line`, (await model(page, LINE)).strokeStyle === "dashed");
  // Length via the W field
  before = await snap(page);
  await setField(page, "geometry-w", "250");
  s = await snap(page);
  oneEntry(`${tag}: line length field`, before, s, "object.resize");
  check(`${tag}: line length 250, thickness unchanged`, s.objects[LINE].w === 250 && s.objects[LINE].h === 10 && renderedOk(s, LINE));
  // Locked line: no handles, doesn't move
  await setLocked(page, LINE, true);
  before = await snap(page);
  {
    const e = ends(before, LINE);
    const [mx, my] = toClient(before, (e.start.x + e.end.x) / 2, (e.start.y + e.end.y) / 2);
    await mouseDrag(page, [mx, my], [mx + 40, my + 40]);
  }
  s = await snap(page);
  noEntry(`${tag}: locked line doesn't move`, before, s);
  check(`${tag}: locked line has no handles`, s.activeControls.length === 0);
  await setLocked(page, LINE, false);

  // --- Toolbar creates each new shape
  for (const [label, type] of [["Triangle", "triangle"], ["Polygon", "polygon"], ["Star", "star"], ["Line", "line"]] as const) {
    before = await snap(page);
    await tool(page, label).click();
    await sleep(150);
    s = await snap(page);
    const id = s.order.at(-1)!;
    oneEntry(`${tag}: toolbar ${label}`, before, s, "shape.create");
    check(`${tag}: toolbar ${label} creates a ${type}, rendered = model`, (await model(page, id)).type === type && renderedOk(s, id));
    await page.keyboard.press("Control+z");
    await sleep(150);
  }

  // --- Align with the new shapes (visual bounds)
  await clickEmpty(page);
  await clickDoc(page, 180, 200);
  await clickDoc(page, 490, 170, ["Shift"]);
  await clickDoc(page, 810, 170, ["Shift"]);
  before = await snap(page);
  await button(page, "Align top edges").click();
  await sleep(200);
  s = await snap(page);
  oneEntry(`${tag}: align triangle, polygon, rotated star`, before, s, "layout.align");
  check(
    `${tag}: aligned and rendered = model`,
    [TRI, POLY, STAR].every((id) => renderedOk(s, id)) && allIdentity(s),
    [TRI, POLY, STAR].map((id) => `${s.objects[id].type}:${renderedOk(s, id)} model(${f2(s.objects[id].x)},${f2(s.objects[id].y)} ${f2(s.objects[id].w)}x${f2(s.objects[id].h)} r${s.objects[id].r}) fabric(${f2(s.geometry[id].centerX)},${f2(s.geometry[id].centerY)} ${f2(s.geometry[id].width)}x${f2(s.geometry[id].height)} a${f2(s.geometry[id].angle)} s${s.geometry[id].scaleX},${s.geometry[id].scaleY} f${s.geometry[id].flipX},${s.geometry[id].flipY})`).join(" | "),
  );

  // --- Undo all the way back to the scene, then redo
  const final = s.objects;
  while ((await snap(page)).past > 4) await page.keyboard.press("Control+z");
  await sleep(200);
  s = await snap(page);
  check(`${tag}: undo back to the start: rendered = model for all`, [TRI, POLY, STAR, LINE].every((id) => renderedOk(s, id)) && (await model(page, POLY)).sides === 6 && (await model(page, STAR)).points === 5);
  while ((await snap(page)).future > 0) await page.keyboard.press("Control+Shift+Z");
  await sleep(200);
  s = await snap(page);
  check(`${tag}: redo everything: same final state`, eq(s.objects, final) && [TRI, POLY, STAR, LINE].every((id) => renderedOk(s, id)));
}

test("new shapes: triangle, polygon, star and line", async ({ page }) => {
  const log = trackConsole(page);
  await shapesSuite(page, "zoom A", { width: 1440, height: 900 });
  await shapesSuite(page, "zoom B", { width: 1100, height: 700 });
  await shapesSuite(page, "zoom C (175%, panned)", { width: 2560, height: 2000 }, { zoom: 1.75, dx: -40.5, dy: 17.25 });
  checkConsoleClean(log);
  void near;
});
