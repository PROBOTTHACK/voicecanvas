import { dispatchCommand } from "../commands/dispatch";
import type { CommandResult } from "../commands/types";

/*
 * Crop actions for the Properties panel. Crop mode lives on the canvas (the
 * adapter's crop session), so start/apply/cancel are forwarded to the
 * controller the canvas registers; Reset crop is one command.
 */

export interface CropController {
  start(objectId: string): boolean;
  apply(): void;
  cancel(): void;
}

let controller: CropController | null = null;

/** Called by the canvas on mount (and with null on unmount). */
export function setCropController(next: CropController | null): void {
  controller = next;
}

export const startCrop = (objectId: string) => controller?.start(objectId) ?? false;
export const applyCrop = () => controller?.apply();
export const cancelCrop = () => controller?.cancel();
export const resetCrop = (objectId: string): CommandResult => dispatchCommand({ command: { operation: "image.crop", parameters: { objectId, crop: null } }, origin: "ui" });
