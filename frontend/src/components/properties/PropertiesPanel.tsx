import { Lock, LockOpen, Trash2 } from "lucide-react";
import { lockToggleValue, setLocked } from "../../features/commands/arrangeActions";
import { deleteSelection } from "../../features/commands/deleteSelection";
import { objectTypeLabel } from "../../features/document/objectLabel";
import { selectDocument, selectSelectedIds, useEditorStore } from "../../store/editorStore";
import { STROKE_ONLY_TYPES, STROKED_TYPES, type CanvasObject, type PolygonObject, type StarObject, type TextObject } from "../../types/document";
import { PanelSection } from "../ui/PanelSection";
import { setObjectPosition, setObjectRotation, setObjectSize } from "../../features/commands/objectActions";
import { AppearanceSection, StrokeSection } from "./AppearanceSections";
import { ArrangeSection } from "./ArrangeSection";
import { ShapeSection } from "./ShapeSection";
import { PencilSection } from "./PencilSection";
import { selectTool, useToolStore } from "../../store/toolStore";
import { BackgroundField } from "./BackgroundField";
import { NumberField } from "./NumberField";
import { FillField } from "./FillField";
import { TextSection } from "./TextSection";

/**
 * Contextual properties. Edits dispatch commands, never mutate the store
 * directly: the document background; for the selection, position/size/
 * rotation (single object), typography, fill, stroke, opacity, corner radius,
 * flip and delete.
 */
export function PropertiesPanel() {
  const document = useEditorStore(selectDocument);
  const selectedIds = useEditorStore(selectSelectedIds);
  const selected = document.objects.filter((object) => selectedIds.includes(object.id));
  const texts = selected.filter((object): object is TextObject => object.type === "text");
  const stroked = selected.filter((object) => (STROKED_TYPES as readonly string[]).includes(object.type));
  // Lines and drawings: their color is their stroke.
  const filled = selected.filter((object) => !(STROKE_ONLY_TYPES as readonly string[]).includes(object.type));
  const tool = useToolStore(selectTool);
  const shapeParams = selected.filter((object): object is PolygonObject | StarObject => object.type === "polygon" || object.type === "star");

  if (selected.length === 0) {
    return (
      <>
        {tool === "pencil" && <PencilSection />}
        <PanelSection title="Document">
          <dl className="space-y-2">
            <Field label="Name" value={document.name} />
            <Field label="Size" value={`${document.width} × ${document.height} px`} />
          </dl>
          <BackgroundField color={document.background} />
        </PanelSection>
      </>
    );
  }

  // Fill sits at the same tree position for one or many objects, so a typed
  // color survives shift-clicking another object.
  return (
    <>
      {selected.length === 1 ? (
        <ObjectProperties object={selected[0]} />
      ) : (
        <PanelSection title="Selection">
          <p className="text-sm text-muted">{selected.length} objects selected</p>
        </PanelSection>
      )}
      {texts.length > 0 && <TextSection texts={texts} />}
      {shapeParams.length > 0 && <ShapeSection shapes={shapeParams} />}
      {filled.length > 0 && (
        <PanelSection title="Fill">
          <FillField objects={filled} />
        </PanelSection>
      )}
      {stroked.length > 0 && <StrokeSection shapes={stroked} />}
      <AppearanceSection objects={selected} />
      <ArrangeSection objects={selected} />
      <SelectionActions objects={selected} />
    </>
  );
}

/** Actions on the current selection. Each dispatches a command; no logic lives here. */
function SelectionActions({ objects }: { objects: CanvasObject[] }) {
  const locked = objects.some((object) => object.locked);
  const label = objects.length === 1 ? "Delete" : `Delete ${objects.length} objects`;
  const lockNext = lockToggleValue(objects);
  const LockIcon = lockNext ? Lock : LockOpen;
  const lockLabel = lockNext ? "Lock" : "Unlock";
  return (
    <PanelSection title="Actions">
      <button
        type="button"
        onClick={() => setLocked(objects.map((object) => object.id), lockNext)}
        title={`${lockLabel} (Ctrl/Cmd+Shift+L)`}
        className="mb-2 flex w-full items-center gap-2 rounded-md bg-panel-raised px-2.5 py-1.5 text-xs text-muted transition-colors hover:bg-hover hover:text-fg focus-visible:outline-2 focus-visible:outline-accent"
      >
        <LockIcon size={14} strokeWidth={1.75} />
        <span>{lockLabel}</span>
      </button>
      <button
        type="button"
        onClick={() => deleteSelection()}
        disabled={locked}
        title={locked ? "Locked objects can't be deleted." : `${label} (Delete)`}
        className="flex w-full items-center gap-2 rounded-md bg-panel-raised px-2.5 py-1.5 text-xs text-muted transition-colors hover:bg-hover hover:text-fg focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-panel-raised disabled:hover:text-muted"
      >
        <Trash2 size={14} strokeWidth={1.75} />
        <span>{label}</span>
        <kbd className="ml-auto text-[10px] text-subtle">Del</kbd>
      </button>
    </PanelSection>
  );
}

/**
 * Position, size and rotation of one object, editable. x/y is the top-left of
 * the unrotated box; size keeps that corner fixed. A text's height follows its
 * content, so it is shown read-only. Locked objects show their geometry
 * without editing it (the commands would reject it anyway).
 */
function ObjectProperties({ object }: { object: CanvasObject }) {
  const id = object.id;
  const locked = object.locked;
  const reason = "Locked objects can't be moved, resized or rotated.";
  const common = { subject: id, decimals: 2, disabled: locked, disabledReason: reason };
  return (
    <PanelSection title={objectTypeLabel(object.type)}>
      <div className="grid grid-cols-2 gap-2">
        <NumberField id="geometry-x" label="X" value={object.x} onCommit={(x) => setObjectPosition(id, { x })} {...common} />
        <NumberField id="geometry-y" label="Y" value={object.y} onCommit={(y) => setObjectPosition(id, { y })} {...common} />
        <NumberField id="geometry-w" label="W" value={object.width} onCommit={(width) => setObjectSize(id, { width })} {...common} />
        {object.type === "text" || object.type === "line" ? (
          // A text's height follows its content; a line's thickness is its stroke width.
          <dl title={object.type === "line" ? "A line's thickness is its stroke width." : "Text height follows its content."}>
            <Field label="H" value={round(object.height)} />
          </dl>
        ) : (
          <NumberField id="geometry-h" label="H" value={object.height} onCommit={(height) => setObjectSize(id, { height })} {...common} />
        )}
        <NumberField id="geometry-rotation" label="Rotation" unit="°" value={object.rotation} onCommit={(rotation) => setObjectRotation(id, rotation)} {...common} />
      </div>
    </PanelSection>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-2 rounded-md bg-panel-raised px-2.5 py-1.5 text-xs">
      <dt className="text-subtle">{label}</dt>
      <dd className="flex min-w-0 items-center gap-2 text-fg">
        <span className="truncate tabular-nums">{value}</span>
      </dd>
    </div>
  );
}

function round(value: number): string {
  return String(Math.round(value * 100) / 100);
}
