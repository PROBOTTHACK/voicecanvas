import type { IconNode } from "../../types/document";

/*
 * The icon library (pure parts). Lucide ships each icon as a list of SVG
 * elements `[tag, attributes]` with numbers as strings; `toIconNodes` turns
 * that into the document's `IconNode`s (numbers, no React keys), or null for
 * anything outside the allowlist. Search matches names and aliases.
 */

export interface CatalogIcon {
  /** Lucide name, e.g. "shopping-cart". */
  name: string;
  aliases: string[];
  nodes: IconNode[];
}

/** Lucide's icon data, as exported by each icon module (`__iconData`). */
export interface LucideIconData {
  name: string;
  node: [string, Record<string, string>][];
  aliases?: string[];
}

const num = (value: string | undefined): number | null => {
  if (value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

/** One Lucide element -> an `IconNode`, or null when it uses anything not allowed. */
function toIconNode([tag, attrs]: [string, Record<string, string>]): IconNode | null {
  const { key: _key, fill, ...rest } = attrs;
  const n = (name: string) => num(rest[name]);
  const extra = (allowed: string[]) => Object.keys(rest).some((name) => !allowed.includes(name));
  switch (tag) {
    case "path":
      return extra(["d"]) || !rest.d ? null : { tag, d: rest.d };
    case "circle": {
      const [cx, cy, r] = [n("cx"), n("cy"), n("r")];
      if (extra(["cx", "cy", "r"]) || cx === null || cy === null || r === null) return null;
      if (fill !== undefined && fill !== "currentColor") return null;
      return fill === "currentColor" ? { tag, cx, cy, r, filled: true } : { tag, cx, cy, r };
    }
    case "rect": {
      const [x, y, width, height] = [n("x") ?? 0, n("y") ?? 0, n("width"), n("height")];
      if (extra(["x", "y", "width", "height", "rx", "ry"]) || width === null || height === null) return null;
      const rx = n("rx");
      const ry = n("ry");
      return { tag, x, y, width, height, ...(rx !== null ? { rx } : {}), ...(ry !== null ? { ry } : {}) };
    }
    case "line": {
      const [x1, y1, x2, y2] = [n("x1"), n("y1"), n("x2"), n("y2")];
      if (extra(["x1", "y1", "x2", "y2"]) || x1 === null || y1 === null || x2 === null || y2 === null) return null;
      return { tag, x1, y1, x2, y2 };
    }
    case "ellipse": {
      const [cx, cy, rx, ry] = [n("cx"), n("cy"), n("rx"), n("ry")];
      if (extra(["cx", "cy", "rx", "ry"]) || cx === null || cy === null || rx === null || ry === null) return null;
      return { tag, cx, cy, rx, ry };
    }
    case "polyline":
    case "polygon":
      return extra(["points"]) || !rest.points ? null : { tag, points: rest.points };
    default:
      return null;
  }
}

/** A Lucide icon's elements as `IconNode`s, or null if any element isn't supported. */
export function toIconNodes(data: LucideIconData): IconNode[] | null {
  const nodes: IconNode[] = [];
  for (const element of data.node) {
    if (element[0] !== "circle" && element[1].fill !== undefined) return null;
    const node = toIconNode(element);
    if (!node) return null;
    nodes.push(node);
  }
  return nodes.length > 0 ? nodes : null;
}

/** Builds the catalog from Lucide's icon data, sorted by name (unsupported icons are left out). */
export function buildCatalog(data: readonly LucideIconData[]): CatalogIcon[] {
  const catalog: CatalogIcon[] = [];
  for (const item of data) {
    const nodes = toIconNodes(item);
    if (nodes) catalog.push({ name: item.name, aliases: item.aliases ?? [], nodes });
  }
  return catalog.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Icons matching `query` (case-insensitive; words may be separated by spaces
 * or hyphens): every query word must appear in the name or an alias. Exact
 * names first, then names starting with the query, then the rest, each in
 * name order. An empty query returns the whole catalog.
 */
export function searchIcons(catalog: readonly CatalogIcon[], query: string): CatalogIcon[] {
  const words = query.toLowerCase().split(/[\s-]+/).filter(Boolean);
  if (words.length === 0) return [...catalog];
  const joined = words.join("-");
  const rank = (icon: CatalogIcon) => (icon.name === joined || icon.aliases.includes(joined) ? 0 : icon.name.startsWith(joined) ? 1 : 2);
  return catalog
    .filter((icon) => {
      const haystack = [icon.name, ...icon.aliases].join(" ");
      return words.every((word) => haystack.includes(word));
    })
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}
