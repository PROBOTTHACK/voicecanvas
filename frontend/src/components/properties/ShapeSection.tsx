import { dispatchCommand } from "../../features/commands/dispatch";
import type { CommandResult, ShapeUpdateParams } from "../../features/commands/types";
import { sharedValue } from "../../features/commands/textFormatActions";
import type { PolygonObject, StarObject } from "../../types/document";
import { PanelSection } from "../ui/PanelSection";
import { NumberField } from "./NumberField";

const update = (objectIds: string[], change: Omit<ShapeUpdateParams, "objectIds">): CommandResult =>
  dispatchCommand({ command: { operation: "shape.update", parameters: { objectIds, ...change } }, origin: "ui" });

/**
 * Polygon sides and star points/depth for the selected polygons and stars
 * (other selected objects are left alone). Each field is one `shape.update`.
 */
export function ShapeSection({ shapes }: { shapes: (PolygonObject | StarObject)[] }) {
  const polygons = shapes.filter((shape): shape is PolygonObject => shape.type === "polygon");
  const stars = shapes.filter((shape): shape is StarObject => shape.type === "star");
  const polygonIds = polygons.map((shape) => shape.id);
  const starIds = stars.map((shape) => shape.id);

  return (
    <PanelSection title="Shape">
      <div className="space-y-2">
        {polygons.length > 0 && (
          <NumberField
            id="polygon-sides"
            label="Sides"
            subject={polygonIds.join(",")}
            value={sharedValue(polygons.map((shape) => shape.sides))}
            step={1}
            decimals={0}
            onCommit={(sides) => update(polygonIds, { sides })}
          />
        )}
        {stars.length > 0 && (
          <>
            <NumberField
              id="star-points"
              label="Points"
              subject={starIds.join(",")}
              value={sharedValue(stars.map((shape) => shape.points))}
              step={1}
              decimals={0}
              onCommit={(points) => update(starIds, { points })}
            />
            <NumberField
              id="star-depth"
              label="Inner radius"
              unit="%"
              subject={starIds.join(",")}
              value={sharedValue(stars.map((shape) => Math.round(shape.innerRadius * 100)))}
              step={5}
              decimals={0}
              onCommit={(percent) => update(starIds, { innerRadius: percent / 100 })}
            />
          </>
        )}
      </div>
    </PanelSection>
  );
}
