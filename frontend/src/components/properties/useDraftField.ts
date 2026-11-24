import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { CommandResult } from "../../features/commands/types";

/** What a field commit reports back (a command result, or a local parse error). */
export type FieldCommitResult = Pick<CommandResult, "status" | "message">;

interface EditSession {
  /** `onCommit` as it was when editing started (bound to that subject). */
  commit: (draft: string) => FieldCommitResult;
  /** Text shown when editing started; an unchanged draft is not committed. */
  start: string;
}

/** Ends the edit session, committing `draft` if it changed. Null when nothing was committed. */
function endSession(sessionRef: { current: EditSession | null }, draft: string): FieldCommitResult | null {
  const session = sessionRef.current;
  sessionRef.current = null;
  if (!session || draft === session.start) return null;
  return session.commit(draft);
}

export interface DraftFieldOptions {
  /**
   * Identity of what is being edited (e.g. the selected object IDs). When it
   * changes while the user is typing, the draft still belongs to the old
   * subject and is committed to it.
   */
  subject: string;
  /** The current value as text ("" when the subject has mixed values). */
  shown: string;
  /** Validates/dispatches a changed draft. */
  onCommit: (draft: string) => FieldCommitResult;
}

/**
 * Text-input editing shared by the Properties fields (color, numbers...).
 * - Commits on Enter or blur; Escape reverts without committing.
 * - A rejected commit keeps the draft and shows the message.
 * - Edits are bound to the subject that was current when the input gained
 *   focus: clicking another object on the canvas changes the selection
 *   *before* the input blurs, and the draft must not land on the newly
 *   selected object. If the field unmounts mid-edit (selection cleared), the
 *   draft is committed to that captured subject.
 * - The draft resyncs when the value changes elsewhere (undo, other control).
 */
export function useDraftField({ subject, shown, onCommit }: DraftFieldOptions) {
  const [draft, setDraft] = useState(shown);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [synced, setSynced] = useState({ subject, shown });

  const sessionRef = useRef<EditSession | null>(null);
  const onCommitRef = useRef(onCommit);
  const draftRef = useRef(draft);
  const revertRef = useRef(false);
  useEffect(() => {
    onCommitRef.current = onCommit;
    draftRef.current = draft;
  });

  // Unmounted mid-edit: commit the typed value to the captured subject.
  useEffect(() => () => void endSession(sessionRef, draftRef.current), []);

  // Resync when the subject or its value changes from elsewhere -- except
  // while a typed draft still belongs to the old subject.
  if (shown !== synced.shown || subject !== synced.subject) {
    const pendingForOldSubject = editing && subject !== synced.subject && draft !== synced.shown;
    if (!pendingForOldSubject) {
      setSynced({ subject, shown });
      setDraft(shown);
      setError(null);
    }
  }

  const commitDraft = () => {
    const result = endSession(sessionRef, draft);
    if (!result) return;
    if (result.status === "rejected" || result.status === "failed") {
      setError(result.message); // keep the draft so the user can fix it
      return;
    }
    setError(null);
    // success: the store change resyncs the draft; skipped (no change): show the canonical form
    if (result.status === "skipped") setDraft(shown);
  };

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

  return {
    draft,
    setDraft,
    error,
    /** Shows (or clears) a message from a commit made outside the text input (e.g. a picker or button). */
    setError,
    /** Props for the text input. */
    inputProps: {
      value: draft,
      "aria-invalid": error !== null,
      onFocus: () => {
        if (!sessionRef.current) sessionRef.current = { commit: onCommitRef.current, start: shown };
        setEditing(true);
      },
      onChange: (event: { target: { value: string } }) => setDraft(event.target.value),
      onBlur: () => {
        setEditing(false);
        if (revertRef.current) {
          revertRef.current = false;
          return;
        }
        commitDraft();
      },
      onKeyDown,
    },
  };
}
