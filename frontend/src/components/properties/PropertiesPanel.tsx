import { Crop, Group, Lock, LockOpen, Trash2, Ungroup } from "lucide-react";
import { applyCrop, cancelCrop, resetCrop, startCrop } from "../../features/images/cropControl";
import { updateIcons } from "../../features/icons/iconActions";
import { ColorField } from "./ColorField";
import { selectCroppingId, useCropStore } from "../../store/cropStore";
import { groupObjects, lockToggleValue, setLocked, ungroupObjects } from "../../features/commands/arrangeActions";
import { deleteSelection } from "../../features/commands/deleteSelection";
import { objectTitle } from "../../features/document/objectLabel";
import { allObjects, flattenLeaves, lockedInTree } from "../../features/document/tree";
import { selectDocument, selectSelectedIds, useEditorStore } from "../../store/editorStore";
import { NO_FILL_TYPES, STROKED_TYPES, type CanvasObject, type IconObject, type ImageObject, type LeafObject, type PolygonObject, type StarObject, type TextObject } from "../../types/document";
import { PanelSection } from "../ui/PanelSection";
import { selectionBox, setObjectPosition, setObjectRotation, setObjectSize, setSelectionPosition, setSelectionSize } from "../../features/commands/objectActions";
import { AppearanceSection, StrokeSection } from "./AppearanceSections";
import { ArrangeSection } from "./ArrangeSection";
import { ShapeSection } from "./ShapeSection";
import { PencilSection } from "./PencilSection";
import { selectTool, useToolStore } from "../../store/toolStore";
import { BackgroundField } from "./BackgroundField";
import { PageSizeField } from "./PageSizeField";
import { NumberField } from "./NumberField";
import { FillField } from "./FillField";
import { TextSection } from "./TextSection";

/**
 * Contextual properties. Edits dispatch commands, never mutate the store
 * directly: the document background; for the selection, position/size/
 * rotation (single object), typography, fill, stroke, opacity, corner radius,
 * flip, group/ungroup and delete. Geometric edits are disabled while anything
 * selected is locked, itself, through a containing group, or inside it.
 */
