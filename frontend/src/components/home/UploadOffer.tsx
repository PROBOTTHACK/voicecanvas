import { CloudUpload } from "lucide-react";
import { answerUploadOffer } from "../../features/sync/syncLifecycle";
import { useSyncStatus } from "../../features/sync/syncStatus";

/** After signing in: the drafts that were only in this browser, offered once to the account (P-4). */
export function UploadOffer() {
  const count = useSyncStatus((state) => state.offer);
  if (count === 0) return null;
  const designs = count === 1 ? "the design" : `the ${count} designs`;
  return (
    <section role="region" aria-label="Save designs to your account" className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-panel px-4 py-3">
      <CloudUpload size={16} strokeWidth={1.75} className="text-muted" aria-hidden />
      <p className="min-w-0 flex-1 text-sm">Save {designs} in this browser to your account? You'll find them wherever you sign in.</p>
      <div className="flex items-center gap-2">
        <button type="button" onClick={() => void answerUploadOffer(false)} className="h-8 rounded-lg px-3 text-sm text-muted transition-colors hover:bg-hover hover:text-fg focus-visible:outline-2 focus-visible:outline-accent">
          Not now
        </button>
        <button
          type="button"
          onClick={() => void answerUploadOffer(true)}
          className="h-8 rounded-md bg-fg px-3 text-[13px] font-medium text-app transition-colors hover:bg-fg/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          Save to account
        </button>
      </div>
    </section>
  );
}
