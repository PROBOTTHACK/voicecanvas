/** Rounds to `decimals` and drops trailing zeros: 1.50 -> "1.5". */
export function formatNumber(value: number, decimals: number): string {
  return String(Number(value.toFixed(decimals)));
}

/** Parses typed input ("24", " 24px ", "1,5", "-.5"), or null when it isn't a plain number. */
export function parseNumber(draft: string, unit?: string): number | null {
  let text = draft.trim().replace(",", ".");
  if (unit && text.toLowerCase().endsWith(unit.toLowerCase())) text = text.slice(0, -unit.length).trim();
  if (text === "" || !/^[-+]?(\d+\.?\d*|\.\d+)$/.test(text)) return null;
  return Number(text);
}
