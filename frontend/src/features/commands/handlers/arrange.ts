import {
  alignOffsets,
  ALIGNMENTS,
  bringToFront,
  distributeOffsets,
  moveBackward,
  moveForward,
  moveTo,
  sendToBack,
  unionBounds,
  visualBounds,
  type Offset,
} from "../../document/arrange";
import { roundCoordinate } from "../../document/geometry";
import type { CanvasDocument, CanvasObject } from "../../../types/document";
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

/** Reorders `document.objects` to `order` (same IDs); object references are kept. */
function reorder(document: CanvasDocument, order: readonly string[]): CanvasDocument {
  const byId = new Map(document.objects.map((object) => [object.id, object]));
  return { ...document, objects: order.map((id) => byId.get(id)!) };
}

function layerHandler(reorderIds: (order: readonly string[], targets: ReadonlySet<string>) => string[], done: string, unchanged: string): CommandHandler {
  return {
    parameterKeys: ["objectIds"],
    execute(document, params) {
      const targets = resolveTargets(document, params.objectIds);
      if (!targets.ok) return rejected(targets.message);
      if (targets.value.some((object) => object.locked)) return rejected(lockedMessage(targets.value.length));
      const ids = targets.value.map((object) => object.id);
      const order = document.objects.map((object) => object.id);
      const next = reorderIds(order, new Set(ids));
      if (next.every((id, index) => id === order[index])) return { kind: "skipped", targetIds: ids, message: unchanged };
      return { kind: "applied", document: reorder(document, next), targetIds: ids, message: done };
    },
  };
}

export const layerBringToFrontHandler = layerHandler(bringToFront, "Brought to the front.", "Already at the front.");
export const layerSendToBackHandler = layerHandler(sendToBack, "Sent to the back.", "Already at the back.");
export const layerMoveForwardHandler = layerHandler(moveForward, "Moved forward.", "Already at the front.");
export const layerMoveBackwardHandler = layerHandler(moveBackward, "Moved backward.", "Already at the back.");

/** `layer.move_to { objectId, index }`: final position, 0 = bottom (Layers drag-and-drop). */
export const layerMoveToHandler: CommandHandler = {
  parameterKeys: ["objectId", "index"],
  execute(document, params) {
    if (params.objectId === undefined) return rejected("Select an object first.");
    const targets = resolveTargets(document, [params.objectId]);
    if (!targets.ok) return rejected(targets.message);
    const target = targets.value[0];
    const index = checkNumber(params.index, "The layer position", { min: 0, max: document.objects.length - 1 });
    if (!index.ok) return rejected(index.message);
    if (!Number.isInteger(index.value)) return rejected("The layer position must be a whole number.");
    if (target.locked) return rejected(lockedMessage(1));
    const order = document.objects.map((object) => object.id);
    const next = moveTo(order, target.id, index.value);
    if (next.every((id, i) => id === order[i])) return { kind: "skipped", targetIds: [target.id], message: "The layer is already there." };
    return { kind: "applied", document: reorder(document, next), targetIds: [target.id], message: "Moved the layer." };
  },
};

/** Applies per-object offsets (rounded positions); unchanged objects keep their reference. */
function translate(targets: readonly CanvasObject[], offsets: readonly Offset[]): Map<string, CanvasObject> {
  const moved = new Map<string, CanvasObject>();
  targets.forEach((object, i) => {
    const x = roundCoordinate(object.x + offsets[i].dx);
    const y = roundCoordinate(object.y + offsets[i].dy);
    if (x !== object.x || y !== object.y) moved.set(object.id, { ...object, x, y });
  });
  return moved;
}

function applyMoves(document: CanvasDocument, targets: readonly CanvasObject[], moved: Map<string, CanvasObject>, done: string, unchanged: string): HandlerOutcome {
  const ids = targets.map((object) => object.id);
  if (moved.size === 0) return { kind: "skipped", targetIds: ids, message: unchanged };
  return { kind: "applied", document: { ...document, objects: document.objects.map((object) => moved.get(object.id) ?? object) }, targetIds: ids, message: done };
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
    if (targets.value.some((object) => object.locked)) return rejected(lockedMessage(targets.value.length));
    const reference =
      targets.value.length === 1 ? { left: 0, top: 0, right: document.width, bottom: document.height } : unionBounds(targets.value.map(visualBounds));
    const moved = translate(targets.value, alignOffsets(targets.value, alignment.value, reference));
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
    if (targets.value.some((object) => object.locked)) return rejected(lockedMessage(targets.value.length));
    const moved = translate(targets.value, distributeOffsets(targets.value, axis.value));
    return applyMoves(document, targets.value, moved, `Distributed ${axis.value}ly.`, "Already evenly distributed.");
  },
};
