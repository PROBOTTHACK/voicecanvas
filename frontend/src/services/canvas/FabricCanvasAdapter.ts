import { ActiveSelection, cache, Rect, Textbox, type FabricObject, type TOriginX, type TPointerEvent } from "fabric";
import type { CommandStatus, PublicCommand, TextSyncLayoutParams } from "../../features/commands/types";
import type { CanvasDocument, CanvasObject, LeafObject, TextObject } from "../../types/document";
import { findObject, flattenLeaves } from "../../features/document/tree";
import { fontSpec, INTERACTION_PROPS, SELECTION_ACCENT } from "./fabricProps";
import { canStretch, isQuarterTurn } from "../../features/document/multiTransform";
import type { Bounds } from "../../features/document/arrange";
import { snapEdge, snapMove, SNAP_THRESHOLD_PX, type SnapGuides, type SnapLines } from "../../features/document/snapping";
import { moveDelta, resizedShapeBox, resizedTextBox, selectionScaleOf, type AnchorSide, type SelectionPose } from "./gestures";
import { createFabricObject, enableResizeSnapping, layoutTextbox, updateFabricObject } from "./objectMapping";
import { PageCanvas, type ResizeSnap } from "./pageCanvas";
import { onImageLoaded, syncImages } from "./imageCache";
import { CropSession } from "./cropSession";
import { DRAWING_HIT_TOLERANCE, ImageShape, LINE_END_ACTION, lineEndPoint, LineShape } from "./shapes";
import { collectTextMeasurements, measurementSignature, type RenderedTextSize } from "./textMeasurement";

/** The canvas element's size and the view (client = doc * zoom + pan), in CSS px. */
export interface CanvasViewport {
  width: number;
  height: number;
  zoom: number;
  panX: number;
  panY: number;
}

/** Which store state a reconcile rendered; measurements are tagged with it. */
export interface RenderBasis {
  revision: number;
  /** History head at render time (the operation that produced this document). */
  sourceOperationId: string | null;
}

export interface FabricCanvasAdapterOptions {
  /**
   * Called (asynchronously, never inside a store notification) with renderer
   * text measurements to sync into the model. Returns the command status.
   */
  onTextLayoutMeasured?: (parameters: TextSyncLayoutParams) => CommandStatus;
  /**
   * Called when the USER changes the selection on the canvas (click,
   * Shift+click, marquee, click on empty canvas) with the active leaf IDs.
   * Never called for selection changes the adapter applies itself
   * (`applySelection`, reconcile). May return the leaves to show instead
   * (e.g. a whole group when one of its leaves was clicked).
   */
  onSelectionChanged?: (ids: string[]) => string[] | void;
  /**
   * A press (no modifier) at a scene point (document px), on a leaf or on no
   * object: the leaves that press selects when it grabs a group (anywhere in
   * its box), so the press can drag them all. Empty: Fabric's default (the
   * leaf alone, or a marquee on empty space).
   */
  pointerSelectionAt?: (point: { x: number; y: number }, leafId: string | null) => string[];
  /** Double-click on a leaf: enter the selected group under it. True when it did (nothing else happens). */
  onEnterGroup?: (leafId: string) => boolean;
  /**
   * At the start of a gesture on these leaves: the lines it may snap to and
   * the moving box (model bounds, document px). Null = no snapping.
   */
  snapContextFor?: (leafIds: string[]) => { lines: SnapLines; bounds: Bounds } | null;
  /** Crop mode started (the image's ID) or ended (null). UI state only. */
  onCropChanged?: (objectId: string | null) => void;
  /**
   * Called once per completed canvas interaction (deferred to a microtask,
   * outside Fabric's event handling) with the document command it produced:
   * a gesture (move/resize/rotate) or an on-canvas text edit (`text.update`,
   * or `object.delete` for an emptied text box). Anything but "success" makes
   * the adapter revert the objects to the model.
   */
  onGestureCommitted?: (command: PublicCommand) => CommandStatus;
}

/**
 * Multi-selection: moved, resized and rotated as one (`selection.scale` /
 * `selection.rotate`); everything locked when any member is locked.
 */
const groupSelectionProps = (locked: boolean) =>
  ({
    ...INTERACTION_PROPS,
    hasControls: !locked,
    lockScalingX: locked,
    lockScalingY: locked,
    lockRotation: locked,
    lockMovementX: locked,
    lockMovementY: locked,
  }) as const;

/** The original state Fabric records for a transform (`transform.original`). */
interface GestureOrigin {
  left: number;
  top: number;
  originX: TOriginX;
}

/** Which vertical edge stayed fixed, from the transform origin Fabric chose for the handle. */
function anchorSideOf(originX: TOriginX): AnchorSide {
  if (originX === "left" || originX === 0) return "left";
  if (originX === "right" || originX === 1) return "right";
  return "center";
}

/** Rendered geometry of one object (diagnostics/verification). */
export interface RenderedGeometry {
  id: string;
  /** Absolute center, document px (also while grouped). */
  centerX: number;
  centerY: number;
  width: number;
  height: number;
  angle: number;
  scaleX: number;
  scaleY: number;
  skewX: number;
  skewY: number;
  flipX: boolean;
  flipY: boolean;
  /** Rendered fill (Fabric's value as set from the model). */
  fill: string;
  /** Rendered text formatting (text objects only). */
  textStyle?: RenderedTextStyle;
  /** Rendered opacity and stroke (and corner radius for rectangles). */
  appearance: RenderedAppearance;
  /** Visible handles when the object has controls. */
  controls: string[];
  /** Handle positions in canvas-element CSS px (zoom applied), when computed. */
  controlPoints: Record<string, { x: number; y: number }>;
}

/** Fabric appearance properties an object renders with (diagnostics/verification). */
export interface RenderedAppearance {
  opacity: number;
  stroke: string | null;
  strokeWidth: number;
  strokeDashArray: number[] | null;
  /** Rectangles only. */
  cornerRadius?: number;
}

/** Fabric text properties a text object renders with (diagnostics/verification). */
export interface RenderedTextStyle {
  fontFamily: string;
  fontSize: number;
  fontWeight: string;
  fontStyle: string;
  underline: boolean;
  linethrough: boolean;
  textAlign: string;
  lineHeight: number;
  /** Fabric units: 1/1000 em. */
  charSpacing: number;
}

/** A canvas gesture in progress, from Fabric's `before:transform` to its end. */
interface Gesture {
  /** Objects being transformed (stable IDs, layer order). */
  ids: string[];
  /** History head when the gesture started; a different head at commit = stale. */
  startHead: string | null;
  cancelled: boolean;
  /** The target's pose when the gesture started (multi-selection scale/rotate). */
  start: SelectionPose & { angle: number };
  /** Snapping for this gesture (null = off), fixed at its start. */
  snap: { lines: SnapLines; bounds: Bounds } | null;
}

const NO_GUIDES: SnapGuides = { x: [], y: [] };

/**
 * On-canvas text editing in progress. Like a gesture, Fabric owns the text
 * while the user types; the model is untouched until the session ends.
 */
interface TextEditSession {
  id: string;
  textbox: Textbox;
  /** The model object editing started from; any other model value = changed elsewhere. */
  base: TextObject;
  /** Ended by an external model change: discard the typing, commit nothing. */
  cancelled: boolean;
  /** Fabric's hidden textarea for this session (focus tracking). */
  textarea: HTMLTextAreaElement | null;
}

