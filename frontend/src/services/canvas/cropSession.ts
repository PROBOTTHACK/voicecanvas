import type { FabricObject } from "fabric";
import type { CropRect, ImageAsset, ImageObject } from "../../types/document";
import { clampCrop, cropForFrame, currentCrop, exactBoxForCrop, fullCrop } from "../../features/images/cropGeometry";
import { INTERACTION_PROPS, SELECTION_ACCENT } from "./fabricProps";
import type { PageCanvas } from "./pageCanvas";
import { CropFrame, ImageShape } from "./shapes";

/*
 * On-canvas cropping of one image (EX-12b). While it lasts, the image's own
 * Fabric object is hidden and two temporary objects (never in the document)
 * take its place: a faded ghost of the whole original image, and a crop
 * frame over the kept part, with resize handles and no rotation. The frame
 * draws the part of the original under it live. Moves are clamped inside
 * the ghost as they happen; resizes are clipped to it when released. The
 * result is one crop rectangle in source px (`crop()`), which the adapter
 * sends as one `image.crop`. All math is in `features/images/cropGeometry`.
 */

/** How strongly the cropped-away part of the image shows while cropping. */
export const GHOST_OPACITY = 0.35;

const boxCenter = (box: { x: number; y: number; width: number; height: number }) => ({ left: box.x + box.width / 2, top: box.y + box.height / 2 });

export class CropSession {
  readonly ghost: ImageShape;
  readonly frame: CropFrame;
  readonly image: ImageObject;
  readonly asset: ImageAsset;
  private readonly canvas: PageCanvas;
  private readonly target: FabricObject;

  constructor(canvas: PageCanvas, image: ImageObject, asset: ImageAsset, target: FabricObject) {
    this.canvas = canvas;
    this.image = image;
    this.asset = asset;
    this.target = target;
    const common = {
      originX: "center" as const,
      originY: "center" as const,
      angle: image.rotation,
      flipX: image.flipX ?? false,
      flipY: image.flipY ?? false,
      fill: null,
      stroke: null,
      strokeWidth: 0,
      assetId: image.assetId,
      objectCaching: false,
    };
    const full = exactBoxForCrop(image, asset, fullCrop(asset));
    const ghostProps = {
      ...common,
      ...boxCenter(full),
      width: full.width,
      height: full.height,
      crop: null,
      opacity: GHOST_OPACITY * image.opacity,
      selectable: false,
      evented: false,
    };
    this.ghost = new ImageShape(ghostProps);
    const frameProps = {
      ...INTERACTION_PROPS,
      ...common,
      left: image.x + image.width / 2,
      top: image.y + image.height / 2,
      width: image.width,
      height: image.height,
      crop: null,
      opacity: image.opacity,
      borderColor: SELECTION_ACCENT,
      lockRotation: true,
      hasControls: true,
    };
    this.frame = new CropFrame(frameProps);
    this.frame.sourceFor = () => this.crop("resize");
    this.frame.setControlsVisibility({ mtr: false });
  }

  /** Shows the session: hides the image, adds the ghost and the frame (on top), selects the frame. */
  open(): void {
    this.target.set("visible", false);
    this.canvas.add(this.ghost, this.frame);
    this.canvas.setActiveObject(this.frame);
  }

  /** Removes the temporary objects and shows the image again. */
  close(): void {
    this.canvas.remove(this.ghost, this.frame);
    this.target.set("visible", this.image.visible);
  }

  /** The crop the frame stands for now, kept inside the image. */
  crop(mode: "move" | "resize"): CropRect {
    const center = this.frame.getCenterPoint();
    const raw = cropForFrame(this.image, this.asset, {
      cx: center.x,
      cy: center.y,
      width: this.frame.width * this.frame.scaleX,
      height: this.frame.height * this.frame.scaleY,
    });
    return clampCrop(raw, this.asset, mode);
  }

  /** Puts the frame exactly over `crop` (scale 1). */
  private placeFrame(crop: CropRect): void {
    const box = exactBoxForCrop(this.image, this.asset, crop);
    this.frame.set({ ...boxCenter(box), width: box.width, height: box.height, scaleX: 1, scaleY: 1 });
    this.frame.setCoords();
  }

  /** During a drag of the frame: keep it inside the image (size kept). */
  clampMove(): void {
    this.placeFrame(this.crop("move"));
  }

  /** After any frame gesture: fold the scale into the size and clip the frame to the image. */
  settle(): void {
    this.placeFrame(this.crop("resize"));
  }

  /** The crop the session started with (for diagnostics). */
  initialCrop(): CropRect {
    return currentCrop(this.image, this.asset);
  }
}
