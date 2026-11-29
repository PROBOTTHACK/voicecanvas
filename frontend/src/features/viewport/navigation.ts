import { useEditorStore } from "../../store/editorStore";
import { useViewportStore, type ViewMode } from "../../store/viewportStore";
import type { Size } from "../../utils/fitScale";
import { clampPan, fitView, panBy, recenter, stepZoom, zoomAt, type Point, type View } from "../../utils/viewport";

/*
 * Viewport navigation: fit, 100%, zoom steps, zoom at a point, pan. Pure view
 * math lives in `utils/viewport.ts`; this module is the only writer of the
 * viewport store. None of it touches the document or the undo history.
 */

const docSize = (): Size => {
  const { width, height } = useEditorStore.getState().document;
  return { width, height };
};

const center = (container: Size): Point => ({ x: container.width / 2, y: container.height / 2 });

function commit(view: View, mode: ViewMode): void {
  const { container } = useViewportStore.getState();
  useViewportStore.setState({ view: clampPan(view, container, docSize()), mode });
}

/** The workspace was (re)measured. Fit mode re-fits; manual mode keeps the zoom and the center point. */
export function setContainerSize(size: Size): void {
  const next = { width: Math.floor(size.width), height: Math.floor(size.height) };
  const { container, mode, view } = useViewportStore.getState();
  if (next.width === container.width && next.height === container.height) return;
  if (mode === "fit" || !view) {
    useViewportStore.setState({ container: next, view: fitView(next, docSize()), mode: "fit" });
    return;
  }
  useViewportStore.setState({ container: next, view: clampPan(recenter(view, container, next), next, docSize()) });
}

/**
 * Re-fits the view whenever the page size changes (resize, its undo/redo,
 * opening another project). Returns the unsubscribe function.
 */
export function followPageSize(): () => void {
  return useEditorStore.subscribe((state, previous) => {
    const { width, height } = state.document;
    if (width === previous.document.width && height === previous.document.height) return;
    if (useViewportStore.getState().container.width > 0) fitToScreen();
  });
}

/** Shift+1 / Fit button. */
export function fitToScreen(): void {
  const { container } = useViewportStore.getState();
  useViewportStore.setState({ view: fitView(container, docSize()), mode: "fit" });
}

/** Shift+0 / 100% button: actual size, keeping the document point at the center of the view. */
export function zoomToActualSize(): void {
  const { view, container } = useViewportStore.getState();
  if (view) commit(zoomAt(view, 1, center(container)), "manual");
}

/** Ctrl/Cmd +/− and the zoom buttons: next preset, about the center of the view. */
export function zoomStep(direction: 1 | -1): void {
  const { view, container } = useViewportStore.getState();
  if (view) commit(zoomAt(view, stepZoom(view.zoom, direction), center(container)), "manual");
}

/** Ctrl/Cmd+wheel or pinch: multiply the zoom, keeping the document point under `anchor` (canvas-element px) fixed. */
export function zoomAtPoint(factor: number, anchor: Point): void {
  const { view } = useViewportStore.getState();
  if (view) commit(zoomAt(view, view.zoom * factor, anchor), "manual");
}

/** Wheel or drag pan by a screen delta (CSS px). */
export function panView(dx: number, dy: number): void {
  const { view } = useViewportStore.getState();
  if (view && (dx !== 0 || dy !== 0)) commit(panBy(view, dx, dy), "manual");
}