/** Keyboard focus is in the page itself or on the canvas, not in a control. */
const isCanvasKeyTarget = (target: EventTarget | null, root: HTMLElement) =>
  target === null ||
  target === document.body ||
  target === document.documentElement ||
  (target instanceof Node && root.contains(target));

const sameIds = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id, i) => id === b[i]);

interface RenderSnapshot {
  doc: CanvasDocument;
  basis: RenderBasis;
}

/** A form field the user types into (crop keys don't act there). */
const isTextField = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.tagName === "INPUT" || target.tagName === "SELECT" || (target.tagName === "TEXTAREA" && !target.closest(".canvas-container")));

const isText = (object: LeafObject): object is TextObject => object.type === "text";

/**
 * The only bridge between the document model and Fabric.js.
 * Model -> canvas: `reconcile()` diffs the document by object ID and updates
 * Fabric. Fabric objects are never treated as the document. Renderer-derived
 * text layout flows back only as `text.sync_layout` measurements tagged with
 * the rendered revision/operation. Selection syncs both ways by document ID.
 * A completed gesture (drag, resize, rotate) becomes exactly one command;
 * Fabric is never the source of truth for an object's geometry.
 */
export class FabricCanvasAdapter {
  private readonly root: HTMLDivElement;
  private readonly canvas: PageCanvas;
  private readonly options: FabricCanvasAdapterOptions;
  private readonly fabricById = new Map<string, FabricObject>();
  /** What each leaf is rendered from: the model leaf, or a copy carrying its groups' lock/visibility. */
  private readonly modelById = new Map<string, LeafObject>();
  /** Memo of those copies, so an unchanged leaf keeps the same render model across reconciles. */
  private readonly inheritedById = new Map<string, { source: LeafObject; locked: boolean; visible: boolean; model: LeafObject }>();
  /** objectId -> signature of the last measurement that should not be resent. */
  private readonly lastSentLayout = new Map<string, string>();
  private current: RenderSnapshot | null = null;
  private measurementGeneration = 0;
  private fontsChanged = false;
  private viewport: CanvasViewport | null = null;
  private dprQuery: MediaQueryList | null = null;
  private applyingModel = false;
  private disposed = false;
  private gesture: Gesture | null = null;
  private editing: TextEditSession | null = null;
  /** On-canvas cropping in progress (EX-12b), or null. */
  private crop: CropSession | null = null;
  private panMode: "off" | "ready" | "dragging" = "off";
  private drawMode = false;
  private readonly fabricListeners: (() => void)[] = [];

  constructor(host: HTMLElement, options: FabricCanvasAdapterOptions = {}) {
    this.options = options;
    // Own root element per adapter: StrictMode/HMR can mount a new adapter
    // while the previous one is still disposing asynchronously.
    this.root = document.createElement("div");
    const element = document.createElement("canvas");
    this.root.appendChild(element);
    host.appendChild(this.root);

    this.canvas = new PageCanvas(element, {
      selection: true, // marquee + Shift+click (selectionKey) multi-selection
      selectionColor: "rgba(99, 102, 241, 0.08)",
      selectionBorderColor: SELECTION_ACCENT,
      selectionLineWidth: 1,
      preserveObjectStacking: true,
      // Pixel hit-testing tolerance; applies only to objects with perPixelTargetFind (drawings).
      targetFindTolerance: DRAWING_HIT_TOLERANCE,
      renderOnAddRemove: false,
      enableRetinaScaling: true,
      // No Alt modifier: rotation always pivots on the center (the model's
      // convention) and scaling always keeps the opposite handle fixed.
      centeredKey: null,
    });
    this.canvas.on("selection:created", this.handleFabricSelection);
    this.canvas.on("selection:updated", this.handleFabricSelection);
    this.canvas.on("selection:cleared", this.handleFabricSelection);
    this.fabricListeners.push(
      this.canvas.on("before:transform", ({ transform }) => this.beginGesture(transform.target)),
      this.canvas.on("object:modified", ({ transform, action, target }) =>
        this.endGesture(target, transform?.original, action),
      ),
      this.canvas.on("mouse:up", () => {
        this.gesture = null; // click without movement: no object:modified, nothing to commit
        this.setGuides(NO_GUIDES);
        this.canvas.uniformScaling = true; // a crop frame's free corners last one gesture
      }),
      this.canvas.on("object:moving", ({ target, e, transform }) => {
        if (this.crop && target === this.crop.frame) this.crop.clampMove();
        else this.snapMoving(target, e, transform.original);
      }),
      this.canvas.on("object:modified", ({ target }) => {
        if (!this.crop || target !== this.crop.frame) return;
        this.crop.settle();
        this.canvas.requestRenderAll();
      }),
      this.canvas.on("mouse:down:before", ({ e }) => this.handlePointerDown(e)),
      this.canvas.on("mouse:dblclick", ({ target, e }) => this.handleDoubleClick(target, e)),
      this.canvas.on("text:changed", ({ target }) => this.handleTextChanged(target)),
      this.canvas.on("text:editing:exited", ({ target }) => this.handleEditingExited(target)),
    );
    this.canvas.snapResize = this.snapResizePointer;
    // An image decoded after its object was drawn: redraw (Fabric caches each object's drawing).
    this.fabricListeners.push(
      onImageLoaded(() => {
        if (this.disposed) return;
        for (const fabricObject of this.fabricById.values()) if (fabricObject instanceof ImageShape) fabricObject.set("dirty", true);
        this.canvas.requestRenderAll();
      }),
    );
    // Capture phase: runs before the editor's Escape-clears-selection shortcut.
    window.addEventListener("keydown", this.handleKeyDown, true);
    this.watchDevicePixelRatio();
    document.fonts.addEventListener("loadingdone", this.handleFontsLoaded);
  }

  /** True while the adapter itself is writing to Fabric (event handlers must ignore). */
  get isApplyingModel(): boolean {
    return this.applyingModel;
  }

  /**
   * Brings the Fabric scene in line with the document. Idempotent. `basis`
   * identifies the store state being rendered; any newer reconcile supersedes
   * pending text measurements taken against an older one.
   */
  reconcile(doc: CanvasDocument, basis: RenderBasis): void {
    if (this.disposed) return;
    this.current = { doc, basis };
    syncImages(doc.assets);
    const editing = this.editing;
    if (this.crop && findObject(doc, this.crop.image.id) !== this.crop.image) this.cancelCrop();
    const leaves = this.renderModels(doc);
    if (editing && findObject(doc, editing.id) !== editing.base) {
      // The text being edited was changed or removed elsewhere (undo, redo,
      // delete...): the typing was based on an outdated object. Discard it.
      this.cancelEditing();
    }
    const nextById = new Map(leaves.map((leaf) => [leaf.id, leaf]));
    const restoreSelection = this.releaseGroupSelectionIf((id) => {
      const next = nextById.get(id);
      return next === undefined || next !== this.modelById.get(id);
    });
    this.applyingModel = true;
    try {
      this.canvas.page = { width: doc.width, height: doc.height, color: doc.background };

      const present = new Set<string>();
      for (const object of leaves) {
        present.add(object.id);
        const existing = this.fabricById.get(object.id);
        if (!existing) {
          const created = createFabricObject(object);
          if (!created) continue; // type not rendered yet
          this.canvas.add(created);
          this.fabricById.set(object.id, created);
        } else if (this.modelById.get(object.id) !== object) {
          // Immutable model: a new reference means the object changed.
          if (!updateFabricObject(existing, object)) this.replaceInPlace(object, existing);
        }
        this.modelById.set(object.id, object);
      }

      for (const [id, fabricObject] of this.fabricById) {
        if (!present.has(id)) {
          this.canvas.remove(fabricObject);
          this.fabricById.delete(id);
        }
      }
      for (const id of this.modelById.keys()) {
        if (!present.has(id)) this.modelById.delete(id);
      }
      for (const id of this.lastSentLayout.keys()) {
        if (!present.has(id)) this.lastSentLayout.delete(id);
      }
      for (const id of this.inheritedById.keys()) {
        if (!present.has(id)) this.inheritedById.delete(id);
      }

      // Layer order follows the document's leaves in render order (index 0 = bottom).
      let index = 0;
      for (const object of leaves) {
        const fabricObject = this.fabricById.get(object.id);
        if (!fabricObject) continue;
        if (this.canvas.getObjects()[index] !== fabricObject) this.canvas.moveObjectTo(fabricObject, index);
        index += 1;
      }
    } finally {
      this.applyingModel = false;
    }
    restoreSelection();
    this.canvas.requestRenderAll();
    this.scheduleTextMeasurement();
  }

