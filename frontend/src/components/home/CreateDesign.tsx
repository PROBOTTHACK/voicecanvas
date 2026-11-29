import { useState } from "react";
import { Plus } from "lucide-react";
import { createDraft } from "../../features/persistence/drafts";
import { goToDesign } from "../../features/app/location";
import { findPageSize, type PageSize } from "../../features/document/pageSizes";
import { PageGlyph, PageSizeDialog } from "../ui/PageSizeDialog";

const QUICK = ["instagram-post", "story", "presentation-16-9", "a4", "poster"].map((id) => findPageSize(id)!);
const SHORT_LABELS: Record<string, string> = { story: "Instagram story", "presentation-16-9": "Presentation", poster: "Poster" };

/** Starts a new empty design at that size and opens it. */
async function start(size: { width: number; height: number }) {
  goToDesign(await createDraft(size));
}

/** Home's "Create a design" row: common sizes, and every size (or a custom one) in the Page size dialog. */
export function CreateDesign() {
  const [dialog, setDialog] = useState(false);
  return (
    <section aria-labelledby="create-heading" className="space-y-3">
      <h2 id="create-heading" className="text-sm font-semibold">
        Create a design
      </h2>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {QUICK.map((size) => (
          <SizeCard key={size.id} size={size} label={SHORT_LABELS[size.id] ?? size.label} onClick={() => void start(size)} />
        ))}
        <button
          type="button"
          onClick={() => setDialog(true)}
          className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-line bg-panel p-3 text-xs text-subtle transition-colors hover:border-accent hover:text-fg focus-visible:outline-2 focus-visible:outline-accent"
        >
          <span className="flex h-16 items-center">
            <Plus size={22} />
          </span>
          <span className="font-medium text-fg">More sizes</span>
          <span>or a custom size</span>
        </button>
      </div>
      {dialog && (
        <PageSizeDialog
          title="Create a design"
          confirmLabel="Create"
          initial={{ width: 1080, height: 1080 }}
          onClose={() => setDialog(false)}
          onConfirm={(size) => {
            setDialog(false);
            void start(size);
            return null;
          }}
        />
      )}
    </section>
  );
}

function SizeCard({ size, label, onClick }: { size: PageSize; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`Create ${label} (${size.width} × ${size.height} px)`}
      className="flex flex-col items-center gap-2 rounded-xl border border-line bg-panel p-3 text-xs transition-colors hover:border-accent hover:bg-panel-raised focus-visible:outline-2 focus-visible:outline-accent"
    >
      <span className="flex h-16 items-center text-fg">
        <PageGlyph size={size} box={52} />
      </span>
      <span className="font-medium text-fg">{label}</span>
      <span className="text-subtle tabular-nums">
        {size.width} × {size.height}
      </span>
    </button>
  );
}
