import { allObjects, flattenLeaves } from "../document/tree";
import { useEditorStore } from "../../store/editorStore";
import type { TextObject } from "../../types/document";
import { dispatchCommand } from "./dispatch";
import type { CommandResult, TextChangeFormatParams } from "./types";
import { LIMITS } from "./validation";

/*
 * Text formatting actions for the Properties panel and keyboard shortcuts.
 * The rules (toggle states, size steps) are pure and Fabric-free; every
 * change goes through one `text.change_format` command.
 */

export type TextFormatPatch = Omit<TextChangeFormatParams, "objectIds">;

/** Preset font sizes the −/+ buttons step through. */
export const FONT_SIZE_STEPS = [8, 10, 12, 14, 16, 18, 20, 24, 28, 32, 36, 40, 48, 56, 64, 72, 80, 96, 120, 144, 200, 288, 400, 600, 800, 1000];

/**
 * The next preset size above (direction 1) or below (-1) `current`; sizes
 * between presets snap to the neighbouring preset. Clamped to the limits.
 */
export function steppedFontSize(current: number, direction: 1 | -1): number {
  const next = direction === 1 ? FONT_SIZE_STEPS.find((size) => size > current) : [...FONT_SIZE_STEPS].reverse().find((size) => size < current);
  return next ?? (direction === 1 ? LIMITS.maxFontSize : LIMITS.minFontSize);
}

/** The value all items share, or null when they differ (shown as "Mixed"). */
export function sharedValue<T>(values: readonly T[]): T | null {
  return values.length > 0 && values.every((value) => value === values[0]) ? values[0] : null;
}

export const isBold = (text: TextObject) => Number(text.fontWeight) >= 600;
export const isItalic = (text: TextObject) => text.fontStyle === "italic";
export const isUnderlined = (text: TextObject) => text.underline === true;
export const isStruckThrough = (text: TextObject) => text.linethrough === true;

/** Toggle rule: if every text already has it, turn it off; otherwise turn it on for all. */
const allHave = (texts: readonly TextObject[], has: (text: TextObject) => boolean) => texts.length > 0 && texts.every(has);

export const boldToggle = (texts: readonly TextObject[]): TextFormatPatch => ({ fontWeight: allHave(texts, isBold) ? "400" : "700" });
export const italicToggle = (texts: readonly TextObject[]): TextFormatPatch => ({ fontStyle: allHave(texts, isItalic) ? "normal" : "italic" });
export const underlineToggle = (texts: readonly TextObject[]): TextFormatPatch => ({ underline: !allHave(texts, isUnderlined) });
export const strikethroughToggle = (texts: readonly TextObject[]): TextFormatPatch => ({ linethrough: !allHave(texts, isStruckThrough) });

/** One `text.change_format` from the editor UI. */
export function changeTextFormat(objectIds: readonly string[], patch: TextFormatPatch): CommandResult {
  return dispatchCommand({ command: { operation: "text.change_format", parameters: { objectIds: [...objectIds], ...patch } }, origin: "ui" });
}

export type TextFormatShortcut = "bold" | "italic" | "underline";

const SHORTCUT_TOGGLES: Record<TextFormatShortcut, (texts: readonly TextObject[]) => TextFormatPatch> = {
  bold: boldToggle,
  italic: italicToggle,
  underline: underlineToggle,
};

/**
 * Applies a formatting shortcut (Ctrl/Cmd+B, I, U) to the selected text
 * objects, including the texts inside selected groups; other selected objects
 * are left alone. Null when no text is
 * selected (the key then keeps its default behavior).
 */
export function toggleSelectedTextFormat(shortcut: TextFormatShortcut): CommandResult | null {
  const { document, selectedObjectIds } = useEditorStore.getState();
  const selected = allObjects(document).filter((object) => selectedObjectIds.includes(object.id));
  const texts = flattenLeaves(selected).filter((object): object is TextObject => object.type === "text");
  if (texts.length === 0) return null;
  return changeTextFormat(
    texts.map((text) => text.id),
    SHORTCUT_TOGGLES[shortcut](texts),
  );
}
