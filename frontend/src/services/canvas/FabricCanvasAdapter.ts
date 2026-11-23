import { ActiveSelection, cache, Canvas, Textbox, type FabricObject } from "fabric";
import type { CommandStatus, TextSyncLayoutParams } from "../../features/commands/types";
import type { CanvasDocument, CanvasObject, TextObject } from "../../types/document";
import type { Viewport } from "../../utils/viewport";
import { fontSpec, INTERACTION_PROPS, SELECTION_ACCENT } from "./fabricProps";
import { createFabricObject, layoutTextbox, updateFabricObject } from "./objectMapping";
import { collectTextMeasurements, measurementSignature, type RenderedTextSize } from "./textMeasurement";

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
   * Shift+click, marquee, click on empty canvas). Never called for selection
   * changes the adapter applies itself (`applySelection`, reconcile).
   */
  onSelectionChanged?: (ids: string[]) => void;
}

/** Multi-selection: movable/deletable later (VC-004b/d); never resized or rotated as a group. */
const GROUP_SELECTION_PROPS = { ...INTERACTION_PROPS, hasControls: false } as const;

const sameIds = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id, i) => id === b[i]);

interface RenderSnapshot {
  doc: CanvasDocument;
  basis: RenderBasis;
}

const isText = (object: CanvasObject): object is TextObject => object.type === "text";

/**
 * The only bridge between the document model and Fabric.js.
 * Model -> canvas: `reconcile()` diffs the document by object ID and updates
 * Fabric. Fabric objects are never treated as the document. Renderer-derived
 * text layout flows back only as `text.sync_layout` measurements tagged with
 * the rendered revision/operation. Selection syncs both ways by document ID;
 * gestures (VC-004b/c) will respect `isApplyingModel`.
 */
export class FabricCanvasAdapter {
  private readonly root: HTMLDivElement;
  private readonly canvas: Canvas;
  private readonly options: FabricCanvasAdapterOptions;
  private readonly fabricById = new Map<string, FabricObject>();
  private readonly modelById = new Map<string, CanvasObject>();
  /** objectId -> signature of the last measurement that should not be resent. */
  private readonly lastSentLayout = new Map<string, string>();
  private current: RenderSnapshot | null = null;
  private measurementGeneration = 0;
  private fontsChanged = false;
  private viewport: Viewport | null = null;
  private dprQuery: MediaQueryList | null = null;
  private applyingModel = false;
  private disposed = false;

  constructor(host: HTMLElement, options: FabricCanvasAdapterOptions = {}) {
    this.options = options;
    // Own root element per adapter: StrictMode/HMR can mount a new adapter
    // while the previous one is still disposing asynchronously.
    this.root = document.createElement("div");
    const element = document.createElement("canvas");
    this.root.appendChild(element);
    host.appendChild(this.root);

    this.canvas = new Canvas(element, {
      selection: true, // marquee + Shift+click (selectionKey) multi-selection
      selectionColor: "rgba(99, 102, 241, 0.08)",
      selectionBorderColor: SELECTION_ACCENT,
      selectionLineWidth: 1,
      preserveObjectStacking: true,
      renderOnAddRemove: false,
      enableRetinaScaling: true,
    });
    this.canvas.on("selection:created", this.handleFabricSelection);
    this.canvas.on("selection:updated", this.handleFabricSelection);
    this.canvas.on("selection:cleared", this.handleFabricSelection);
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
    const restoreSelection = this.releaseGroupSelectionIf((id) => {
      const next = doc.objects.find((object) => object.id === id);
      return next === undefined || next !== this.modelById.get(id);
    });
    this.applyingModel = true;
    try {
      this.canvas.backgroundColor = doc.background;

      const present = new Set<string>();
      for (const object of doc.objects) {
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

      // Layer order follows the document array (index 0 = bottom).
      let index = 0;
      for (const object of doc.objects) {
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
    const wanted = this.renderedObjectIds().filter((id) => ids.includes(id));
    if (sameIds(this.activeObjectIds(), wanted)) return;
    const objects = wanted.map((id) => this.fabricById.get(id)!);

    this.applyingModel = true;
    try {
      this.canvas.discardActiveObject();
      if (objects.length === 1) {
        this.canvas.setActiveObject(objects[0]);
      } else if (objects.length > 1) {
        const group = new ActiveSelection(objects, { canvas: this.canvas });
        group.set(GROUP_SELECTION_PROPS);
        this.canvas.setActiveObject(group);
      }
    } finally {
      this.applyingModel = false;
    }
    this.canvas.requestRenderAll();
  }

  private readonly handleFabricSelection = (): void => {
    const active = this.canvas.getActiveObject();
    if (active instanceof ActiveSelection) active.set(GROUP_SELECTION_PROPS);
    if (this.applyingModel || this.disposed) return;
    this.options.onSelectionChanged?.(this.activeObjectIds());
  };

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
      metrics.push({ id, width, height, left: fabricObject.left - width / 2, top: fabricObject.top - height / 2 });
    }
    return metrics;
  }

  /**
   * Replaces a Fabric object whose class no longer matches the model type,
   * keeping its exact layer index (and thus document ordering).
   */
  private replaceInPlace(object: CanvasObject, existing: FabricObject): void {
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
    const texts = snapshot.doc.objects.filter(isText);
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
      if (textbox instanceof Textbox) rendered.set(text.id, { width: textbox.width, height: textbox.height });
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
        if (textbox instanceof Textbox) layoutTextbox(textbox, text);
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
   * device pixel ratio) and sets zoom via the viewport transform only.
   */
  setViewport(viewport: Viewport): void {
    if (this.disposed || viewport.width <= 0 || viewport.height <= 0) return;
    this.viewport = viewport;
    this.canvas.setDimensions({ width: viewport.width, height: viewport.height });
    this.canvas.setViewportTransform([viewport.scale, 0, 0, viewport.scale, 0, 0]);
    this.canvas.requestRenderAll();
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    this.measurementGeneration += 1; // invalidate any pending measurement
    document.fonts.removeEventListener("loadingdone", this.handleFontsLoaded);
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
    if (this.viewport) this.setViewport(this.viewport);
    this.watchDevicePixelRatio();
  };
}
