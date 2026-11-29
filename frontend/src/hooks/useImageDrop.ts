import { useEffect, type RefObject } from "react";
import { insertAsset, uploadFiles } from "../features/images/imageActions";
import { insertIcon } from "../features/icons/iconActions";
import { useViewportStore } from "../store/viewportStore";
import { viewToDoc } from "../utils/viewport";
import { isEditableTarget } from "./editableTarget";

/** Drag data type of an Uploads thumbnail (its asset ID). */
export const ASSET_DRAG_TYPE = "application/x-voicecanvas-asset";
/** Drag data type of an Icons panel entry (its library name); same value as the panel's. */
const ICON_DRAG_TYPE = "application/x-voicecanvas-icon";

/**
 * Images and icons onto the canvas: files dropped from the device (uploaded
 * and placed at the drop point), Uploads thumbnails and Icons panel entries
 * dropped on it (inserted there), and
 * Ctrl/Cmd+V with an image on the clipboard (uploaded, centered). Pasting
 * into a text field is left alone.
 */
export function useImageDrop(workspace: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const element = workspace.current;
    if (!element) return;
    const docPoint = (event: DragEvent) => {
      const { view } = useViewportStore.getState();
      if (!view) return undefined;
      const rect = element.getBoundingClientRect();
      return viewToDoc(view, { x: event.clientX - rect.left, y: event.clientY - rect.top });
    };
    const carriesImage = (event: DragEvent) => {
      const types = Array.from(event.dataTransfer?.types ?? []);
      return types.includes(ASSET_DRAG_TYPE) || types.includes(ICON_DRAG_TYPE) || types.includes("Files");
    };
    const onDragOver = (event: DragEvent) => {
      if (!carriesImage(event)) return;
      event.preventDefault(); // allow the drop
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    };
    const onDrop = (event: DragEvent) => {
      if (!carriesImage(event) || !event.dataTransfer) return;
      event.preventDefault();
      const at = docPoint(event);
      const iconName = event.dataTransfer.getData(ICON_DRAG_TYPE);
      if (iconName) {
        void insertIcon(iconName, at);
        return;
      }
      const assetId = event.dataTransfer.getData(ASSET_DRAG_TYPE);
      if (assetId) {
        insertAsset(assetId, at);
        return;
      }
      const files = Array.from(event.dataTransfer.files);
      if (files.length > 0) void uploadFiles(files, at);
    };
    const onPaste = (event: ClipboardEvent) => {
      if (isEditableTarget(event.target)) return;
      const files = Array.from(event.clipboardData?.items ?? [])
        .filter((item) => item.kind === "file" && item.type.startsWith("image/"))
        .map((item) => item.getAsFile())
        .filter((file): file is File => file !== null);
      if (files.length === 0) return;
      event.preventDefault();
      void uploadFiles(files.slice(0, 1));
    };
    element.addEventListener("dragover", onDragOver);
    element.addEventListener("drop", onDrop);
    window.addEventListener("paste", onPaste);
    return () => {
      element.removeEventListener("dragover", onDragOver);
      element.removeEventListener("drop", onDrop);
      window.removeEventListener("paste", onPaste);
    };
  }, [workspace]);
}
