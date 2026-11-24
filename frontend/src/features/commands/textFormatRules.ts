import { findRegisteredFont, FONT_STYLES, FONT_WEIGHTS, type FontDefinition, type FontStyle, type FontWeight } from "../document/fonts";
import type { TextAlign } from "../../types/document";
import { checkEnum, checkNumber, fail, LIMITS, ok, type Check, type NumberRule } from "./validation";

/*
 * Validation rules for text formatting, shared by `text.create` and
 * `text.change_format` so the two commands can never disagree.
 */

export const TEXT_ALIGNS: readonly TextAlign[] = ["left", "center", "right", "justify"];

export const FONT_SIZE_RULE: NumberRule = { min: LIMITS.minFontSize, max: LIMITS.maxFontSize, unit: "px" };
export const LINE_HEIGHT_RULE: NumberRule = { min: LIMITS.minLineHeight, max: LIMITS.maxLineHeight };
export const LETTER_SPACING_RULE: NumberRule = { min: LIMITS.minLetterSpacing, max: LIMITS.maxLetterSpacing, unit: "px" };

/** A registered font family (see `features/document/fonts.ts`). */
export function checkFontFamily(value: unknown): Check<FontDefinition> {
  if (typeof value !== "string") return fail("The font must be a font name.");
  const font = findRegisteredFont(value);
  return font ? ok(font) : fail(`The font "${value}" isn't available yet.`);
}

/** "100"…"900" or the numbers 100…900, normalized to the string form. */
export function checkFontWeightValue(value: unknown): Check<FontWeight> {
  const normalized = typeof value === "number" ? String(value) : value;
  if (typeof normalized !== "string" || !(FONT_WEIGHTS as readonly string[]).includes(normalized)) {
    return fail("The font weight must be one of 100, 200, … 900.");
  }
  return ok(normalized as FontWeight);
}

export function fontHasWeight(font: FontDefinition, weight: FontWeight): Check<FontWeight> {
  return font.weights.includes(weight) ? ok(weight) : fail(`${font.label} isn't available in weight ${weight}.`);
}

export function checkFontStyleValue(value: unknown): Check<FontStyle> {
  return checkEnum(value, FONT_STYLES, "The font style");
}

export function fontHasStyle(font: FontDefinition, style: FontStyle): Check<FontStyle> {
  return font.styles.includes(style) ? ok(style) : fail(`${font.label} isn't available in ${style} style yet.`);
}

export function checkTextAlign(value: unknown): Check<TextAlign> {
  return checkEnum(value, TEXT_ALIGNS, "The text alignment");
}

export function checkFlag(value: unknown, subject: string): Check<boolean> {
  return typeof value === "boolean" ? ok(value) : fail(`${subject} must be true or false.`);
}

export const checkFontSize = (value: unknown) => checkNumber(value, "The font size", FONT_SIZE_RULE);
export const checkLineHeight = (value: unknown) => checkNumber(value, "The line height", LINE_HEIGHT_RULE);
export const checkLetterSpacing = (value: unknown) => checkNumber(value, "The letter spacing", LETTER_SPACING_RULE);

/**
 * The supported weight of `font` closest to `weight` (ties go to the heavier
 * one, so bold stays bold). Deterministic; used when only the family changes.
 */
export function nearestWeight(font: FontDefinition, weight: FontWeight): FontWeight {
  const target = Number(weight);
  let best = font.weights[0];
  for (const candidate of font.weights) {
    const distance = Math.abs(Number(candidate) - target);
    const bestDistance = Math.abs(Number(best) - target);
    if (distance < bestDistance || (distance === bestDistance && Number(candidate) > Number(best))) best = candidate;
  }
  return best;
}
