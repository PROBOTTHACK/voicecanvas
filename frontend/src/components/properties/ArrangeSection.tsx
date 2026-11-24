import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalDistributeCenter,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalDistributeCenter,
  BringToFront,
  ChevronDown,
  ChevronUp,
  SendToBack,
  type LucideIcon,
} from "lucide-react";
import type { Alignment } from "../../features/document/arrange";
import { alignObjects, distributeObjects, reorderLayers, type LayerOrderOperation } from "../../features/commands/arrangeActions";
import type { CanvasObject } from "../../types/document";
import { IconButton } from "../ui/IconButton";
import { PanelSection } from "../ui/PanelSection";

const ORDER: { operation: LayerOrderOperation; label: string; shortcut: string; icon: LucideIcon }[] = [
  { operation: "layer.bring_to_front", label: "Bring to front", shortcut: "Ctrl/Cmd+Shift+]", icon: BringToFront },
  { operation: "layer.move_forward", label: "Bring forward", shortcut: "Ctrl/Cmd+]", icon: ChevronUp },
  { operation: "layer.move_backward", label: "Send backward", shortcut: "Ctrl/Cmd+[", icon: ChevronDown },
  { operation: "layer.send_to_back", label: "Send to back", shortcut: "Ctrl/Cmd+Shift+[", icon: SendToBack },
];

const ALIGN: { value: Alignment; label: string; icon: LucideIcon }[] = [
  { value: "left", label: "Align left edges", icon: AlignStartVertical },
  { value: "center", label: "Align horizontal centers", icon: AlignCenterVertical },
  { value: "right", label: "Align right edges", icon: AlignEndVertical },
  { value: "top", label: "Align top edges", icon: AlignStartHorizontal },
  { value: "middle", label: "Align vertical centers", icon: AlignCenterHorizontal },
  { value: "bottom", label: "Align bottom edges", icon: AlignEndHorizontal },
];

/**
 * Layer order, align and distribute for the selection. Each button is one
 * command. These move objects, so they are disabled while a locked object is
 * selected. A single object aligns to the page; several align to each other.
 */
export function ArrangeSection({ objects }: { objects: CanvasObject[] }) {
  const ids = objects.map((object) => object.id);
  const locked = objects.some((object) => object.locked);
  const lockedTitle = "Unlock the selection to arrange it.";
  const toPage = objects.length === 1;

  return (
    <PanelSection title="Arrange">
      <div className="space-y-2">
        <div role="group" aria-label="Layer order" className="flex justify-between rounded-md bg-panel-raised p-0.5">
          {ORDER.map(({ operation, label, shortcut, icon }) => (
            <IconButton
              key={operation}
              size="sm"
              icon={icon}
              label={label}
              title={locked ? lockedTitle : `${label} (${shortcut})`}
              disabled={locked}
              onClick={() => reorderLayers(ids, operation)}
            />
          ))}
        </div>
        <div role="group" aria-label="Align" className="flex justify-between rounded-md bg-panel-raised p-0.5">
          {ALIGN.map(({ value, label, icon }) => (
            <IconButton
              key={value}
              size="sm"
              icon={icon}
              label={label}
              title={locked ? lockedTitle : toPage ? `${label} (to the page)` : label}
              disabled={locked}
              onClick={() => alignObjects(ids, value)}
            />
          ))}
        </div>
        <div role="group" aria-label="Distribute" className="flex items-center justify-between rounded-md bg-panel-raised px-2.5 py-0.5 text-xs">
          <span className="text-subtle">Distribute</span>
          <div className="flex gap-0.5">
            {(
              [
                ["horizontal", "Distribute horizontally", AlignHorizontalDistributeCenter],
                ["vertical", "Distribute vertically", AlignVerticalDistributeCenter],
              ] as const
            ).map(([axis, label, icon]) => (
              <IconButton
                key={axis}
                size="sm"
                icon={icon}
                label={label}
                title={locked ? lockedTitle : objects.length < 3 ? "Select at least three objects to distribute." : label}
                disabled={locked || objects.length < 3}
                onClick={() => distributeObjects(ids, axis)}
              />
            ))}
          </div>
        </div>
      </div>
    </PanelSection>
  );
}
