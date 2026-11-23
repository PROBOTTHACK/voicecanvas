import type { FabricCanvasAdapter } from "./FabricCanvasAdapter";

/** Read-only diagnostics exposed in development builds only (stripped from production). */
export interface VoiceCanvasDebugHook {
  renderedObjectIds(): string[];
}

declare global {
  interface Window {
    __voicecanvasDebug__?: VoiceCanvasDebugHook;
  }
}

/** Exposes the live adapter's rendered IDs in dev; returns a cleanup function. */
export function exposeAdapterInDev(adapter: FabricCanvasAdapter): () => void {
  if (!import.meta.env.DEV) return () => {};
  const hook: VoiceCanvasDebugHook = { renderedObjectIds: () => adapter.renderedObjectIds() };
  window.__voicecanvasDebug__ = hook;
  return () => {
    if (window.__voicecanvasDebug__ === hook) delete window.__voicecanvasDebug__;
  };
}
