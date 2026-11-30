import { useEditorStore, type EditorState } from "../../store/editorStore";
import type { CanvasDocument } from "../../types/document";
import { createId } from "../../utils/id";
import { findObject } from "../document/tree";
import { normalizeSelection } from "../selection/selection";
import { executeCommand } from "./engine";
import { amendEntryAfter, createHistory, headOperationId, recordEntry, redoHistory, undoHistory } from "./history";
import { internalRegistry } from "./internalRegistry";
import { parsePublicCommand, UNSUPPORTED_OPERATION_MESSAGE } from "./parseCommand";
import { isOperationPermitted, permissionDeniedMessage } from "./permissions";
import { publicRegistry } from "./registry";
import type {
  CommandOrigin,
  CommandRequest,
  CommandResult,
  EngineContext,
  InternalCommand,
  PublicCommand,
} from "./types";
import { isPlainObject } from "./validation";

export const RECENT_OPERATION_LIMIT = 200;

const engineContext: EngineContext = {
  createId,
  now: () => new Date().toISOString(),
};

type Resolved = { ok: true; operationId: string } | { ok: false; result: CommandResult };

/** Generates an operationId when absent; rejects invalid or already-applied IDs. */
function resolveOperationId(state: EditorState, requested: unknown, operation: string, origin: CommandOrigin): Resolved {
  const rejected = (operationId: string, message: string): Resolved => ({
    ok: false,
    result: { operationId, operation, origin, status: "rejected", targetIds: [], message },
  });
  if (requested === undefined) return { ok: true, operationId: createId() };
  if (typeof requested !== "string" || requested.trim().length === 0) {
    return rejected("invalid", "The operation ID is invalid.");
  }
  if (state.recentOperationIds.includes(requested)) {
    return rejected(requested, "This action was already applied.");
  }
  return { ok: true, operationId: requested };
}

function rememberOperation(state: EditorState, operationId: string): readonly string[] {
  return [...state.recentOperationIds, operationId].slice(-RECENT_OPERATION_LIMIT);
}

/** Drops the last-created reference when that object is missing from `document`. */
function pruneLastCreated(state: EditorState, document: CanvasDocument): string | null {
  const id = state.lastCreatedObjectId;
  return id !== null && findObject(document, id) !== undefined ? id : null;
}

/**
 * Public entry point for every document edit (UI now, voice later).
 * Pipeline: operationId -> parse (runtime allowlist) -> origin permission ->
 * engine (validate + apply) -> atomic store update + exactly one history entry.
 */
export function dispatchCommand(request: CommandRequest<PublicCommand>): CommandResult {
  const { origin } = request;
  const state = useEditorStore.getState();
  const rawOperation = isPlainObject(request.command) && typeof request.command.operation === "string"
    ? request.command.operation
    : "unknown";

  const id = resolveOperationId(state, request.operationId, rawOperation, origin);
  if (!id.ok) return id.result;
  const { operationId } = id;

  const parsed = parsePublicCommand(request.command);
  if (!parsed.ok) {
    return { operationId, operation: parsed.operation, origin, status: "rejected", targetIds: [], message: parsed.message };
  }
  if (!isOperationPermitted(origin, parsed.operation)) {
    return {
      operationId,
      operation: parsed.operation,
      origin,
      status: "rejected",
      targetIds: [],
      message: permissionDeniedMessage(origin),
    };
  }

  const outcome = executeCommand(
    state.document,
    parsed.operation,
    parsed.parameters,
    publicRegistry,
    { operationId, origin },
    engineContext,
  );
  const { result } = outcome;
  if (result.status !== "success") return result;

  const selectionAfter = normalizeSelection(outcome.document, outcome.selection ?? state.selectedObjectIds);
  useEditorStore.setState({
    document: outcome.document,
    documentRevision: state.documentRevision + 1,
    selectedObjectIds: selectionAfter,
    history: recordEntry(state.history, {
      operationId,
      operation: parsed.operation,
      origin,
      description: result.message,
      before: state.document,
      after: outcome.document,
      selectionBefore: state.selectedObjectIds,
      selectionAfter,
    }),
    recentOperationIds: rememberOperation(state, operationId),
    lastCreatedObjectId: outcome.createdObjectId ?? pruneLastCreated(state, outcome.document),
  });
  return result;
}

/** Most commands one batch may apply as a single step. */
export const MAX_BATCH_COMMANDS = 5;

const PLACEHOLDER = /^\$(\d+)$/;

