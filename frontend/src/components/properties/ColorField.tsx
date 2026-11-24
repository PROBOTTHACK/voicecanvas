import { useEffect, useRef } from "react";
import type { CommandResult } from "../../features/commands/types";
import { useDraftField } from "./useDraftField";

export interface ColorFieldProps {
  /** Id of the hex input (also used for the error message id). */
  id: string;
  label: string;
  /** Accessible name of the color picker. */
  pickerLabel: string;
  /**
   * Identity of what is being edited (e.g. the selected object IDs). When it
   * changes while the user is typing, the draft still belongs to the old
   * subject and is committed to it.
   */
  subject: string;
  /** Current color, or null when the subject has mixed colors. */
  color: string | null;
  /** Dispatches the command for a candidate color. */
  onCommit: (color: string) => CommandResult;
}

const PICKER_FALLBACK = "#000000";

/** "ff0000" -> "#ff0000"; the command validates and normalizes the rest. */
function withHash(draft: string): string {
  const trimmed = draft.trim();
  return trimmed.startsWith("#") || trimmed.length === 0 ? trimmed : `#${trimmed}`;
}

/**
 * Hex color editor: native color picker + hex text input, both committing via
 * `onCommit` (a command dispatch). The picker commits on the native `change`
 * event (picker closed), not on every `input` while dragging, so one pick =
 * one history entry. The text input follows `useDraftField`: Enter/blur
 * commits, Escape reverts, and edits stay bound to the objects selected when
 * typing started.
 */
export function ColorField({ id, label, pickerLabel, subject, color, onCommit }: ColorFieldProps) {
  const pickerRef = useRef<HTMLInputElement>(null);
  const field = useDraftField({ subject, shown: color ?? "", onCommit: (draft) => onCommit(withHash(draft)) });
  const onCommitRef = useRef(onCommit);
  const setErrorRef = useRef(field.setError);
  useEffect(() => {
    onCommitRef.current = onCommit;
    setErrorRef.current = field.setError;
  });

  // Native `change` (not React's onChange, which fires on every `input`).
  useEffect(() => {
    const picker = pickerRef.current;
    if (!picker) return;
    const onChange = () => {
      const result = onCommitRef.current(picker.value);
      setErrorRef.current(result.status === "rejected" || result.status === "failed" ? result.message : null);
    };
    picker.addEventListener("change", onChange);
    return () => picker.removeEventListener("change", onChange);
  }, []);

  // Keep the uncontrolled picker in sync with the document.
  useEffect(() => {
    if (pickerRef.current) pickerRef.current.value = (color ?? PICKER_FALLBACK).toLowerCase();
  }, [color]);

  const errorId = `${id}-error`;
  return (
    <div className="mt-2">
      <div className="flex items-center justify-between gap-2 rounded-md bg-panel-raised px-2.5 py-1.5 text-xs">
        <label htmlFor={id} className="text-subtle">
          {label}
        </label>
        <div className="flex min-w-0 items-center gap-2">
          <input
            ref={pickerRef}
            type="color"
            defaultValue={(color ?? PICKER_FALLBACK).toLowerCase()}
            aria-label={pickerLabel}
            title={pickerLabel}
            className="h-4 w-4 shrink-0 cursor-pointer appearance-none rounded-sm border border-line bg-transparent p-0 [&::-moz-color-swatch]:border-none [&::-webkit-color-swatch]:rounded-sm [&::-webkit-color-swatch]:border-none [&::-webkit-color-swatch-wrapper]:p-0"
          />
          <input
            id={id}
            type="text"
            {...field.inputProps}
            placeholder={color === null ? "Mixed" : undefined}
            spellCheck={false}
            autoComplete="off"
            maxLength={7}
            aria-describedby={field.error ? errorId : undefined}
            className="w-[4.5rem] rounded border border-transparent bg-transparent px-1 py-0.5 text-right font-mono text-xs uppercase text-fg tabular-nums outline-none placeholder:normal-case placeholder:text-subtle hover:border-line focus:border-accent aria-invalid:border-danger"
          />
        </div>
      </div>
      {field.error && (
        <p id={errorId} role="alert" className="mt-1.5 text-xs leading-snug text-danger">
          {field.error}
        </p>
      )}
    </div>
  );
}