  /**
   * The leaves in render order, each as it must look: a leaf inside a hidden
   * group is hidden, one inside a locked group is locked (renderer-only
   * copies; the document is never changed).
   */
  private renderModels(doc: CanvasDocument): LeafObject[] {
    const out: LeafObject[] = [];
    const visit = (objects: readonly CanvasObject[], locked: boolean, visible: boolean) => {
      for (const object of objects) {
        if (object.type === "group") {
          visit(object.children, locked || object.locked, visible && object.visible);
          continue;
        }
        if (!locked && visible) {
          this.inheritedById.delete(object.id);
          out.push(object);
          continue;
        }
        const memo = this.inheritedById.get(object.id);
        if (memo && memo.source === object && memo.locked === locked && memo.visible === visible) {
          out.push(memo.model);
          continue;
        }
        const model = { ...object, locked: object.locked || locked, visible: object.visible && visible };
        this.inheritedById.set(object.id, { source: object, locked, visible, model });
        out.push(model);
      }
    };
    visit(doc.objects, false, true);
    return out;
  }

  // -------------------------------------------------------------------------
  // Selection (Fabric <-> store), by stable document IDs
  // -------------------------------------------------------------------------

  /** IDs of the currently active Fabric objects, in layer order. */
  activeObjectIds(): string[] {
    const active = new Set(this.canvas.getActiveObjects());
    return this.renderedObjectIds().filter((id) => {
      const fabricObject = this.fabricById.get(id);
      return fabricObject !== undefined && active.has(fabricObject);
    });
  }

  /**
   * Makes Fabric's selection match `ids` (from the store: Layers, undo/redo,
   * Escape...). Applied under the model guard, so the selection events Fabric
   * fires are not echoed back. No-op when already equal.
   */
  applySelection(ids: readonly string[]): void {
    if (this.disposed) return;
    if (this.crop) {
      // While cropping, the frame stands for the image's selection.
      if (ids.length === 1 && ids[0] === this.crop.image.id) return;
      this.applyCrop();
    }
    // Hidden objects are never selectable (the store never selects them either).
    const wanted = this.renderedObjectIds().filter((id) => ids.includes(id) && this.modelById.get(id)?.visible !== false);
    if (sameIds(this.activeObjectIds(), wanted)) return;
    const objects = wanted.map((id) => this.fabricById.get(id)!);

    this.applyingModel = true;
    try {
      this.canvas.discardActiveObject();
      if (objects.length === 1) {
        this.canvas.setActiveObject(objects[0]);
      } else if (objects.length > 1) {
        const group = new ActiveSelection(objects, { canvas: this.canvas });
        this.configureGroupSelection(group, wanted);
        this.canvas.setActiveObject(group);
      }
    } finally {
      this.applyingModel = false;
    }
    this.canvas.requestRenderAll();
  }

  private readonly handleFabricSelection = (): void => {
    this.restoreModelPoses();
    const active = this.canvas.getActiveObject();
    if (active instanceof ActiveSelection) this.configureGroupSelection(active, this.activeObjectIds());
    if (this.applyingModel || this.disposed) return;
    if (this.crop) {
      if (this.canvas.getActiveObject() === this.crop.frame) return; // still cropping
      this.applyCrop(); // a click elsewhere applies the crop, then selects as usual
    }
    const shown = this.options.onSelectionChanged?.(this.activeObjectIds());
    if (shown) this.applySelection(shown);
  };

  /**
   * Before Fabric handles a press: pressing a group (one of its objects, or
   * the empty space inside its box) selects all its leaves first, so the same
   * press drags the whole group. Presses inside the current selection, on a
   * handle, with Shift, or that grab no group are left to Fabric (the store
   * lifts Shift+click and marquee results to whole groups afterwards).
   */
  private handlePointerDown(e: TPointerEvent): void {
    if (this.disposed || this.applyingModel || this.editing || this.drawMode || this.panMode !== "off" || !this.options.pointerSelectionAt) return;
    if (e.shiftKey || ("button" in e && e.button !== 0)) return;
    const { target } = this.canvas.findTarget(e);
    if (target instanceof ActiveSelection || target?.findControl(this.canvas.getViewportPoint(e))) return;
    const id = target ? this.idOf(target) : null;
    if (target && id === null) return;
    const { x, y } = this.canvas.getScenePoint(e);
    const leaves = this.options.pointerSelectionAt({ x, y }, id);
    if (leaves.length === 0 || sameIds(this.activeObjectIds(), this.renderedObjectIds().filter((rendered) => leaves.includes(rendered)))) return;
    this.applySelection(leaves);
    const shown = this.options.onSelectionChanged?.(this.activeObjectIds());
    if (shown) this.applySelection(shown);
    this.canvas.retarget(e);
  }

  /**
   * Multi-selection handles: all of them, except the edge (stretch) handles
   * when a member is rotated at an angle, since stretching it would skew it
   * (the model has no skew; corners scale proportionally).
   */
  private configureGroupSelection(group: ActiveSelection, ids: readonly string[]): void {
    group.set(groupSelectionProps(this.anyLocked(ids)));
    enableResizeSnapping(group.controls);
    const stretchable = canStretch(ids.map((id) => this.modelById.get(id)).filter((model) => model !== undefined));
    group.setControlsVisibility({ ml: stretchable, mr: stretchable, mt: stretchable, mb: stretchable });
  }

  /**
   * Objects entering or leaving a multi-selection get their transform from a
   * matrix decomposition, which can express a mirrored object differently:
   * flipped horizontally at θ comes back as flipped vertically at θ + 180°
   * (the same pose), plus float noise on the angle. Later gestures read these
   * values (a rotate commits Fabric's angle), so after every selection change
   * the model's own flips and angle are put back. Outside a gesture a
   * multi-selection is never rotated or scaled, so its members' relative
   * angle equals their absolute angle and the pose is unchanged.
   */
  private restoreModelPoses(): void {
    if (this.disposed || this.gesture) return;
    for (const [id, fabricObject] of this.fabricById) {
      const model = this.modelById.get(id);
      if (!model) continue;
      const flipX = model.flipX === true;
      const flipY = model.flipY === true;
      if (fabricObject.flipX === flipX && fabricObject.flipY === flipY && fabricObject.angle === model.rotation) continue;
      fabricObject.set({ flipX, flipY, angle: model.rotation });
      fabricObject.setCoords();
    }
  }

