import type { IconNode } from "../../types/document";
import { isPlainObject, type Check } from "../commands/validation";

/*
 * Rules for an icon's drawing (pure). Shared by `icon.create` and by
 * project-file validation, so both accept exactly the same icons. Only the
 * SVG elements Lucide uses are allowed, with numeric attributes in a sane
 * range and path data made of path commands and numbers only.
 */

export const MAX_ICON_NODES = 60;
export const MAX_PATH_LENGTH = 4000;
export const LINE_WEIGHT = { min: 0.25, max: 6, default: 2 } as const;
/** Icon grid size (Lucide's viewBox is 0 0 24 24). */
export const ICON_GRID = 24;

const PATH_DATA = /^[MmLlHhVvCcSsQqTtAaZz0-9.,+\-eE\s]+$/;
const POINTS = /^[0-9.,+\-eE\s]+$/;
const coordinate = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= -100 && value <= 124;
const size = (value: unknown): value is number => coordinate(value) && value >= 0;

const FIELDS: Record<IconNode["tag"], { required: readonly string[]; optional?: readonly string[] }> = {
  path: { required: ["d"] },
  circle: { required: ["cx", "cy", "r"], optional: ["filled"] },
  rect: { required: ["x", "y", "width", "height"], optional: ["rx", "ry"] },
  line: { required: ["x1", "y1", "x2", "y2"] },
  ellipse: { required: ["cx", "cy", "rx", "ry"] },
  polyline: { required: ["points"] },
  polygon: { required: ["points"] },
};

const SIZE_KEYS = new Set(["r", "width", "height", "rx", "ry"]);

function checkNode(value: unknown): IconNode | null {
  if (!isPlainObject(value) || typeof value.tag !== "string" || !Object.hasOwn(FIELDS, value.tag)) return null;
  const tag = value.tag as IconNode["tag"];
  const { required, optional = [] } = FIELDS[tag];
  const keys = Object.keys(value).filter((key) => key !== "tag");
  if (keys.some((key) => !required.includes(key) && !optional.includes(key))) return null;
  if (required.some((key) => !(key in value))) return null;
  for (const key of keys) {
    const field = value[key];
    if (key === "d") {
      if (typeof field !== "string" || field.length === 0 || field.length > MAX_PATH_LENGTH || !PATH_DATA.test(field)) return null;
    } else if (key === "points") {
      if (typeof field !== "string" || field.length === 0 || field.length > MAX_PATH_LENGTH || !POINTS.test(field)) return null;
    } else if (key === "filled") {
      if (field !== true) return null;
    } else if (SIZE_KEYS.has(key) ? !size(field) : !coordinate(field)) {
      return null;
    }
  }
  return value as unknown as IconNode;
}

/** Validates an icon's drawing (1 to 60 allowed elements). */
export function checkIconNodes(value: unknown): Check<IconNode[]> {
  const fail: Check<never> = { ok: false, message: "That icon's drawing isn't valid." };
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_ICON_NODES) return fail;
  const nodes: IconNode[] = [];
  for (const item of value) {
    const node = checkNode(item);
    if (!node) return fail;
    nodes.push(node);
  }
  return { ok: true, value: nodes };
}

/** "shopping-cart" -> "Shopping cart" (the layer label of a new icon). */
export function iconLabel(name: string): string {
  const words = name.replace(/[-_]+/g, " ").trim();
  return words.length === 0 ? "Icon" : words[0].toUpperCase() + words.slice(1);
}
