import { TEXT_SIZE_TOLERANCE, textLayoutKey } from "../../document/textLayout";
import type { CanvasObject } from "../../../types/document";
import type { CommandHandler, HandlerOutcome, TextMeasurement } from "../types";
import { DIMENSION_RULE, checkNumber, isPlainObject, type Check } from "../validation";

const MEASUREMENT_KEYS = ["objectId", "width", "height", "layoutKey"];

function checkMeasurements(value: unknown): Check<TextMeasurement[]> {
  if (!Array.isArray(value) || value.length === 0) {
    return { ok: false, message: "Text layout sync needs at least one measurement." };
  }
  const measurements: TextMeasurement[] = [];
  for (const item of value) {
    if (!isPlainObject(item) || Object.keys(item).some((key) => !MEASUREMENT_KEYS.includes(key))) {
      return { ok: false, message: "A text measurement is malformed." };
    }
    if (typeof item.objectId !== "string" || typeof item.layoutKey !== "string") {
      return { ok: false, message: "A text measurement is malformed." };
    }
    const width = checkNumber(item.width, "The measured text width", DIMENSION_RULE);
    if (!width.ok) return width;
    const height = checkNumber(item.height, "The measured text height", DIMENSION_RULE);
    if (!height.ok) return height;
    measurements.push({ objectId: item.objectId, width: width.value, height: height.value, layoutKey: item.layoutKey });
  }
  return { ok: true, value: measurements };
}

/**
 * INTERNAL. Writes renderer-measured text size into the model:
 * - height follows the measurement (beyond the tolerance);
 * - width only ever GROWS, and only when the renderer's box is wider than the
 *   model by more than the tolerance (a single word wider than the box).
 * Position (x/y = top-left) is never changed. Revision / history-head
 * staleness is checked by the dispatcher; this handler additionally ignores
 * measurements whose layout key no longer matches the object, so a delayed
 * measurement can never overwrite newer text content or layout.
 */
export const textSyncLayoutHandler: CommandHandler = {
  parameterKeys: ["basedOnRevision", "sourceOperationId", "measurements"],

  execute(document, params): HandlerOutcome {
    if (typeof params.basedOnRevision !== "number" || !Number.isInteger(params.basedOnRevision)) {
      return { kind: "rejected", message: "Text layout sync is missing its document revision." };
    }
    if (params.sourceOperationId !== null && typeof params.sourceOperationId !== "string") {
      return { kind: "rejected", message: "Text layout sync has an invalid source operation." };
    }
    const measurements = checkMeasurements(params.measurements);
    if (!measurements.ok) return { kind: "rejected", message: measurements.message };

    const updates = new Map<string, { width: number; height: number }>();
    for (const measurement of measurements.value) {
      const target = document.objects.find((object) => object.id === measurement.objectId);
      if (!target || target.type !== "text") continue; // deleted or not text: ignore
      if (textLayoutKey(target) !== measurement.layoutKey) continue; // stale measurement

      const heightChanged = Math.abs(target.height - measurement.height) > TEXT_SIZE_TOLERANCE;
      const widthGrew = measurement.width - target.width > TEXT_SIZE_TOLERANCE;
      if (!heightChanged && !widthGrew) continue;

      updates.set(target.id, {
        width: widthGrew ? measurement.width : target.width,
        height: heightChanged ? measurement.height : target.height,
      });
    }

    if (updates.size === 0) {
      return { kind: "skipped", targetIds: [], message: "Text layout is already up to date." };
    }

    const objects: CanvasObject[] = document.objects.map((object) => {
      const size = updates.get(object.id);
      return size === undefined ? object : { ...object, width: size.width, height: size.height };
    });

    return {
      kind: "applied",
      document: { ...document, objects },
      targetIds: [...updates.keys()],
      message: "Updated text layout.",
    };
  },
};
