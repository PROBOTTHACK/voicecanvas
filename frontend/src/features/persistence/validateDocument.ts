import type { CanvasDocument, CanvasObject, CropRect, ImageAsset } from "../../types/document";
import { MAX_NAME_LENGTH } from "../commands/handlers/rename";
import { TEXT_ALIGNS } from "../commands/textFormatRules";
import { checkColor, isPlainObject, LIMITS, STROKE_STYLES, type Check } from "../commands/validation";
import { DEFAULT_FONT_FAMILY, findRegisteredFont, FONT_WEIGHTS } from "../document/fonts";
import { PATH_MAX_POINTS } from "../document/pathGeometry";
import { POLYGON_SIDES, STAR_INNER_RADIUS, STAR_POINTS } from "../document/shapeGeometry";
import { checkAsset } from "../images/assetRules";
import { isValidCrop } from "../images/cropGeometry";
import { checkIconNodes, LINE_WEIGHT } from "../icons/iconRules";

/*
 * Validation of a document read from a project file (pure, Fabric-free). The
 * file is untrusted input: every field of every object is checked against
 * its type's schema before anything reaches the store, unknown object types
 * and unknown fields are rejected, IDs must be unique across the tree.
 * Valid values are kept exactly as stored (a save -> open round trip is
 * identical); the only repair is a font that isn't bundled, which falls back
 * to the default font. Messages name the object ("object 3 (rectangle) has
 * an invalid width") so a person can tell what is wrong.
 */

type FieldCheck = (value: unknown) => boolean;

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const range = (min: number, max: number): FieldCheck => (value) => finite(value) && value >= min && value <= max;
const positive = (max: number): FieldCheck => (value) => finite(value) && value > 0 && value <= max;
const integerRange = (min: number, max: number): FieldCheck => (value) => Number.isInteger(value) && range(min, max)(value);
const bool: FieldCheck = (value) => typeof value === "boolean";
const color: FieldCheck = (value) => checkColor(value, "").ok;
const oneOf = (values: readonly string[]): FieldCheck => (value) => typeof value === "string" && values.includes(value);
const text = (max: number, min = 0): FieldCheck => (value) => typeof value === "string" && value.length >= min && value.length <= max;
const nonEmptyId: FieldCheck = (value) => typeof value === "string" && value.length > 0 && value.length <= 200;
const vertices: FieldCheck = (value) =>
  Array.isArray(value) &&
  value.length >= 1 &&
  value.length <= PATH_MAX_POINTS &&
  value.every((point) => Array.isArray(point) && point.length === 2 && point.every((n) => range(0, 1)(n)));

/** Field -> check; `?` marks an optional field. */
type Schema = Record<string, FieldCheck>;

const position = range(-LIMITS.maxCoordinate, LIMITS.maxCoordinate);
const LEAF_BASE: Schema = {
  id: nonEmptyId,
  type: () => true,
  x: position,
  y: position,
  width: positive(LIMITS.maxDimension),
  height: positive(LIMITS.maxDimension),
  rotation: range(0, 360),
  opacity: range(0, 1),
  visible: bool,
  locked: bool,
  fill: color,
  "stroke?": color,
  "strokeWidth?": range(0, LIMITS.maxStrokeWidth),
  "strokeStyle?": oneOf(STROKE_STYLES),
  "flipX?": bool,
  "flipY?": bool,
  "name?": text(MAX_NAME_LENGTH),
};

/** `schema` without the given keys (a line's and a drawing's stroke is required, not optional). */
const without = (schema: Schema, keys: readonly string[]): Schema => Object.fromEntries(Object.entries(schema).filter(([key]) => !keys.includes(key)));
/** Lines and drawings: their look is their stroke; their fill is always "transparent". */
const STROKE_ONLY_BASE: Schema = { ...without(LEAF_BASE, ["stroke?", "strokeWidth?"]), fill: oneOf(["transparent"]) };

const LEAF_SCHEMAS: Record<string, Schema> = {
  rectangle: { ...LEAF_BASE, cornerRadius: range(0, LIMITS.maxDimension) },
  circle: LEAF_BASE,
  triangle: LEAF_BASE,
  polygon: { ...LEAF_BASE, sides: integerRange(POLYGON_SIDES.min, POLYGON_SIDES.max) },
  star: { ...LEAF_BASE, points: integerRange(STAR_POINTS.min, STAR_POINTS.max), innerRadius: range(STAR_INNER_RADIUS.min, STAR_INNER_RADIUS.max) },
  line: { ...STROKE_ONLY_BASE, stroke: color, strokeWidth: positive(LIMITS.maxStrokeWidth) },
  path: { ...STROKE_ONLY_BASE, vertices, stroke: color, strokeWidth: positive(LIMITS.maxStrokeWidth) },
  // Images: no fill and no stroke; the asset must exist (checked after the schema).
  image: {
    ...without(LEAF_BASE, ["stroke?", "strokeWidth?", "strokeStyle?"]),
    fill: oneOf(["transparent"]),
    assetId: nonEmptyId,
    // Checked against its asset after the schema.
    "crop?": (value) => isPlainObject(value) && Object.keys(value).length === 4 && ["x", "y", "width", "height"].every((key) => finite(value[key])),
  },
  // Icons: their look is their color and line weight; no fill, no stroke.
  icon: {
    ...without(LEAF_BASE, ["stroke?", "strokeWidth?", "strokeStyle?"]),
    fill: oneOf(["transparent"]),
    icon: text(MAX_NAME_LENGTH, 1),
    nodes: (value) => checkIconNodes(value).ok,
    color,
    lineWeight: range(LINE_WEIGHT.min, LINE_WEIGHT.max),
  },
  text: {
    ...LEAF_BASE,
    text: text(LIMITS.maxTextLength),
    fontFamily: text(200, 1),
    fontSize: range(LIMITS.minFontSize, LIMITS.maxFontSize),
    fontWeight: oneOf(FONT_WEIGHTS),
    "fontStyle?": oneOf(["normal", "italic"]),
    "textAlign?": oneOf(TEXT_ALIGNS),
    "underline?": bool,
    "linethrough?": bool,
    "lineHeight?": range(LIMITS.minLineHeight, LIMITS.maxLineHeight),
    "letterSpacing?": range(LIMITS.minLetterSpacing, LIMITS.maxLetterSpacing),
  },
};

