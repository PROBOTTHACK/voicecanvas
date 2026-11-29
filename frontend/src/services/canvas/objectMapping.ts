import { Ellipse, Rect, Textbox, type Control, type FabricObject, type Transform } from "fabric";
import type { LeafObject, PolygonObject, StarObject, TextObject, TriangleObject } from "../../types/document";
import { centerFor, controlVisibility, ellipseProps, iconShapeProps, imageShapeProps, lineShapeProps, pathShapeProps, polyShapeProps, rectProps, textboxProps, type ControlKey } from "./fabricProps";
import { createLineControls, IconShape, ImageShape, LINE_HIT_PADDING, LineShape, PathShape, PolyShape } from "./shapes";
import { grabOffset, handleOrigin, withoutGrabOffset } from "./gestures";
import { PageCanvas } from "./pageCanvas";

/*
 * Model -> Fabric object construction/update. Property math lives in the pure
 * `fabricProps.ts`; this module only instantiates and applies it.
 */

/**
 * Recomputes a Textbox's layout and positions it so its top-left equals the
 * model's x/y, using the RENDERED size (which may differ from the model until
 * `text.sync_layout` lands, or grow for long words).
 */
export function layoutTextbox(target: Textbox, text: TextObject): void {
  target.initDimensions();
  target.set(centerFor(text.x, text.y, target.width, target.height));
  target.setCoords();
}

/** Handles that resize (shape scaling or Textbox width); rotation (`mtr`) is relative already. */
export const RESIZE_CONTROL_KEYS: readonly ControlKey[] = ["tl", "tr", "bl", "br", "ml", "mr", "mt", "mb"];

/** Marks a control whose handlers already preserve the grab offset (idempotence guard). */
const GRAB_OFFSET_PRESERVED = Symbol("grabOffsetPreserved");
type PreservableControl = Control & { [GRAB_OFFSET_PRESERVED]?: true };

/**
 * Fabric's resize handlers are pointer-absolute: the grabbed handle jumps onto
 * the pointer on the first move, so a press slightly inside a handle resizes
 * by that offset, and dragging away and back is not a no-op. This records,
 * per gesture, where inside the handle the press landed (at mouse-down, before
 * Fabric changes anything) and feeds the action handler the pointer minus
 * that offset. Fabric's own handler (anchor via `wrapWithFixedAnchor`, flip
 * lock, Textbox width/re-wrap) runs unchanged on the shifted pointer.
 *
 * The offset is keyed by Fabric's per-gesture Transform object in a WeakMap
 * owned by this control, so it can't leak between gestures or objects.
 * Everything is in the target's parent plane (scene px for single objects):
 * zoom never enters, and the angle is constant during a resize, so a scene
 * offset stays exact for rotated objects.
 */
function preserveGrabOffset(control: PreservableControl): void {
  if (control[GRAB_OFFSET_PRESERVED]) return;
  const offsets = new WeakMap<Transform, { x: number; y: number }>();
  const { actionHandler, mouseDownHandler } = control;

  control.mouseDownHandler = (eventData, transform, x, y) => {
    const { originX, originY } = handleOrigin(control);
    const handle = transform.target.getPositionByOrigin(originX, originY);
    // ex/ey: the press point in the same plane as the action handler's pointer.
    offsets.set(transform, grabOffset({ x: transform.ex, y: transform.ey }, handle));
    return mouseDownHandler ? mouseDownHandler.call(control, eventData, transform, x, y) : false;
  };
  control.actionHandler = (eventData, transform, x, y) => {
    // No recorded press (not started from this handle): Fabric's default behavior.
    const pointer = snappedPointer(control, transform, eventData, withoutGrabOffset({ x, y }, offsets.get(transform) ?? { x: 0, y: 0 }));
    return actionHandler.call(control, eventData, transform, pointer.x, pointer.y);
  };
  control[GRAB_OFFSET_PRESERVED] = true;
}

/** The resize pointer after the canvas's snapping hook (unchanged without one). */
function snappedPointer(control: Control, transform: Transform, eventData: Parameters<Control["actionHandler"]>[0], pointer: { x: number; y: number }) {
  const canvas = transform.target.canvas;
  return canvas instanceof PageCanvas && canvas.snapResize ? canvas.snapResize(pointer, control, transform, eventData) : pointer;
}

const RESIZE_SNAPPING = Symbol("resizeSnapping");
type SnappableControl = Control & { [RESIZE_SNAPPING]?: true };

/**
 * Resize snapping for controls that don't preserve the grab offset (a
 * multi-selection's own handles): the pointer goes through the canvas's
 * snapping hook before Fabric's handler. Idempotent per control.
 */
export function enableResizeSnapping(controls: Record<string, Control>): void {
  for (const key of RESIZE_CONTROL_KEYS) {
    const control = controls[key] as SnappableControl | undefined;
    if (!control || control[RESIZE_SNAPPING]) continue;
    const { actionHandler } = control;
    control.actionHandler = (eventData, transform, x, y) => {
      const pointer = snappedPointer(control, transform, eventData, { x, y });
      return actionHandler.call(control, eventData, transform, pointer.x, pointer.y);
    };
    control[RESIZE_SNAPPING] = true;
  }
}

