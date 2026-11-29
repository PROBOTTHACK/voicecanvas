import { useState, type DragEvent, type KeyboardEvent } from "react";
import { ChevronDown, ChevronRight, Eye, EyeOff, Lock, LockOpen, type LucideIcon } from "lucide-react";
import { dropIndex } from "../../features/document/arrange";
import { layerRows, type LayerRow } from "../../features/document/layerRows";
import { objectLabel } from "../../features/document/objectLabel";
import { moveLayerTo, renameObject, reorderLayers, setLocked, setVisible } from "../../features/commands/arrangeActions";
import { InlineRename } from "../ui/InlineRename";
import { setSelection, toggleSelection } from "../../features/selection/selection";
import { selectObjects, selectSelectedIds, useEditorStore } from "../../store/editorStore";
import { OBJECT_TYPE_ICONS } from "../ui/objectIcons";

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
 * Layer tree, topmost layer first; a group's children are listed (indented)
 * under it, and its chevron collapses or expands them (panel state only).
 * - Click selects; Shift+click adds or removes (selection-only, no history).
 *   Clicking a child row selects that child (as if the group were entered).
 *   Hidden layers, and layers in hidden groups, can't be selected.
 * - Double-click a row or press F2 on it to rename it (`object.rename`; an
 *   empty name restores the automatic label).
 * - Eye / lock toggles (one command each); shown on hover or focus, and always
 *   while hidden or locked.
 * - Drag a row to reorder it (`layer.move_to`); Alt+↑ / Alt+↓ on a focused row
 *   moves it one step. Only among its siblings: a drop onto a row of another
 *   group (or the root) is not offered. Locked layers can't be reordered.
 */
export function LayersPanel() {
  const objects = useEditorStore(selectObjects);
  const selectedIds = useEditorStore(selectSelectedIds);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const rows = layerRows(objects, collapsed);
  const rowById = new Map(rows.map((row) => [row.object.id, row]));
  const [dragged, setDragged] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const toggleExpanded = (id: string) =>
    setCollapsed((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  /** Drops are offered only among the dragged row's siblings. */
  const sameParent = (a: string, b: string) => rowById.get(a)?.parentId === rowById.get(b)?.parentId;
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);

  const endDrag = () => {
    setDragged(null);
    setDropTarget(null);
  };

  const onDragOver = (event: DragEvent<HTMLLIElement>, id: string) => {
    if (!dragged || dragged === id || !sameParent(dragged, id)) return;
    event.preventDefault(); // allow the drop
    event.dataTransfer.dropEffect = "move";
    const rect = event.currentTarget.getBoundingClientRect();
    const position = event.clientY < rect.top + rect.height / 2 ? "above" : "below";
    if (dropTarget?.id !== id || dropTarget.position !== position) setDropTarget({ id, position });
  };

  const onDrop = (event: DragEvent<HTMLLIElement>, id: string) => {
    event.preventDefault();
    const row = rowById.get(id);
    if (dragged && dragged !== id && dropTarget && row && sameParent(dragged, id)) moveLayerTo(dragged, dropIndex(row.siblingOrder, dragged, id, dropTarget.position));
    endDrag();
  };

  const onRowKeyDown = (event: KeyboardEvent<HTMLButtonElement>, id: string) => {
    if (event.key === "F2" && !event.altKey && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      setRenaming(id);
      return;
    }
    if (!event.altKey || event.ctrlKey || event.metaKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
    event.preventDefault();
    reorderLayers([id], event.key === "ArrowUp" ? "layer.move_forward" : "layer.move_backward");
    refocusRow(id);
  };

  return (
    <section className="flex min-h-0 flex-1 flex-col" aria-label="Layers">
      <h2 className="px-4 pt-4 pb-2 text-[11px] font-semibold uppercase tracking-wider text-subtle">Layers</h2>

      {rows.length === 0 ? (
        <p className="px-4 text-xs leading-relaxed text-subtle">No layers yet — add a shape or text.</p>
      ) : (
        <ul className="min-h-0 flex-1 overflow-y-auto px-2 pb-2" onDragLeave={(event) => event.currentTarget === event.target && setDropTarget(null)}>
          {rows.map((row: LayerRow) => {
            const { object, depth } = row;
            const Icon = OBJECT_TYPE_ICONS[object.type];
            const selected = selectedIds.includes(object.id);
            const label = objectLabel(object);
            const drop = dropTarget?.id === object.id ? dropTarget.position : null;
            const shownVisible = object.visible && !row.hiddenByGroup;
            const Chevron = row.expanded ? ChevronDown : ChevronRight;
            return (
              <li
                key={object.id}
                data-object-id={object.id}
                data-depth={depth}
                aria-selected={selected}
                aria-expanded={object.type === "group" ? row.expanded : undefined}
                draggable={!object.locked && renaming !== object.id}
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
                {renaming === object.id ? (
                  <div className="flex min-w-0 flex-1 items-center py-0.5 pr-14" style={{ paddingLeft: `${8 + depth * 16}px` }}>
                    <InlineRename
                      initial={object.name ?? ""}
                      label={`Rename ${label}`}
                      onCommit={(name) => renameObject(object.id, name)}
                      onDone={() => {
                        setRenaming(null);
                        refocusRow(object.id);
                      }}
                    />
                  </div>
                ) : (
                  <button
                    type="button"
                    onDoubleClick={() => setRenaming(object.id)}
                    onClick={(event) => (event.shiftKey ? toggleSelection(object.id) : setSelection([object.id]))}
                    onKeyDown={(event) => onRowKeyDown(event, object.id)}
                    title={shownVisible ? `${label} (Alt+↑/↓ to reorder)` : `${label} (hidden)`}
                    style={{ paddingLeft: `${8 + depth * 16 + (object.type === "group" ? 0 : 18)}px` }}
                    className={`flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md py-0 pr-14 text-left text-sm transition-colors focus-visible:outline-2 focus-visible:outline-accent ${
                      selected ? "bg-accent-soft text-fg" : "text-muted hover:bg-hover hover:text-fg"
                    } ${shownVisible ? "" : "opacity-50"}`}
                  >
                    {object.type === "group" && (
                      <span
                        role="button"
                        tabIndex={-1}
                        aria-label={row.expanded ? `Collapse ${label}` : `Expand ${label}`}
                        onClick={(event) => {
                          event.stopPropagation(); // expanding is not selecting
                          toggleExpanded(object.id);
                        }}
                        onDoubleClick={(event) => event.stopPropagation()} // not a rename
                        className="-mr-1 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded text-subtle hover:text-fg"
                      >
                        <Chevron size={12} strokeWidth={2} />
                      </span>
                    )}
                    <Icon size={14} strokeWidth={1.75} className={`shrink-0 ${selected ? "text-accent" : "text-subtle"}`} />
                    <span className="truncate">{label}</span>
                  </button>
                )}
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