export function PropertiesPanel() {
  const document = useEditorStore(selectDocument);
  const selectedIds = useEditorStore(selectSelectedIds);
  // The selected objects (groups included) and the leaves they stand for:
  // styling sections edit the leaves, geometry and arrangement the objects.
  const selected = allObjects(document).filter((object) => selectedIds.includes(object.id));
  const leaves = flattenLeaves(selected);
  const locked = selected.some((object) => lockedInTree(document, object));
  const texts = leaves.filter((object): object is TextObject => object.type === "text");
  const stroked = leaves.filter((object) => (STROKED_TYPES as readonly string[]).includes(object.type));
  // Lines and drawings: their color is their stroke.
  const filled = leaves.filter((object) => !(NO_FILL_TYPES as readonly string[]).includes(object.type));
  const images = leaves.filter((object): object is ImageObject => object.type === "image");
  const icons = leaves.filter((object): object is IconObject => object.type === "icon");
  const tool = useToolStore(selectTool);
  const shapeParams = leaves.filter((object): object is PolygonObject | StarObject => object.type === "polygon" || object.type === "star");

  if (selected.length === 0) {
    return (
      <>
        {tool === "pencil" && <PencilSection />}
        <PanelSection title="Document">
          <dl className="space-y-2">
            <Field label="Name" value={document.name} />
            <PageSizeField width={document.width} height={document.height} />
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
      {selected.length === 1 && selected[0].type !== "group" ? (
        <ObjectProperties object={selected[0]} locked={locked} />
      ) : (
        <SelectionProperties objects={selected} locked={locked} />
      )}
      {texts.length > 0 && <TextSection texts={texts} />}
      {icons.length > 0 && <IconSection icons={icons} />}
      {selected.length === 1 && images.length === 1 && selected[0] === images[0] && <ImageSection image={images[0]} locked={locked} />}
      {shapeParams.length > 0 && <ShapeSection shapes={shapeParams} />}
      {filled.length > 0 && (
        <PanelSection title="Fill">
          <FillField objects={filled} />
        </PanelSection>
      )}
      {stroked.length > 0 && <StrokeSection shapes={stroked} />}
      <AppearanceSection objects={leaves} locked={locked} />
      <ArrangeSection objects={selected} locked={locked} />
      <SelectionActions objects={selected} locked={locked} />
    </>
  );
}

/** Color and line weight of the selected icons (also those in selected groups); "Mixed" when they differ. Styling: allowed when locked. */
function IconSection({ icons }: { icons: IconObject[] }) {
  const ids = icons.map((icon) => icon.id);
  const color = icons.every((icon) => icon.color.toUpperCase() === icons[0].color.toUpperCase()) ? icons[0].color.toUpperCase() : null;
  const weight = icons.every((icon) => icon.lineWeight === icons[0].lineWeight) ? icons[0].lineWeight : null;
  return (
    <PanelSection title={icons.length === 1 ? "Icon" : `Icons (${icons.length})`}>
      <div className="space-y-2">
        <ColorField
          id="icon-color"
          label="Color"
          color={color}
          subject={ids.join(",")}
          pickerLabel={icons.length === 1 ? "Pick icon color" : `Pick color for ${icons.length} icons`}
          onCommit={(value) => updateIcons(ids, { color: value })}
        />
        <NumberField
          id="icon-weight"
          label="Line weight"
          subject={ids.join(",")}
          value={weight}
          step={0.25}
          decimals={2}
          onCommit={(lineWeight) => updateIcons(ids, { lineWeight })}
        />
      </div>
    </PanelSection>
  );
}

/** One selected image: its file, natural size, and a reset to that size (top-left kept, one `object.resize`). */
function ImageSection({ image, locked }: { image: ImageObject; locked: boolean }) {
  const asset = useEditorStore((state) => state.document.assets[image.assetId]);
  const cropping = useCropStore(selectCroppingId) === image.id;
  if (!asset) return null;
  const crop = image.crop;
  const natural = crop ? image.width === crop.width && image.height === crop.height : image.width === asset.width && image.height === asset.height;
  if (cropping) {
    return (
      <PanelSection title="Crop">
        <p className="mb-2 text-xs leading-snug text-muted">Drag the handles to crop; Shift keeps proportions. Enter applies, Escape cancels.</p>
        <div className="flex gap-2">
          <button type="button" onClick={() => applyCrop()} className={`${ACTION_BUTTON} justify-center bg-accent! text-fg!`}>
            Done
          </button>
          <button type="button" onClick={() => cancelCrop()} className={`${ACTION_BUTTON} justify-center`}>
            Cancel
          </button>
        </div>
      </PanelSection>
    );
  }
  return (
    <PanelSection title="Image">
      <dl className="mb-2 space-y-1">
        <Field label="File" value={asset.name} />
        <Field label="Original" value={`${asset.width} × ${asset.height} px`} />
        {crop && <Field label="Cropped to" value={`${round(crop.width)} × ${round(crop.height)} px`} />}
      </dl>
      <div className="mb-2 flex gap-2">
        <button
          type="button"
          onClick={() => startCrop(image.id)}
          disabled={locked}
          title={locked ? "Locked objects can't be cropped." : "Crop (or double-click the image)"}
          className={ACTION_BUTTON}
        >
          <Crop size={14} strokeWidth={1.75} />
          <span>Crop</span>
        </button>
        {crop && (
          <button type="button" onClick={() => resetCrop(image.id)} disabled={locked} title={locked ? "Locked objects can't be cropped." : "Show the whole image again"} className={ACTION_BUTTON}>
            <span>Reset crop</span>
          </button>
        )}
      </div>
      <button
        type="button"
        onClick={() => setObjectSize(image.id, crop ? { width: crop.width, height: crop.height } : { width: asset.width, height: asset.height })}
        disabled={locked || natural}
        title={locked ? "Locked objects can't be resized." : natural ? "Already at its original size." : "Reset to the original size"}
        className={ACTION_BUTTON}
      >
        <span>Original size</span>
      </button>
    </PanelSection>
  );
}

const ACTION_BUTTON =
  "flex flex-1 items-center gap-2 rounded-md bg-panel-raised px-2.5 py-1.5 text-xs text-muted transition-colors hover:bg-hover hover:text-fg focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-panel-raised disabled:hover:text-muted";

/** Actions on the current selection. Each dispatches a command; no logic lives here. */
function SelectionActions({ objects, locked }: { objects: CanvasObject[]; locked: boolean }) {
  const groups = objects.filter((object) => object.type === "group");
  const canGroup = objects.length > 1 && !locked;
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
      {(objects.length > 1 || groups.length > 0) && (
        <div className="mb-2 flex gap-2">
          <button
            type="button"
            onClick={() => groupObjects(objects.map((object) => object.id))}
            disabled={!canGroup}
            title={locked ? "Locked objects can't be grouped." : objects.length < 2 ? "Select at least two objects to group." : "Group (Ctrl/Cmd+G)"}
            className={ACTION_BUTTON}
          >
            <Group size={14} strokeWidth={1.75} />
            <span>Group</span>
          </button>
          <button
            type="button"
            onClick={() => ungroupObjects(groups.map((group) => group.id))}
            disabled={groups.length === 0 || groups.some((group) => group.locked)}
            title={groups.length === 0 ? "Select a group to ungroup it." : "Ungroup (Ctrl/Cmd+Shift+G)"}
            className={ACTION_BUTTON}
          >
            <Ungroup size={14} strokeWidth={1.75} />
            <span>Ungroup</span>
          </button>
        </div>
      )}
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
function ObjectProperties({ object, locked }: { object: LeafObject; locked: boolean }) {
  const id = object.id;
  const reason = "Locked objects can't be moved, resized or rotated.";
  const common = { subject: id, decimals: 2, disabled: locked, disabledReason: reason };
  return (
    <PanelSection title={objectTitle(object)}>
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

/**
 * Several objects: position and size of their combined (rotated) bounding
 * box. Size scales them all with the box's top-left fixed; proportional only
 * when one of them is rotated at an angle.
 */
function SelectionProperties({ objects, locked }: { objects: CanvasObject[]; locked: boolean }) {
  const ids = objects.map((object) => object.id);
  const box = selectionBox(objects);
  const common = { subject: ids.join(","), decimals: 2, disabled: locked, disabledReason: "One of these objects is locked, so they can't be moved or resized." };
  const group = objects.length === 1 && objects[0].type === "group" ? objects[0] : null;
  return (
    <PanelSection title={group ? objectTitle(group) : "Selection"}>
      <p className="mb-2 text-sm text-muted">{group ? `${group.children.length} objects in this group` : `${objects.length} objects selected`}</p>
      <div className="grid grid-cols-2 gap-2">
        <NumberField id="selection-x" label="X" value={box.x} onCommit={(x) => setSelectionPosition(ids, { x })} {...common} />
        <NumberField id="selection-y" label="Y" value={box.y} onCommit={(y) => setSelectionPosition(ids, { y })} {...common} />
        <NumberField id="selection-w" label="W" value={box.width} onCommit={(width) => setSelectionSize(ids, { width })} {...common} />
        <NumberField id="selection-h" label="H" value={box.height} onCommit={(height) => setSelectionSize(ids, { height })} {...common} />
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
