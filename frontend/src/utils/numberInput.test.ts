import { describe, expect, it } from "vitest";
import { formatNumber, parseNumber } from "./numberInput";

describe("formatNumber", () => {
  it("rounds to the given decimals and drops trailing zeros", () => {
    expect(formatNumber(1.5, 2)).toBe("1.5");
    expect(formatNumber(1.16, 2)).toBe("1.16");
    expect(formatNumber(64, 2)).toBe("64");
    expect(formatNumber(0.1 + 0.2, 2)).toBe("0.3");
    expect(formatNumber(-2.005, 1)).toBe("-2");
  });
});

describe("parseNumber", () => {
  it.each([
    ["24", 24],
    [" 24 ", 24],
    ["1.5", 1.5],
    ["1,5", 1.5],
    ["-2", -2],
    ["+3", 3],
    [".5", 0.5],
    ["24px", 24],
    ["24 PX", 24],
  ])("parses %j", (draft, expected) => {
    expect(parseNumber(draft, "px")).toBe(expected);
  });

  it.each(["", "  ", "abc", "1.2.3", "12abc", "1e3", "px", "--1"])("rejects %j", (draft) => {
    expect(parseNumber(draft, "px")).toBeNull();
  });

  it("only strips the field's own unit", () => {
    expect(parseNumber("24%", "px")).toBeNull();
    expect(parseNumber("24px")).toBeNull();
  });
});
