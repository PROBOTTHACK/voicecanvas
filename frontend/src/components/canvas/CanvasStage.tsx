import { useEffect, useRef } from "react";
import { useElementSize } from "../../hooks/useElementSize";
import {
  commitCanvasGesture,
  needsReconcile,
  canvasSelectionOf,
  enterGroupFromCanvas,
  needsSelectionSync,
  pointerSelectionAt,
  snapContextFor,
  renderBasisOf,
  selectFromCanvas,
  syncTextLayout,
} from "../../services/canvas/canvasStoreBridge";
import { exposeAdapterInDev } from "../../services/canvas/devHooks";
import { FabricCanvasAdapter } from "../../services/canvas/FabricCanvasAdapter";
import { followPageSize, setContainerSize } from "../../features/viewport/navigation";
import { useEditorStore } from "../../store/editorStore";
import { useViewportStore } from "../../store/viewportStore";
import { useCanvasNavigation } from "../../hooks/canvasNavigation";
import { usePencil } from "../../hooks/usePencil";
import { useImageDrop } from "../../hooks/useImageDrop";
import { setCropController } from "../../features/images/cropControl";
import { useCropStore } from "../../store/cropStore";
import { returnToSelectOnSelection } from "../../features/tools/tools";
import { useToolStore } from "../../store/toolStore";
import { VoiceBar } from "../voice/VoiceBar";
import { ZoomControls } from "./ZoomControls";

/**
 * Central workspace. Owns the Fabric adapter's lifecycle only; all rendering
 * logic lives in the adapter. The canvas fills the workspace; the page is
 * drawn inside it at the view from the viewport store (`features/viewport`),
 * which also drives the zoom controls. Wheel/Space/middle-button navigation:
 * `useCanvasNavigation`.
 */
export function CanvasStage() {
  const { ref, size } = useElementSize<HTMLDivElement>();
  const hostRef = useRef<HTMLDivElement>(null);
  const adapterRef = useRef<FabricCanvasAdapter | null>(null);
  useCanvasNavigation({ workspace: ref, host: hostRef, adapter: adapterRef });
  usePencil({ host: hostRef, adapter: adapterRef });
  useImageDrop(ref);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const adapter = new FabricCanvasAdapter(host, {
      onTextLayoutMeasured: syncTextLayout,
      onSelectionChanged: selectFromCanvas,
      onGestureCommitted: commitCanvasGesture,
      pointerSelectionAt,
      onEnterGroup: enterGroupFromCanvas,
      snapContextFor,
      onCropChanged: (croppingId) => useCropStore.setState({ croppingId }),
    });
    setCropController({ start: (id) => adapter.startCrop(id), apply: () => adapter.applyCrop(), cancel: () => adapter.cancelCrop() });
    adapterRef.current = adapter;
    const initial = useEditorStore.getState();
    adapter.reconcile(initial.document, renderBasisOf(initial));
    adapter.applySelection(canvasSelectionOf(initial));
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      const reconciled = needsReconcile(state, previous);
      if (reconciled) adapter.reconcile(state.document, renderBasisOf(state));
      // Document first, then selection (the selected objects must exist on the canvas).
      if (needsSelectionSync(state, previous, reconciled)) adapter.applySelection(canvasSelectionOf(state));
    });
    // Pencil tool -> draw mode (Fabric finds no targets; usePencil captures the strokes).
    adapter.setDrawMode(useToolStore.getState().tool === "pencil");
    const unsubscribeTool = useToolStore.subscribe((state, previous) => {
      if (state.tool !== previous.tool) adapter.setDrawMode(state.tool === "pencil");
    });
    const stopReturnToSelect = returnToSelectOnSelection();
    const removeDevHook = exposeAdapterInDev(adapter);
    return () => {
      setCropController(null);
      useCropStore.setState({ croppingId: null });
      removeDevHook();
      stopReturnToSelect();
      unsubscribeTool();
      unsubscribe();
      adapterRef.current = null;
      void adapter.dispose();
    };
  }, []);

  // Workspace size -> viewport store (fit mode re-fits; manual keeps zoom and center).
  useEffect(() => setContainerSize(size), [size]);
  // A new page size -> fit the whole page in view.
  useEffect(() => followPageSize(), []);

  // View -> adapter (zoom and pan via the viewport transform only).
  useEffect(() => {
    const apply = () => {
      const { container, view } = useViewportStore.getState();
      if (view) adapterRef.current?.setViewport({ ...container, ...view });
    };
    apply();
    return useViewportStore.subscribe(apply);
  }, []);

  return (
    <main
      ref={ref}
      className="relative min-h-0 min-w-0 overflow-hidden bg-app bg-[radial-gradient(circle,#262626_1px,transparent_1px)] bg-size-[24px_24px]"
      aria-label="Canvas workspace"
    >
      {/* The canvas fills the workspace; the page and its shadow are drawn by the adapter. */}
      <div ref={hostRef} className="absolute inset-0 overflow-hidden" />

      <VoiceBar />
      <ZoomControls />
    </main>
  );
}
