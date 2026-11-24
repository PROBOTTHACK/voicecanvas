import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  Italic,
  Minus,
  Plus,
  Strikethrough,
  Underline,
  type LucideIcon,
} from "lucide-react";
import { findRegisteredFont, FONT_WEIGHT_LABELS, FONT_WEIGHTS, REGISTERED_FONTS, type FontWeight } from "../../features/document/fonts";
import { DEFAULT_TEXT } from "../../features/document/defaults";
import {
  boldToggle,
  changeTextFormat,
  isBold,
  isItalic,
  isStruckThrough,
  isUnderlined,
  italicToggle,
  sharedValue,
  steppedFontSize,
  strikethroughToggle,
  underlineToggle,
  type TextFormatPatch,
} from "../../features/commands/textFormatActions";
import type { TextAlign, TextObject } from "../../types/document";
import { IconButton } from "../ui/IconButton";
import { PanelSection } from "../ui/PanelSection";
import { NumberField } from "./NumberField";

const ALIGNMENTS: { value: TextAlign; label: string; icon: LucideIcon }[] = [
  { value: "left", label: "Align left", icon: AlignLeft },
  { value: "center", label: "Align center", icon: AlignCenter },
  { value: "right", label: "Align right", icon: AlignRight },
  { value: "justify", label: "Justify", icon: AlignJustify },
];

const SELECT_CLASS =
  "min-w-0 flex-1 rounded border border-transparent bg-transparent px-1 py-0.5 text-right text-xs text-fg outline-none hover:border-line focus:border-accent [&>option]:bg-panel-raised";

/**
 * Typography of the selected text objects (other selected objects are left
 * alone). Every control dispatches one `text.change_format`; mixed values
 * show "Mixed". Formatting applies to whole text objects.
 */
export function TextSection({ texts }: { texts: TextObject[] }) {
  const ids = texts.map((text) => text.id);
  const subject = ids.join(",");
  const apply = (patch: TextFormatPatch) => changeTextFormat(ids, patch);

  const family = sharedValue(texts.map((text) => text.fontFamily));
  const size = sharedValue(texts.map((text) => text.fontSize));
  const weight = sharedValue(texts.map((text) => text.fontWeight));
  const align = sharedValue(texts.map((text) => text.textAlign ?? DEFAULT_TEXT.textAlign));
  const lineHeight = sharedValue(texts.map((text) => text.lineHeight ?? DEFAULT_TEXT.lineHeight));
  const letterSpacing = sharedValue(texts.map((text) => text.letterSpacing ?? 0));

  // Offer only what every selected text's font has (the command rejects the rest).
  const fonts = texts.map((text) => findRegisteredFont(text.fontFamily));
  const weights: readonly FontWeight[] = FONT_WEIGHTS.filter((value) => fonts.every((font) => font?.weights.includes(value) ?? false));
  const italicAvailable = fonts.every((font) => font?.styles.includes("italic") ?? false);
  const all = (has: (text: TextObject) => boolean) => texts.every(has);

  return (
    <PanelSection title="Typography">
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2 rounded-md bg-panel-raised px-2.5 py-1.5 text-xs">
          <label htmlFor="text-font" className="shrink-0 text-subtle">
            Font
          </label>
          <select id="text-font" value={family ?? ""} onChange={(event) => apply({ fontFamily: event.target.value })} className={SELECT_CLASS}>
            {family === null && (
              <option value="" disabled>
                Mixed
              </option>
            )}
            {REGISTERED_FONTS.map((font) => (
              <option key={font.family} value={font.family} style={{ fontFamily: `"${font.family}"` }}>
                {font.label}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-1">
          <div className="min-w-0 flex-1">
            <NumberField id="text-size" label="Size" unit="px" subject={subject} value={size} step={1} decimals={2} onCommit={(fontSize) => apply({ fontSize })} />
          </div>
          <IconButton
            size="sm"
            icon={Minus}
            label="Decrease font size"
            disabled={size === null}
            onClick={() => size !== null && apply({ fontSize: steppedFontSize(size, -1) })}
          />
          <IconButton
            size="sm"
            icon={Plus}
            label="Increase font size"
            disabled={size === null}
            onClick={() => size !== null && apply({ fontSize: steppedFontSize(size, 1) })}
          />
        </div>

        <div className="flex items-center justify-between gap-2 rounded-md bg-panel-raised px-2.5 py-1.5 text-xs">
          <label htmlFor="text-weight" className="shrink-0 text-subtle">
            Weight
          </label>
          <select id="text-weight" value={weight ?? ""} onChange={(event) => apply({ fontWeight: event.target.value })} className={SELECT_CLASS}>
            {weight === null && (
              <option value="" disabled>
                Mixed
              </option>
            )}
            {weights.map((value) => (
              <option key={value} value={value}>
                {FONT_WEIGHT_LABELS[value]} {value}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center justify-between gap-2">
          <div role="group" aria-label="Text style" className="flex gap-0.5">
            <IconButton size="sm" icon={Bold} label="Bold" active={all(isBold)} onClick={() => apply(boldToggle(texts))} />
            <IconButton
              size="sm"
              icon={Italic}
              label="Italic"
              active={all(isItalic)}
              disabled={!italicAvailable && !all(isItalic)}
              title={italicAvailable ? "Italic" : "This font has no italic"}
              onClick={() => apply(italicToggle(texts))}
            />
            <IconButton size="sm" icon={Underline} label="Underline" active={all(isUnderlined)} onClick={() => apply(underlineToggle(texts))} />
            <IconButton size="sm" icon={Strikethrough} label="Strikethrough" active={all(isStruckThrough)} onClick={() => apply(strikethroughToggle(texts))} />
          </div>
        </div>
        <div className="flex items-center justify-between gap-2">
          <div role="group" aria-label="Alignment" className="flex gap-0.5">
            {ALIGNMENTS.map(({ value, label, icon }) => (
              <IconButton key={value} size="sm" icon={icon} label={label} active={align === value} onClick={() => apply({ textAlign: value })} />
            ))}
          </div>
        </div>

        <div className="space-y-2">
          <NumberField id="text-line-height" label="Line height" subject={subject} value={lineHeight} step={0.05} decimals={2} onCommit={(value) => apply({ lineHeight: value })} />
          <NumberField
            id="text-letter-spacing"
            label="Letter spacing"
            unit="px"
            subject={subject}
            value={letterSpacing}
            step={0.5}
            decimals={2}
            onCommit={(value) => apply({ letterSpacing: value })}
          />
        </div>
      </div>
    </PanelSection>
  );
}
