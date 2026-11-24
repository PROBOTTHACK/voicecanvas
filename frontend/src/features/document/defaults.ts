import type { TextAlign } from "../../types/document";
import { DEFAULT_FONT_FAMILY, type FontStyle, type FontWeight } from "./fonts";

export const DEFAULT_RECTANGLE = {
  width: 300,
  height: 200,
  fill: "#6366F1",
  cornerRadius: 0,
} as const;

export const DEFAULT_CIRCLE = {
  width: 200,
  height: 200,
  fill: "#22C55E",
} as const;

export const DEFAULT_TRIANGLE = {
  width: 240,
  height: 210,
  fill: "#F59E0B",
} as const;

export const DEFAULT_POLYGON = {
  width: 220,
  height: 220,
  fill: "#06B6D4",
  sides: 6,
} as const;

export const DEFAULT_STAR = {
  width: 220,
  height: 220,
  fill: "#EAB308",
  points: 5,
  innerRadius: 0.5,
} as const;

/** Default pencil stroke. */
export const DEFAULT_PATH = {
  stroke: "#111111",
  strokeWidth: 4,
} as const;

/** A new line: horizontal, centered. */
export const DEFAULT_LINE = {
  length: 300,
  stroke: "#111111",
  strokeWidth: 4,
} as const;

export const DEFAULT_TEXT: {
  text: string;
  width: number;
  fill: string;
  fontFamily: string;
  fontSize: number;
  fontWeight: FontWeight;
  fontStyle: FontStyle;
  textAlign: TextAlign;
  lineHeight: number;
  letterSpacing: number;
} = {
  text: "Add a heading",
  width: 600,
  fill: "#111111",
  fontFamily: DEFAULT_FONT_FAMILY,
  fontSize: 64,
  fontWeight: "700",
  fontStyle: "normal",
  textAlign: "left",
  lineHeight: 1.16,
  letterSpacing: 0,
};

/** Width a stroke renders with when the model has a color but no width. */
export const DEFAULT_STROKE_WIDTH = 1;

/** A stroke added from the Properties panel. */
export const DEFAULT_STROKE = {
  color: "#111111",
  width: 2,
} as const;

export const DEFAULT_OBJECT_STATE = {
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
} as const;
