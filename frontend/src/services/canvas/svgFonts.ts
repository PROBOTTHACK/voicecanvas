import { facesToEmbed, type FontFaceRule } from "../../features/export/fontFaces";
import type { TextObject } from "../../types/document";

/*
 * Fonts for an SVG export: the page's own @font-face rules for the faces the
 * texts use, with each font file inlined as a data URL, so the SVG shows the
 * same fonts on any computer (a standalone SVG can't load the app's files).
 */

interface PageFace {
  rule: FontFaceRule;
  /** The font file, resolved against its stylesheet. */
  url: string;
  format: string;
}

/** The page's @font-face rules (same-origin stylesheets; others can't be read and are skipped). */
function pageFaces(): PageFace[] {
  const faces: PageFace[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    for (const rule of Array.from(rules)) {
      if (!(rule instanceof CSSFontFaceRule)) continue;
      const style = rule.style;
      const src = /url\(\s*["']?([^"')]+)["']?\s*\)(?:\s*format\(\s*["']?([^"')]+)["']?\s*\))?/.exec(style.getPropertyValue("src"));
      if (!src) continue;
      faces.push({
        rule: {
          family: style.getPropertyValue("font-family"),
          style: style.getPropertyValue("font-style"),
          weight: style.getPropertyValue("font-weight"),
          unicodeRange: style.getPropertyValue("unicode-range"),
        },
        url: new URL(src[1], sheet.href ?? document.baseURI).href,
        format: src[2] ?? "woff2",
      });
    }
  }
  return faces;
}

const readAsDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

const cssString = (value: string) => `"${value.replace(/["\\]/g, "\\$&").replace(/[\r\n]/g, " ")}"`;
const cssToken = (value: string) => value.replace(/[^\w\s+,.?-]/g, "");

/** @font-face CSS for the fonts `texts` use, files inlined; "" when there is nothing to embed. */
export async function embeddedFontFaces(texts: readonly TextObject[]): Promise<string> {
  if (texts.length === 0) return "";
  const faces = pageFaces();
  const uses = texts.map((text) => ({ family: text.fontFamily, style: text.fontStyle ?? "normal", weight: String(text.fontWeight), text: text.text }));
  const rules = await Promise.all(
    facesToEmbed(
      faces.map((face) => face.rule),
      uses,
    ).map(async (index) => {
      const face = faces[index];
      try {
        const response = await fetch(face.url);
        if (!response.ok) return "";
        const data = await readAsDataUrl(await response.blob());
        const range = face.rule.unicodeRange.trim() ? ` unicode-range: ${cssToken(face.rule.unicodeRange)};` : "";
        const family = face.rule.family.trim().replace(/^["']|["']$/g, "");
        return `@font-face { font-family: ${cssString(family)}; font-style: ${cssToken(face.rule.style) || "normal"}; font-weight: ${cssToken(face.rule.weight) || "400"};${range} src: url(${cssString(data)}) format(${cssString(cssToken(face.format))}); }`;
      } catch {
        return ""; // A font file that can't be read: the SVG falls back to the font name.
      }
    }),
  );
  return rules.filter(Boolean).join("\n");
}
