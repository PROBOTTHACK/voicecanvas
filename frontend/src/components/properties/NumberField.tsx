import type { KeyboardEvent } from "react";
import type { CommandResult } from "../../features/commands/types";
import { formatNumber, parseNumber } from "../../utils/numberInput";
import { useDraftField } from "./useDraftField";

export interface NumberFieldProps {
  /** Id of the input (also used for the error message id). */
  id: string;
  label: string;
  /** Identity of what is being edited (see `useDraftField`). */
  subject: string;
  /** Current value, or null when the subject has mixed values ("Mixed"). */
  value: number | null;
  /** Dispatches the command for a candidate value. */
  onCommit: (value: number) => CommandResult;
  /** Arrow Up/Down step (Shift = x10). */
  step?: number;
  /** Decimal places shown and stepped to. */
  decimals?: number;
  /** Unit shown after the input (also accepted, and ignored, when typed). */
  unit?: string;
  /** Read-only display (e.g. the geometry of a locked object), with an explanation. */
  disabled?: boolean;
  disabledReason?: string;
}

/**
 * Numeric Properties field. Enter/blur commits (one history entry), Escape
 * reverts, Arrow Up/Down adjust the draft by `step` (Shift: x10) without
 * committing, so stepping a few times still records one change. Edits stay
 * bound to the objects selected when typing started (`useDraftField`). The
 * command validates the range; a non-number is rejected here, before any
 * dispatch.
 */
export function NumberField({ id, label, subject, value, onCommit, step = 1, decimals = 2, unit, disabled = false, disabledReason }: NumberFieldProps) {
  const field = useDraftField({
    subject,
    shown: value === null ? "" : formatNumber(value, decimals),
    onCommit: (draft) => {
      const parsed = parseNumber(draft, unit);
      return parsed === null ? { status: "rejected", message: `${label} must be a number.` } : onCommit(parsed);
    },
  });

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      const current = parseNumber(field.draft, unit) ?? value;
      if (current === null) return; // mixed and nothing typed: nothing to step from
      const delta = (event.key === "ArrowUp" ? step : -step) * (event.shiftKey ? 10 : 1);
      field.setDraft(formatNumber(current + delta, decimals));
      return;
    }
    field.inputProps.onKeyDown(event);
  };

  const errorId = `${id}-error`;
  return (
    <div>
      <div className="flex items-center justify-between gap-2 rounded-md bg-panel-raised px-2.5 py-1.5 text-xs">
        <label htmlFor={id} className="shrink-0 text-subtle">
          {label}
        </label>
        <div className="flex min-w-0 items-center gap-1">
          <input
            id={id}
            type="text"
            inputMode="decimal"
            {...field.inputProps}
            onKeyDown={onKeyDown}
            placeholder={value === null ? "Mixed" : undefined}
            disabled={disabled}
            title={disabled ? disabledReason : undefined}
            spellCheck={false}
            autoComplete="off"
            aria-describedby={field.error ? errorId : undefined}
            className="w-14 min-w-0 rounded border border-transparent bg-transparent px-1 py-0.5 text-right text-xs text-fg tabular-nums outline-none placeholder:text-subtle hover:border-line focus:border-accent aria-invalid:border-danger disabled:cursor-not-allowed disabled:text-muted disabled:hover:border-transparent"
          />
          {unit && <span className="text-subtle">{unit}</span>}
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
