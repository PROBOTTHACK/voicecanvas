import { describe, expect, it } from "vitest";
import bundledFonts from "../../app/bundledFonts.ts?raw";
import { DEFAULT_FONT_FAMILY, findRegisteredFont, FONT_WEIGHTS, REGISTERED_FONTS } from "./fonts";

/** Fontsource package of a registered family ("Playfair Display Variable" -> @fontsource-variable/playfair-display). */
const packageOf = (family: string) => `@fontsource-variable/${family.replace(/ Variable$/, "").toLowerCase().replace(/ /g, "-")}`;

interface FontsourceMetadata {
  family: string;
  styles: string[];
  variable: { wght: { min: string; max: string } };
  license: { type: string };
}

/** Every installed Fontsource variable package's metadata, keyed by package name. */
const metadataByPackage = Object.fromEntries(
  Object.entries(import.meta.glob<FontsourceMetadata>("/node_modules/@fontsource-variable/*/metadata.json", { eager: true, import: "default" })).map(([path, metadata]) => [
    path.replace("/node_modules/", "").replace("/metadata.json", ""),
    metadata,
  ]),
);

describe("font registry", () => {
  it("contains the default font", () => {
    expect(findRegisteredFont(DEFAULT_FONT_FAMILY)).toBeDefined();
  });

  it("has unique families and labels", () => {
    expect(new Set(REGISTERED_FONTS.map((font) => font.family)).size).toBe(REGISTERED_FONTS.length);
    expect(new Set(REGISTERED_FONTS.map((font) => font.label)).size).toBe(REGISTERED_FONTS.length);
  });

  it.each(REGISTERED_FONTS.map((font) => [font.label, font] as const))("%s matches its bundled package (name, weights, italic, license)", (_label, font) => {
    const metadata = metadataByPackage[packageOf(font.family)];
    expect(metadata, `${packageOf(font.family)} is installed`).toBeDefined();
    expect(`${metadata.family} Variable`).toBe(font.family);
    const { min, max } = metadata.variable.wght;
    expect(font.weights).toEqual(FONT_WEIGHTS.filter((weight) => Number(weight) >= Number(min) && Number(weight) <= Number(max)));
    expect(font.styles.includes("italic")).toBe(metadata.styles.includes("italic"));
    expect(font.styles).toContain("normal");
    expect(metadata.license.type).toBe("OFL-1.1");
  });

  it.each(REGISTERED_FONTS.map((font) => [font.label, font] as const))("%s is imported by app/bundledFonts.ts (upright, and italic if registered)", (_label, font) => {
    const pkg = packageOf(font.family);
    expect(bundledFonts).toContain(`import "${pkg}";`);
    expect(bundledFonts.includes(`import "${pkg}/wght-italic.css";`)).toBe(font.styles.includes("italic"));
  });
});
