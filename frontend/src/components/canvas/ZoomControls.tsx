import { Minus, Plus } from "lucide-react";
import { fitToScreen, zoomStep, zoomToActualSize } from "../../features/viewport/navigation";
import { selectView, selectViewMode, useViewportStore } from "../../store/viewportStore";
import { MAX_ZOOM, MIN_ZOOM, zoomPercent } from "../../utils/viewport";

const BUTTON =
  "inline-flex h-7 min-w-7 items-center justify-center rounded px-1.5 text-xs text-muted transition-colors hover:bg-hover hover:text-fg focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent aria-pressed:text-accent";

/** Zoom out / level / zoom in, Fit and 100%. View-only: never touches the document. */
export function ZoomControls() {
  const view = useViewportStore(selectView);
  const mode = useViewportStore(selectViewMode);
  const zoom = view?.zoom ?? 0;

  return (
    <div role="toolbar" aria-label="Zoom" className="absolute right-4 bottom-4 flex items-center gap-0.5 rounded-md border border-line bg-panel p-0.5">
      <button type="button" className={BUTTON} aria-label="Zoom out" title="Zoom out (Ctrl/Cmd −)" disabled={!view || zoom <= MIN_ZOOM} onClick={() => zoomStep(-1)}>
        <Minus size={14} strokeWidth={1.75} />
      </button>
      <output aria-label="Zoom level" className="w-11 text-center text-xs tabular-nums text-muted">
        {zoomPercent(zoom)}%
      </output>
      <button type="button" className={BUTTON} aria-label="Zoom in" title="Zoom in (Ctrl/Cmd +)" disabled={!view || zoom >= MAX_ZOOM} onClick={() => zoomStep(1)}>
        <Plus size={14} strokeWidth={1.75} />
      </button>
      <span className="mx-0.5 h-4 w-px bg-line" aria-hidden="true" />
      <button type="button" className={BUTTON} aria-pressed={mode === "fit"} title="Zoom to fit (Shift+1)" disabled={!view} onClick={fitToScreen}>
        Fit
      </button>
      <button type="button" className={BUTTON} title="Actual size (Shift+0)" disabled={!view} onClick={zoomToActualSize}>
        100%
      </button>
    </div>
  );
}
