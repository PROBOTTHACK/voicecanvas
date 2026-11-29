import { create } from "zustand";

/** Which image is being cropped on the canvas (UI state only; never in the document). */
export const useCropStore = create<{ croppingId: string | null }>()(() => ({ croppingId: null }));
export const selectCroppingId = (state: { croppingId: string | null }) => state.croppingId;
