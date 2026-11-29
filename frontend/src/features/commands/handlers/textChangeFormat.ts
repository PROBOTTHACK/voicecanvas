import { findRegisteredFont, type FontDefinition, type FontStyle, type FontWeight } from "../../document/fonts";
import type { TextAlign, TextObject } from "../../../types/document";
import { flattenLeaves, replaceObjects } from "../../document/tree";
import { resolveTargets } from "../targets";
import {
  checkFlag,
  checkFontFamily,
  checkFontSize,
  checkFontStyleValue,
  checkFontWeightValue,
  checkLetterSpacing,
  checkLineHeight,
  checkTextAlign,
  fontHasStyle,
  fontHasWeight,
  nearestWeight,
} from "../textFormatRules";
import type { CommandHandler, HandlerOutcome } from "../types";
import type { Check, Params } from "../validation";

const FORMAT_KEYS = [
  "fontFamily",
  "fontSize",
  "fontWeight",
  "fontStyle",
  "underline",
  "linethrough",
  "textAlign",
  "lineHeight",
  "letterSpacing",
] as const;

/** The validated subset of formatting fields a request sets. */
interface FormatPatch {
  font?: FontDefinition;
  fontSize?: number;
  fontWeight?: FontWeight;
  fontStyle?: FontStyle;
  underline?: boolean;
  linethrough?: boolean;
  textAlign?: TextAlign;
  lineHeight?: number;
  letterSpacing?: number;
}

/** Validates every given field (in a fixed order, so the first problem reported is deterministic). */
function readPatch(params: Params): Check<FormatPatch> {
  const patch: FormatPatch = {};
  const read = <T>(key: string, check: (value: unknown) => Check<T>, assign: (value: T) => void): string | null => {
    if (params[key] === undefined) return null;
    const result = check(params[key]);
    if (!result.ok) return result.message;
    assign(result.value);
    return null;
  };
  const problem =
    read("fontFamily", checkFontFamily, (font) => (patch.font = font)) ??
    read("fontSize", checkFontSize, (size) => (patch.fontSize = size)) ??
    read("fontWeight", checkFontWeightValue, (weight) => (patch.fontWeight = weight)) ??
    read("fontStyle", checkFontStyleValue, (style) => (patch.fontStyle = style)) ??
    read("underline", (value) => checkFlag(value, "Underline"), (flag) => (patch.underline = flag)) ??
    read("linethrough", (value) => checkFlag(value, "Strikethrough"), (flag) => (patch.linethrough = flag)) ??
    read("textAlign", checkTextAlign, (align) => (patch.textAlign = align)) ??
    read("lineHeight", checkLineHeight, (lineHeight) => (patch.lineHeight = lineHeight)) ??
    read("letterSpacing", checkLetterSpacing, (spacing) => (patch.letterSpacing = spacing));
  return problem === null ? { ok: true, value: patch } : { ok: false, message: problem };
}

/**
 * The formatted text, or a user-facing reason it can't be formatted that way.
 * Explicit weight/style must exist in the resulting font. When only the
 * family changes and the current weight/style isn't available in it, the
 * nearest weight (ties heavier) and the upright style are used instead.
 */
function formatted(text: TextObject, patch: FormatPatch): Check<TextObject> {
  const font = patch.font ?? findRegisteredFont(text.fontFamily);
  if (!font) return { ok: false, message: `The font "${text.fontFamily}" isn't available yet.` };

  let fontWeight: FontWeight;
  if (patch.fontWeight !== undefined) {
    const supported = fontHasWeight(font, patch.fontWeight);
    if (!supported.ok) return supported;
    fontWeight = supported.value;
  } else {
    // The model stores the weight as a string; an unknown value counts as regular.
    const current = checkFontWeightValue(text.fontWeight);
    const weight = current.ok ? current.value : "400";
    fontWeight = font.weights.includes(weight) ? weight : nearestWeight(font, weight);
  }

  let fontStyle: FontStyle = patch.fontStyle ?? text.fontStyle ?? "normal";
  if (patch.fontStyle !== undefined) {
    const supported = fontHasStyle(font, fontStyle);
    if (!supported.ok) return supported;
  } else if (!font.styles.includes(fontStyle)) {
    fontStyle = "normal";
  }

  const next: TextObject = {
    ...text,
    fontFamily: font.family,
    fontSize: patch.fontSize ?? text.fontSize,
    fontWeight,
    fontStyle,
    textAlign: patch.textAlign ?? text.textAlign,
    lineHeight: patch.lineHeight ?? text.lineHeight,
    letterSpacing: patch.letterSpacing ?? text.letterSpacing,
  };
  // Decorations: stored only when true (absent = false), as `text.create` does.
  const underline = patch.underline ?? text.underline ?? false;
  const linethrough = patch.linethrough ?? text.linethrough ?? false;
  delete next.underline;
  delete next.linethrough;
  if (underline) next.underline = true;
  if (linethrough) next.linethrough = true;
  return { ok: true, value: next };
}

const SAME_KEYS: readonly (keyof TextObject)[] = [
  "fontFamily",
  "fontSize",
  "fontWeight",
  "fontStyle",
  "textAlign",
  "lineHeight",
  "letterSpacing",
  "underline",
  "linethrough",
];
const sameFormat = (a: TextObject, b: TextObject) => SAME_KEYS.every((key) => a[key] === b[key]);

/**
 * Changes the formatting of one or more text objects in one atomic, undoable
 * step. Only the given fields change; formatting applies to the whole text.
 * Content, position, width and rotation are untouched; layout-affecting
 * changes (font, size, weight, style, line height, letter spacing) are
 * re-measured by the renderer and amended into the same history entry.
 * Locked text may be formatted (locking blocks geometry and content, not
 * styling). Nothing changes for any target = no-op (`skipped`).
 */
export const textChangeFormatHandler: CommandHandler = {
  parameterKeys: ["objectIds", ...FORMAT_KEYS],

  execute(document, params): HandlerOutcome {
    const reject = (message: string): HandlerOutcome => ({ kind: "rejected", message });

    const targets = resolveTargets(document, params.objectIds);
    if (!targets.ok) return reject(targets.message);
    const notText = targets.value.length === 1 ? "Only text can be formatted." : "Only text can be formatted; one of those objects isn't text.";
    if (targets.value.some((object) => object.type !== "text" && object.type !== "group")) return reject(notText);
    // A group stands for the texts inside it (other objects in it are skipped).
    const texts: TextObject[] = [];
    for (const target of targets.value) {
      const inside = flattenLeaves(target).filter((leaf): leaf is TextObject => leaf.type === "text");
      if (inside.length === 0) return reject(notText);
      texts.push(...inside);
    }
    if (FORMAT_KEYS.every((key) => params[key] === undefined)) return reject("Tell me which text formatting to change.");
    const patch = readPatch(params);
    if (!patch.ok) return reject(patch.message);

    const updates = new Map<string, TextObject>();
    for (const target of texts) {
      const next = formatted(target, patch.value);
      if (!next.ok) return reject(next.message);
      if (!sameFormat(target, next.value)) updates.set(target.id, next.value);
    }

    const ids = targets.value.map((object) => object.id);
    if (updates.size === 0) {
      return { kind: "skipped", targetIds: ids, message: ids.length === 1 ? "The text already looks like that." : "Those texts already look like that." };
    }
    return {
      kind: "applied",
      document: replaceObjects(document, updates),
      targetIds: ids,
      message: ids.length === 1 ? "Updated the text formatting." : `Updated the formatting of ${ids.length} texts.`,
    };
  },
};
