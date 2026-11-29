import type { CanvasViewport, FabricCanvasAdapter, RenderedGeometry } from "./FabricCanvasAdapter";

/** Read-only diagnostics exposed in development builds only (stripped from production). */
export interface VoiceCanvasDebugHook {
  renderedObjectIds(): string[];
  renderedTextMetrics(): { id: string; width: number; height: number; left: number; top: number }[];
  activeObjectIds(): string[];
  gestureActive(): boolean;
  editingObjectId(): string | null;
  /** Element size and view (client = doc * zoom + pan, canvas-element CSS px). */
  view(): CanvasViewport;
  /** Milliseconds for one synchronous full render. */
  timeRender(): number;
  renderedGeometry(): RenderedGeometry[];
  activeControls(): string[];
  activeControlPoints(): Record<string, { x: number; y: number }>;
  /** Snap guides currently drawn (document px). */
  snapGuides(): { x: number[]; y: number[] };
  /** The crop session (EX-12b), or null. */
  cropSession(): ReturnType<FabricCanvasAdapter["cropSession"]>;
  /** Canvas-element CSS px of the crop frame's handles, or null. */
  cropHandlePoints(): Record<string, { x: number; y: number }> | null;
}

declare global {
  interface Window {
    __voicecanvasDebug__?: VoiceCanvasDebugHook;
  }
}

/** Exposes the live adapter's rendered state in dev; returns a cleanup function. */
export function exposeAdapterInDev(adapter: FabricCanvasAdapter): () => void {
  if (!import.meta.env.DEV) return () => {};
  const hook: VoiceCanvasDebugHook = {
    renderedObjectIds: () => adapter.renderedObjectIds(),
    renderedTextMetrics: () => adapter.renderedTextMetrics(),
    activeObjectIds: () => adapter.activeObjectIds(),
    gestureActive: () => adapter.isGestureActive(),
    editingObjectId: () => adapter.editingObjectId(),
    view: () => adapter.renderedView(),
    timeRender: () => adapter.timeRender(),
    renderedGeometry: () => adapter.renderedGeometry(),
    activeControls: () => adapter.activeControls(),
    activeControlPoints: () => adapter.activeControlPoints(),
    snapGuides: () => adapter.snapGuides(),
    cropSession: () => adapter.cropSession(),
    cropHandlePoints: () => adapter.cropHandlePoints(),
  };
  window.__voicecanvasDebug__ = hook;
  return () => {
    if (window.__voicecanvasDebug__ === hook) delete window.__voicecanvasDebug__;
  };
}
