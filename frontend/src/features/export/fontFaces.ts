/*
 * Picking the @font-face rules an SVG export must embed (pure). The page's
 * bundled fonts are split into faces by family, style, weight range and
 * unicode range (one file per script subset); only faces some text actually
 * uses are embedded, so an SVG with Latin text carries only the Latin files.
 */

/** A face as declared by an @font-face rule. */
export interface FontFaceRule {
  family: string;
  style: string;
  /** "400", or a variable font's range "100 900"; "" = any. */
  weight: string;
  /** e.g. "U+0000-00FF, U+0131"; "" = every character. */
  unicodeRange: string;
}

/** What a text needs: family, style, weight and the characters it shows. */
export interface FontUse {
  family: string;
  style: string;
  weight: string;
  text: string;
}

const unquote = (value: string) => value.trim().replace(/^["']|["']$/g, "");

/** Parses a CSS unicode-range ("U+0000-00FF, U+0131, U+4??") into [from, to] code point ranges. */
export function parseUnicodeRange(value: string): [number, number][] {
  const ranges: [number, number][] = [];
  for (const part of value.split(",")) {
    const token = part.trim().toUpperCase().replace(/^U\+/, "");
    if (!token) continue;
    if (token.includes("?")) {
      ranges.push([parseInt(token.replace(/\?/g, "0"), 16), parseInt(token.replace(/\?/g, "F"), 16)]);
      continue;
    }
    const [from, to = from] = token.split("-");
    const range: [number, number] = [parseInt(from, 16), parseInt(to, 16)];
    if (Number.isFinite(range[0]) && Number.isFinite(range[1])) ranges.push(range);
  }
  return ranges;
}

/** True when `weight` lies in the face's weight (a single value or a "min max" range). */
export function weightMatches(faceWeight: string, weight: string): boolean {
  const target = Number(weight);
  const parts = faceWeight.trim().split(/\s+/).filter(Boolean).map((token) => (token === "normal" ? 400 : token === "bold" ? 700 : Number(token)));
  if (parts.length === 0) return true;
  const [min, max = min] = parts;
  return target >= min && target <= max;
}

/** True when the face covers at least one character of `text` (spaces don't count). */
export function coversText(unicodeRange: string, text: string): boolean {
  if (!unicodeRange.trim()) return true;
  const ranges = parseUnicodeRange(unicodeRange);
  for (const char of text) {
    if (/\s/.test(char)) continue;
    const code = char.codePointAt(0)!;
    if (ranges.some(([from, to]) => code >= from && code <= to)) return true;
  }
  return false;
}

/** The faces (by index into `faces`) that some use needs. */
export function facesToEmbed(faces: readonly FontFaceRule[], uses: readonly FontUse[]): number[] {
  const picked: number[] = [];
  faces.forEach((face, index) => {
    const needed = uses.some(
      (use) =>
        unquote(face.family) === use.family &&
        (face.style.trim() || "normal") === use.style &&
        weightMatches(face.weight, use.weight) &&
        coversText(face.unicodeRange, use.text),
    );
    if (needed) picked.push(index);
  });
  return picked;
}
