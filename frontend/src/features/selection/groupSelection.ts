import type { CanvasDocument } from "../../types/document";
import { ancestorsOf, findObject, flattenLeaves, groupBounds, isWithin, parentOf } from "../document/tree";

/*
 * Selection levels with groups (pure, Fabric-free). The canvas only knows
 * leaves; the selection holds objects at the level the user is working at:
 * - normally a click selects the outermost group around the clicked leaf;
 * - once a group has been "entered" (double-click, or selecting a child in
 *   Layers), a click inside it selects its child under the pointer.
 * The entered group is not stored: it is the group directly holding every
 * selected object (`enteredGroupOf`), so it can never go stale after undo,
 * delete or ungroup.
 */

/** The group the selection is inside: the shared parent group of every selected object, or null. */
export function enteredGroupOf(document: CanvasDocument, selection: readonly string[]): string | null {
  if (selection.length === 0) return null;
  const parents = new Set(selection.map((id) => parentOf(document, id)?.id ?? null));
  if (parents.size !== 1) return null;
  return [...parents][0];
}

/**
 * The object a click on `leafId` selects: the outermost group around it, or,
 * when the leaf is inside the entered group, the entered group's child that
 * holds it (possibly the leaf itself).
 */
export function selectionLevelOf(document: CanvasDocument, leafId: string, entered: string | null): string {
  const ancestors = ancestorsOf(document, leafId); // outermost first
  if (entered !== null && isWithin(document, leafId, entered) && leafId !== entered) {
    const index = ancestors.findIndex((group) => group.id === entered);
    return ancestors[index + 1]?.id ?? leafId;
  }
  return ancestors[0]?.id ?? leafId;
}

/**
 * What a press at `point` (document px) grabs, at the current selection level:
 * the topmost object of that level's list whose hit area contains the point.
 * A group's hit area is its whole box (gaps between its objects included, as
 * in other design tools); anything else is hit where the canvas found
 * `hitLeafId` (its actual shape). Null: nothing at this level (e.g. empty
 * page, or a click outside the entered group's objects).
 */
export function pressTargetAt(document: CanvasDocument, selection: readonly string[], point: { x: number; y: number }, hitLeafId: string | null): string | null {
  const entered = enteredGroupOf(document, selection);
  const group = entered === null ? null : findObject(document, entered);
  const level = group && group.type === "group" ? group.children : document.objects;
  for (const object of [...level].reverse()) {
    if (hitLeafId !== null && isWithin(document, hitLeafId, object.id)) return object.id;
    if (object.type === "group" && object.visible) {
      const b = groupBounds(object);
      if (point.x >= b.left && point.x <= b.right && point.y >= b.top && point.y <= b.bottom) return object.id;
    }
  }
  // Outside the entered group: the usual outermost level.
  return hitLeafId === null ? null : selectionLevelOf(document, hitLeafId, null);
}

/** The leaves the selection stands for, in render order (what the canvas highlights). */
export function selectionLeafIds(document: CanvasDocument, selection: readonly string[]): string[] {
  const wanted = new Set(selection);
  const roots = flattenLeaves(document).filter((leaf) => wanted.has(leaf.id) || ancestorsOf(document, leaf.id).some((group) => wanted.has(group.id)));
  return roots.map((leaf) => leaf.id);
}

/**
 * The selection for the leaves the canvas made active (click, Shift+click,
 * marquee). Each leaf stands for its selection level. An object that was
 * already selected stays selected only while all its leaves are still active
 * (Shift+clicking one leaf of a selected group deselects the whole group); an
 * object that wasn't selected is added when any of its leaves is active (a
 * marquee touching part of a group selects the group).
 */
export function liftCanvasSelection(document: CanvasDocument, leafIds: readonly string[], previous: readonly string[]): string[] {
  const entered = enteredGroupOf(document, previous);
  const active = new Set(leafIds);
  const levels = new Set(leafIds.map((id) => selectionLevelOf(document, id, entered)));
  const before = new Set(previous);
  return [...levels].filter((id) => {
    if (!before.has(id)) return true;
    const object = findObject(document, id);
    return !!object && flattenLeaves(object).every((leaf) => active.has(leaf.id));
  });
}

/**
 * Double-click on `leafId`: when the click's level is a group that is the
 * whole selection, enter it and return the selection (its child under the
 * pointer). Null when there is no group to enter (text editing etc. proceed).
 */
export function enterGroupAt(document: CanvasDocument, leafId: string, selection: readonly string[]): string[] | null {
  const level = selectionLevelOf(document, leafId, enteredGroupOf(document, selection));
  if (level === leafId || selection.length !== 1 || selection[0] !== level) return null;
  return [selectionLevelOf(document, leafId, level)];
}

/** Escape: from inside a group, select that group (one level up); null when not inside one. */
export function exitGroupSelection(document: CanvasDocument, selection: readonly string[]): string[] | null {
  const entered = enteredGroupOf(document, selection);
  return entered === null ? null : [entered];
}
