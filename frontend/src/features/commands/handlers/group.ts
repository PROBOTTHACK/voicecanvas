import type { CanvasDocument, CanvasObject, GroupObject } from "../../../types/document";
import { findObject, isGroup, lockedInTree, parentOf, setChildren } from "../../document/tree";
import { resolveTargets } from "../targets";
import type { CommandHandler, HandlerOutcome } from "../types";

/*
 * Groups (EX-8b). A group is a node of the document tree with its own ID,
 * name, lock and visibility, and no box of its own (its bounds come from its
 * leaves). Grouping and ungrouping only restructure the tree: no leaf changes,
 * so the design looks exactly the same before and after.
 */

const rejected = (message: string): HandlerOutcome => ({ kind: "rejected", message });

/**
 * `group.create { objectIds }`: at least two objects sharing one parent, none
 * locked (or inside a locked group). The group takes the layer position of the
 * topmost of them, keeps their relative order, and becomes the selection.
 */
export const groupCreateHandler: CommandHandler = {
  parameterKeys: ["objectIds"],
  execute(document, params, ctx) {
    const targets = resolveTargets(document, params.objectIds);
    if (!targets.ok) return rejected(targets.message);
    if (targets.value.length < 2) return rejected("Select at least two objects to group.");
    const parents = new Set(targets.value.map((object) => parentOf(document, object.id)?.id ?? null));
    if (parents.size !== 1) return rejected("Only objects in the same group can be grouped together.");
    if (targets.value.some((object) => lockedInTree(document, object))) return rejected("Locked objects can't be grouped.");

    const parentId = [...parents][0];
    const wanted = new Set(targets.value.map((object) => object.id));
    const siblings = parentId === null ? document.objects : (findObject(document, parentId) as GroupObject).children;
    const children = siblings.filter((object) => wanted.has(object.id));
    const topmost = children[children.length - 1];
    const group: GroupObject = { id: ctx.createId(), type: "group", visible: true, locked: false, children };
    const next: CanvasObject[] = [];
    for (const object of siblings) {
      if (object === topmost) next.push(group);
      else if (!wanted.has(object.id)) next.push(object);
    }
    return {
      kind: "applied",
      document: setChildren(document, parentId, next),
      targetIds: children.map((object) => object.id),
      message: `Grouped ${children.length} objects.`,
      createdObjectId: group.id,
      selection: [group.id],
    };
  },
};

/**
 * `group.ungroup { objectIds }` (groups only, not locked): each group's
 * children take its place in the same order and become the selection. A
 * hidden group's children stay hidden, so nothing changes on the page.
 */
export const groupUngroupHandler: CommandHandler = {
  parameterKeys: ["objectIds"],
  execute(document, params) {
    const targets = resolveTargets(document, params.objectIds);
    if (!targets.ok) return rejected(targets.message);
    const count = targets.value.length;
    if (!targets.value.every(isGroup)) {
      return rejected(count === 1 ? "Only groups can be ungrouped." : "Only groups can be ungrouped; one of those objects isn't a group.");
    }
    if (targets.value.some((object) => lockedInTree(document, object, "self-and-ancestors"))) {
      return rejected(count === 1 ? "That group is locked." : "One of those groups is locked, so nothing changed.");
    }

    let next: CanvasDocument = document;
    const released = new Set<string>();
    const ungrouped = new Set(targets.value.map((object) => object.id));
    // Parents first (tree order), so a group nested in another target is found
    // again in its new place.
    for (const target of targets.value) {
      const group = findObject(next, target.id) as GroupObject;
      const parentId = parentOf(next, group.id)?.id ?? null;
      const siblings = parentId === null ? next.objects : (findObject(next, parentId) as GroupObject).children;
      const children = group.visible ? group.children : group.children.map((child) => (child.visible ? { ...child, visible: false } : child));
      next = setChildren(
        next,
        parentId,
        siblings.flatMap((object) => (object.id === group.id ? children : [object])),
      );
      released.delete(group.id);
      for (const child of children) if (!ungrouped.has(child.id)) released.add(child.id);
    }
    return {
      kind: "applied",
      document: next,
      targetIds: [...ungrouped],
      message: count === 1 ? "Ungrouped the group." : `Ungrouped ${count} groups.`,
      selection: [...released],
    };
  },
};
