import type { FabricObject } from "fabric";
import type { CanvasObject } from "../../types/document";

/*
 * Model -> Fabric mapping. Shared rule for every type (implemented per type in
 * M3/M4): Fabric v7 defaults to a center origin, so always set
 * `originX/originY: "center"` explicitly, with
 *   left = x + width / 2, top = y + height / 2, angle = rotation.
 * Document coordinates stay in logical document pixels; zoom lives only in the
 * canvas viewport transform.
 */

function assertNever(value: never): never {
  throw new Error(`Unhandled canvas object type: ${JSON.stringify(value)}`);
}

/** Creates the Fabric object for a model object, or null if the type isn't rendered yet. */
export function createFabricObject(object: CanvasObject): FabricObject | null {
  switch (object.type) {
    case "rectangle": // M3
    case "circle": // M3
    case "text": // M4
      return null;
    default:
      return assertNever(object);
  }
}

/** Applies model changes to an existing Fabric object. */
export function updateFabricObject(_target: FabricObject, object: CanvasObject): void {
  switch (object.type) {
    case "rectangle": // M3
    case "circle": // M3
    case "text": // M4
      return;
    default:
      assertNever(object);
  }
}
