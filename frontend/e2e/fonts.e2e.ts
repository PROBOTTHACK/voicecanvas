/**
 * Bundled fonts: every registered family can be chosen from the Typography
 * panel, its face actually loads (self-hosted, no network font service), Fabric
 * renders it and the box is re-measured. Font switches fall back to weights and
 * styles the new font has; the panel only offers what the font supports.
 */
import { test, type Page } from "@playwright/test";
import { check, checkConsoleClean, oneEntry, renderedOk, select, setupScene, sleep, snap, trackConsole } from "./helpers.ts";

const SETTLE = 1200; // font file download + re-measurement

async function model(page: Page, id: string) {
  return page.evaluate(async (id) => {
    const { useEditorStore } = await import("/src/store/editorStore.ts");
    const text = useEditorStore.getState().document.objects.find((o) => o.id === id);
    return text?.type === "text" ? { fontFamily: text.fontFamily, fontWeight: text.fontWeight, fontStyle: text.fontStyle ?? "normal" } : null;
  }, id);
}

/** A face of this family (and style) finished loading in the page. */
async function faceLoaded(page: Page, family: string, style: string) {
  return page.evaluate(
    ([family, style]) => [...document.fonts].some((face) => face.family.replace(/"/g, "") === family && face.style === style && face.status === "loaded"),
    [family, style] as const,
  );
}

test("every bundled font renders, loads its own face and re-measures; switches fall back sensibly", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const log = trackConsole(page);
  const externalFontRequests: string[] = [];
  page.on("request", (request) => {
    if (/fonts\.(googleapis|gstatic)\.com/.test(request.url())) externalFontRequests.push(request.url());
  });
  const { T } = await setupScene(page);
  const fonts = await page.evaluate(async () => (await import("/src/features/document/fonts.ts")).REGISTERED_FONTS.map((font) => ({ family: font.family, label: font.label })));
  check("eight bundled fonts are offered", fonts.length === 8, fonts.map((font) => font.label).join(", "));
  await select(page, T);
  const options = await page.locator("#text-font option").allTextContents();
  check("the font dropdown lists them all", fonts.every((font) => options.includes(font.label)), options.join(", "));

  // The text starts in Inter: visit the others first, then come back to Inter.
  for (const font of [...fonts.slice(1), fonts[0]]) {
    const before = await snap(page);
    await page.locator("#text-font").selectOption(font.family);
    await sleep(SETTLE);
    const s = await snap(page);
    const m = await model(page, T);
    oneEntry(`${font.label}: choose`, before, s, "text.change_format");
    check(`${font.label}: model and Fabric use it`, m?.fontFamily === font.family && s.geometry[T].textStyle?.fontFamily === font.family);
    check(`${font.label}: its own face loaded (not a fallback)`, await faceLoaded(page, font.family, "normal"));
    check(`${font.label}: re-measured, rendered = model`, renderedOk(s, T));
  }

  // Fallbacks when switching fonts, and the panel offers only what a font has.
  await page.locator("#text-font").selectOption("Inter Variable");
  await page.locator("#text-weight").selectOption("900");
  await page.getByRole("button", { name: "Italic", exact: true }).click();
  await sleep(SETTLE);
  await page.locator("#text-font").selectOption("Lora Variable");
  await sleep(SETTLE);
  let m = await model(page, T);
  check("Inter 900 italic -> Lora: nearest weight 700, italic kept", m?.fontWeight === "700" && m.fontStyle === "italic", JSON.stringify(m));
  check("Lora italic face loaded", await faceLoaded(page, "Lora Variable", "italic"));
  const loraWeights = await page.locator("#text-weight option").evaluateAll((els) => els.map((e) => (e as HTMLOptionElement).value));
  check("weight list shows Lora's 400-700 only", loraWeights.join(",") === "400,500,600,700", loraWeights.join(","));

  await page.locator("#text-font").selectOption("Oswald Variable");
  await sleep(SETTLE);
  m = await model(page, T);
  check("Lora italic -> Oswald (no italic): upright", m?.fontStyle === "normal" && m.fontFamily === "Oswald Variable", JSON.stringify(m));
  const italic = page.getByRole("button", { name: "Italic", exact: true });
  check("Italic button disabled for Oswald", await italic.isDisabled());
  const before = await snap(page);
  await page.keyboard.press("Control+i"); // shortcut is rejected by the command: no change
  await sleep(300);
  const after = await snap(page);
  check("Ctrl+I on Oswald changes nothing", after.past === before.past && (await model(page, T))?.fontStyle === "normal");

  const s = await snap(page);
  check("final: rendered = model", renderedOk(s, T));
  check("no request to Google's font servers (fonts are self-hosted)", externalFontRequests.length === 0, externalFontRequests.join(" | "));
  checkConsoleClean(log);
});
