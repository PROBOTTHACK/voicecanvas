import { dispatchCommand } from "../../features/commands/dispatch";
import type { CommandResult } from "../../features/commands/types";
import type { CanvasObject } from "../../types/document";
import { ColorField } from "./ColorField";

/** The shared fill of `objects`, or null when they differ. */
function sharedFill(objects: CanvasObject[]): string | null {
  const first = objects[0].fill.toUpperCase();
  return objects.every((object) => object.fill.toUpperCase() === first) ? first : null;
}

/**
 * Fill color of the selected objects; commits one `object.change_fill` for all
 * of them. The target IDs are explicit (captured by `ColorField` when editing
 * starts), exactly as a voice command will pass them. Locked objects can be
 * recolored: locking blocks geometry and deletion, not styling.
 */
export function FillField({ objects }: { objects: CanvasObject[] }) {
  const objectIds = objects.map((object) => object.id);
  const onCommit = (fill: string): CommandResult =>
    dispatchCommand({ command: { operation: "object.change_fill", parameters: { objectIds, fill } }, origin: "ui" });

  return (
    <ColorField
      id="fill-hex"
      label="Color"
      pickerLabel={objects.length === 1 ? "Pick fill color" : `Pick fill color for ${objects.length} objects`}
      subject={objectIds.join(",")}
      color={sharedFill(objects)}
      onCommit={onCommit}
    />
  );
}
