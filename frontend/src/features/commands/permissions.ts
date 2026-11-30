import { PUBLIC_OPERATIONS } from "./registry";
import type { CommandOrigin, PublicOperation } from "./types";

/**
 * Operations the AI agent (voice origin) may request. Deliberately separate
 * from the public UI registry: an operation is only exposed to the AI when it
 * is explicitly added here. It grows one group at a time (docs/VOICE_BACKEND_PLAN.md);
 * the backend's schemas (`backend/app/agent/schemas.py`) mirror it.
 * Never for voice: locking/hiding (no unlocking by voice), images, icons and uploads
 * (voice can't supply files), line end points, raw layer indexes.
 */
export const AI_OPERATION_ALLOWLIST: readonly PublicOperation[] = [
  // V-3: creating, the page background
  "shape.create",
  "text.create",
  "document.set_background",
  // V-4: recolouring what the user refers to
  "object.change_fill",
  // V-5: style
  "object.change_stroke",
  "object.change_opacity",
  "object.change_corner_radius",
  "shape.update",
  // V-5: transform (sizes and angles computed by the engine)
  "object.move",
  "object.rotate",
  "selection.rotate",
  "object.resize",
  "selection.scale",
  "object.flip",
  "selection.flip",
  // V-5: text, delete, names
  "text.update",
  "text.change_format",
  "object.delete",
  "object.rename",
  // V-5: arrange
  "layer.bring_to_front",
  "layer.send_to_back",
  "layer.move_forward",
  "layer.move_backward",
  "layout.align",
  "layout.distribute",
  // V-6: positions ("top-right corner", "30 px below the heading"), computed by the engine
  "layout.position",
  "group.create",
  "group.ungroup",
  // V-5: the page
  "document.resize",
  "document.rename",
];

/**
 * Public operations each origin may dispatch. The canvas may only send what
 * its interactions produce: the transforms of a gesture (move, resize,
 * rotate, line end drags), the result of on-canvas text editing (`text.update`, or
 * `object.delete` when the user empties a text box) and of on-canvas cropping
 * (`image.crop`).
 * Renderer-internal operations go through `dispatchInternal`, not this table.
 */
export const ORIGIN_PERMISSIONS: Readonly<Record<CommandOrigin, readonly PublicOperation[]>> = {
  ui: PUBLIC_OPERATIONS,
  voice: AI_OPERATION_ALLOWLIST,
  canvas: ["object.move", "object.resize", "object.rotate", "line.set_endpoints", "selection.scale", "selection.rotate", "text.update", "object.delete", "image.crop"],
};

const ORIGIN_LABELS: Record<CommandOrigin, string> = {
  ui: "the editor",
  voice: "voice commands",
  canvas: "the canvas",
};

export function isOperationPermitted(origin: CommandOrigin, operation: PublicOperation): boolean {
  return ORIGIN_PERMISSIONS[origin].includes(operation);
}

export function permissionDeniedMessage(origin: CommandOrigin): string {
  return `That action isn't available from ${ORIGIN_LABELS[origin]} yet.`;
}
