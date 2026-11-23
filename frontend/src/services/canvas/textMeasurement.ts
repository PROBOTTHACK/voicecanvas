import { TEXT_SIZE_TOLERANCE, textLayoutKey } from "../../features/document/textLayout";
import type { TextMeasurement } from "../../features/commands/types";
import type { CanvasObject } from "../../types/document";

/*
 * Pure selection of renderer measurements worth syncing into the model.
 * Fabric-free so it can be unit-tested; the adapter supplies rendered sizes.
 */

export interface RenderedTextSize {
  width: number;
  height: number;
}

/** Identity of one measurement; used to never send the same correction twice. */
export function measurementSignature(measurement: TextMeasurement): string {
  return `${measurement.layoutKey}|${measurement.width.toFixed(2)}|${measurement.height.toFixed(2)}`;
}

/**
 * Returns measurements for text objects whose rendered size differs from the
 * model: height beyond the tolerance, or width GROWN beyond the tolerance
 * (Textbox widens for a word longer than the box). Each carries the model's
 * layout key so a stale measurement is rejected downstream. Pairs already
 * sent (same object, layout key and size) are suppressed.
 */
export function collectTextMeasurements(
  objects: readonly CanvasObject[],
  rendered: ReadonlyMap<string, RenderedTextSize>,
  alreadySent: ReadonlyMap<string, string>,
): TextMeasurement[] {
  const measurements: TextMeasurement[] = [];
  for (const object of objects) {
    if (object.type !== "text") continue;
    const size = rendered.get(object.id);
    if (!size) continue;
    const heightChanged = Math.abs(size.height - object.height) > TEXT_SIZE_TOLERANCE;
    const widthGrew = size.width - object.width > TEXT_SIZE_TOLERANCE;
    if (!heightChanged && !widthGrew) continue;

    const measurement: TextMeasurement = {
      objectId: object.id,
      width: size.width,
      height: size.height,
      layoutKey: textLayoutKey(object),
    };
    if (alreadySent.get(object.id) === measurementSignature(measurement)) continue;
    measurements.push(measurement);
  }
  return measurements;
}
