import type { CanvasObject } from "../../types/document";

/** One row of the Layers panel. */
export interface LayerRow {
  object: CanvasObject;
  /** 0 at the root, +1 per containing group (indentation). */
  depth: number;
  /** The containing group (null at the root). */
  parentId: string | null;
  /** IDs of the row's list, bottom to top (`layer.move_to` indexes into it). */
  siblingOrder: string[];
  /** Hidden or locked through a containing group (shown dimmed / without its own toggle state). */
  hiddenByGroup: boolean;
  lockedByGroup: boolean;
  /** Groups only: whether its children are listed below it. */
  expanded: boolean;
}

/**
 * The Layers panel's rows (pure): topmost first at every level, each group
 * followed by its children unless it is collapsed.
 */
export function layerRows(objects: readonly CanvasObject[], collapsed: ReadonlySet<string>): LayerRow[] {
  const rows: LayerRow[] = [];
  const visit = (list: readonly CanvasObject[], depth: number, parentId: string | null, hidden: boolean, locked: boolean) => {
    const siblingOrder = list.map((object) => object.id);
    for (const object of [...list].reverse()) {
      const expanded = object.type === "group" && !collapsed.has(object.id);
      rows.push({ object, depth, parentId, siblingOrder, hiddenByGroup: hidden, lockedByGroup: locked, expanded });
      if (object.type === "group" && expanded) visit(object.children, depth + 1, object.id, hidden || !object.visible, locked || object.locked);
    }
  };
  visit(objects, 0, null, false, false);
  return rows;
}
