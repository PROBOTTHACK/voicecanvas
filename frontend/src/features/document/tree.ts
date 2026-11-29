import type { CanvasDocument, CanvasObject, GroupObject, LeafObject } from "../../types/document";
import { unionBounds, visualBounds, type Bounds } from "./arrange";

/*
 * Pure helpers for the document tree (Fabric-free). The root list is
 * `document.objects`; a group's `children` are its sub-list. Every list is in
 * layer order, bottom to top. Edits return a new document that keeps the
 * references of everything that didn't change (the adapter and React rely on
 * reference equality).
 */

export function isGroup(object: CanvasObject): object is GroupObject {
  return object.type === "group";
}

export function isLeaf(object: CanvasObject): object is LeafObject {
  return object.type !== "group";
}

/** Visits every object, parents before children, bottom to top within a list. */
export function walkObjects(
  objects: readonly CanvasObject[],
  visit: (object: CanvasObject, parent: GroupObject | null, depth: number) => void,
  parent: GroupObject | null = null,
  depth = 0,
): void {
  for (const object of objects) {
    visit(object, parent, depth);
    if (isGroup(object)) walkObjects(object.children, visit, object, depth + 1);
  }
}

/** Every object in the document (groups and leaves), parents first. */
export function allObjects(document: CanvasDocument): CanvasObject[] {
  const out: CanvasObject[] = [];
  walkObjects(document.objects, (object) => out.push(object));
  return out;
}

export function findObject(document: CanvasDocument, id: string): CanvasObject | undefined {
  let found: CanvasObject | undefined;
  walkObjects(document.objects, (object) => {
    if (!found && object.id === id) found = object;
  });
  return found;
}

export function findLeaf(document: CanvasDocument, id: string): LeafObject | undefined {
  const object = findObject(document, id);
  return object && isLeaf(object) ? object : undefined;
}

/** The group holding `id`; `null` at the root; `undefined` when `id` doesn't exist. */
export function parentOf(document: CanvasDocument, id: string): GroupObject | null | undefined {
  let result: GroupObject | null | undefined;
  walkObjects(document.objects, (object, parent) => {
    if (result === undefined && object.id === id) result = parent;
  });
  return result;
}

/** The list `id` lives in (including itself), or `undefined` when it doesn't exist. */
export function siblingsOf(document: CanvasDocument, id: string): readonly CanvasObject[] | undefined {
  const parent = parentOf(document, id);
  if (parent === undefined) return undefined;
  return parent === null ? document.objects : parent.children;
}

/** The groups containing `id`, outermost first (empty at the root or when missing). */
export function ancestorsOf(document: CanvasDocument, id: string): GroupObject[] {
  const path: GroupObject[] = [];
  const search = (objects: readonly CanvasObject[]): boolean => {
    for (const object of objects) {
      if (object.id === id) return true;
      if (isGroup(object)) {
        path.push(object);
        if (search(object.children)) return true;
        path.pop();
      }
    }
    return false;
  };
  return search(document.objects) ? path : [];
}

/** The leaves under `source` (an object, a list, or the whole document) in render order. */
export function flattenLeaves(source: CanvasObject | readonly CanvasObject[] | CanvasDocument): LeafObject[] {
  const roots: readonly CanvasObject[] = Array.isArray(source)
    ? source
    : "children" in source
      ? [source]
      : "objects" in source
        ? source.objects
        : [source];
  const out: LeafObject[] = [];
  walkObjects(roots, (object) => {
    if (isLeaf(object)) out.push(object);
  });
  return out;
}

/**
 * The leaves that are drawn, in render order: hidden leaves and everything in
 * a hidden group are left out (what an export of the page shows).
 */
export function visibleLeaves(document: CanvasDocument): LeafObject[] {
  const out: LeafObject[] = [];
  const visit = (objects: readonly CanvasObject[]) => {
    for (const object of objects) {
      if (!object.visible) continue;
      if (isGroup(object)) visit(object.children);
      else out.push(object);
    }
  };
  visit(document.objects);
  return out;
}

/** True when `id` is `ancestorId` or lies anywhere under it. */
export function isWithin(document: CanvasDocument, id: string, ancestorId: string): boolean {
  return id === ancestorId || ancestorsOf(document, id).some((group) => group.id === ancestorId);
}

