import { useState } from "react";
import { Download, Redo2, Undo2 } from "lucide-react";
import { renameProject } from "../../features/commands/arrangeActions";
import { redo, undo } from "../../features/commands/dispatch";
import {
  selectCanRedo,
  selectCanUndo,
  selectDocument,
  selectRedoLabel,
  selectUndoLabel,
  useEditorStore,
} from "../../store/editorStore";
import { IconButton } from "../ui/IconButton";
import { InlineRename } from "../ui/InlineRename";

export function EditorHeader() {
  const document = useEditorStore(selectDocument);
  const canUndo = useEditorStore(selectCanUndo);
  const canRedo = useEditorStore(selectCanRedo);
  const undoLabel = useEditorStore(selectUndoLabel);
  const redoLabel = useEditorStore(selectRedoLabel);
  const [renaming, setRenaming] = useState(false);

  return (
    <header className="flex h-14 items-center justify-between border-b border-line bg-panel px-4">
      <div className="flex min-w-0 items-center gap-3">
        <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-accent text-sm font-bold">
          V
        </div>
        <span className="text-sm font-semibold tracking-tight">VoiceCanvas</span>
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
        <span className="text-xs text-subtle">Not saved</span>
      </div>

      <div className="flex items-center gap-1">
        {/* History runs through the command dispatcher; the store only provides read-only state. */}
        <IconButton icon={Undo2} label="Undo" title={undoLabel} disabled={!canUndo} onClick={() => undo()} />
        <IconButton icon={Redo2} label="Redo" title={redoLabel} disabled={!canRedo} onClick={() => redo()} />
        <span className="mx-2 h-5 w-px bg-line" aria-hidden />
        {/* Export ships in the persistence/export milestone. */}
        <button
          type="button"
          disabled
          title="Export"
          className="inline-flex h-9 items-center gap-2 rounded-lg bg-accent px-3 text-sm font-medium transition-colors hover:bg-accent/90 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-accent"
        >
          <Download size={16} strokeWidth={1.75} />
          Export
        </button>
      </div>
    </header>
  );
}