/**
 * Replaces `"$k"` (the object created by step k, 1-based) in a step's object references:
 * `objectIds`, `objectId` and `relativeTo.objectId`. Anything else is left as is.
 */
function resolvePlaceholders(command: unknown, created: readonly (string | null)[]): { ok: true; command: unknown } | { ok: false; message: string } {
  if (!isPlainObject(command) || !isPlainObject(command.parameters)) return { ok: true, command };
  let missing = false;
  const swap = (value: unknown): unknown => {
    if (typeof value !== "string") return value;
    const match = PLACEHOLDER.exec(value);
    if (!match) return value;
    const id = created[Number(match[1]) - 1];
    if (typeof id !== "string") missing = true;
    return id ?? value;
  };
  const parameters = { ...command.parameters };
  if (Array.isArray(parameters.objectIds)) parameters.objectIds = parameters.objectIds.map(swap);
  if (parameters.objectId !== undefined) parameters.objectId = swap(parameters.objectId);
  if (isPlainObject(parameters.relativeTo)) parameters.relativeTo = { ...parameters.relativeTo, objectId: swap(parameters.relativeTo.objectId) };
  if (missing) return { ok: false, message: "A step refers to an object that an earlier step didn't create." };
  return { ok: true, command: { ...command, parameters } };
}

/**
 * Several public commands applied as **one** step (voice: "add a circle and put it in the
 * corner"). Each command goes through the same pipeline as `dispatchCommand` (parse, origin
 * permission, engine) in order, on a working copy of the document; a later command may name
 * an object created by an earlier one as `"$k"`. All or nothing: if any command is rejected
 * or fails, nothing changes. Success records a single history entry (one undo).
 */
export function dispatchBatch(request: { commands: readonly unknown[]; origin: CommandOrigin; operationId?: string }): CommandResult {
  const { origin } = request;
  const state = useEditorStore.getState();
  const id = resolveOperationId(state, request.operationId, "batch", origin);
  if (!id.ok) return id.result;
  const { operationId } = id;
  const rejected = (message: string): CommandResult => ({ operationId, operation: "batch", origin, status: "rejected", targetIds: [], message });

  const { commands } = request;
  if (commands.length === 0) return rejected("There's nothing to do.");
  if (commands.length > MAX_BATCH_COMMANDS) return rejected(`That's too many changes at once (up to ${MAX_BATCH_COMMANDS}).`);

  let document = state.document;
  let selection: readonly string[] = state.selectedObjectIds;
  let lastCreated: string | null = null;
  const created: (string | null)[] = [];
  const messages: string[] = [];
  const targetIds = new Set<string>();

  for (const step of commands) {
    const resolved = resolvePlaceholders(step, created);
    if (!resolved.ok) return rejected(`Nothing changed: ${resolved.message}`);
    const parsed = parsePublicCommand(resolved.command);
    if (!parsed.ok) return rejected(`Nothing changed: ${parsed.message}`);
    if (!isOperationPermitted(origin, parsed.operation)) return rejected(`Nothing changed: ${permissionDeniedMessage(origin)}`);
    const outcome = executeCommand(document, parsed.operation, parsed.parameters, publicRegistry, { operationId, origin }, engineContext);
    const { result } = outcome;
    if (result.status === "rejected" || result.status === "failed") return rejected(`Nothing changed: ${result.message}`);
    created.push(outcome.createdObjectId);
    if (result.status === "success") {
      document = outcome.document;
      if (outcome.selection) selection = outcome.selection;
      if (outcome.createdObjectId) lastCreated = outcome.createdObjectId;
      messages.push(result.message);
      for (const target of result.targetIds) targetIds.add(target);
    }
  }

  if (messages.length === 0) {
    return { operationId, operation: "batch", origin, status: "skipped", targetIds: [], message: "Nothing changed." };
  }
  const description = messages.join(" ");
  const selectionAfter = normalizeSelection(document, selection);
  useEditorStore.setState({
    document,
    documentRevision: state.documentRevision + 1,
    selectedObjectIds: selectionAfter,
    history: recordEntry(state.history, {
      operationId,
      operation: "batch",
      origin,
      description,
      before: state.document,
      after: document,
      selectionBefore: state.selectedObjectIds,
      selectionAfter,
    }),
    recentOperationIds: rememberOperation(state, operationId),
    lastCreatedObjectId: lastCreated ?? pruneLastCreated(state, document),
  });
  return { operationId, operation: "batch", origin, status: "success", targetIds: [...targetIds], message: description };
}

