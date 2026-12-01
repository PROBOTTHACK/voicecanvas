import { useRef, useState } from "react";
import { Download, FilePlus2, FolderOpen, Redo2, Save, Undo2, X } from "lucide-react";
import { dismissProjectMessage, newProject, openProject, saveProject, useProjectMessage } from "../../features/persistence/projectActions";
import { renameProject } from "../../features/commands/arrangeActions";
import { redo, undo } from "../../features/commands/dispatch";
import {
  selectCanRedo,
  selectCanUndo,
  selectDocument,
  selectRedoLabel,
  selectSaveStatus,
  selectUndoLabel,
  type SaveStatus,
  useEditorStore,
} from "../../store/editorStore";
import { IconButton } from "../ui/IconButton";
import { InlineRename } from "../ui/InlineRename";
import { toggleExportPanel, useExportPanel } from "../../features/export/exportActions";
import { ExportPanel } from "./ExportPanel";
import { AccountMenu } from "../account/AccountMenu";
import { SyncLabel } from "../home/SyncBadge";
import { goHome } from "../../features/app/location";

const STATUS_LABELS: Record<SaveStatus, string> = {
  saved: "Saved",
  unsaved: "Unsaved changes",
  "never-saved": "Not saved to a file",
};

export function EditorHeader() {
  const document = useEditorStore(selectDocument);
  const canUndo = useEditorStore(selectCanUndo);
  const canRedo = useEditorStore(selectCanRedo);
  const undoLabel = useEditorStore(selectUndoLabel);
  const redoLabel = useEditorStore(selectRedoLabel);
  const [renaming, setRenaming] = useState(false);
  const saveStatus = useEditorStore(selectSaveStatus);
  const problem = useProjectMessage((state) => state.message);
  const exportOpen = useExportPanel((state) => state.open);
  const exportButton = useRef<HTMLButtonElement>(null);

  return (
    <header className="relative flex h-14 items-center justify-between border-b border-line bg-panel px-4">
      <div className="flex min-w-0 items-center gap-3">
        <button
          type="button"
          onClick={goHome}
          aria-label="Home"
          title="Home: all your designs"
          className="flex items-center gap-3 rounded-md pr-1 transition-opacity hover:opacity-80 focus-visible:outline-2 focus-visible:outline-accent"
        >
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-accent text-sm font-bold">V</span>
          <span className="text-sm font-semibold tracking-tight">VoiceCanvas</span>
        </button>
        <span className="h-4 w-px bg-line" aria-hidden />
        {renaming ? (
          <InlineRename initial={document.name} label="Project name" onCommit={renameProject} onDone={() => setRenaming(false)} className="w-56" />
        ) : (
          <button
            type="button"
            onClick={() => setRenaming(true)}
            title="Rename project"
            className="truncate rounded-md px-1.5 py-0.5 text-sm text-fg transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:outline-accent"
          >
            {document.name}
          </button>
        )}
        <span className="text-xs text-subtle" data-save-status={saveStatus} title="Changes are also kept in this browser.">
          {STATUS_LABELS[saveStatus]}
        </span>
        <SyncLabel id={document.id} />
      </div>
      {problem && (
        <div role="alert" className="absolute top-14 left-1/2 z-20 flex -translate-x-1/2 items-center gap-2 rounded-md border border-line bg-panel-raised px-3 py-1.5 text-xs text-danger shadow-lg">
          <span>{problem}</span>
          <button type="button" aria-label="Dismiss" onClick={dismissProjectMessage} className="text-subtle hover:text-fg">
            <X size={12} />
          </button>
        </div>
      )}

      <div className="relative flex items-center gap-1">
        <IconButton icon={FilePlus2} label="New project" onClick={() => void newProject()} />
        <IconButton icon={FolderOpen} label="Open project" title="Open project (Ctrl/Cmd+O)" onClick={() => void openProject()} />
        <IconButton icon={Save} label="Save project" title="Save project (Ctrl/Cmd+S; Save As: Ctrl/Cmd+Shift+S)" onClick={() => void saveProject()} />
        <span className="mx-2 h-5 w-px bg-line" aria-hidden />
        {/* History runs through the command dispatcher; the store only provides read-only state. */}
        <IconButton icon={Undo2} label="Undo" title={undoLabel} disabled={!canUndo} onClick={() => undo()} />
        <IconButton icon={Redo2} label="Redo" title={redoLabel} disabled={!canRedo} onClick={() => redo()} />
        <span className="mx-2 h-5 w-px bg-line" aria-hidden />
        <button
          ref={exportButton}
          type="button"
          title="Export (Ctrl/Cmd+Shift+E)"
          aria-haspopup="dialog"
          aria-expanded={exportOpen}
          onClick={toggleExportPanel}
          className="inline-flex h-9 items-center gap-2 rounded-lg bg-accent px-3 text-sm font-medium transition-colors hover:bg-accent/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          <Download size={16} strokeWidth={1.75} />
          Export
        </button>
        {exportOpen && <ExportPanel anchor={exportButton} />}
        <span className="mx-1" aria-hidden />
        <AccountMenu />
      </div>
    </header>
  );
}