  /** True when a multi-selection may only scale proportionally (a member is rotated at an angle). */
  private proportionalOnly(target: FabricObject): boolean {
    if (!(target instanceof ActiveSelection)) return false;
    return !canStretch(this.idsOfTarget(target).map((id) => this.modelById.get(id)).filter((model) => model !== undefined));
  }

  private anyLocked(ids: readonly string[]): boolean {
    return ids.some((id) => this.modelById.get(id)?.locked === true);
  }

  // -------------------------------------------------------------------------
  // Gestures (canvas -> model): one command per completed gesture
  // -------------------------------------------------------------------------

  /** True between the start of a canvas transform and its end (diagnostics). */
  isGestureActive(): boolean {
    return this.gesture !== null;
  }

  /** Document IDs a Fabric transform target stands for (a single object or a group), in layer order. */
  private idsOfTarget(target: FabricObject): string[] {
    const members = new Set<FabricObject>(target instanceof ActiveSelection ? target.getObjects() : [target]);
    return this.renderedObjectIds().filter((id) => {
      const fabricObject = this.fabricById.get(id);
      return fabricObject !== undefined && members.has(fabricObject);
    });
  }

  private beginGesture(target: FabricObject): void {
    if (this.applyingModel || this.disposed) return;
    // Crop frame: corners move freely, Shift keeps the frame's proportions.
    this.canvas.uniformScaling = !(this.crop && target === this.crop.frame);
    this.gesture = {
      ids: this.idsOfTarget(target),
      startHead: this.current?.basis.sourceOperationId ?? null,
      cancelled: false,
      start: { center: target.getCenterPoint(), scaleX: target.scaleX, scaleY: target.scaleY, angle: target.angle },
      snap: null,
    };
    // Locked targets never move, so they never snap.
    if (!this.anyLocked(this.gesture.ids)) this.gesture.snap = this.options.snapContextFor?.(this.gesture.ids) ?? null;
    // Shift toggles proportional corner scaling, except for a selection with
    // an object rotated at an angle, which may only scale proportionally.
    this.canvas.uniScaleKey = this.proportionalOnly(target) ? null : "shiftKey";
  }

  /**
   * Fabric's `object:modified`: fires at most once per gesture, and only if
   * something changed. A cancelled gesture, or one that maps to no command,
   * is reverted to the model; otherwise it becomes exactly one command,
   * committed in a microtask (outside Fabric's mouse-up handling).
   */
  private endGesture(target: FabricObject, original: GestureOrigin | undefined, action: string | undefined): void {
    const gesture = this.gesture;
    this.gesture = null;
    this.setGuides(NO_GUIDES);
    if (this.disposed || !gesture || gesture.ids.length === 0) return;
    if (this.applyingModel) {
      // Our own model write ended Fabric's transform mid-gesture (e.g. undo/redo
      // restoring a different selection discards the active object). Nothing is
      // committed, but Fabric may still show the uncommitted drag/scale, and an
      // unchanged model object is not re-rendered: put the gesture's objects
      // back once the write in progress has finished (not nested in its guard).
      queueMicrotask(() => this.reapplyModel(gesture.ids));
      return;
    }
    const command = gesture.cancelled || !original ? null : this.commandForGesture(gesture, target, original, action);
    if (!command) {
      this.reapplyModel(gesture.ids);
      return;
    }
    queueMicrotask(() => this.commitGesture(gesture, command));
  }

  /**
   * The document command a finished Fabric transform stands for. All values
   * are scene coordinates (document px), so zoom never enters them:
   * - drag (one object or a group) -> relative `object.move`;
   * - scale/scaleX/scaleY (rectangle, circle) -> `object.resize`, scale folded into size;
   * - resizing (Textbox width handles) -> width-only `object.resize`;
   * - rotate -> absolute `object.rotate` (Fabric pivots on the center, like the model);
   * - line end handle -> `line.set_endpoints` with the line's final ends.
   * Resize/rotate apply to a single object only (group controls are hidden).
   */
  private commandForGesture(
    gesture: Gesture,
    target: FabricObject,
    original: GestureOrigin,
    action: string | undefined,
  ): PublicCommand | null {
    if (action === "drag") {
      const { dx, dy } = moveDelta(target, original);
      return { operation: "object.move", parameters: { objectIds: gesture.ids, dx, dy } };
    }
    if (target instanceof ActiveSelection) return this.selectionCommandForGesture(gesture, target, action);
    if (gesture.ids.length !== 1) return null;
    const objectId = gesture.ids[0];
    const center = target.getCenterPoint();
    switch (action) {
      case "scale":
      case "scaleX":
      case "scaleY": {
        if (target instanceof Textbox) return null; // text never scales
        const box = resizedShapeBox({
          center,
          width: target.width,
          height: target.height,
          scaleX: target.scaleX,
          scaleY: target.scaleY,
        });
        return { operation: "object.resize", parameters: { objectId, ...box } };
      }
      case "resizing": {
        if (!(target instanceof Textbox)) return null;
        const box = resizedTextBox(
          { center, width: target.width, height: target.height, angle: target.angle },
          anchorSideOf(original.originX),
        );
        return { operation: "object.resize", parameters: { objectId, ...box } };
      }
      case "rotate":
        return { operation: "object.rotate", parameters: { objectId, rotation: target.angle } };
      case LINE_END_ACTION: {
        // A line end drag: the line's final ends (the engine derives its box).
        if (!(target instanceof LineShape)) return null;
        const start = lineEndPoint(target, "start");
        const end = lineEndPoint(target, "end");
        return { operation: "line.set_endpoints", parameters: { objectId, x1: start.x, y1: start.y, x2: end.x, y2: end.y } };
      }
      default:
        return null;
    }
  }

  /**
   * A multi-selection scale or rotation: the engine recomputes every member
   * from the selection's change (factors + fixed point, or angle + pivot).
   */
  private selectionCommandForGesture(gesture: Gesture, target: ActiveSelection, action: string | undefined): PublicCommand | null {
    switch (action) {
      case "scale":
      case "scaleX":
      case "scaleY": {
        const end = { center: target.getCenterPoint(), scaleX: target.scaleX, scaleY: target.scaleY };
        return { operation: "selection.scale", parameters: { objectIds: gesture.ids, ...selectionScaleOf(gesture.start, end) } };
      }
      case "rotate": {
        const pivot = target.getCenterPoint(); // Fabric rotates a selection about its center
        return { operation: "selection.rotate", parameters: { objectIds: gesture.ids, angle: target.angle - gesture.start.angle, cx: pivot.x, cy: pivot.y } };
      }
      default:
        return null;
    }
  }

  private commitGesture(gesture: Gesture, command: PublicCommand): void {
    if (this.disposed) return;
    // The history head moved during the gesture (undo/redo/another edit): it
    // was computed against an outdated document. Discard it.
    if ((this.current?.basis.sourceOperationId ?? null) !== gesture.startHead) {
      this.reapplyModel(gesture.ids);
      return;
    }
    const status = this.options.onGestureCommitted?.(command);
    // On success the store changed and reconcile already re-rendered from the
    // model (identity transform included). Otherwise (no-op, rejected, failed)
    // the store is unchanged, so put Fabric back to the model explicitly.
    if (status !== "success") this.reapplyModel(gesture.ids);
  }

