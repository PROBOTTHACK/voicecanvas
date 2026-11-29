import {
  alignBoundsOffsets,
  ALIGNMENTS,
  bringToFront,
  distributeBoundsOffsets,
  moveBackward,
  moveForward,
  moveTo,
  sendToBack,
  unionBounds,
  type Offset,
} from "../../document/arrange";
import { roundCoordinate } from "../../document/geometry";
import type { CanvasDocument, CanvasObject } from "../../../types/document";
import { findObject, lockedInTree, mapObjectLeaves, objectBounds, parentOf, replaceObjects, setChildren } from "../../document/tree";
import { patchTargets } from "../patchTargets";
import { resolveTargets } from "../targets";
import { checkFlag } from "../textFormatRules";
import type { CommandHandler, HandlerOutcome } from "../types";
import { checkEnum, checkNumber } from "../validation";

/*
 * Arrangement commands (EX-5): lock, visibility, layer order, align and
 * distribute. Reordering, aligning and distributing move objects, so any locked
 * target rejects them (like `object.move`); lock and visibility toggles always
 * work. All are atomic and undoable; nothing changed = no-op.
 */

const rejected = (message: string): HandlerOutcome => ({ kind: "rejected", message });
const lockedMessage = (count: number) => (count === 1 ? "That object is locked." : "One of those objects is locked, so nothing changed.");

/** `object.set_locked { objectIds, locked }`. */
export const objectSetLockedHandler: CommandHandler = {
  parameterKeys: ["objectIds", "locked"],
  execute(document, params) {
    const locked = checkFlag(params.locked, "Locked");
    return patchTargets(document, params.objectIds, {
      groups: "self",
      patch: (object) => (locked.ok ? { ok: true, value: object.locked === locked.value ? object : { ...object, locked: locked.value } } : locked),
      changedKeys: ["locked"],
      messages: {
        applied: locked.ok && locked.value ? "Locked the object." : "Unlocked the object.",
        appliedMany: (count) => (locked.ok && locked.value ? `Locked ${count} objects.` : `Unlocked ${count} objects.`),
        unchanged: locked.ok && locked.value ? "That object is already locked." : "That object is already unlocked.",
        unchangedMany: locked.ok && locked.value ? "Those objects are already locked." : "Those objects are already unlocked.",
      },
    });
  },
};

/** `object.set_visible { objectIds, visible }`. Hidden objects drop out of the selection (see `normalizeSelection`). */
export const objectSetVisibleHandler: CommandHandler = {
  parameterKeys: ["objectIds", "visible"],
  execute(document, params) {
    const visible = checkFlag(params.visible, "Visible");
    return patchTargets(document, params.objectIds, {
      groups: "self",
      patch: (object) => (visible.ok ? { ok: true, value: object.visible === visible.value ? object : { ...object, visible: visible.value } } : visible),
      changedKeys: ["visible"],
      messages: {
        applied: visible.ok && visible.value ? "Showed the object." : "Hid the object.",
        appliedMany: (count) => (visible.ok && visible.value ? `Showed ${count} objects.` : `Hid ${count} objects.`),
        unchanged: visible.ok && visible.value ? "That object is already visible." : "That object is already hidden.",
        unchangedMany: visible.ok && visible.value ? "Those objects are already visible." : "Those objects are already hidden.",
      },
    });
  },
};

/** The list `parentId` holds (`null` = the root). */
function listOf(document: CanvasDocument, parentId: string | null): readonly CanvasObject[] {
  if (parentId === null) return document.objects;
  const parent = findObject(document, parentId);
  return parent && parent.type === "group" ? parent.children : [];
}

/**
 * Reorders the list of `parentId` to `order` (same IDs); object references are
 * kept. Returns the same document when the order doesn't change.
 */
function reorder(document: CanvasDocument, parentId: string | null, order: readonly string[]): CanvasDocument {
  const list = listOf(document, parentId);
  if (order.every((id, index) => id === list[index].id)) return document;
  const byId = new Map(list.map((object) => [object.id, object]));
  return setChildren(document, parentId, order.map((id) => byId.get(id)!));
}

/**
 * Layer order lives in each parent's list: a target only moves among its
 * siblings (a group's children stay inside it). Targets in different parents
 * are each reordered within their own list.
 */
function layerHandler(reorderIds: (order: readonly string[], targets: ReadonlySet<string>) => string[], done: string, unchanged: string): CommandHandler {
  return {
    parameterKeys: ["objectIds"],
    execute(document, params) {
      const targets = resolveTargets(document, params.objectIds);
      if (!targets.ok) return rejected(targets.message);
      if (targets.value.some((object) => lockedInTree(document, object))) return rejected(lockedMessage(targets.value.length));
      const ids = targets.value.map((object) => object.id);
      const byParent = new Map<string | null, Set<string>>();
      for (const id of ids) {
        const parentId = parentOf(document, id)?.id ?? null;
        byParent.set(parentId, (byParent.get(parentId) ?? new Set()).add(id));
      }
      let next = document;
      for (const [parentId, wanted] of byParent) {
        next = reorder(next, parentId, reorderIds(listOf(next, parentId).map((object) => object.id), wanted));
      }
      if (next === document) return { kind: "skipped", targetIds: ids, message: unchanged };
      return { kind: "applied", document: next, targetIds: ids, message: done };
    },
  };
}

