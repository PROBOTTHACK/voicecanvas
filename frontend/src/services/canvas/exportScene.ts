import { StaticCanvas } from "fabric";
import { visibleLeaves } from "../../features/document/tree";
import type { CanvasDocument, TextObject } from "../../types/document";
import { fontSpec } from "./fabricProps";
import { imagesReady } from "./imageCache";
import { createFabricObject } from "./objectMapping";
import { embeddedFontFaces } from "./svgFonts";

/*
 * Export (EX-14): the page drawn from the document model, never a screenshot
 * of the editor. An offscreen StaticCanvas of page size gets the same Fabric
 * objects the editor renders (`createFabricObject`), so the file looks like
 * the canvas, without the viewport, selection, guides or crop frame. Hidden
 * objects are left out; anything past the page edge is cut off.
 */

export type RasterFormat = "png" | "jpeg";

export interface RasterOptions {
  format: RasterFormat;
  /** Output pixels per document pixel (1 = page size). */
  scale: number;
  /** PNG only: leave the background out (alpha 0). */
  transparent: boolean;
}

const JPEG_QUALITY = 0.92;

/** Waits for the fonts and images the visible page needs (as the editor does before measuring). */
async function pageReady(doc: CanvasDocument): Promise<void> {
  const leaves = visibleLeaves(doc);
  const texts = leaves.filter((leaf): leaf is TextObject => leaf.type === "text");
  const images = leaves.flatMap((leaf) => (leaf.type === "image" ? [leaf.assetId] : []));
  await Promise.all([
    ...texts.map((text) => document.fonts.load(fontSpec(text), text.text).catch(() => [])),
    imagesReady(doc.assets, images),
  ]);
}

/** Builds the page scene; the caller disposes of it. */
function buildScene(doc: CanvasDocument, background: boolean): StaticCanvas {
  const element = document.createElement("canvas");
  const canvas = new StaticCanvas(element, {
    width: doc.width,
    height: doc.height,
    enableRetinaScaling: false,
    renderOnAddRemove: false,
    backgroundColor: background ? doc.background : "",
  });
  for (const leaf of visibleLeaves(doc)) {
    const object = createFabricObject(leaf);
    if (object) canvas.add(object);
  }
  return canvas;
}

/** The page as a PNG or JPG image (JPG is always opaque). */
export async function exportRaster(doc: CanvasDocument, { format, scale, transparent }: RasterOptions): Promise<Blob> {
  await pageReady(doc);
  const canvas = buildScene(doc, format === "jpeg" || !transparent);
  try {
    canvas.renderAll();
    const blob = await canvas.toBlob({ format, multiplier: scale, quality: JPEG_QUALITY, enableRetinaScaling: false });
    if (!blob) throw new Error("The browser couldn't encode the image.");
    return blob;
  } finally {
    void canvas.dispose();
  }
}

/** The page as SVG text: vectors stay vectors, images and the fonts in use are embedded. */
export async function exportSvg(doc: CanvasDocument): Promise<string> {
  await pageReady(doc);
  const canvas = buildScene(doc, true);
  try {
    const svg = canvas.toSVG({ width: String(doc.width), height: String(doc.height), viewBox: { x: 0, y: 0, width: doc.width, height: doc.height } });
    const texts = visibleLeaves(doc).filter((leaf): leaf is TextObject => leaf.type === "text");
    const fontCss = await embeddedFontFaces(texts);
    return fontCss ? svg.replace("<defs>\n", `<defs>\n<style type="text/css"><![CDATA[\n${fontCss}\n]]></style>\n`) : svg;
  } finally {
    void canvas.dispose();
  }
}
