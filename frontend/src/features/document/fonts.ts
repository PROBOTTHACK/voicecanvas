/**
 * Font registry. The document model stores `fontFamily` as a plain string;
 * this registry decides which families/weights/styles are accepted, so new
 * fonts are added here without changing the document model.
 */

export const FONT_WEIGHTS = ["100", "200", "300", "400", "500", "600", "700", "800", "900"] as const;
export type FontWeight = (typeof FONT_WEIGHTS)[number];

export const FONT_STYLES = ["normal", "italic"] as const;
export type FontStyle = (typeof FONT_STYLES)[number];

export interface FontDefinition {
  /** CSS font-family name stored in the document and used by the renderer. */
  family: string;
  /** Human-readable name for UI and messages. */
  label: string;
  weights: readonly FontWeight[];
  styles: readonly FontStyle[];
}

/** Registered weights from `min` to `max` (inclusive), e.g. a variable font's wght axis. */
function weightRange(min: FontWeight, max: FontWeight): readonly FontWeight[] {
  return FONT_WEIGHTS.filter((weight) => Number(weight) >= Number(min) && Number(weight) <= Number(max));
}

const UPRIGHT_ONLY: readonly FontStyle[] = ["normal"];

/**
 * Bundled fonts only: open-source (OFL) Google Fonts, self-hosted from the
 * app's own assets via Fontsource (`app/bundledFonts.ts`), so text renders
 * and measures the same on every machine and no font request leaves the app.
 * Each entry matches its package exactly: the CSS family name, the variable
 * weight range, and italic only where an italic face is bundled (browsers
 * would otherwise synthesize a fake slant or weight).
 */
export const REGISTERED_FONTS: readonly FontDefinition[] = [
  { family: "Inter Variable", label: "Inter", weights: FONT_WEIGHTS, styles: FONT_STYLES },
  { family: "Roboto Variable", label: "Roboto", weights: FONT_WEIGHTS, styles: FONT_STYLES },
  { family: "Montserrat Variable", label: "Montserrat", weights: FONT_WEIGHTS, styles: FONT_STYLES },
  { family: "Playfair Display Variable", label: "Playfair Display", weights: weightRange("400", "900"), styles: FONT_STYLES },
  { family: "Lora Variable", label: "Lora", weights: weightRange("400", "700"), styles: FONT_STYLES },
  { family: "Oswald Variable", label: "Oswald", weights: weightRange("200", "700"), styles: UPRIGHT_ONLY },
  { family: "JetBrains Mono Variable", label: "JetBrains Mono", weights: weightRange("100", "800"), styles: FONT_STYLES },
  { family: "Caveat Variable", label: "Caveat", weights: weightRange("400", "700"), styles: UPRIGHT_ONLY },
];

export const DEFAULT_FONT_FAMILY = "Inter Variable";

export function findRegisteredFont(family: string): FontDefinition | undefined {
  return REGISTERED_FONTS.find((font) => font.family === family);
}

/** Human-readable weight names for the UI. */
export const FONT_WEIGHT_LABELS: Record<FontWeight, string> = {
  "100": "Thin",
  "200": "Extra Light",
  "300": "Light",
  "400": "Regular",
  "500": "Medium",
  "600": "Semibold",
  "700": "Bold",
  "800": "Extra Bold",
  "900": "Black",
};
