import { create } from "zustand";
import { DEFAULT_PATH } from "../features/document/defaults";

export type Tool = "select" | "pencil";

export interface PencilStyle {
  /** Hex color (#RRGGBB). */
  stroke: string;
  /** Px, at least 1. */
  strokeWidth: number;
}

/**
 * Active tool and pencil settings. Editor UI state only: never part of the
 * document or the undo history. Written by `features/tools/tools.ts`.
 */
export interface ToolState {
  tool: Tool;
  pencil: PencilStyle;
}

export const createInitialToolState = (): ToolState => ({ tool: "select", pencil: { stroke: DEFAULT_PATH.stroke, strokeWidth: DEFAULT_PATH.strokeWidth } });

export const useToolStore = create<ToolState>()(() => createInitialToolState());

export const selectTool = (state: ToolState) => state.tool;
export const selectPencil = (state: ToolState) => state.pencil;
