import { create } from "zustand";
import type { Size } from "../utils/fitScale";
import type { View } from "../utils/viewport";

/**
 * - fit: the page is fitted to the workspace and re-fits when it resizes;
 * - manual: the user zoomed or panned; a resize keeps the zoom and the center.
 */
export type ViewMode = "fit" | "manual";

/**
 * Viewport (zoom/pan) state. Editor UI state only, deliberately separate from
 * the editor store: it is never part of the document, its revision or the
 * undo history, and no command reads or writes it. Written only by
 * `features/viewport/navigation.ts`.
 */
export interface ViewportState {
  /** Canvas workspace size in whole CSS px. */
  container: Size;
  mode: ViewMode;
  /** Null until the workspace has a usable size. */
  view: View | null;
}

export const createInitialViewportState = (): ViewportState => ({ container: { width: 0, height: 0 }, mode: "fit", view: null });

export const useViewportStore = create<ViewportState>()(() => createInitialViewportState());

export const selectView = (state: ViewportState) => state.view;
export const selectViewMode = (state: ViewportState) => state.mode;