  // -------------------------------------------------------------------------
  // Cropping (EX-12b): one session at a time, one \`image.crop\` when applied
  // -------------------------------------------------------------------------

  /** Starts cropping the image `id` (selected or not). False when it can't be cropped now. */
  startCrop(id: string): boolean {
    if (this.disposed || this.editing || this.gesture || this.crop) return false;
    const doc = this.current?.doc;
    const model = doc ? findObject(doc, id) : undefined;
    const rendered = this.modelById.get(id);
    const target = this.fabricById.get(id);
    if (!doc || !model || model.type !== "image" || !rendered || rendered.locked || !rendered.visible || !target) return false;
    const asset = doc.assets[model.assetId];
    if (!asset) return false;
    this.applyingModel = true;
    try {
      this.canvas.discardActiveObject();
      this.crop = new CropSession(this.canvas, model, asset, target);
      this.crop.open();
    } finally {
      this.applyingModel = false;
    }
    this.canvas.requestRenderAll();
    this.options.onCropChanged?.(id);
    return true;
  }

  /** Ends cropping without changes. */
  cancelCrop(): void {
    const session = this.endCrop();
    if (session) this.canvas.requestRenderAll();
  }

  /** Ends cropping and commits the crop (one \`image.crop\`, in a microtask like every canvas edit). */
  applyCrop(): void {
    const session = this.crop;
    if (!session) return;
    const crop = session.crop("resize");
    this.endCrop();
    this.canvas.requestRenderAll();
    const id = session.image.id;
    queueMicrotask(() => {
      if (this.disposed) return;
      const status = this.options.onGestureCommitted?.({ operation: "image.crop", parameters: { objectId: id, crop } });
      if (status !== "success") this.reapplyModel([id]);
    });
  }

  private endCrop(): CropSession | null {
    const session = this.crop;
    if (!session) return null;
    this.crop = null;
    this.applyingModel = true;
    try {
      this.canvas.discardActiveObject();
      session.close();
      const target = this.fabricById.get(session.image.id);
      if (target) this.canvas.setActiveObject(target);
    } finally {
      this.applyingModel = false;
      this.canvas.uniformScaling = true;
    }
    this.options.onCropChanged?.(null);
    return session;
  }

  /** The crop session (diagnostics). */
  cropSession(): { objectId: string; crop: { x: number; y: number; width: number; height: number }; frame: { cx: number; cy: number; width: number; height: number; angle: number } } | null {
    const session = this.crop;
    if (!session) return null;
    const center = session.frame.getCenterPoint();
    return {
      objectId: session.image.id,
      crop: session.crop("resize"),
      frame: { cx: center.x, cy: center.y, width: session.frame.width * session.frame.scaleX, height: session.frame.height * session.frame.scaleY, angle: session.frame.angle },
    };
  }

  /** Client point of a crop frame handle (diagnostics: tests drag the real handles). */
  cropHandlePoints(): Record<string, { x: number; y: number }> | null {
    const frame = this.crop?.frame;
    if (!frame) return null;
    frame.setCoords();
    return Object.fromEntries(Object.entries(frame.oCoords).map(([key, point]) => [key, { x: point.x, y: point.y }]));
  }

  // -------------------------------------------------------------------------
  // Snapping (during a gesture; only the final position is committed)
  // -------------------------------------------------------------------------

  private setGuides(guides: SnapGuides): void {
    const current = this.canvas.guides;
    if (current.x.length === 0 && current.y.length === 0 && guides.x.length === 0 && guides.y.length === 0) return;
    this.canvas.guides = guides;
    this.canvas.requestRenderAll();
  }

  /** Snap guides currently drawn (diagnostics). */
  snapGuides(): SnapGuides {
    return { x: [...this.canvas.guides.x], y: [...this.canvas.guides.y] };
  }

  /** Snap distance in document px for the current zoom. */
  private snapThreshold(): number {
    return SNAP_THRESHOLD_PX / this.canvas.getZoom();
  }

  /**
   * Fabric's `object:moving`: Fabric has placed the target from the pointer;
   * the moving box (the model bounds at the start, shifted by the drag) snaps
   * to the nearest lines and the target is nudged by the same offset. Alt
   * skips snapping for this move. The committed `object.move` reads the
   * final (snapped) position.
   */
  private snapMoving(target: FabricObject, e: TPointerEvent, original: GestureOrigin | undefined): void {
    const snap = this.gesture?.snap;
    if (this.disposed || !snap || !original || this.gesture?.cancelled || e.altKey) {
      this.setGuides(NO_GUIDES);
      return;
    }
    const dx0 = target.left - original.left;
    const dy0 = target.top - original.top;
    const b = snap.bounds;
    const moved = { left: b.left + dx0, top: b.top + dy0, right: b.right + dx0, bottom: b.bottom + dy0 };
    const { dx, dy, guides } = snapMove(moved, snap.lines, this.snapThreshold());
    if (dx !== 0 || dy !== 0) {
      target.set({ left: target.left + dx, top: target.top + dy });
      target.setCoords();
    }
    this.setGuides(guides);
  }

  /**
   * Resize handles: the dragged edges snap to the lines (axis-aligned boxes
   * only: a multiple of 90°). An edge handle snaps its one coordinate. A
   * proportional corner snaps whichever of its two edges is nearer a line,
   * and the pointer is put on the exact corner of that proportional box, so
   * Fabric's scale lands the edge on the line; a free corner (Shift) snaps
   * both coordinates.
   */
  private readonly snapResizePointer: ResizeSnap = (pointer, control, transform, e) => {
    const snap = this.gesture?.snap;
    const angle = transform.target.angle;
    if (this.disposed || !snap || this.gesture?.cancelled || e.altKey || !isQuarterTurn(angle)) {
      this.setGuides(NO_GUIDES);
      return pointer;
    }
    const odd = Math.abs(Math.round(angle / 90)) % 2 === 1;
    const movesX = (odd ? control.y : control.x) !== 0;
    const movesY = (odd ? control.x : control.y) !== 0;
    const t = this.snapThreshold();
    const sx = movesX ? snapEdge(pointer.x, snap.lines.x, t) : null;
    const sy = movesY ? snapEdge(pointer.y, snap.lines.y, t) : null;
    const proportional = movesX && movesY && !(this.canvas.uniScaleKey === "shiftKey" && e.shiftKey);
    if (!proportional) {
      this.setGuides({ x: sx && sx.guide !== null ? [sx.guide] : [], y: sy && sy.guide !== null ? [sy.guide] : [] });
      return { x: sx?.value ?? pointer.x, y: sy?.value ?? pointer.y };
    }
    // Proportional corner: the anchor is the opposite corner of the start box.
    const b = snap.bounds;
    const w = b.right - b.left;
    const h = b.bottom - b.top;
    const right = pointer.x >= (b.left + b.right) / 2;
    const down = pointer.y >= (b.top + b.bottom) / 2;
    const ax = right ? b.left : b.right;
    const ay = down ? b.top : b.bottom;
    const dxLine = sx && sx.guide !== null ? Math.abs(sx.value - pointer.x) : Infinity;
    const dyLine = sy && sy.guide !== null ? Math.abs(sy.value - pointer.y) : Infinity;
    if (!Number.isFinite(dxLine) && !Number.isFinite(dyLine) || w <= 0 || h <= 0) {
      this.setGuides(NO_GUIDES);
      return pointer;
    }
    const useX = dxLine <= dyLine;
    const k = useX ? Math.abs(sx!.value - ax) / w : Math.abs(sy!.value - ay) / h;
    this.setGuides(useX ? { x: [sx!.value], y: [] } : { x: [], y: [sy!.value] });
    return { x: ax + (right ? 1 : -1) * k * w, y: ay + (down ? 1 : -1) * k * h };
  };

