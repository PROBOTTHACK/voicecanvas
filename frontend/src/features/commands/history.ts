import type { CanvasDocument } from "../../types/document";
import type { CommandOrigin, PublicOperation } from "./types";

export const HISTORY_LIMIT = 100;

/**
 * One undoable public command. Snapshots are immutable document references.
 * Selection is recorded alongside (not as an edit of its own) so undo/redo can
 * restore what was selected before/after the command.
 */
export interface HistoryEntry {
  operationId: string;
  /** The command, or "batch" for several applied as one step. */
  operation: PublicOperation | "batch";
  origin: CommandOrigin;
  description: string;
  before: CanvasDocument;
  after: CanvasDocument;
  selectionBefore: readonly string[];
  selectionAfter: readonly string[];
}

export interface HistoryState {
  past: readonly HistoryEntry[];
  future: readonly HistoryEntry[];
}

export function createHistory(): HistoryState {
  return { past: [], future: [] };
}

/** Records a successful public command. Clears the redo stack (branching). */
export function recordEntry(history: HistoryState, entry: HistoryEntry): HistoryState {
  return { past: [...history.past, entry].slice(-HISTORY_LIMIT), future: [] };
}

/** Operation that produced the current document state, or null at the start. */
export function headOperationId(history: HistoryState): string | null {
  return history.past.at(-1)?.operationId ?? null;
}

export interface HistoryStep {
  history: HistoryState;
  document: CanvasDocument;
  /** Selection to restore (callers keep only objects that exist in `document`). */
  selection: readonly string[];
  entry: HistoryEntry;
}

export function undoHistory(history: HistoryState): HistoryStep | null {
  const entry = history.past.at(-1);
  if (!entry) return null;
  return {
    entry,
    document: entry.before,
    selection: entry.selectionBefore,
    history: { past: history.past.slice(0, -1), future: [entry, ...history.future] },
  };
}

export function redoHistory(history: HistoryState): HistoryStep | null {
  const [entry, ...rest] = history.future;
  if (!entry) return null;
  return {
    entry,
    document: entry.after,
    selection: entry.selectionAfter,
    history: { past: [...history.past, entry], future: rest },
  };
}

/**
 * Amends the `after` snapshot of the entry identified by `operationId`, but only
 * when that snapshot is exactly `expectedAfter` (the document the derived change
 * was computed from). Used for internal layout sync: never adds entries and
 * never touches the redo stack. Returns the same history object when nothing matches.
 */
export function amendEntryAfter(
  history: HistoryState,
  operationId: string,
  expectedAfter: CanvasDocument,
  nextAfter: CanvasDocument,
): HistoryState {
  const index = history.past.findIndex((entry) => entry.operationId === operationId);
  if (index === -1 || history.past[index].after !== expectedAfter) return history;
  const past = history.past.slice();
  past[index] = { ...past[index], after: nextAfter };
  return { past, future: history.future };
}
