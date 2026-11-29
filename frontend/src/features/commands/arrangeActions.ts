import type { Alignment, Axis } from "../document/arrange";
import { allObjects } from "../document/tree";
import { useEditorStore } from "../../store/editorStore";
import type { CanvasObject } from "../../types/document";
import { dispatchCommand } from "./dispatch";
import type { CommandResult, LayerOrderCommand } from "./types";

/*
 * Arrangement actions for the Properties panel, the Layers panel and keyboard
 * shortcuts. Each is one command from the editor UI.
 */

export type LayerOrderOperation = LayerOrderCommand["operation"];

const run = (command: Parameters<typeof dispatchCommand>[0]["command"]): CommandResult => dispatchCommand({ command, origin: "ui" });

const selectedObjects = (): CanvasObject[] => {
  const { document, selectedObjectIds } = useEditorStore.getState();
  return allObjects(document).filter((object) => selectedObjectIds.includes(object.id));
};

export const reorderLayers = (objectIds: readonly string[], operation: LayerOrderOperation) => run({ operation, parameters: { objectIds: [...objectIds] } });
export const moveLayerTo = (objectId: string, index: number) => run({ operation: "layer.move_to", parameters: { objectId, index } });
export const alignObjects = (objectIds: readonly string[], align: Alignment) => run({ operation: "layout.align", parameters: { objectIds: [...objectIds], align } });
export const distributeObjects = (objectIds: readonly string[], axis: Axis) => run({ operation: "layout.distribute", parameters: { objectIds: [...objectIds], axis } });
export const setLocked = (objectIds: readonly string[], locked: boolean) => run({ operation: "object.set_locked", parameters: { objectIds: [...objectIds], locked } });
export const setVisible = (objectIds: readonly string[], visible: boolean) => run({ operation: "object.set_visible", parameters: { objectIds: [...objectIds], visible } });

/** Toggle rule for a selection: lock all unless all are already locked (then unlock all). */
export const lockToggleValue = (objects: readonly Pick<CanvasObject, "locked">[]) => !(objects.length > 0 && objects.every((object) => object.locked));

/** Ctrl/Cmd+Shift+L. Null without a selection. */
export function toggleLockOfSelection(): CommandResult | null {
  const objects = selectedObjects();
  return objects.length === 0 ? null : setLocked(objects.map((object) => object.id), lockToggleValue(objects));
}

/** Ctrl/Cmd+Shift+H: hides the selection (selected objects are always visible). Null without a selection. */
export function hideSelection(): CommandResult | null {
  const objects = selectedObjects();
  return objects.length === 0 ? null : setVisible(objects.map((object) => object.id), false);
}

/** The page size (EX-15); content stays centered, scaled to fit when `scaleContent`. */
export const resizePage = (width: number, height: number, scaleContent: boolean) => run({ operation: "document.resize", parameters: { width, height, scaleContent } });
export const renameProject = (name: string) => run({ operation: "document.rename", parameters: { name } });
export const renameObject = (objectId: string, name: string) => run({ operation: "object.rename", parameters: { objectId, name } });
export const groupObjects = (objectIds: readonly string[]) => run({ operation: "group.create", parameters: { objectIds: [...objectIds] } });
export const ungroupObjects = (objectIds: readonly string[]) => run({ operation: "group.ungroup", parameters: { objectIds: [...objectIds] } });

/** Ctrl/Cmd+G: groups the selection. Null with fewer than two selected objects. */
export function groupSelection(): CommandResult | null {
  const objects = selectedObjects();
  return objects.length < 2 ? null : groupObjects(objects.map((object) => object.id));
}

/** Ctrl/Cmd+Shift+G: ungroups the selected groups (other selected objects are left alone). Null without a selected group. */
export function ungroupSelection(): CommandResult | null {
  const groups = selectedObjects().filter((object) => object.type === "group");
  return groups.length === 0 ? null : ungroupObjects(groups.map((object) => object.id));
}

/** Ctrl/Cmd+] / [ (with Shift: to front / back). Null without a selection. */
export function reorderSelection(operation: LayerOrderOperation): CommandResult | null {
  const objects = selectedObjects();
  return objects.length === 0 ? null : reorderLayers(objects.map((object) => object.id), operation);
}
