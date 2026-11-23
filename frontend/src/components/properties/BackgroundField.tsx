import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { dispatchCommand } from "../../features/commands/dispatch";
import type { CommandResult } from "../../features/commands/types";

function setBackground(color: string): CommandResult {
  return dispatchCommand({
    command: { operation: "document.set_background", parameters: { color } },
    origin: "ui",
  });
}

/**
 * Document background editor: color picker + hex input, both committing via
 * `document.set_background`. The picker commits on the native `change` event
 * (picker closed), not on every `input` while dragging, so one pick = one
 * history entry.
 */
export function BackgroundField({ color }: { color: string }) {
  const pickerRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState(color);
  const [error, setError] = useState<string | null>(null);
  const [syncedColor, setSyncedColor] = useState(color);

  // Resync the text field when the document changes from elsewhere (e.g. undo).
  if (color !== syncedColor) {
    setSyncedColor(color);
    setDraft(color);
    setError(null);
  }

  const commit = (value: string) => {
    const trimmed = value.trim();
    const candidate = trimmed.startsWith("#") || trimmed.length === 0 ? trimmed : `#${trimmed}`;
    const result = setBackground(candidate);
    if (result.status === "rejected" || result.status === "failed") {
      setError(result.message); // keep the draft so the user can fix it
      return;
    }
    setError(null);
    // success: the store change resyncs the draft; skipped (same color): show canonical form
    if (result.status === "skipped") setDraft(color);
  };

  // Native `change` (not React's onChange, which fires on every `input`).
  useEffect(() => {
    const picker = pickerRef.current;
    if (!picker) return;
    const onChange = () => {
      const result = setBackground(picker.value);
      setError(result.status === "rejected" || result.status === "failed" ? result.message : null);
    };
    picker.addEventListener("change", onChange);
    return () => picker.removeEventListener("change", onChange);
  }, []);

  // Keep the uncontrolled picker in sync with the document.
  useEffect(() => {
    if (pickerRef.current) pickerRef.current.value = color.toLowerCase();
  }, [color]);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.currentTarget.blur(); // commits via onBlur
    } else if (event.key === "Escape") {
      setDraft(color);
      setError(null);
      event.currentTarget.blur();
    }
  };

  return (
    <div className="mt-2">
      <div className="flex items-center justify-between gap-2 rounded-md bg-panel-raised px-2.5 py-1.5 text-xs">
        <label htmlFor="background-hex" className="text-subtle">
          Background
        </label>
        <div className="flex min-w-0 items-center gap-2">
          <input
            ref={pickerRef}
            type="color"
            defaultValue={color.toLowerCase()}
            aria-label="Pick background color"
            title="Pick background color"
            className="h-4 w-4 shrink-0 cursor-pointer appearance-none rounded-sm border border-line bg-transparent p-0 [&::-moz-color-swatch]:border-none [&::-webkit-color-swatch]:rounded-sm [&::-webkit-color-swatch]:border-none [&::-webkit-color-swatch-wrapper]:p-0"
          />
          <input
            id="background-hex"
            type="text"
            value={draft}
            spellCheck={false}
            autoComplete="off"
            maxLength={7}
            aria-invalid={error !== null}
            aria-describedby={error ? "background-error" : undefined}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={() => {
              if (draft !== color) commit(draft);
            }}
            onKeyDown={onKeyDown}
            className="w-[4.5rem] rounded border border-transparent bg-transparent px-1 py-0.5 text-right font-mono text-xs uppercase text-fg tabular-nums outline-none hover:border-line focus:border-accent aria-invalid:border-danger"
          />
        </div>
      </div>
      {error && (
        <p id="background-error" role="alert" className="mt-1.5 text-xs leading-snug text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
