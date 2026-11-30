import type { ContextObject, EditorContext } from "../../services/agent/agentClient";
import type { EditorState } from "../../store/editorStore";
import type { CanvasObject } from "../../types/document";
import { objectLabel } from "../document/objectLabel";
import { effectiveVisible, findObject, objectBounds, walkObjects } from "../document/tree";
import { enteredGroupOf } from "../selection/groupSelection";

/** At most this many objects go to the agent (the topmost ones, plus whatever "it" means). */
export const CONTEXT_OBJECT_LIMIT = 150;
export const CONTEXT_LABEL_LIMIT = 60;

/** The object's main colour as the user sees it, for "the red circle". */
function colorOf(object: CanvasObject): string | undefined {
  switch (object.type) {
    case "group":
    case "image":
      return undefined;
    case "icon":
      return object.color;
    case "line":
    case "path":
      return object.stroke;
    default:
      return object.fill;
  }
}

function truncate(text: string): string {
  const single = text.replace(/\s+/g, " ").trim();
  return single.length > CONTEXT_LABEL_LIMIT ? `${single.slice(0, CONTEXT_LABEL_LIMIT - 1)}…` : single;
}

/**
 * What "it / this / that" means right now: the selection; with nothing selected, the
 * object just created (if it still exists and is visible). Computed here, deterministically,
 * so the model never has to guess it.
 */
export function pronounTargetsOf(state: Pick<EditorState, "document" | "selectedObjectIds" | "lastCreatedObjectId">): string[] {
  if (state.selectedObjectIds.length > 0) return [...state.selectedObjectIds];
  const last = state.lastCreatedObjectId;
  return last !== null && findObject(state.document, last) && effectiveVisible(state.document, last) ? [last] : [];
}

/**
 * The compact context sent with each utterance: the page, the selection, what "it" means
 * and the visible objects (type, label, visual box, colour). Never image data, path points
 * or icon drawings. Objects are listed bottom to top (parents before their children).
 */
export function buildEditorContext(
  state: Pick<EditorState, "document" | "selectedObjectIds" | "lastCreatedObjectId">,
): EditorContext {
  const { document } = state;
  const selected = new Set(state.selectedObjectIds);
  const pronounTargets = pronounTargetsOf(state);

  const objects: ContextObject[] = [];
  walkObjects(document.objects, (object, parent) => {
    if (!effectiveVisible(document, object.id)) return;
    const bounds = objectBounds(object);
    const entry: ContextObject = {
      id: object.id,
      type: object.type,
      label: truncate(objectLabel(object)),
      x: Math.round(bounds.left),
      y: Math.round(bounds.top),
      width: Math.round(bounds.right - bounds.left),
      height: Math.round(bounds.bottom - bounds.top),
    };
    if (parent !== null) entry.parentId = parent.id;
    const color = colorOf(object);
    if (color !== undefined) entry.color = color.toUpperCase();
    if (object.locked) entry.locked = true;
    if (selected.has(object.id)) entry.selected = true;
    objects.push(entry);
  });

  // Too many: keep the topmost ones, and always what "it" and the selection refer to.
  let kept = objects;
  if (objects.length > CONTEXT_OBJECT_LIMIT) {
    const must = new Set([...pronounTargets, ...state.selectedObjectIds]);
    const required = objects.filter((o) => must.has(o.id));
    const rest = objects.filter((o) => !must.has(o.id)).slice(-(CONTEXT_OBJECT_LIMIT - required.length));
    const keep = new Set([...required, ...rest].map((o) => o.id));
    kept = objects.filter((o) => keep.has(o.id));
  }

  const { width, height, background } = document;
  return {
    canvas: { width, height, background },
    selectedObjectIds: [...state.selectedObjectIds],
    enteredGroupId: enteredGroupOf(document, state.selectedObjectIds),
    lastCreatedObjectId: state.lastCreatedObjectId,
    pronounTargets,
    objects: kept,
  };
}