/**
 * Configures one object's resize controls (Fabric creates a fresh control set
 * per instance, so this never affects other objects):
 * - every resize handle preserves the grab offset (see `preserveGrabOffset`);
 * - text width handles anchor the opposite TOP corner instead of Fabric's
 *   mid-edge, so a re-wrapping text box grows downward from a fixed top while
 *   dragging, like the model (x/y fixed, height measured).
 */
export function configureResizeControls(controls: Record<string, Control>, type: LeafObject["type"]): void {
  for (const key of RESIZE_CONTROL_KEYS) {
    const control = controls[key];
    if (control) preserveGrabOffset(control);
  }
  if (type === "text") {
    controls.ml.transformAnchorPoint = { x: "right", y: "top" };
    controls.mr.transformAnchorPoint = { x: "left", y: "top" };
  }
}

function configureControls(target: FabricObject, object: LeafObject): FabricObject {
  target.setControlsVisibility(controlVisibility(object.type));
  configureResizeControls(target.controls, object.type);
  return target;
}

/**
 * How one object type is rendered: create its Fabric object, and update an
 * existing one in place (false = the Fabric class doesn't match; the adapter
 * then replaces it at the same layer index). One entry per model type, so a
 * new type can't be forgotten (the compiler checks the table is complete).
 */
interface TypeRenderer<T extends LeafObject> {
  create(object: T): FabricObject;
  update(target: FabricObject, object: T): boolean;
}

type RendererTable = { [K in LeafObject["type"]]: TypeRenderer<Extract<LeafObject, { type: K }>> };

/** Shared by triangle, polygon and star: a PolyShape with the type's outline. */
const polyShapeRenderer: TypeRenderer<TriangleObject | PolygonObject | StarObject> = {
  create: (object) => configureControls(new PolyShape(polyShapeProps(object)), object),
  update: (target, object) => {
    if (!(target instanceof PolyShape)) return false;
    target.set(polyShapeProps(object));
    target.setCoords();
    return true;
  },
};

const RENDERERS: RendererTable = {
  rectangle: {
    create: (object) => configureControls(new Rect(rectProps(object)), object),
    update: (target, object) => {
      // Textbox/Ellipse are not Rect subclasses, so this is an exact class check.
      if (!(target instanceof Rect)) return false;
      target.set(rectProps(object));
      target.setCoords();
      return true;
    },
  },
  circle: {
    create: (object) => configureControls(new Ellipse(ellipseProps(object)), object),
    update: (target, object) => {
      if (!(target instanceof Ellipse)) return false;
      target.set(ellipseProps(object));
      target.setCoords();
      return true;
    },
  },
  triangle: polyShapeRenderer,
  polygon: polyShapeRenderer,
  star: polyShapeRenderer,
  line: {
    create: (object) => {
      const line = new LineShape(lineShapeProps(object, LINE_HIT_PADDING));
      line.controls = createLineControls();
      return line;
    },
    update: (target, object) => {
      if (!(target instanceof LineShape)) return false;
      target.set(lineShapeProps(object, LINE_HIT_PADDING));
      target.setCoords();
      return true;
    },
  },
  path: {
    create: (object) => configureControls(new PathShape(pathShapeProps(object, LINE_HIT_PADDING)), object),
    update: (target, object) => {
      if (!(target instanceof PathShape)) return false;
      target.set(pathShapeProps(object, LINE_HIT_PADDING));
      target.setCoords();
      return true;
    },
  },
  image: {
    create: (object) => configureControls(new ImageShape(imageShapeProps(object)), object),
    update: (target, object) => {
      if (!(target instanceof ImageShape)) return false;
      target.set(imageShapeProps(object));
      target.setCoords();
      return true;
    },
  },
  icon: {
    create: (object) => configureControls(new IconShape(iconShapeProps(object)), object),
    update: (target, object) => {
      if (!(target instanceof IconShape)) return false;
      target.set(iconShapeProps(object));
      target.setCoords();
      return true;
    },
  },
  text: {
    create: (object) => {
      const textbox = new Textbox(object.text, textboxProps(object));
      layoutTextbox(textbox, object);
      return configureControls(textbox, object);
    },
    update: (target, object) => {
      if (!(target instanceof Textbox)) return false;
      target.set({ ...textboxProps(object), text: object.text });
      layoutTextbox(target, object);
      return true;
    },
  },
};

function rendererFor<T extends LeafObject>(object: T): TypeRenderer<T> {
  return RENDERERS[object.type] as unknown as TypeRenderer<T>;
}

/** Creates the Fabric object for a model object. */
export function createFabricObject(object: LeafObject): FabricObject | null {
  return rendererFor(object).create(object);
}

/**
 * Applies model changes to an existing Fabric object in place.
 * Returns false when the Fabric object's class no longer matches the model
 * type; the adapter then replaces it at the same layer index.
 */
export function updateFabricObject(target: FabricObject, object: LeafObject): boolean {
  return rendererFor(object).update(target, object);
}