  /**
   * Re-applies the model to the given objects (after a cancelled/stale/
   * unapplied gesture): position, size, angle and the identity transform.
   */
  private reapplyModel(ids: readonly string[]): void {
    if (this.disposed) return;
    const affected = new Set(ids);
    const restoreSelection = this.releaseGroupSelectionIf((id) => affected.has(id));
    this.applyingModel = true;
    try {
      for (const id of ids) {
        const fabricObject = this.fabricById.get(id);
        const model = this.modelById.get(id);
        if (fabricObject && model && !updateFabricObject(fabricObject, model)) this.replaceInPlace(model, fabricObject);
      }
    } finally {
      this.applyingModel = false;
    }
    restoreSelection();
    this.canvas.requestRenderAll();
  }

  /**
   * Escape during a gesture cancels it (and is consumed so it doesn't also
   * clear the selection). Enter with one text selected starts editing it.
   */
  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    if (this.disposed) return;
    if (this.crop && (event.key === "Enter" || event.key === "Escape") && !isTextField(event.target)) {
      event.preventDefault();
      if (event.key === "Enter") this.applyCrop();
      else this.cancelCrop();
      return;
    }
    if (event.key === "Enter") {
      this.handleEnterKey(event);
      return;
    }
    if (event.key !== "Escape" || !this.gesture || this.gesture.cancelled) return;
    event.preventDefault();
    this.gesture.cancelled = true;
    this.canvas.endCurrentTransform(); // public API; fires object:modified if anything had moved
  };

  // -------------------------------------------------------------------------
  // On-canvas text editing (canvas -> model): one command per editing session
  // -------------------------------------------------------------------------

  /**
   * Pan mode (Space held, or a pan drag in progress): Fabric finds no targets,
   * so nothing can be hovered, selected, moved or transformed, and the cursor
   * shows a hand. The pan itself is driven from outside (`useCanvasNavigation`).
   */
  setPanMode(mode: "off" | "ready" | "dragging"): void {
    if (this.disposed) return;
    this.panMode = mode;
    this.applyInteractionMode();
  }

  /**
   * Draw mode (Pencil tool): like pan mode, Fabric finds no targets, so a press
   * never selects, moves or transforms anything; the cursor is a crosshair.
   * The stroke itself is captured outside (`usePencil`).
   */
  setDrawMode(on: boolean): void {
    if (this.disposed) return;
    this.drawMode = on;
    if (on) {
      this.applyingModel = true;
      try {
        this.canvas.discardActiveObject();
      } finally {
        this.applyingModel = false;
      }
    }
    this.applyInteractionMode();
    this.canvas.requestRenderAll();
  }

  private applyInteractionMode(): void {
    const inactive = this.panMode !== "off" || this.drawMode;
    this.canvas.skipTargetFind = inactive;
    this.canvas.selection = !inactive;
    const cursor = this.panMode === "dragging" ? "grabbing" : this.panMode === "ready" ? "grab" : this.drawMode ? "crosshair" : "default";
    this.canvas.defaultCursor = cursor;
    this.canvas.setCursor(cursor);
  }

  /**
   * Live preview of a stroke being drawn (document px), on Fabric's top layer
   * under the viewport transform: the same smoothed curve the drawing will have.
   */
  drawStrokePreview(points: readonly (readonly [number, number])[], color: string, width: number): void {
    if (this.disposed) return;
    const ctx = this.canvas.contextTop;
    this.canvas.clearContext(ctx);
    if (points.length === 0) return;
    ctx.save();
    ctx.transform(...this.canvas.viewportTransform);
    ctx.beginPath();
    ctx.moveTo(points[0][0], points[0][1]);
    for (let i = 1; i < points.length - 1; i++) {
      const [cx, cy] = points[i];
      const [nx, ny] = points[i + 1];
      ctx.quadraticCurveTo(cx, cy, (cx + nx) / 2, (cy + ny) / 2);
    }
    const last = points[points.length - 1];
    ctx.lineTo(last[0], last[1]);
    ctx.lineWidth = width;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = color;
    ctx.stroke();
    ctx.restore();
  }

  clearStrokePreview(): void {
    if (!this.disposed) this.canvas.clearContext(this.canvas.contextTop);
  }

  /** Milliseconds for one synchronous full render (diagnostics: performance at high zoom/DPI). */
  timeRender(): number {
    const start = performance.now();
    this.canvas.renderAll();
    return performance.now() - start;
  }

  /** The applied view: Fabric's viewport transform and the element size (diagnostics/verification). */
  renderedView(): CanvasViewport {
    const [zoom, , , , panX, panY] = this.canvas.viewportTransform;
    return { width: this.canvas.getWidth(), height: this.canvas.getHeight(), zoom, panX, panY };
  }

  /** ID of the text being edited on the canvas, if any (diagnostics/verification). */
  editingObjectId(): string | null {
    return this.editing?.id ?? null;
  }

  /** The editable text a Fabric object stands for: a single, unlocked text object. */
  private editableText(target: FabricObject | undefined): { id: string; textbox: Textbox; model: TextObject } | null {
    if (!(target instanceof Textbox)) return null; // also excludes multi-selections
    const id = this.idOf(target);
    const model = id === null ? undefined : this.modelById.get(id);
    if (id === null || !model || model.type !== "text" || model.locked) return null;
    return { id, textbox: target, model };
  }

  /**
   * Double-click inside a selected group: enter it (select its child under
   * the pointer). Otherwise, on a single selected text: edit it, starting
   * with the word under the pointer.
   */
  private handleDoubleClick(target: FabricObject | undefined, e: TPointerEvent): void {
    if (this.disposed || this.editing || this.gesture) return;
    const leaf = target instanceof ActiveSelection ? this.canvas.searchPossibleTargets(target.getObjects(), this.canvas.getScenePoint(e)).target : target;
    const leafId = leaf ? this.idOf(leaf) : null;
    if (leafId !== null && this.options.onEnterGroup?.(leafId)) return;
    if (this.canvas.getActiveObject() !== target) return;
    if (target instanceof ImageShape && leafId !== null && this.startCrop(leafId)) return;
    const text = this.editableText(target);
    // Fabric's own double-click handler runs next and selects the word under the pointer.
    if (text) this.startEditing(text.id, text.textbox, text.model, e);
  }

  /** Enter (no modifiers) with exactly one text selected: edit it with all text selected. */
  private handleEnterKey(event: KeyboardEvent): void {
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.isComposing || event.defaultPrevented) return;
    if (this.editing || this.gesture || !isCanvasKeyTarget(event.target, this.root)) return;
    const text = this.editableText(this.canvas.getActiveObject());
    if (!text) return;
    event.preventDefault();
    this.startEditing(text.id, text.textbox, text.model);
    text.textbox.selectAll();
    text.textbox.renderCursorOrSelection();
  }

  private startEditing(id: string, textbox: Textbox, model: TextObject, e?: TPointerEvent): void {
    // `editable` is false by model default, so Fabric's own click-to-edit never
    // starts a session; it is enabled only for the duration of one.
    textbox.editable = true;
    textbox.enterEditing(e);
    const textarea = textbox.hiddenTextarea;
    this.editing = { id, textbox, base: model, cancelled: false, textarea };
    textarea?.addEventListener("blur", this.handleEditorBlur);
  }

  /**
   * Focus moved from the text to another control (Properties field, Layers,
   * toolbar, undo button...): finish editing first, so the typing is
   * committed before that control acts. Clicks on the canvas itself move
   * focus nowhere (relatedTarget null) and are handled by Fabric.
   */
  private readonly handleEditorBlur = (event: FocusEvent): void => {
    if (event.relatedTarget !== null && this.editing && !this.editing.cancelled) this.editing.textbox.exitEditing();
  };

  /** Keeps the edited text box's top-left at the model's x/y while its size changes. */
  private handleTextChanged(target: FabricObject | undefined): void {
    const session = this.editing;
    if (!session || target !== session.textbox) return;
    layoutTextbox(session.textbox, session.base);
  }

  /**
   * Fabric left editing (Escape, click elsewhere, deselection, focus moved to
   * another control). The edited text becomes one command: `text.update`, or
   * `object.delete` if the user emptied the box. Committed in a microtask,
   * outside Fabric's event handling.
   */
  private handleEditingExited(target: FabricObject | undefined): void {
    const session = this.editing;
    if (!session || target !== session.textbox) return;
    this.editing = null;
    session.textarea?.removeEventListener("blur", this.handleEditorBlur);
    session.textbox.editable = false;
    if (this.disposed || session.cancelled) return;
    const text = session.textbox.text;
    if (text === session.base.text) return;
    const command: PublicCommand =
      text.trim() === ""
        ? { operation: "object.delete", parameters: { objectIds: [session.id] } }
        : { operation: "text.update", parameters: { objectId: session.id, text } };
    queueMicrotask(() => this.commitTextEdit(session, command));
  }

  private commitTextEdit(session: TextEditSession, command: PublicCommand): void {
    if (this.disposed) return;
    // The object changed or disappeared after editing ended: the edit is stale.
    if (this.modelById.get(session.id) !== session.base) {
      this.reapplyModel([session.id]);
      return;
    }
    const status = this.options.onGestureCommitted?.(command);
    // Not applied (rejected, failed): show the model's text again.
    if (status !== "success") this.reapplyModel([session.id]);
  }

  /** Ends the editing session without committing (its object changed elsewhere). */
  private cancelEditing(): void {
    const session = this.editing;
    if (!session) return;
    session.cancelled = true;
    session.textbox.exitEditing(); // fires text:editing:exited -> handleEditingExited
  }

  private idOf(fabricObject: FabricObject): string | null {
    for (const [id, candidate] of this.fabricById) if (candidate === fabricObject) return id;
    return null;
  }

  /**
   * Members of an ActiveSelection use group-relative coordinates, so model
   * values must never be written to them while grouped. If any member matches
   * `affects`, the group is released (members return to absolute coordinates)
   * and the returned function re-creates the same selection afterwards.
   */
  private releaseGroupSelectionIf(affects: (id: string) => boolean): () => void {
    const active = this.canvas.getActiveObject();
    if (!(active instanceof ActiveSelection)) return () => {};
    const ids = this.activeObjectIds();
    if (!ids.some(affects)) return () => {};
    this.applyingModel = true;
    try {
      this.canvas.discardActiveObject();
      // Fabric hands members back their transform by decomposing a matrix, which
      // leaves float noise (e.g. scale 1.0000000000000004 on a rotated member).
      // Re-apply the model to every member, so unchanged members are exact too.
      for (const id of ids) {
        const fabricObject = this.fabricById.get(id);
        const model = this.modelById.get(id);
        if (fabricObject && model && !updateFabricObject(fabricObject, model)) this.replaceInPlace(model, fabricObject);
      }
    } finally {
      this.applyingModel = false;
    }
    return () => this.applySelection(ids.filter((id) => this.fabricById.has(id)));
  }

  /** Document object IDs currently rendered, bottom to top (diagnostics/verification). */
  renderedObjectIds(): string[] {
    const idByFabric = new Map<FabricObject, string>();
    for (const [id, fabricObject] of this.fabricById) idByFabric.set(fabricObject, id);
    return this.canvas.getObjects().flatMap((fabricObject) => {
      const id = idByFabric.get(fabricObject);
      return id === undefined ? [] : [id];
    });
  }

  /** Rendered size/position of text objects (diagnostics/verification). */
  renderedTextMetrics(): { id: string; width: number; height: number; left: number; top: number }[] {
    const metrics: { id: string; width: number; height: number; left: number; top: number }[] = [];
    for (const [id, fabricObject] of this.fabricById) {
      if (!(fabricObject instanceof Textbox)) continue;
      const { width, height } = fabricObject;
      // getCenterPoint() is absolute even while grouped (left/top would be group-relative).
      const center = fabricObject.getCenterPoint();
      metrics.push({ id, width, height, left: center.x - width / 2, top: center.y - height / 2 });
    }
    return metrics;
  }

  /** Visible handles of the active object or multi-selection (diagnostics/verification). */
  activeControls(): string[] {
    const active = this.canvas.getActiveObject();
    if (!active || !active.hasControls) return [];
    return Object.keys(active.controls).filter((key) => active.isControlVisible(key));
  }

  /** Positions of the active object's or multi-selection's visible handles, canvas-element CSS px (diagnostics). */
  activeControlPoints(): Record<string, { x: number; y: number }> {
    const active = this.canvas.getActiveObject();
    const points: Record<string, { x: number; y: number }> = {};
    for (const key of this.activeControls()) {
      const point = active?.oCoords?.[key];
      if (point) points[key] = { x: point.x, y: point.y };
    }
    return points;
  }

  /** Rendered geometry, transform and handles of every object (diagnostics/verification). */
  renderedGeometry(): RenderedGeometry[] {
    return this.renderedObjectIds().map((id) => {
      const fabricObject = this.fabricById.get(id)!;
      const center = fabricObject.getCenterPoint();
      const controls = fabricObject.hasControls
        ? Object.keys(fabricObject.controls).filter((key) => fabricObject.isControlVisible(key))
        : [];
      const controlPoints: Record<string, { x: number; y: number }> = {};
      for (const key of controls) {
        const point = fabricObject.oCoords?.[key];
        if (point) controlPoints[key] = { x: point.x, y: point.y };
      }
      return {
        id,
        centerX: center.x,
        centerY: center.y,
        width: fabricObject.width,
        height: fabricObject.height,
        angle: fabricObject.angle,
        scaleX: fabricObject.scaleX,
        scaleY: fabricObject.scaleY,
        skewX: fabricObject.skewX,
        skewY: fabricObject.skewY,
        flipX: fabricObject.flipX,
        flipY: fabricObject.flipY,
        fill: String(fabricObject.fill),
        textStyle:
          fabricObject instanceof Textbox
            ? {
                fontFamily: fabricObject.fontFamily,
                fontSize: fabricObject.fontSize,
                fontWeight: String(fabricObject.fontWeight),
                fontStyle: String(fabricObject.fontStyle),
                underline: fabricObject.underline,
                linethrough: fabricObject.linethrough,
                textAlign: fabricObject.textAlign,
                lineHeight: fabricObject.lineHeight,
                charSpacing: fabricObject.charSpacing,
              }
            : undefined,
        appearance: {
          opacity: fabricObject.opacity,
          stroke: typeof fabricObject.stroke === "string" ? fabricObject.stroke : null,
          strokeWidth: fabricObject.strokeWidth,
          strokeDashArray: fabricObject.strokeDashArray ? [...fabricObject.strokeDashArray] : null,
          cornerRadius: fabricObject instanceof Rect ? fabricObject.rx : undefined,
        },
        controls,
        controlPoints,
      };
    });
  }

  /**
   * Replaces a Fabric object whose class no longer matches the model type,
   * keeping its exact layer index (and thus document ordering).
   */
  private replaceInPlace(object: LeafObject, existing: FabricObject): void {
    const index = this.canvas.getObjects().indexOf(existing);
    this.canvas.remove(existing);
    this.fabricById.delete(object.id);
    const replacement = createFabricObject(object);
    if (!replacement) return;
    this.canvas.insertAt(index === -1 ? this.canvas.getObjects().length : index, replacement);
    this.fabricById.set(object.id, replacement);
  }

  // -------------------------------------------------------------------------
  // Text measurement (renderer -> model), race-safe
  // -------------------------------------------------------------------------

  /** Starts a new measurement pass; any pass still awaiting fonts becomes stale. */
  private scheduleTextMeasurement(): void {
    const snapshot = this.current;
    if (this.disposed || !snapshot || !this.options.onTextLayoutMeasured) return;
    const texts = flattenLeaves(snapshot.doc).filter(isText);
    if (texts.length === 0) return;
    const generation = ++this.measurementGeneration;
    void this.measureText(generation, snapshot, texts);
  }

  private isStale(generation: number, snapshot: RenderSnapshot): boolean {
    return this.disposed || generation !== this.measurementGeneration || this.current !== snapshot;
  }

  private async measureText(generation: number, snapshot: RenderSnapshot, texts: TextObject[]): Promise<void> {
    const fonts = document.fonts;
    // Load exactly the faces/unicode subsets this text needs.
    const neededLoading = texts.some((text) => !fonts.check(fontSpec(text), text.text));
    try {
      await Promise.all(texts.map((text) => fonts.load(fontSpec(text), text.text)));
    } catch {
      // Font failed to load: measure with whatever the browser falls back to.
    }

    // Text, font properties, revision or originating operation changed while
    // waiting: a newer reconcile owns measurement now. Discard.
    if (this.isStale(generation, snapshot)) return;

    if (neededLoading || this.fontsChanged) {
      this.fontsChanged = false;
      this.relayoutTextAfterFontLoad(texts);
    }

    const rendered = new Map<string, RenderedTextSize>();
    for (const text of texts) {
      const textbox = this.fabricById.get(text.id);
      // The text being edited shows uncommitted content: its size isn't the model's.
      if (textbox instanceof Textbox && textbox !== this.editing?.textbox) {
        rendered.set(text.id, { width: textbox.width, height: textbox.height });
      }
    }
    const measurements = collectTextMeasurements(texts, rendered, this.lastSentLayout);
    if (measurements.length === 0) return;

    const status = this.options.onTextLayoutMeasured?.({
      basedOnRevision: snapshot.basis.revision,
      sourceOperationId: snapshot.basis.sourceOperationId,
      measurements,
    });
    // Applied: the next reconcile measures equal sizes (nothing to resend).
    // Rejected/failed: never resend the same measurement. Skipped (stale):
    // a newer reconcile is already re-measuring against fresh state.
    if (status === "rejected" || status === "failed") {
      for (const measurement of measurements) this.lastSentLayout.set(measurement.objectId, measurementSignature(measurement));
    }
  }

  /** Fabric caches glyph widths per family; clear and re-layout after fonts load. */
  private relayoutTextAfterFontLoad(texts: TextObject[]): void {
    for (const family of new Set(texts.map((text) => text.fontFamily))) cache.clearFontCache(family);
    const textIds = new Set(texts.map((text) => text.id));
    const restoreSelection = this.releaseGroupSelectionIf((id) => textIds.has(id));
    this.applyingModel = true;
    try {
      for (const text of texts) {
        const textbox = this.fabricById.get(text.id);
        if (textbox instanceof Textbox && textbox !== this.editing?.textbox) layoutTextbox(textbox, text);
      }
    } finally {
      this.applyingModel = false;
    }
    restoreSelection();
    this.canvas.requestRenderAll();
  }

  private readonly handleFontsLoaded = (): void => {
    if (this.disposed) return;
    this.fontsChanged = true;
    this.scheduleTextMeasurement();
  };

  // -------------------------------------------------------------------------
  // Viewport & lifecycle
  // -------------------------------------------------------------------------

  /**
   * Sizes the canvas element (CSS px; Fabric multiplies the backstore by the
   * device pixel ratio) to the workspace and sets zoom and pan via the
   * viewport transform only (document coordinates are never scaled).
   */
  setViewport(viewport: CanvasViewport): void {
    if (this.disposed || viewport.width <= 0 || viewport.height <= 0 || viewport.zoom <= 0) return;
    const previous = this.viewport;
    this.viewport = viewport;
    if (!previous || previous.width !== viewport.width || previous.height !== viewport.height) {
      this.canvas.setDimensions({ width: viewport.width, height: viewport.height });
    }
    this.canvas.setViewportTransform([viewport.zoom, 0, 0, viewport.zoom, viewport.panX, viewport.panY]);
    this.canvas.requestRenderAll();
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    this.measurementGeneration += 1; // invalidate any pending measurement
    this.cancelEditing(); // unmounting mid-edit commits nothing
    this.cancelCrop(); // likewise for a crop in progress
    document.fonts.removeEventListener("loadingdone", this.handleFontsLoaded);
    window.removeEventListener("keydown", this.handleKeyDown, true);
    for (const dispose of this.fabricListeners.splice(0)) dispose();
    this.gesture = null;
    this.canvas.off("selection:created", this.handleFabricSelection);
    this.canvas.off("selection:updated", this.handleFabricSelection);
    this.canvas.off("selection:cleared", this.handleFabricSelection);
    this.dprQuery?.removeEventListener("change", this.handleDevicePixelRatioChange);
    this.dprQuery = null;
    this.fabricById.clear();
    this.modelById.clear();
    this.lastSentLayout.clear();
    this.current = null;
    this.root.remove(); // detach immediately so a replacement adapter never overlaps
    await this.canvas.dispose();
  }

  /** Fabric reads devicePixelRatio only in setDimensions; re-apply when it changes. */
  private watchDevicePixelRatio(): void {
    this.dprQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    this.dprQuery.addEventListener("change", this.handleDevicePixelRatioChange, { once: true });
  }

  private readonly handleDevicePixelRatioChange = (): void => {
    if (this.disposed) return;
    if (this.viewport) {
      // Same CSS size, new density: setDimensions re-reads devicePixelRatio for the backing store.
      this.canvas.setDimensions({ width: this.viewport.width, height: this.viewport.height });
      this.canvas.requestRenderAll();
    }
    this.watchDevicePixelRatio();
  };
}
