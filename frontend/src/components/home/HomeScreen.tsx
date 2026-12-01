import { FolderOpen, X } from "lucide-react";
import { AccountMenu } from "../account/AccountMenu";
import { useDrafts } from "../../features/persistence/drafts";
import { dismissProjectMessage, openProject, useProjectMessage } from "../../features/persistence/projectActions";
import { useSyncStatus } from "../../features/sync/syncStatus";
import { CreateDesign } from "./CreateDesign";
import { DraftCard } from "./DraftCard";
import { UploadOffer } from "./UploadOffer";

/**
 * Home (EX-16): create a design from a size, and every draft kept in this
 * browser, newest first. Opening a card goes to `#/design/<id>`.
 */
export function HomeScreen() {
  const drafts = useDrafts((state) => state.drafts);
  const loaded = useDrafts((state) => state.loaded);
  const problem = useProjectMessage((state) => state.message);
  const synced = useSyncStatus((state) => state.active);

  return (
    <div className="flex h-full flex-col overflow-hidden bg-app text-fg">
      <header className="relative flex h-14 shrink-0 items-center justify-between border-b border-line bg-panel px-4">
        <div className="flex items-center gap-3">
          <div className="flex h-7 w-7 items-center justify-center rounded-md bg-accent text-sm font-bold">V</div>
          <span className="text-sm font-semibold tracking-tight">VoiceCanvas</span>
          <span className="h-4 w-px bg-line" aria-hidden />
          <h1 className="text-sm text-subtle">Home</h1>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void openProject()}
            className="inline-flex h-9 items-center gap-2 rounded-lg px-3 text-sm text-fg transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:outline-accent"
          >
            <FolderOpen size={16} strokeWidth={1.75} />
            Open file…
          </button>
          <AccountMenu />
        </div>
        {problem && (
          <div
            role="alert"
            className="absolute top-14 left-1/2 z-20 flex -translate-x-1/2 items-center gap-2 rounded-md border border-line bg-panel-raised px-3 py-1.5 text-xs text-danger shadow-lg"
          >
            <span>{problem}</span>
            <button type="button" aria-label="Dismiss" onClick={dismissProjectMessage} className="text-subtle hover:text-fg">
              <X size={12} />
            </button>
          </div>
        )}
      </header>

      <main className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-6xl space-y-10 px-6 py-8">
          <CreateDesign />
          <section aria-labelledby="drafts-heading" className="space-y-3">
            <div className="flex items-baseline justify-between">
              <h2 id="drafts-heading" className="text-sm font-semibold">
                Your drafts
              </h2>
              <span className="text-xs text-subtle" data-drafts-place>
                {synced ? "Saved to your account · this browser keeps a copy" : "Kept in this browser"}
              </span>
            </div>
            <UploadOffer />
            {loaded && drafts.length === 0 ? (
              <p className="rounded-xl border border-dashed border-line px-4 py-10 text-center text-sm text-subtle">No designs yet. Pick a size above to start one.</p>
            ) : (
              <ul aria-label="Drafts" className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-4">
                {drafts.map((draft) => (
                  <li key={draft.id}>
                    <DraftCard draft={draft} />
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
