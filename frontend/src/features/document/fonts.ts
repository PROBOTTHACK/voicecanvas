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

/**
 * Bundled fonts only (served from the app's own assets, so text renders and
 * measures the same on every machine). A style is registered only when its
 * face is bundled; browsers would otherwise synthesize a fake slant/weight.
 * Inter Variable: weights 100-900, upright and italic (`main.tsx` imports both).
 */
export const REGISTERED_FONTS: readonly FontDefinition[] = [
  { family: "Inter Variable", label: "Inter", weights: FONT_WEIGHTS, styles: FONT_STYLES },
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
