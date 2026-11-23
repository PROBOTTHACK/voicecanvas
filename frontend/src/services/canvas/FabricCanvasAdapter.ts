import { Canvas, type FabricObject } from "fabric";
import type { CanvasDocument, CanvasObject } from "../../types/document";
import type { Viewport } from "../../utils/viewport";
import { createFabricObject, updateFabricObject } from "./objectMapping";

/**
 * The only bridge between the document model and Fabric.js.
 * Model -> canvas: `reconcile()` diffs the document by object ID and updates
 * Fabric. Fabric objects are never treated as the document. Canvas -> model
 * (gesture sync) arrives in VC-004 and will respect `isApplyingModel`.
 */
export class FabricCanvasAdapter {
  private readonly root: HTMLDivElement;
  private readonly canvas: Canvas;
  private readonly fabricById = new Map<string, FabricObject>();
  private readonly modelById = new Map<string, CanvasObject>();
  private viewport: Viewport | null = null;
  private dprQuery: MediaQueryList | null = null;
  private applyingModel = false;
  private disposed = false;

  constructor(host: HTMLElement) {
    // Own root element per adapter: StrictMode/HMR can mount a new adapter
    // while the previous one is still disposing asynchronously.
    this.root = document.createElement("div");
    const element = document.createElement("canvas");
    this.root.appendChild(element);
    host.appendChild(this.root);

    this.canvas = new Canvas(element, {
      selection: false, // interaction is enabled with model sync in VC-004
      preserveObjectStacking: true,
      renderOnAddRemove: false,
      enableRetinaScaling: true,
    });
    this.watchDevicePixelRatio();
  }

  /** True while the adapter itself is writing to Fabric (event handlers must ignore). */
  get isApplyingModel(): boolean {
    return this.applyingModel;
  }

  /** Brings the Fabric scene in line with the document. Idempotent. */
  reconcile(doc: CanvasDocument): void {
    if (this.disposed) return;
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
    this.canvas.requestRenderAll();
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
    this.dprQuery?.removeEventListener("change", this.handleDevicePixelRatioChange);
    this.dprQuery = null;
    this.fabricById.clear();
    this.modelById.clear();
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
