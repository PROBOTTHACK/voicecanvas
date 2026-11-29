import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { MAX_NAME_LENGTH } from "../../features/commands/handlers/rename";
import type { CommandResult } from "../../features/commands/types";

interface InlineRenameProps {
  /** Text the field starts with (selected on open). */
  initial: string;
  /** Accessible name of the field. */
  label: string;
  /** Runs the rename command; a rejection keeps the field open with its message. */
  onCommit: (name: string) => CommandResult;
  /** Called when editing ends (committed, unchanged, or cancelled with Escape). */
  onDone: () => void;
  className?: string;
}

/**
 * Inline name field: Enter or leaving the field commits (one command), Escape
 * cancels. The value is only sent once per edit, and an unchanged value
 * sends nothing. Keys typed here never reach the editor shortcuts (they
 * ignore text fields).
 */
export function InlineRename({ initial, label, onCommit, onDone, className = "" }: InlineRenameProps) {
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const finished = useRef(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);

  const commit = () => {
    if (finished.current) return;
    if (value.trim() === initial.trim()) {
      finished.current = true;
      onDone();
      return;
    }
    const result = onCommit(value);
    if (result.status === "rejected" || result.status === "failed") {
      setError(result.message);
      input.current?.focus();
      return;
    }
    finished.current = true;
    onDone();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation(); // e.g. Alt+arrows on a Layers row
    if (event.key === "Enter") {
      event.preventDefault();
      commit();
    } else if (event.key === "Escape") {
      event.preventDefault();
      finished.current = true;
      onDone();
    }
  };

  return (
    <span className="flex min-w-0 flex-1 flex-col">
      <input
        ref={input}
        aria-label={label}
        aria-invalid={error !== null}
        title={error ?? undefined}
        value={value}
        maxLength={MAX_NAME_LENGTH}
        onChange={(event) => {
          setValue(event.target.value);
          setError(null);
        }}
        onKeyDown={onKeyDown}
        onBlur={commit}
        className={`h-7 min-w-0 rounded-md border bg-panel-raised px-2 text-sm text-fg outline-none focus:border-accent ${error ? "border-danger" : "border-line"} ${className}`}
      />
      {error && (
        <span role="alert" className="mt-0.5 text-[11px] leading-snug text-danger">
          {error}
        </span>
      )}
    </span>
  );
}
