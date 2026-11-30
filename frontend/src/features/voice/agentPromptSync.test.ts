import { describe, expect, it } from "vitest";
import { PAGE_SIZE_CATEGORIES } from "../document/pageSizes";
import { REGISTERED_FONTS } from "../document/fonts";
import { AI_OPERATION_ALLOWLIST } from "../commands/permissions";

/**
 * The backend's prompt repeats a few editor facts (it can't import TypeScript). These
 * checks read `backend/app/agent/prompt.py` as text and fail when the two drift apart.
 */
const prompt = Object.values(import.meta.glob<string>("../../../../backend/app/agent/prompt.py", { eager: true, query: "?raw", import: "default" }))[0];

describe("backend prompt stays in sync with the editor", () => {
  it("is found", () => {
    expect(prompt).toContain("SYSTEM_PROMPT");
  });

  it("lists exactly the named page-size presets (not the bare ratios), with the same pixels", () => {
    const named = PAGE_SIZE_CATEGORIES.filter((category) => category.id !== "ratios").flatMap((category) => category.sizes);
    const block = prompt.slice(prompt.indexOf('PAGE_SIZE_PRESETS = """'), prompt.indexOf('"""', prompt.indexOf('PAGE_SIZE_PRESETS = """') + 25));
    const lines = block.split("\n").filter((line) => line.startsWith("- "));
    expect(lines).toEqual(named.map((size) => `- ${size.label}: ${size.width} x ${size.height}`));
  });

  it("names every registered font exactly", () => {
    for (const font of REGISTERED_FONTS) expect(prompt).toContain(`"${font.family}"`);
  });

  it("describes every operation voice may use", () => {
    for (const operation of AI_OPERATION_ALLOWLIST) expect(prompt).toContain(operation);
  });
});
