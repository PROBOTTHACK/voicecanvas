import { Ellipse, Rect, type FabricObject } from "fabric";
import type { CanvasObject } from "../../types/document";
import { ellipseProps, rectProps } from "./fabricProps";

/*
 * Model -> Fabric object construction/update. Property math lives in the pure
 * `fabricProps.ts`; this module only instantiates and applies it.
 */

function assertNever(value: never): never {
  throw new Error(`Unhandled canvas object type: ${JSON.stringify(value)}`);
}

/** Creates the Fabric object for a model object, or null if the type isn't rendered yet. */
export function createFabricObject(object: CanvasObject): FabricObject | null {
  switch (object.type) {
    case "rectangle":
      return new Rect(rectProps(object));
    case "circle":
      return new Ellipse(ellipseProps(object));
    case "text": // M4
      return null;
    default:
      return assertNever(object);
  }
}

/**
 * Applies model changes to an existing Fabric object in place.
 * Returns false when the Fabric object's class no longer matches the model
 * type; the adapter then replaces it at the same layer index.
 */
export function updateFabricObject(target: FabricObject, object: CanvasObject): boolean {
  switch (object.type) {
    case "rectangle":
      if (!(target instanceof Rect)) return false;
      target.set(rectProps(object));
      break;
    case "circle":
      if (!(target instanceof Ellipse)) return false;
      target.set(ellipseProps(object));
      break;
    case "text": // M4
      return false;
    default:
      return assertNever(object);
  }
  target.setCoords();
  return true;
}
