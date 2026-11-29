import { create } from "zustand";
import type { CanvasDocument } from "../../types/document";
import { useEditorStore } from "../../store/editorStore";
import { saveBlob, type PickerType } from "../persistence/fileAccess";
import { safeFileBase } from "../persistence/projectFile";
import { useProjectMessage } from "../persistence/projectActions";

/*
 * Export (EX-14): writes the page as a PNG, JPG or SVG file. Reading the
 * document is all it does: it isn't an edit, so it never goes through the
 * command engine, never enters undo history and doesn't change the save
 * status. The drawing itself is done by a renderer the UI passes in (the
 * Fabric scene lives in services/canvas; this module stays Fabric-free).
 */

export type ExportFormat = "png" | "jpeg" | "svg";
export const EXPORT_SCALES = [1, 2, 3] as const;
export type ExportScale = (typeof EXPORT_SCALES)[number];

export interface ExportOptions {
  format: ExportFormat;
  /** PNG/JPG: output pixels per page pixel. */
  scale: ExportScale;
  /** PNG only: no background. */
  transparent: boolean;
}

/** Draws a document into a file's contents. */
export interface ExportRenderer {
  raster(doc: CanvasDocument, options: { format: "png" | "jpeg"; scale: number; transparent: boolean }): Promise<Blob>;
  svg(doc: CanvasDocument): Promise<string>;
}

/** Writes a finished file (the system Save dialog or a download); swappable in tests. */
export type ExportSaver = (blob: Blob, name: string, type: PickerType) => Promise<{ kind: "saved" | "cancelled" }>;

const FILE_TYPES: Record<ExportFormat, { extension: string; mime: string; description: string }> = {
  png: { extension: ".png", mime: "image/png", description: "PNG image" },
  jpeg: { extension: ".jpg", mime: "image/jpeg", description: "JPG image" },
  svg: { extension: ".svg", mime: "image/svg+xml", description: "SVG image" },
};

/** The export's file name, after the project (`Spring poster.png`). */
export function exportFileName(projectName: string, format: ExportFormat): string {
  return `${safeFileBase(projectName)}${FILE_TYPES[format].extension}`;
}

/** Output size in pixels for a raster export. */
export function exportPixelSize(doc: Pick<CanvasDocument, "width" | "height">, scale: number): { width: number; height: number } {
  return { width: Math.round(doc.width * scale), height: Math.round(doc.height * scale) };
}

export type ExportResult = { status: "success" | "cancelled" } | { status: "rejected"; message: string };

export const EXPORT_FAILED = "The export couldn't be created.";

/** Exports the current page. Problems are shown under the header, like Save's. */
export async function exportDesign(options: ExportOptions, renderer: ExportRenderer, save: ExportSaver = saveBlob): Promise<ExportResult> {
  const { document } = useEditorStore.getState();
  const type = FILE_TYPES[options.format];
  let blob: Blob;
  try {
    blob =
      options.format === "svg"
        ? new Blob([await renderer.svg(document)], { type: type.mime })
        : await renderer.raster(document, { format: options.format, scale: options.scale, transparent: options.format === "png" && options.transparent });
  } catch {
    useProjectMessage.setState({ message: EXPORT_FAILED });
    return { status: "rejected", message: EXPORT_FAILED };
  }
  try {
    const outcome = await save(blob, exportFileName(document.name, options.format), { description: type.description, accept: { [type.mime]: [type.extension] } });
    if (outcome.kind === "cancelled") return { status: "cancelled" };
  } catch {
    useProjectMessage.setState({ message: "The export couldn't be saved. Try another location." });
    return { status: "rejected", message: "The export couldn't be saved. Try another location." };
  }
  useProjectMessage.setState({ message: null });
  return { status: "success" };
}

/** Whether the Export panel is open (UI state; the shortcut and the header button toggle it). */
export const useExportPanel = create<{ open: boolean }>()(() => ({ open: false }));
export const setExportPanelOpen = (open: boolean) => useExportPanel.setState({ open });
export const toggleExportPanel = () => useExportPanel.setState((state) => ({ open: !state.open }));
