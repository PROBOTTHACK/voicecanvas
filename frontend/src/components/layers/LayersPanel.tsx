import { useState, type DragEvent, type KeyboardEvent } from "react";
import { Circle, Eye, EyeOff, Lock, LockOpen, Square, Type, type LucideIcon } from "lucide-react";
import { dropIndex } from "../../features/document/arrange";
import { objectLabel } from "../../features/document/objectLabel";
import { moveLayerTo, reorderLayers, setLocked, setVisible } from "../../features/commands/arrangeActions";
import { setSelection, toggleSelection } from "../../features/selection/selection";
import { selectObjects, selectSelectedIds, useEditorStore } from "../../store/editorStore";
import type { CanvasObjectType } from "../../types/document";

const TYPE_ICONS: Record<CanvasObjectType, LucideIcon> = {
  rectangle: Square,
  circle: Circle,
  text: Type,
};

/** Where a dragged layer would land, shown as a line on that row. */
interface DropTarget {
  id: string;
  position: "above" | "below";
}

const DRAG_TYPE = "application/x-voicecanvas-layer";

/** Focus a row's select button again after its row moved (React moves the DOM node). */
const refocusRow = (id: string) =>
  requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(`[aria-label='Layers'] li[data-object-id='${id}'] button`)?.focus());

/**
 * Layer list, topmost layer first.
 * - Click selects; Shift+click adds or removes (selection-only, no history).
 *   Hidden layers can't be selected.
 * - Eye / lock toggles (one command each); shown on hover or focus, and always
 *   while hidden or locked.
 * - Drag a row to reorder it (`layer.move_to`); Alt+↑ / Alt+↓ on a focused row
 *   moves it one step. Locked layers can't be reordered.
 */
export function LayersPanel() {
  const objects = useEditorStore(selectObjects);
  const selectedIds = useEditorStore(selectSelectedIds);
  const layers = [...objects].reverse();
  const order = objects.map((object) => object.id);
  const [dragged, setDragged] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);

  const endDrag = () => {
    setDragged(null);
    setDropTarget(null);
  };

  const onDragOver = (event: DragEvent<HTMLLIElement>, id: string) => {
    if (!dragged || dragged === id) return;
    event.preventDefault(); // allow the drop
    event.dataTransfer.dropEffect = "move";
    const rect = event.currentTarget.getBoundingClientRect();
    const position = event.clientY < rect.top + rect.height / 2 ? "above" : "below";
    if (dropTarget?.id !== id || dropTarget.position !== position) setDropTarget({ id, position });
  };

  const onDrop = (event: DragEvent<HTMLLIElement>, id: string) => {
    event.preventDefault();
    if (dragged && dragged !== id && dropTarget) moveLayerTo(dragged, dropIndex(order, dragged, id, dropTarget.position));
    endDrag();
  };

  const onRowKeyDown = (event: KeyboardEvent<HTMLButtonElement>, id: string) => {
    if (!event.altKey || event.ctrlKey || event.metaKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
    event.preventDefault();
    reorderLayers([id], event.key === "ArrowUp" ? "layer.move_forward" : "layer.move_backward");
    refocusRow(id);
  };

  return (
    <section className="flex min-h-0 flex-1 flex-col" aria-label="Layers">
      <h2 className="px-4 pt-4 pb-2 text-[11px] font-semibold uppercase tracking-wider text-subtle">Layers</h2>

      {layers.length === 0 ? (
        <p className="px-4 text-xs leading-relaxed text-subtle">No layers yet — add a shape or text.</p>
      ) : (
        <ul className="min-h-0 flex-1 overflow-y-auto px-2 pb-2" onDragLeave={(event) => event.currentTarget === event.target && setDropTarget(null)}>
          {layers.map((object) => {
            const Icon = TYPE_ICONS[object.type];
            const selected = selectedIds.includes(object.id);
            const label = objectLabel(object);
            const drop = dropTarget?.id === object.id ? dropTarget.position : null;
            return (
              <li
                key={object.id}
                data-object-id={object.id}
                aria-selected={selected}
                draggable={!object.locked}
                onDragStart={(event) => {
                  event.dataTransfer.setData(DRAG_TYPE, object.id);
                  event.dataTransfer.effectAllowed = "move";
                  setDragged(object.id);
                }}
                onDragOver={(event) => onDragOver(event, object.id)}
                onDrop={(event) => onDrop(event, object.id)}
                onDragEnd={endDrag}
                data-drop={drop ?? undefined}
                className={`group relative flex items-center rounded-md ${dragged === object.id ? "opacity-40" : ""} ${
                  drop === "above" ? "before:absolute before:inset-x-1 before:-top-px before:h-0.5 before:rounded before:bg-accent" : ""
                } ${drop === "below" ? "after:absolute after:inset-x-1 after:-bottom-px after:h-0.5 after:rounded after:bg-accent" : ""}`}
              >
                <button
                  type="button"
                  onClick={(event) => (event.shiftKey ? toggleSelection(object.id) : setSelection([object.id]))}
                  onKeyDown={(event) => onRowKeyDown(event, object.id)}
                  title={object.visible ? `${label} (Alt+↑/↓ to reorder)` : `${label} (hidden)`}
                  className={`flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md py-0 pr-14 pl-2 text-left text-sm transition-colors focus-visible:outline-2 focus-visible:outline-accent ${
                    selected ? "bg-accent-soft text-fg" : "text-muted hover:bg-hover hover:text-fg"
                  } ${object.visible ? "" : "opacity-50"}`}
                >
                  <Icon size={14} strokeWidth={1.75} className={`shrink-0 ${selected ? "text-accent" : "text-subtle"}`} />
                  <span className="truncate">{label}</span>
                </button>
                <div className="absolute right-1 flex items-center gap-0.5">
                  <RowToggle
                    on={object.locked}
                    icon={object.locked ? Lock : LockOpen}
                    label={object.locked ? `Unlock ${label}` : `Lock ${label}`}
                    onClick={() => setLocked([object.id], !object.locked)}
                  />
                  <RowToggle
                    on={!object.visible}
                    icon={object.visible ? Eye : EyeOff}
                    label={object.visible ? `Hide ${label}` : `Show ${label}`}
                    onClick={() => setVisible([object.id], !object.visible)}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** Small row icon button: visible on row hover/focus, always while `on` (locked / hidden). */
function RowToggle({ on, icon: Icon, label, onClick }: { on: boolean; icon: LucideIcon; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={on}
      title={label}
      onClick={onClick}
      className={`inline-flex h-6 w-6 items-center justify-center rounded text-subtle transition-opacity hover:bg-hover hover:text-fg focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-accent ${
        on ? "opacity-100 text-muted" : "opacity-0 group-focus-within:opacity-100 group-hover:opacity-100"
      }`}
    >
      <Icon size={13} strokeWidth={1.75} />
    </button>
  );
}