/**
 * Trusted entry point for renderer-derived changes (Fabric adapter only).
 * Never records history and never clears the redo stack. Rejects anything not
 * from the canvas origin; skips results computed against a stale document
 * (different revision or history head) so delayed measurements cannot modify
 * the document after undo, redo or newer edits.
 */
export function dispatchInternal(request: CommandRequest<InternalCommand>): CommandResult {
  const { origin, command } = request;
  const state = useEditorStore.getState();
  const operation = isPlainObject(command) && typeof command.operation === "string" ? command.operation : "unknown";

  const id = resolveOperationId(state, request.operationId, operation, origin);
  if (!id.ok) return id.result;
  const { operationId } = id;
  const base = { operationId, operation, origin };

  if (origin !== "canvas") {
    return { ...base, status: "rejected", targetIds: [], message: "That action can only come from the canvas renderer." };
  }
  if (!Object.hasOwn(internalRegistry, operation)) {
    return { ...base, status: "rejected", targetIds: [], message: UNSUPPORTED_OPERATION_MESSAGE };
  }

  const parameters: unknown = command.parameters;
  if (isPlainObject(parameters)) {
    const staleRevision =
      typeof parameters.basedOnRevision === "number" && parameters.basedOnRevision !== state.documentRevision;
    const sourceKnown = parameters.sourceOperationId === null || typeof parameters.sourceOperationId === "string";
    const staleHead = sourceKnown && parameters.sourceOperationId !== headOperationId(state.history);
    if (staleRevision || staleHead) {
      return { ...base, status: "skipped", targetIds: [], message: "This update was based on an outdated version of the design." };
    }
  }

  const outcome = executeCommand(state.document, operation, parameters, internalRegistry, { operationId, origin }, engineContext);
  if (outcome.result.status !== "success") return outcome.result;

  // Amend the history entry that produced the measured document (identified by
  // the command's sourceOperationId, already verified to be the history head),
  // and only if its snapshot is exactly the document that was measured.
  const sourceOperationId = command.parameters.sourceOperationId;
  useEditorStore.setState({
    document: outcome.document,
    documentRevision: state.documentRevision + 1,
    history:
      sourceOperationId === null
        ? state.history
        : amendEntryAfter(state.history, sourceOperationId, state.document, outcome.document),
    recentOperationIds: rememberOperation(state, operationId),
  });
  return outcome.result;
}

export type HistoryActionResult =
  | { status: "success"; operationId: string; message: string }
  | { status: "skipped"; message: string };

function applyHistoryStep(kind: "undo" | "redo"): HistoryActionResult {
  const state = useEditorStore.getState();
  const step = kind === "undo" ? undoHistory(state.history) : redoHistory(state.history);
  if (!step) return { status: "skipped", message: kind === "undo" ? "Nothing to undo." : "Nothing to redo." };

  useEditorStore.setState({
    document: step.document,
    documentRevision: state.documentRevision + 1,
    history: step.history,
    // Restore the recorded selection, keeping only objects that exist in the restored document.
    selectedObjectIds: normalizeSelection(step.document, step.selection),
    lastCreatedObjectId: pruneLastCreated(state, step.document),
  });
  const verb = kind === "undo" ? "Undid" : "Redid";
  return { status: "success", operationId: step.entry.operationId, message: `${verb}: ${step.entry.description}` };
}

/**
 * Replaces the whole document (opening a project, New, restoring the
 * autosave). Not an edit: no history entry; history, selection and the
 * duplicate guard start fresh. `saved` says whether the document matches a
 * project file (opened from one) or not (New, restored autosave).
 */
export function loadDocument(document: CanvasDocument, { saved }: { saved: boolean }): void {
  const state = useEditorStore.getState();
  useEditorStore.setState({
    document,
    documentRevision: state.documentRevision + 1,
    selectedObjectIds: [],
    activeGroupId: null,
    lastCreatedObjectId: null,
    history: createHistory(),
    recentOperationIds: [],
    savedHead: saved ? null : false,
  });
}

/** Records that the current state was just saved to a file. */
export function markSaved(): void {
  const state = useEditorStore.getState();
  useEditorStore.setState({ savedHead: headOperationId(state.history) });
}

/** Restores the previous document snapshot and the selection recorded before that command. */
export function undo(): HistoryActionResult {
  return applyHistoryStep("undo");
}

export function redo(): HistoryActionResult {
  return applyHistoryStep("redo");
}
