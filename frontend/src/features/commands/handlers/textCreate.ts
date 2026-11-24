import { DEFAULT_OBJECT_STATE, DEFAULT_TEXT } from "../../document/defaults";
import { centeredPosition, normalizeRotation } from "../../document/geometry";
import { estimateTextHeight } from "../../document/textLayout";
import type { TextObject } from "../../../types/document";
import type { CommandHandler, HandlerOutcome } from "../types";
import {
  checkFlag,
  checkFontFamily,
  checkFontStyleValue,
  checkFontWeightValue,
  checkTextAlign,
  FONT_SIZE_RULE,
  fontHasStyle,
  fontHasWeight,
  LETTER_SPACING_RULE,
  LINE_HEIGHT_RULE,
} from "../textFormatRules";
import {
  DIMENSION_RULE,
  fail,
  LIMITS,
  ok,
  OPACITY_RULE,
  optionalColor,
  optionalNumber,
  POSITION_RULE,
  type Check,
  type Params,
} from "../validation";

function checkText(params: Params): Check<string> {
  return params.text === undefined ? ok(DEFAULT_TEXT.text) : checkTextContent(params.text);
}

/** Text content rule shared by `text.create` and `text.update`: a non-blank string within the length limit. */
export function checkTextContent(value: unknown): Check<string> {
  if (typeof value !== "string") return fail("The text must be a string.");
  if (value.trim().length === 0) return fail("The text can't be empty.");
  if (value.length > LIMITS.maxTextLength) {
    return fail(`The text can't be longer than ${LIMITS.maxTextLength} characters.`);
  }
  return ok(value);
}

export const textCreateHandler: CommandHandler = {
  parameterKeys: [
    "text",
    "x",
    "y",
    "width",
    "rotation",
    "opacity",
    "fill",
    "fontFamily",
    "fontSize",
    "fontWeight",
    "fontStyle",
    "textAlign",
    "lineHeight",
    "letterSpacing",
    "underline",
    "linethrough",
  ],

  execute(document, params, ctx): HandlerOutcome {
    const reject = (message: string): HandlerOutcome => ({ kind: "rejected", message });

    const text = checkText(params);
    if (!text.ok) return reject(text.message);

    // Font family first: weight/style support depends on the registered font.
    const font = checkFontFamily(params.fontFamily ?? DEFAULT_TEXT.fontFamily);
    if (!font.ok) return reject(font.message);

    const weightValue = params.fontWeight === undefined ? ok(DEFAULT_TEXT.fontWeight) : checkFontWeightValue(params.fontWeight);
    if (!weightValue.ok) return reject(weightValue.message);
    const weight = fontHasWeight(font.value, weightValue.value);
    if (!weight.ok) return reject(weight.message);

    const styleValue = params.fontStyle === undefined ? ok(DEFAULT_TEXT.fontStyle) : checkFontStyleValue(params.fontStyle);
    if (!styleValue.ok) return reject(styleValue.message);
    const style = fontHasStyle(font.value, styleValue.value);
    if (!style.ok) return reject(style.message);

    const fontSize = optionalNumber(params, "fontSize", "The font size", FONT_SIZE_RULE, DEFAULT_TEXT.fontSize);
    if (!fontSize.ok) return reject(fontSize.message);

    const lineHeight = optionalNumber(params, "lineHeight", "The line height", LINE_HEIGHT_RULE, DEFAULT_TEXT.lineHeight);
    if (!lineHeight.ok) return reject(lineHeight.message);

    const letterSpacing = optionalNumber(params, "letterSpacing", "The letter spacing", LETTER_SPACING_RULE, DEFAULT_TEXT.letterSpacing);
    if (!letterSpacing.ok) return reject(letterSpacing.message);

    const underline = params.underline === undefined ? ok(false) : checkFlag(params.underline, "Underline");
    if (!underline.ok) return reject(underline.message);
    const linethrough = params.linethrough === undefined ? ok(false) : checkFlag(params.linethrough, "Strikethrough");
    if (!linethrough.ok) return reject(linethrough.message);

    const textAlign =
      params.textAlign === undefined ? ok(DEFAULT_TEXT.textAlign) : checkTextAlign(params.textAlign);
    if (!textAlign.ok) return reject(textAlign.message);

    const width = optionalNumber(params, "width", "The text box's width", DIMENSION_RULE, DEFAULT_TEXT.width);
    if (!width.ok) return reject(width.message);
    const height = estimateTextHeight(text.value, fontSize.value, lineHeight.value);

    const center = centeredPosition(document, { width: width.value, height });
    const x = optionalNumber(params, "x", "The text's x position", POSITION_RULE, center.x);
    if (!x.ok) return reject(x.message);
    const y = optionalNumber(params, "y", "The text's y position", POSITION_RULE, center.y);
    if (!y.ok) return reject(y.message);

    const rotation = optionalNumber(params, "rotation", "The text's rotation", {}, DEFAULT_OBJECT_STATE.rotation);
    if (!rotation.ok) return reject(rotation.message);
    const opacity = optionalNumber(params, "opacity", "The text's opacity", OPACITY_RULE, DEFAULT_OBJECT_STATE.opacity);
    if (!opacity.ok) return reject(opacity.message);
    const fill = optionalColor(params, "fill", "The text color", DEFAULT_TEXT.fill);
    if (!fill.ok) return reject(fill.message);

    const object: TextObject = {
      id: ctx.createId(),
      type: "text",
      x: x.value,
      y: y.value,
      width: width.value,
      height,
      rotation: normalizeRotation(rotation.value),
      opacity: opacity.value,
      visible: DEFAULT_OBJECT_STATE.visible,
      locked: DEFAULT_OBJECT_STATE.locked,
      fill: fill.value,
      text: text.value,
      fontFamily: font.value.family,
      fontSize: fontSize.value,
      fontWeight: weight.value,
      fontStyle: style.value,
      textAlign: textAlign.value,
      lineHeight: lineHeight.value,
      letterSpacing: letterSpacing.value,
      // Decorations are stored only when set, so plain text keeps its existing shape.
      ...(underline.value ? { underline: true } : {}),
      ...(linethrough.value ? { linethrough: true } : {}),
    };

    return {
      kind: "applied",
      document: { ...document, objects: [...document.objects, object] },
      targetIds: [object.id],
      createdObjectId: object.id,
      message: "Added text.",
    };
  },
};
