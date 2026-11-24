/**
 * Text formatting (EX-2): every Typography control and shortcut commits one
 * `text.change_format`; Fabric renders exactly the model's formatting; layout
 * changes are re-measured into the same entry; multi-selection, mixed values,
 * locked text, number-field editing, and editing-then-formatting.
 */
import { test, type Page } from "@playwright/test";
import {
  center,
  check,
  checkConsoleClean,
  clickDoc,
  clickEmpty,
  eq,
  f2,
  near,
  noEntry,
  oneEntry,
  renderedOk,
  select,
  setupScene,
  sleep,
  snap,
  trackConsole,
  type Snap,
} from "./helpers.ts";

interface Format {
  fontFamily: string;
  fontSize: number;
  fontWeight: string;
  fontStyle: string;
  underline: boolean;
  linethrough: boolean;
  textAlign: string;
  lineHeight: number;
  letterSpacing: number;
  text: string;
  fill: string;
}

/** The model's formatting of every text (absent fields at their defaults). */
async function formats(page: Page): Promise<Record<string, Format>> {
  return page.evaluate(async () => {
    const { useEditorStore } = await import("/src/store/editorStore.ts");
    return Object.fromEntries(
      useEditorStore
        .getState()
        .document.objects.flatMap((o) =>
          o.type === "text"
            ? [
                [
                  o.id,
                  {
                    fontFamily: o.fontFamily,
                    fontSize: o.fontSize,
                    fontWeight: o.fontWeight,
                    fontStyle: o.fontStyle ?? "normal",
                    underline: o.underline ?? false,
                    linethrough: o.linethrough ?? false,
                    textAlign: o.textAlign ?? "left",
                    lineHeight: o.lineHeight ?? 1.16,
                    letterSpacing: o.letterSpacing ?? 0,
                    text: o.text,
                    fill: o.fill,
                  },
                ],
              ]
            : [],
        ),
    );
  });
}

/** Fabric renders exactly the model's formatting. */
function renderedFormatOk(s: Snap, f: Format, id: string): boolean {
  const r = s.geometry[id].textStyle!;
  return (
    r.fontFamily === f.fontFamily &&
    r.fontSize === f.fontSize &&
    r.fontWeight === f.fontWeight &&
    r.fontStyle === f.fontStyle &&
    r.underline === f.underline &&
    r.linethrough === f.linethrough &&
    r.textAlign === f.textAlign &&
    r.lineHeight === f.lineHeight &&
    near(r.charSpacing, (f.letterSpacing * 1000) / f.fontSize, 1e-9)
  );
}

const SETTLE = 900; // re-measurement after a layout change

async function setField(page: Page, id: string, value: string, { enter = true } = {}) {
  const input = page.locator(`#${id}`);
  await input.click();
  await input.fill(value);
  if (enter) await input.press("Enter");
  await sleep(150);
}
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const pressed = async (page: Page, name: string) => (await button(page, name).getAttribute("aria-pressed")) === "true";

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

