import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { CommandResult } from "../../features/commands/types";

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

interface EditSession {
  /** `onCommit` as it was when editing started (bound to that subject). */
  commit: (value: string) => CommandResult;
  /** Text shown when editing started; an unchanged draft is not committed. */
  start: string;
}

/** Ends the edit session, committing `draft` if it changed. Null when nothing was committed. */
function endSession(sessionRef: { current: EditSession | null }, draft: string): CommandResult | null {
  const session = sessionRef.current;
  sessionRef.current = null;
  if (!session || draft === session.start) return null;
  const trimmed = draft.trim();
  return session.commit(trimmed.startsWith("#") || trimmed.length === 0 ? trimmed : `#${trimmed}`);
}

/**
 * Hex color editor: native color picker + hex text input, both committing via
 * `onCommit` (a command dispatch). The picker commits on the native `change`
 * event (picker closed), not on every `input` while dragging, so one pick =
 * one history entry. The text input commits on Enter or blur; Escape reverts.
 *
 * Edits are bound to the subject that was current when the field gained focus:
 * clicking another object on the canvas changes the selection *before* the
 * input blurs, and the typed color must not land on the newly selected object.
 */
export function ColorField({ id, label, pickerLabel, subject, color, onCommit }: ColorFieldProps) {
  const pickerRef = useRef<HTMLInputElement>(null);
  const shown = color ?? "";
  const [draft, setDraft] = useState(shown);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [synced, setSynced] = useState({ subject, color });

  /** Commit function and starting value captured when the field gained focus. */
  const sessionRef = useRef<EditSession | null>(null);
  const onCommitRef = useRef(onCommit);
  const draftRef = useRef(draft);
  const revertRef = useRef(false);
  useEffect(() => {
    onCommitRef.current = onCommit;
    draftRef.current = draft;
  });

  // Unmounted mid-edit (e.g. the selection was cleared by a canvas click
  // before the input blurred): commit the typed color to the captured subject.
  useEffect(() => () => void endSession(sessionRef, draftRef.current), []);

  // Resync when the subject or its color changes from elsewhere (undo, new
  // selection) -- except while a typed draft still belongs to the old subject.
  if (color !== synced.color || subject !== synced.subject) {
    const pendingForOldSubject = editing && subject !== synced.subject && draft !== (synced.color ?? "");
    if (!pendingForOldSubject) {
      setSynced({ subject, color });
      setDraft(shown);
      setError(null);
    }
  }

  const beginSession = () => {
    if (!sessionRef.current) sessionRef.current = { commit: onCommitRef.current, start: shown };
  };

  const commitDraft = () => {
    const result = endSession(sessionRef, draft);
    if (!result) return;
    if (result.status === "rejected" || result.status === "failed") {
      setError(result.message); // keep the draft so the user can fix it
      return;
    }
    setError(null);
    // success: the store change resyncs the draft; skipped (same color): show canonical form
    if (result.status === "skipped") setDraft(shown);
  };

  // Native `change` (not React's onChange, which fires on every `input`).
  useEffect(() => {
    const picker = pickerRef.current;
    if (!picker) return;
    const onChange = () => {
      const result = onCommitRef.current(picker.value);
      setError(result.status === "rejected" || result.status === "failed" ? result.message : null);
    };
    picker.addEventListener("change", onChange);
    return () => picker.removeEventListener("change", onChange);
  }, []);

  // Keep the uncontrolled picker in sync with the document.
  useEffect(() => {
    if (pickerRef.current) pickerRef.current.value = (color ?? PICKER_FALLBACK).toLowerCase();
  }, [color]);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.currentTarget.blur(); // commits via onBlur
    } else if (event.key === "Escape") {
      revertRef.current = true; // onBlur runs synchronously with the stale draft: skip its commit
      sessionRef.current = null;
      setDraft(shown);
      setError(null);
      event.currentTarget.blur();
    }
  };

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
            value={draft}
            placeholder={color === null ? "Mixed" : undefined}
            spellCheck={false}
            autoComplete="off"
            maxLength={7}
            aria-invalid={error !== null}
            aria-describedby={error ? errorId : undefined}
            onFocus={() => {
              beginSession();
              setEditing(true);
            }}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={() => {
              setEditing(false);
              if (revertRef.current) {
                revertRef.current = false;
                return;
              }
              commitDraft();
            }}
            onKeyDown={onKeyDown}
            className="w-[4.5rem] rounded border border-transparent bg-transparent px-1 py-0.5 text-right font-mono text-xs uppercase text-fg tabular-nums outline-none placeholder:normal-case placeholder:text-subtle hover:border-line focus:border-accent aria-invalid:border-danger"
          />
        </div>
      </div>
      {error && (
        <p id={errorId} role="alert" className="mt-1.5 text-xs leading-snug text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
