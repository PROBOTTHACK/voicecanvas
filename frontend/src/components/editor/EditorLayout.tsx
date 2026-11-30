import { useEditorShortcuts } from "../../hooks/editorShortcuts";
import { useHistoryShortcuts } from "../../hooks/historyShortcuts";
import { useVoiceShortcuts } from "../../hooks/voiceShortcuts";
import { CanvasStage } from "../canvas/CanvasStage";
import { PropertiesPanel } from "../properties/PropertiesPanel";
import { EditorHeader } from "./EditorHeader";
import { LeftSidebar } from "./LeftSidebar";

/**
 * Four-region editor shell: header, left sidebar, canvas, properties panel.
 * Desktop-first; below the `lg` breakpoint the properties panel hides and the
 * canvas takes the remaining space. Registers the global Undo/Redo and editor
 * (Escape) shortcuts.
 */
export function EditorLayout() {
  useHistoryShortcuts();
  useEditorShortcuts();
  useVoiceShortcuts();

  return (
    <div className="grid h-full grid-cols-[240px_minmax(0,1fr)] grid-rows-[56px_minmax(0,1fr)] overflow-hidden bg-app text-fg lg:grid-cols-[240px_minmax(0,1fr)_280px]">
      <div className="col-span-full">
        <EditorHeader />
      </div>
      <LeftSidebar />
      <CanvasStage />
      <aside className="hidden min-h-0 overflow-y-auto border-l border-line bg-panel lg:block" aria-label="Properties">
        <PropertiesPanel />
      </aside>
    </div>
  );
}