const GROUP_SCHEMA: Schema = {
  id: nonEmptyId,
  type: () => true,
  visible: bool,
  locked: bool,
  "name?": text(MAX_NAME_LENGTH),
  children: (value) => Array.isArray(value) && value.length > 0,
};

const DOCUMENT_SCHEMA: Schema = {
  id: nonEmptyId,
  name: text(MAX_NAME_LENGTH, 1),
  width: positive(LIMITS.maxDimension),
  height: positive(LIMITS.maxDimension),
  background: color,
  objects: (value) => Array.isArray(value),
  assets: (value) => isPlainObject(value),
  createdAt: text(100),
  updatedAt: text(100),
};

/** Names of the schema's fields (without the optional marker), with whether each is required. */
function fieldsOf(schema: Schema): { key: string; required: boolean; check: FieldCheck }[] {
  return Object.entries(schema).map(([key, check]) => ({ key: key.replace(/\?$/, ""), required: !key.endsWith("?"), check }));
}

/** Checks `record` against `schema`; the reason names the first bad field. */
function checkFields(record: Record<string, unknown>, schema: Schema): string | null {
  const fields = fieldsOf(schema);
  const known = new Set(fields.map((field) => field.key));
  const extra = Object.keys(record).find((key) => !known.has(key));
  if (extra !== undefined) return `has an unknown setting "${extra}"`;
  for (const { key, required, check } of fields) {
    if (!(key in record)) {
      if (required) return `is missing its ${key}`;
      continue;
    }
    if (!check(record[key])) return `has an invalid ${key}`;
  }
  return null;
}

const invalid = (detail: string): Check<never> => ({ ok: false, message: `This file isn't a valid VoiceCanvas project: ${detail}.` });

/** Validates (and, for unknown fonts, repairs) a document from a project file. */
export function validateDocument(value: unknown): Check<CanvasDocument> {
  if (!isPlainObject(value)) return invalid("it has no design in it");
  const documentProblem = checkFields(value, DOCUMENT_SCHEMA);
  if (documentProblem) return invalid(`the design ${documentProblem}`);

  // Uploads: each must be a valid image, filed under its own ID.
  const assets = value.assets as Record<string, unknown>;
  for (const [key, asset] of Object.entries(assets)) {
    const checked = checkAsset(asset);
    if (!checked.ok) return invalid(`the image "${typeof (asset as { name?: unknown })?.name === "string" ? (asset as { name: string }).name : key}" is damaged (${checked.message.replace(/\.$/, "")})`);
    if ((asset as { id?: unknown }).id !== key) return invalid(`the image "${checked.value.name}" has a mismatched ID`);
  }

  const ids = new Set<string>();
  let counter = 0;
  const readList = (list: unknown[]): Check<CanvasObject[]> => {
    const out: CanvasObject[] = [];
    for (const item of list) {
      counter += 1;
      const index = counter;
      if (!isPlainObject(item)) return invalid(`object ${index} isn't an object`);
      const type = item.type;
      const label = `object ${index} (${typeof type === "string" ? type : "unknown type"})`;
      if (type === "group") {
        const problem = checkFields(item, GROUP_SCHEMA);
        if (problem) return invalid(`${label} ${problem}`);
      } else {
        const schema = typeof type === "string" && Object.hasOwn(LEAF_SCHEMAS, type) ? LEAF_SCHEMAS[type] : undefined;
        if (!schema) return invalid(`object ${index} has an unknown type`);
        const problem = checkFields(item, schema);
        if (problem) return invalid(`${label} ${problem}`);
      }
      const id = item.id as string;
      if (ids.has(id)) return invalid(`${label} has the same ID as another object`);
      ids.add(id);
      if (type === "group") {
        const children = readList(item.children as unknown[]);
        if (!children.ok) return children;
        out.push({ ...(item as unknown as CanvasObject), children: children.value } as CanvasObject);
        continue;
      }
      if (type === "image" && !Object.hasOwn(assets, item.assetId as string)) return invalid(`${label} uses an image that isn't in the file`);
      if (type === "image" && item.crop !== undefined && !isValidCrop(item.crop as CropRect, assets[item.assetId as string] as ImageAsset)) {
        return invalid(`${label} has a crop outside its image`);
      }
      if (type === "text" && !findRegisteredFont(item.fontFamily as string)) {
        out.push({ ...(item as unknown as CanvasObject), fontFamily: DEFAULT_FONT_FAMILY } as CanvasObject);
        continue;
      }
      out.push(item as unknown as CanvasObject);
    }
    return { ok: true, value: out };
  };

  const objects = readList(value.objects as unknown[]);
  if (!objects.ok) return objects;
  return { ok: true, value: { ...(value as unknown as CanvasDocument), objects: objects.value } };
}
