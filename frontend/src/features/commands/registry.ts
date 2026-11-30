import { selectionFlipHandler, selectionRotateHandler, selectionScaleHandler } from "./handlers/selectionTransform";
import {
  layerBringToFrontHandler,
  layerMoveBackwardHandler,
  layerMoveForwardHandler,
  layerMoveToHandler,
  layerSendToBackHandler,
  layoutAlignHandler,
  layoutDistributeHandler,
  objectSetLockedHandler,
  objectSetVisibleHandler,
} from "./handlers/arrange";
import {
  objectChangeCornerRadiusHandler,
  objectChangeOpacityHandler,
  objectChangeStrokeHandler,
  objectFlipHandler,
} from "./handlers/objectAppearance";
import { documentSetBackgroundHandler } from "./handlers/documentSetBackground";
import { documentResizeHandler } from "./handlers/documentResize";
import { groupCreateHandler, groupUngroupHandler } from "./handlers/group";
import { documentRenameHandler, objectRenameHandler } from "./handlers/rename";
import { assetDeleteHandler, imageCreateHandler, imageCropHandler } from "./handlers/image";
import { iconCreateHandler, iconUpdateHandler } from "./handlers/icon";
import { objectChangeFillHandler } from "./handlers/objectChangeFill";
import { objectDeleteHandler } from "./handlers/objectDelete";
import { objectMoveHandler } from "./handlers/objectMove";
import { layoutPositionHandler } from "./handlers/layoutPosition";
import { objectResizeHandler } from "./handlers/objectResize";
import { objectRotateHandler } from "./handlers/objectRotate";
import { shapeCreateHandler } from "./handlers/shapeCreate";
import { lineSetEndpointsHandler, shapeUpdateHandler } from "./handlers/shapeUpdate";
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
  "document.resize": documentResizeHandler,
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
  "object.set_locked": objectSetLockedHandler,
  "object.set_visible": objectSetVisibleHandler,
  "layer.bring_to_front": layerBringToFrontHandler,
  "layer.send_to_back": layerSendToBackHandler,
  "layer.move_forward": layerMoveForwardHandler,
  "layer.move_backward": layerMoveBackwardHandler,
  "layer.move_to": layerMoveToHandler,
  "layout.align": layoutAlignHandler,
  "layout.distribute": layoutDistributeHandler,
  "layout.position": layoutPositionHandler,
  "shape.update": shapeUpdateHandler,
  "line.set_endpoints": lineSetEndpointsHandler,
  "selection.scale": selectionScaleHandler,
  "selection.rotate": selectionRotateHandler,
  "selection.flip": selectionFlipHandler,
  "group.create": groupCreateHandler,
  "group.ungroup": groupUngroupHandler,
  "document.rename": documentRenameHandler,
  "object.rename": objectRenameHandler,
  "image.create": imageCreateHandler,
  "image.crop": imageCropHandler,
  "icon.create": iconCreateHandler,
  "icon.update": iconUpdateHandler,
  "asset.delete": assetDeleteHandler,
} as const satisfies Record<PublicOperation, CommandHandler>;

export const PUBLIC_OPERATIONS = Object.keys(publicRegistry) as PublicOperation[];

export function isPublicOperation(operation: string): operation is PublicOperation {
  return Object.hasOwn(publicRegistry, operation);
}