async function formatSuite(page: Page, tag: string, viewport: { width: number; height: number }) {
  await page.setViewportSize(viewport);
  const { R, T, T2 } = await setupScene(page);
  let before: Snap;
  let s: Snap;
  let f: Record<string, Format>;

  /** One control action = exactly one text.change_format; model = Fabric; geometry consistent. */
  async function step(label: string, action: () => Promise<void>, expectFormat: (format: Format) => boolean, settle = SETTLE) {
    const b = await snap(page);
    await action();
    await sleep(settle);
    const after = await snap(page);
    const fm = await formats(page);
    oneEntry(`${tag}: ${label}`, b, after, "text.change_format");
    check(`${tag}: ${label}: model as expected, Fabric renders it, rendered = model`, expectFormat(fm[T]) && renderedFormatOk(after, fm[T], T) && renderedOk(after, T), JSON.stringify(fm[T]));
    check(`${tag}: ${label}: x/y/width/text unchanged`, after.objects[T].x === b.objects[T].x && after.objects[T].y === b.objects[T].y && after.objects[T].w === b.objects[T].w);
    return { before: b, after };
  }

  // Panel shows the selected text's formatting
  await select(page, T);
  f = await formats(page);
  check(`${tag}: Typography shows size and weight`, (await page.locator("#text-size").inputValue()) === "48" && (await page.locator("#text-weight").inputValue()) === "700");
  check(`${tag}: toggles reflect the text (bold on, others off), align left`, (await pressed(page, "Bold")) && !(await pressed(page, "Italic")) && !(await pressed(page, "Underline")) && (await pressed(page, "Align left")));
  const original = f[T];

  // Size field (layout change -> re-measured into the same entry)
  let r = await step("size field 64", () => setField(page, "text-size", "64"), (x) => x.fontSize === 64);
  check(`${tag}: bigger size -> taller measured box`, r.after.objects[T].h > r.before.objects[T].h, `h ${f2(r.before.objects[T].h)} -> ${f2(r.after.objects[T].h)}`);
  await step("increase size button", () => button(page, "Increase font size").click(), (x) => x.fontSize === 72);
  await step("decrease size button", () => button(page, "Decrease font size").click(), (x) => x.fontSize === 64);
  await step("arrow keys step the draft, Enter commits once", async () => {
    const input = page.locator("#text-size");
    await input.click();
    await input.press("ArrowUp");
    await input.press("ArrowUp");
    await input.press("Shift+ArrowUp");
    await input.press("Enter");
  }, (x) => x.fontSize === 76);

  // Weight select, Bold/Italic toggles
  await step("weight select 300", () => page.locator("#text-weight").selectOption("300").then(() => undefined), (x) => x.fontWeight === "300");
  check(`${tag}: Bold not pressed at 300`, !(await pressed(page, "Bold")));
  await step("Bold on", () => button(page, "Bold").click(), (x) => x.fontWeight === "700");
  await step("Bold off -> regular", () => button(page, "Bold").click(), (x) => x.fontWeight === "400");
  await step("Italic on", () => button(page, "Italic").click(), (x) => x.fontStyle === "italic");
  check(`${tag}: italic face loaded (real italic, not synthesized)`, await page.evaluate(() => document.fonts.check('italic 400 76px "Inter Variable"', "Hello")));
  check(`${tag}: Italic pressed`, await pressed(page, "Italic"));

  // Decorations and alignment: no layout change
  r = await step("Underline on", () => button(page, "Underline").click(), (x) => x.underline);
  check(`${tag}: underline keeps the height`, r.after.objects[T].h === r.before.objects[T].h);
  await step("Strikethrough on", () => button(page, "Strikethrough").click(), (x) => x.linethrough);
  r = await step("Align center", () => button(page, "Align center").click(), (x) => x.textAlign === "center");
  await step("Justify", () => button(page, "Justify").click(), (x) => x.textAlign === "justify");
  check(`${tag}: Justify pressed, Align left not`, (await pressed(page, "Justify")) && !(await pressed(page, "Align left")));

  // Line height and letter spacing
  r = await step("line height 1.8", () => setField(page, "text-line-height", "1.8"), (x) => x.lineHeight === 1.8);
  check(`${tag}: taller line height -> taller box`, r.after.objects[T].h > r.before.objects[T].h);
  const lineHeightStep = r;
  await step("letter spacing 2px", () => setField(page, "text-letter-spacing", "2px"), (x) => x.letterSpacing === 2);

  // Undo/redo restore formatting AND measured geometry exactly
  await page.keyboard.press("Control+z"); // letter spacing
  await page.keyboard.press("Control+z"); // line height
  await sleep(SETTLE);
  s = await snap(page);
  f = await formats(page);
  check(`${tag}: two undos restore format and height exactly`, f[T].lineHeight !== 1.8 && f[T].letterSpacing === 0 && eq(s.objects[T], lineHeightStep.before.objects[T]) && renderedFormatOk(s, f[T], T) && renderedOk(s, T));
  await page.keyboard.press("Control+Shift+Z");
  await sleep(SETTLE);
  s = await snap(page);
  f = await formats(page);
  check(`${tag}: redo reapplies line height with its measured height`, f[T].lineHeight === 1.8 && eq(s.objects[T], lineHeightStep.after.objects[T]) && renderedOk(s, T));
  check(`${tag}: panel follows undo/redo`, (await page.locator("#text-line-height").inputValue()) === "1.8" && (await page.locator("#text-letter-spacing").inputValue()) === "0");

  // Number field: Escape reverts, invalid input rejected, Backspace never deletes the object
  before = await snap(page);
  await setField(page, "text-size", "99", { enter: false });
  await page.locator("#text-size").press("Escape");
  await sleep(150);
  noEntry(`${tag}: Escape in the size field`, before, await snap(page));
  check(`${tag}: size field back to the model value`, (await page.locator("#text-size").inputValue()) === "76");
  await setField(page, "text-size", "abc");
  check(`${tag}: non-number rejected locally`, (await page.locator("#text-size-error").textContent()) === "Size must be a number.");
  await setField(page, "text-size", "0");
  check(`${tag}: out-of-range rejected by the command`, (await page.locator("#text-size-error").textContent()) === "The font size must be at least 1 px.");
  await page.locator("#text-size").press("Escape");
  await page.locator("#text-size").click();
  await page.locator("#text-size").press("End");
  await page.locator("#text-size").press("Backspace");
  await page.locator("#text-size").press("Escape");
  await sleep(150);
  s = await snap(page);
  check(`${tag}: invalid edits and Backspace: no entries, object kept, error cleared`, s.past === before.past && s.order.includes(T) && (await page.locator("#text-size-error").count()) === 0);

  // Keyboard shortcuts on the selected text
  await clickEmpty(page);
  await select(page, T);
  await step("Ctrl+B", () => page.keyboard.press("Control+b"), (x) => x.fontWeight === "700");
  await step("Ctrl+I (italic off)", () => page.keyboard.press("Control+i"), (x) => x.fontStyle === "normal");
  await step("Ctrl+U (underline off)", () => page.keyboard.press("Control+u"), (x) => !x.underline);
  await select(page, R);
  before = await snap(page);
  await page.keyboard.press("Control+b");
  await sleep(150);
  noEntry(`${tag}: Ctrl+B with only a shape selected`, before, await snap(page));
  check(`${tag}: no Typography section for a shape`, (await page.locator("#text-font").count()) === 0);

  // Ctrl+B while editing on the canvas is not a formatting shortcut
  await select(page, T);
  before = await snap(page);
  await page.keyboard.press("Enter");
  await page.keyboard.press("Control+b");
  await page.keyboard.press("Escape");
  await sleep(300);
  noEntry(`${tag}: Ctrl+B while editing text`, before, await snap(page));

  // Editing, then clicking a Typography control: the text commits first, then the formatting
  before = await snap(page);
  await page.keyboard.press("Enter");
  await page.keyboard.type("Edited then formatted");
  await button(page, "Italic").click();
  await sleep(SETTLE);
  s = await snap(page);
  f = await formats(page);
  check(
    `${tag}: edit + control: text.update then text.change_format (two entries), both applied`,
    s.past === before.past + 2 && s.headOp === "text.change_format" && f[T].text === "Edited then formatted" && f[T].fontStyle === "italic" && renderedFormatOk(s, f[T], T) && renderedOk(s, T),
    `past ${before.past}->${s.past}, head ${s.headOp}`,
  );

  // Multi-selection: mixed values, one entry for all
  await select(page, T);
  await clickDoc(page, ...center((await snap(page)).objects[T2]), ["Shift"]);
  before = await snap(page);
  check(
    `${tag}: T+T2: mixed size shows Mixed; −/+ disabled`,
    eq(before.active, [T, T2]) && (await page.locator("#text-size").inputValue()) === "" && (await page.locator("#text-size").getAttribute("placeholder")) === "Mixed" && (await button(page, "Increase font size").isDisabled()),
  );
  await setField(page, "text-size", "30");
  await sleep(SETTLE);
  s = await snap(page);
  f = await formats(page);
  oneEntry(`${tag}: size for two texts`, before, s, "text.change_format");
  check(`${tag}: both 30px, both rendered = model, group kept`, f[T].fontSize === 30 && f[T2].fontSize === 30 && renderedFormatOk(s, f[T], T) && renderedFormatOk(s, f[T2], T2) && renderedOk(s, T) && renderedOk(s, T2) && eq(s.active, [T, T2]));
  before = s;
  await button(page, "Underline").click();
  await sleep(300);
  s = await snap(page);
  f = await formats(page);
  oneEntry(`${tag}: Underline for two texts`, before, s, "text.change_format");
  check(`${tag}: both underlined`, f[T].underline && f[T2].underline);

  // Text + shape selected: formatting applies to the text only
  await select(page, T2);
  await clickDoc(page, ...center((await snap(page)).objects[R]), ["Shift"]);
  before = await snap(page);
  await button(page, "Strikethrough").click();
  await sleep(300);
  s = await snap(page);
  f = await formats(page);
  oneEntry(`${tag}: format a text+shape selection`, before, s, "text.change_format");
  check(`${tag}: text struck through, shape untouched`, f[T2].linethrough && eq(s.objects[R], before.objects[R]));

  // Locked text: formatting still allowed
  await setLocked(page, T2, true);
  await select(page, T2);
  before = await snap(page);
  await button(page, "Align right").click();
  await sleep(300);
  s = await snap(page);
  f = await formats(page);
  oneEntry(`${tag}: format locked text`, before, s, "text.change_format");
  check(`${tag}: locked text aligned right`, f[T2].textAlign === "right" && renderedFormatOk(s, f[T2], T2));
  await setLocked(page, T2, false);

  // Text colour still goes through the Fill field
  await select(page, T);
  before = await snap(page);
  await setField(page, "fill-hex", "#B91C1C");
  s = await snap(page);
  oneEntry(`${tag}: text colour`, before, s, "object.change_fill");

  // Final consistency
  const rev = (await snap(page)).revision;
  await sleep(600);
  s = await snap(page);
  f = await formats(page);
  check(`${tag}: no sync loop`, s.revision === rev);
  check(`${tag}: all texts render their model formatting`, [T, T2].every((id) => renderedFormatOk(s, f[id], id) && renderedOk(s, id)));
  check(`${tag}: original formatting was the default`, original.fontWeight === "700" && original.textAlign === "left");
}

test("text formatting: every control is one change_format, rendered exactly, re-measured", async ({ page }) => {
  const log = trackConsole(page);
  await formatSuite(page, "zoom A", { width: 1440, height: 900 });
  await formatSuite(page, "zoom B", { width: 1100, height: 700 });
  checkConsoleClean(log);
});