function mapList(objects: CanvasObject[], fn: (object: CanvasObject) => CanvasObject): CanvasObject[] {
  let changed = false;
  const next = objects.map((object) => {
    let mapped = fn(object);
    if (isGroup(mapped)) {
      const children = mapList(mapped.children, fn);
      if (children !== mapped.children) mapped = { ...mapped, children };
    }
    if (mapped !== object) changed = true;
    return mapped;
  });
  return changed ? next : objects;
}

/** Replaces objects by ID anywhere in the tree (the new objects' own children are then visited too). */
export function replaceObjects(document: CanvasDocument, updates: ReadonlyMap<string, CanvasObject>): CanvasDocument {
  if (updates.size === 0) return document;
  const objects = mapList(document.objects, (object) => updates.get(object.id) ?? object);
  return objects === document.objects ? document : { ...document, objects };
}

export function replaceObject(document: CanvasDocument, id: string, next: CanvasObject): CanvasDocument {
  return replaceObjects(document, new Map([[id, next]]));
}

/** Applies `fn` to every leaf under `object` (itself when it's a leaf); unchanged parts keep their reference. */
export function mapObjectLeaves(object: CanvasObject, fn: (leaf: LeafObject) => LeafObject): CanvasObject {
  if (isLeaf(object)) return fn(object);
  const children = mapList(object.children, (child) => (isLeaf(child) ? fn(child) : child));
  return children === object.children ? object : { ...object, children };
}

/** Applies `fn` to every leaf; unchanged leaves keep their reference. */
export function mapLeaves(document: CanvasDocument, fn: (leaf: LeafObject) => LeafObject): CanvasDocument {
  const objects = mapList(document.objects, (object) => (isLeaf(object) ? fn(object) : object));
  return objects === document.objects ? document : { ...document, objects };
}

/**
 * Removes objects by ID anywhere in the tree. A group left with fewer than one
 * child is removed too (a group is never empty).
 */
export function removeObjects(document: CanvasDocument, ids: ReadonlySet<string>): CanvasDocument {
  const prune = (objects: CanvasObject[]): CanvasObject[] => {
    let changed = false;
    const out: CanvasObject[] = [];
    for (const object of objects) {
      if (ids.has(object.id)) {
        changed = true;
        continue;
      }
      if (isGroup(object)) {
        const children = prune(object.children);
        if (children.length === 0) {
          changed = true;
          continue;
        }
        if (children !== object.children) {
          changed = true;
          out.push({ ...object, children });
          continue;
        }
      }
      out.push(object);
    }
    return changed ? out : objects;
  };
  const objects = prune(document.objects);
  return objects === document.objects ? document : { ...document, objects };
}

/** Replaces the child list of `parentId` (`null` = the root list). */
export function setChildren(document: CanvasDocument, parentId: string | null, children: CanvasObject[]): CanvasDocument {
  if (parentId === null) return { ...document, objects: children };
  const parent = findObject(document, parentId);
  if (!parent || !isGroup(parent)) return document;
  return replaceObject(document, parentId, { ...parent, children });
}

/** Visual bounds of a group: the union of its leaves' visual bounds. */
export function groupBounds(group: GroupObject): Bounds {
  return unionBounds(flattenLeaves(group).map(visualBounds));
}

/** Visual (rotated) axis-aligned bounds of any object. */
export function objectBounds(object: CanvasObject): Bounds {
  return isGroup(object) ? groupBounds(object) : visualBounds(object);
}

/** Locked itself or inside a locked group. */
export function effectiveLocked(document: CanvasDocument, id: string): boolean {
  const object = findObject(document, id);
  return !!object && (object.locked || ancestorsOf(document, id).some((group) => group.locked));
}

/**
 * Whether a geometric edit of `object` is blocked by a lock: its own, a
 * containing group's, or (with "anywhere", the default) any object inside it,
 * since moving a group moves everything in it.
 */
export function lockedInTree(document: CanvasDocument, object: CanvasObject, scope: "anywhere" | "self-and-ancestors" = "anywhere"): boolean {
  if (effectiveLocked(document, object.id)) return true;
  if (scope === "self-and-ancestors" || !isGroup(object)) return false;
  let locked = false;
  walkObjects(object.children, (child) => {
    if (child.locked) locked = true;
  });
  return locked;
}

/** Visible itself and every containing group is visible (false when missing). */
export function effectiveVisible(document: CanvasDocument, id: string): boolean {
  const object = findObject(document, id);
  return !!object && object.visible && ancestorsOf(document, id).every((group) => group.visible);
}
