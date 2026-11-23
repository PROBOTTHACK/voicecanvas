import { useEffect, useRef } from "react";
import { useElementSize } from "../../hooks/useElementSize";
import {
  commitCanvasGesture,
  needsReconcile,
  needsSelectionSync,
  renderBasisOf,
  selectFromCanvas,
  syncTextLayout,
} from "../../services/canvas/canvasStoreBridge";
import { exposeAdapterInDev } from "../../services/canvas/devHooks";
import { FabricCanvasAdapter } from "../../services/canvas/FabricCanvasAdapter";
import { selectDocument, useEditorStore } from "../../store/editorStore";
import { computeViewport, zoomPercent } from "../../utils/viewport";

const STAGE_PADDING = 48;

/**
 * Central workspace. Owns the Fabric adapter's lifecycle only; all rendering
 * logic lives in the adapter. One `viewport.scale` drives both the Fabric
 * zoom and the zoom label.
 */
export function CanvasStage() {
  const document = useEditorStore(selectDocument);
  const { ref, size } = useElementSize<HTMLDivElement>();
  const hostRef = useRef<HTMLDivElement>(null);
  const adapterRef = useRef<FabricCanvasAdapter | null>(null);
  const viewport = computeViewport(size, document, STAGE_PADDING);
  const { scale, width, height } = viewport;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const adapter = new FabricCanvasAdapter(host, {
      onTextLayoutMeasured: syncTextLayout,
      onSelectionChanged: selectFromCanvas,
      onGestureCommitted: commitCanvasGesture,
    });
    adapterRef.current = adapter;
    const initial = useEditorStore.getState();
    adapter.reconcile(initial.document, renderBasisOf(initial));
    adapter.applySelection(initial.selectedObjectIds);
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      const reconciled = needsReconcile(state, previous);
      if (reconciled) adapter.reconcile(state.document, renderBasisOf(state));
      // Document first, then selection (the selected objects must exist on the canvas).
      if (needsSelectionSync(state, previous, reconciled)) adapter.applySelection(state.selectedObjectIds);
    });
    const removeDevHook = exposeAdapterInDev(adapter);
    return () => {
      removeDevHook();
      unsubscribe();
      adapterRef.current = null;
      void adapter.dispose();
    };
  }, []);

  useEffect(() => {
    adapterRef.current?.setViewport({ scale, width, height });
  }, [scale, width, height]);

  return (
    <main
      ref={ref}
      className="relative flex min-h-0 min-w-0 items-center justify-center overflow-hidden bg-app bg-[radial-gradient(circle,#262626_1px,transparent_1px)] bg-size-[24px_24px]"
      aria-label="Canvas workspace"
    >
      <div
        ref={hostRef}
        className={`shrink-0 overflow-hidden ${width > 0 ? "shadow-[0_8px_40px_rgb(0_0_0/0.5)]" : ""}`}
        style={{ width, height }}
      />

      <div className="absolute right-4 bottom-4 rounded-md border border-line bg-panel px-2 py-1 text-xs tabular-nums text-muted">
        {zoomPercent(viewport)}%
      </div>
    </main>
  );
}