export const layerBringToFrontHandler = layerHandler(bringToFront, "Brought to the front.", "Already at the front.");
export const layerSendToBackHandler = layerHandler(sendToBack, "Sent to the back.", "Already at the back.");
export const layerMoveForwardHandler = layerHandler(moveForward, "Moved forward.", "Already at the front.");
export const layerMoveBackwardHandler = layerHandler(moveBackward, "Moved backward.", "Already at the back.");

/** `layer.move_to { objectId, index }`: final position within its parent's list, 0 = bottom (Layers drag-and-drop). */
export const layerMoveToHandler: CommandHandler = {
  parameterKeys: ["objectId", "index"],
  execute(document, params) {
    if (params.objectId === undefined) return rejected("Select an object first.");
    const targets = resolveTargets(document, [params.objectId]);
    if (!targets.ok) return rejected(targets.message);
    const target = targets.value[0];
    const parentId = parentOf(document, target.id)?.id ?? null;
    const order = listOf(document, parentId).map((object) => object.id);
    const index = checkNumber(params.index, "The layer position", { min: 0, max: order.length - 1 });
    if (!index.ok) return rejected(index.message);
    if (!Number.isInteger(index.value)) return rejected("The layer position must be a whole number.");
    if (lockedInTree(document, target)) return rejected(lockedMessage(1));
    const next = reorder(document, parentId, moveTo(order, target.id, index.value));
    if (next === document) return { kind: "skipped", targetIds: [target.id], message: "The layer is already there." };
    return { kind: "applied", document: next, targetIds: [target.id], message: "Moved the layer." };
  },
};

/**
 * Applies per-object offsets (rounded positions; a group's leaves all move by
 * its offset); unchanged objects keep their reference.
 */
function translate(targets: readonly CanvasObject[], offsets: readonly Offset[]): Map<string, CanvasObject> {
  const moved = new Map<string, CanvasObject>();
  targets.forEach((object, i) => {
    const next = mapObjectLeaves(object, (leaf) => {
      const x = roundCoordinate(leaf.x + offsets[i].dx);
      const y = roundCoordinate(leaf.y + offsets[i].dy);
      return x === leaf.x && y === leaf.y ? leaf : { ...leaf, x, y };
    });
    if (next !== object) moved.set(object.id, next);
  });
  return moved;
}

function applyMoves(document: CanvasDocument, targets: readonly CanvasObject[], moved: Map<string, CanvasObject>, done: string, unchanged: string): HandlerOutcome {
  const ids = targets.map((object) => object.id);
  if (moved.size === 0) return { kind: "skipped", targetIds: ids, message: unchanged };
  return { kind: "applied", document: replaceObjects(document, moved), targetIds: ids, message: done };
}

/**
 * `layout.align { objectIds, align }`: several objects align to their combined
 * visual bounds; a single object aligns to the page. Translation only.
 */
export const layoutAlignHandler: CommandHandler = {
  parameterKeys: ["objectIds", "align"],
  execute(document, params) {
    const targets = resolveTargets(document, params.objectIds);
    if (!targets.ok) return rejected(targets.message);
    if (params.align === undefined) return rejected("Tell me how to align (left, center, right, top, middle or bottom).");
    const alignment = checkEnum(params.align, ALIGNMENTS, "The alignment");
    if (!alignment.ok) return rejected(alignment.message);
    if (targets.value.some((object) => lockedInTree(document, object))) return rejected(lockedMessage(targets.value.length));
    const reference =
      targets.value.length === 1 ? { left: 0, top: 0, right: document.width, bottom: document.height } : unionBounds(targets.value.map(objectBounds));
    const moved = translate(targets.value, alignBoundsOffsets(targets.value.map(objectBounds), alignment.value, reference));
    const where = targets.value.length === 1 ? " to the page" : "";
    return applyMoves(document, targets.value, moved, `Aligned ${alignment.value}${where}.`, "Already aligned.");
  },
};

/** `layout.distribute { objectIds, axis }`: three or more objects, equal gaps, outermost fixed. */
export const layoutDistributeHandler: CommandHandler = {
  parameterKeys: ["objectIds", "axis"],
  execute(document, params) {
    const targets = resolveTargets(document, params.objectIds);
    if (!targets.ok) return rejected(targets.message);
    if (params.axis === undefined) return rejected("Tell me whether to distribute horizontally or vertically.");
    const axis = checkEnum(params.axis, ["horizontal", "vertical"] as const, "The distribution direction");
    if (!axis.ok) return rejected(axis.message);
    if (targets.value.length < 3) return rejected("Select at least three objects to distribute.");
    if (targets.value.some((object) => lockedInTree(document, object))) return rejected(lockedMessage(targets.value.length));
    const moved = translate(targets.value, distributeBoundsOffsets(targets.value.map(objectBounds), axis.value));
    return applyMoves(document, targets.value, moved, `Distributed ${axis.value}ly.`, "Already evenly distributed.");
  },
};
