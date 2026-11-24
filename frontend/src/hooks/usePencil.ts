import { useEffect, type RefObject } from "react";
import type { Vertex } from "../features/document/pathGeometry";
import { commitStroke } from "../features/tools/tools";
import type { FabricCanvasAdapter } from "../services/canvas/FabricCanvasAdapter";
import { useToolStore } from "../store/toolStore";
import { useViewportStore } from "../store/viewportStore";
import { viewToDoc } from "../utils/viewport";

interface PencilRefs {
  /** The element containing the canvas (strokes are captured here before Fabric sees them). */
  host: RefObject<HTMLElement | null>;
  adapter: RefObject<FabricCanvasAdapter | null>;
}

/**
 * Pencil tool input. While the Pencil tool is active, a left-button press on
 * the canvas starts a stroke: the press is consumed in the capture phase (its
 * default prevented, so Fabric never sees it), points are recorded in document
 * coordinates (exact at any zoom/pan, with coalesced events for fast moves), a
 * live preview is drawn, and the release commits one `shape.create`. Pointer
 * capture finishes the stroke even when released outside the workspace.
 * Escape mid-stroke, a lost pointer capture or the window losing focus cancel
 * it. A press already taken by panning (Space or middle button) is ignored.
 */
export function usePencil({ host, adapter }: PencilRefs): void {
  useEffect(() => {
    const hostEl = host.current;
    if (!hostEl) return;
    let stroke: { pointerId: number; points: Vertex[] } | null = null;

    const toDoc = (event: PointerEvent): Vertex | null => {
      const { view } = useViewportStore.getState();
      if (!view) return null;
      const rect = hostEl.getBoundingClientRect();
      const p = viewToDoc(view, { x: event.clientX - rect.left, y: event.clientY - rect.top });
      return [p.x, p.y];
    };
    const preview = () => {
      const { pencil } = useToolStore.getState();
      if (stroke) adapter.current?.drawStrokePreview(stroke.points, pencil.stroke, pencil.strokeWidth);
    };
    const cancel = () => {
      if (!stroke) return;
      const { pointerId } = stroke;
      stroke = null;
      if (hostEl.hasPointerCapture(pointerId)) hostEl.releasePointerCapture(pointerId);
      adapter.current?.clearStrokePreview();
    };

    const onPointerDown = (event: PointerEvent) => {
      if (event.defaultPrevented || event.button !== 0 || stroke || useToolStore.getState().tool !== "pencil") return;
      const point = toDoc(event);
      if (!point) return;
      event.preventDefault(); // Fabric never sees a drawing press
      event.stopPropagation();
      stroke = { pointerId: event.pointerId, points: [point] };
      hostEl.setPointerCapture(event.pointerId);
      preview();
    };
    const onPointerMove = (event: PointerEvent) => {
      if (!stroke || event.pointerId !== stroke.pointerId) return;
      const events = typeof event.getCoalescedEvents === "function" ? event.getCoalescedEvents() : [];
      for (const sample of events.length > 0 ? events : [event]) {
        const point = toDoc(sample);
        if (point) stroke.points.push(point);
      }
      preview();
    };
    const onPointerUp = (event: PointerEvent) => {
      if (!stroke || event.pointerId !== stroke.pointerId) return;
      const { points } = stroke;
      cancel(); // ends capture and clears the preview
      commitStroke(points);
    };
    const onLostCapture = (event: PointerEvent) => {
      if (stroke && event.pointerId === stroke.pointerId) cancel();
    };
    // Capture phase on window: runs before the editor's Escape shortcut (which then sees defaultPrevented).
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && stroke) {
        event.preventDefault();
        cancel();
      }
    };

    hostEl.addEventListener("pointerdown", onPointerDown, true);
    hostEl.addEventListener("pointermove", onPointerMove);
    hostEl.addEventListener("pointerup", onPointerUp);
    hostEl.addEventListener("pointercancel", onLostCapture);
    hostEl.addEventListener("lostpointercapture", onLostCapture);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("blur", cancel);
    return () => {
      cancel();
      hostEl.removeEventListener("pointerdown", onPointerDown, true);
      hostEl.removeEventListener("pointermove", onPointerMove);
      hostEl.removeEventListener("pointerup", onPointerUp);
      hostEl.removeEventListener("pointercancel", onLostCapture);
      hostEl.removeEventListener("lostpointercapture", onLostCapture);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("blur", cancel);
    };
  }, [host, adapter]);
}
