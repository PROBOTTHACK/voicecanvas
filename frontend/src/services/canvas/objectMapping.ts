import { Ellipse, Rect, Textbox, type FabricObject } from "fabric";
import type { CanvasObject, TextObject } from "../../types/document";
import { centerFor, ellipseProps, rectProps, textboxProps } from "./fabricProps";

/*
 * Model -> Fabric object construction/update. Property math lives in the pure
 * `fabricProps.ts`; this module only instantiates and applies it.
 */

function assertNever(value: never): never {
  throw new Error(`Unhandled canvas object type: ${JSON.stringify(value)}`);
}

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

/** Creates the Fabric object for a model object, or null if the type isn't rendered yet. */
export function createFabricObject(object: CanvasObject): FabricObject | null {
  switch (object.type) {
    case "rectangle":
      return new Rect(rectProps(object));
    case "circle":
      return new Ellipse(ellipseProps(object));
    case "text": {
      const textbox = new Textbox(object.text, textboxProps(object));
      layoutTextbox(textbox, object);
      return textbox;
    }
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
      // Textbox/Ellipse are not Rect subclasses, so this is an exact class check.
      if (!(target instanceof Rect)) return false;
      target.set(rectProps(object));
      break;
    case "circle":
      if (!(target instanceof Ellipse)) return false;
      target.set(ellipseProps(object));
      break;
    case "text":
      if (!(target instanceof Textbox)) return false;
      target.set({ ...textboxProps(object), text: object.text });
      layoutTextbox(target, object);
      return true;
    default:
      return assertNever(object);
  }
  target.setCoords();
  return true;
}
