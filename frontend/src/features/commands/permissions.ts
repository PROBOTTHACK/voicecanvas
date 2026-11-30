import { PUBLIC_OPERATIONS } from "./registry";
import type { CommandOrigin, PublicOperation } from "./types";

/**
 * Operations the AI agent (voice origin) may request. Deliberately separate
 * from the public UI registry: an operation is only exposed to the AI when it
 * is explicitly added here. It grows one group at a time (docs/VOICE_BACKEND_PLAN.md);
 * the backend's schemas (`backend/app/agent/schemas.py`) mirror it.
 * V-3: creating shapes and text, and the page background. V-4: recolouring (`object.change_fill`).
 */
export const AI_OPERATION_ALLOWLIST: readonly PublicOperation[] = ["shape.create", "text.create", "document.set_background", "object.change_fill"];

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
