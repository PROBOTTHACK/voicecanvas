import {
  objectChangeCornerRadiusHandler,
  objectChangeOpacityHandler,
  objectChangeStrokeHandler,
  objectFlipHandler,
} from "./handlers/objectAppearance";
import { documentSetBackgroundHandler } from "./handlers/documentSetBackground";
import { objectChangeFillHandler } from "./handlers/objectChangeFill";
import { objectDeleteHandler } from "./handlers/objectDelete";
import { objectMoveHandler } from "./handlers/objectMove";
import { objectResizeHandler } from "./handlers/objectResize";
import { objectRotateHandler } from "./handlers/objectRotate";
import { shapeCreateHandler } from "./handlers/shapeCreate";
import { textChangeFormatHandler } from "./handlers/textChangeFormat";
import { textCreateHandler } from "./handlers/textCreate";
import { textUpdateHandler } from "./handlers/textUpdate";
import type { CommandHandler, PublicOperation } from "./types";

/**
 * Public command registry: every operation the editor UI may dispatch.
 * Internal operations live in `internalRegistry.ts` and are never listed here.
 * Which public operations a given origin (e.g. voice/AI) may use is decided
 * separately in `permissions.ts`.
 */
export const publicRegistry = {
  "shape.create": shapeCreateHandler,
  "text.create": textCreateHandler,
  "document.set_background": documentSetBackgroundHandler,
  "object.move": objectMoveHandler,
  "object.resize": objectResizeHandler,
  "object.rotate": objectRotateHandler,
  "object.delete": objectDeleteHandler,
  "object.change_fill": objectChangeFillHandler,
  "text.update": textUpdateHandler,
  "text.change_format": textChangeFormatHandler,
  "object.change_stroke": objectChangeStrokeHandler,
  "object.change_opacity": objectChangeOpacityHandler,
  "object.change_corner_radius": objectChangeCornerRadiusHandler,
  "object.flip": objectFlipHandler,
} as const satisfies Record<PublicOperation, CommandHandler>;

export const PUBLIC_OPERATIONS = Object.keys(publicRegistry) as PublicOperation[];

export function isPublicOperation(operation: string): operation is PublicOperation {
  return Object.hasOwn(publicRegistry, operation);
}
