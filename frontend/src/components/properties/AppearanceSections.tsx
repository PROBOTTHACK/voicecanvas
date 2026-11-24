import { FlipHorizontal2, FlipVertical2, Minus, Plus } from "lucide-react";
import { sharedValue } from "../../features/commands/textFormatActions";
import { addStroke, changeStroke, flipObjects, setCornerRadius, setOpacityPercent } from "../../features/commands/objectActions";
import { DEFAULT_STROKE_WIDTH } from "../../features/document/defaults";
import type { CanvasObject, RectangleObject, StrokeStyle } from "../../types/document";
import { IconButton } from "../ui/IconButton";
import { PanelSection } from "../ui/PanelSection";
import { ColorField } from "./ColorField";
import { NumberField } from "./NumberField";

/*
 * Lucide's flip icon names describe the axis line, not the mirroring: the
 * "vertical" icon (triangles left and right of a vertical line) mirrors left
 * to right, which is what a horizontal flip does.
 */
const MIRROR_LEFT_RIGHT = FlipVertical2;
const MIRROR_TOP_BOTTOM = FlipHorizontal2;

const STYLES: { value: StrokeStyle; label: string }[] = [
  { value: "solid", label: "Solid" },
  { value: "dashed", label: "Dashed" },
  { value: "dotted", label: "Dotted" },
];

/**
 * Stroke of the selected shapes (other selected objects are left alone). With
 * no stroke yet: an "Add stroke" button. Otherwise color, width and style,
 * plus a remove button. Each control is one `object.change_stroke`.
 */
export function StrokeSection({ shapes }: { shapes: CanvasObject[] }) {
  const ids = shapes.map((shape) => shape.id);
  const subject = ids.join(",");
  const stroked = shapes.filter((shape) => shape.stroke !== undefined);
  // A line's or drawing's stroke is the object itself: it can't be removed.
  const removable = shapes.every((shape) => shape.type !== "line" && shape.type !== "path");

  if (stroked.length === 0) {
    return (
      <PanelSection title="Stroke">
        <button
          type="button"
          onClick={() => addStroke(ids)}
          className="flex w-full items-center gap-2 rounded-md bg-panel-raised px-2.5 py-1.5 text-xs text-muted transition-colors hover:bg-hover hover:text-fg focus-visible:outline-2 focus-visible:outline-accent"
        >
          <Plus size={14} strokeWidth={1.75} />
          <span>Add stroke</span>
        </button>
      </PanelSection>
    );
  }

  // Mixed when the shapes differ, including when only some have a stroke.
  const all = stroked.length === shapes.length;
  const color = all ? sharedValue(shapes.map((shape) => shape.stroke!.toUpperCase())) : null;
  const width = all ? sharedValue(shapes.map((shape) => shape.strokeWidth ?? DEFAULT_STROKE_WIDTH)) : null;
  const style = all ? sharedValue(shapes.map((shape) => shape.strokeStyle ?? "solid")) : null;

  return (
    <PanelSection title="Stroke">
      <div className="flex items-start gap-1">
        <div className="min-w-0 flex-1 [&>div]:mt-0">
          <ColorField
            id="stroke-hex"
            label="Color"
            pickerLabel={shapes.length === 1 ? "Pick stroke color" : `Pick stroke color for ${shapes.length} shapes`}
            subject={subject}
            color={color}
            onCommit={(stroke) => changeStroke(ids, { stroke })}
          />
        </div>
        {removable && <IconButton size="sm" icon={Minus} label="Remove stroke" onClick={() => changeStroke(ids, { stroke: null })} />}
      </div>
      <div className="mt-2 space-y-2">
        <NumberField id="stroke-width" label="Width" unit="px" subject={subject} value={width} step={1} decimals={2} onCommit={(strokeWidth) => changeStroke(ids, { strokeWidth })} />
        <div role="group" aria-label="Stroke style" className="grid grid-cols-3 gap-1 rounded-md bg-panel-raised p-0.5">
          {STYLES.map(({ value, label }) => (
            <button
              key={value}
              type="button"
              aria-pressed={style === value}
              onClick={() => changeStroke(ids, { strokeStyle: value })}
              className="rounded px-2 py-1 text-xs text-muted transition-colors hover:text-fg focus-visible:outline-2 focus-visible:outline-accent aria-pressed:bg-accent-soft aria-pressed:text-accent"
            >
              {label}
            </button>
          ))}
        </div>
      </div>
    </PanelSection>
  );
}

/**
 * Opacity (any objects), corner radius (when only rectangles are selected) and
 * flip. Opacity and corner radius are styling (allowed on locked objects);
 * flipping is geometric (disabled while any selected object is locked).
 */
export function AppearanceSection({ objects }: { objects: CanvasObject[] }) {
  const ids = objects.map((object) => object.id);
  const subject = ids.join(",");
  const opacity = sharedValue(objects.map((object) => Math.round(object.opacity * 10000) / 100));
  const rectangles = objects.every((object) => object.type === "rectangle") ? (objects as RectangleObject[]) : null;
  const locked = objects.some((object) => object.locked);
  const flipTitle = (label: string) => (locked ? "Locked objects can't be flipped." : label);

  return (
    <PanelSection title="Appearance">
      <div className="space-y-2">
        <NumberField id="opacity" label="Opacity" unit="%" subject={subject} value={opacity} step={1} decimals={0} onCommit={(percent) => setOpacityPercent(ids, percent)} />
        {rectangles && (
          <NumberField
            id="corner-radius"
            label="Corner radius"
            unit="px"
            subject={subject}
            value={sharedValue(rectangles.map((rect) => rect.cornerRadius))}
            step={1}
            decimals={2}
            onCommit={(radius) => setCornerRadius(ids, radius)}
          />
        )}
        <div className="flex items-center justify-between rounded-md bg-panel-raised px-2.5 py-0.5 text-xs">
          <span className="text-subtle">Flip</span>
          <div role="group" aria-label="Flip" className="flex gap-0.5">
            <IconButton size="sm" icon={MIRROR_LEFT_RIGHT} label="Flip horizontal" title={flipTitle("Flip horizontal")} disabled={locked} onClick={() => flipObjects(ids, "horizontal")} />
            <IconButton size="sm" icon={MIRROR_TOP_BOTTOM} label="Flip vertical" title={flipTitle("Flip vertical")} disabled={locked} onClick={() => flipObjects(ids, "vertical")} />
          </div>
        </div>
      </div>
    </PanelSection>
  );
}
