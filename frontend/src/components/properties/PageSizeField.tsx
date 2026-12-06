import { useState } from "react";
import { Scaling } from "lucide-react";
import { resizePage } from "../../features/commands/arrangeActions";
import { matchPreset } from "../../features/document/pageSizes";
import { PageSizeDialog } from "../ui/PageSizeDialog";

/** The page size readout (with its preset's name) and the Resize button (EX-15, `document.resize`). */
export function PageSizeField({ width, height }: { width: number; height: number }) {
  const [open, setOpen] = useState(false);
  const preset = matchPreset(width, height);
  return (
    <div className="flex items-center justify-between gap-2 rounded-md bg-panel-raised px-2.5 py-1.5 text-xs">
      <dt className="text-subtle">Size</dt>
      <dd className="flex min-w-0 items-center gap-2 text-fg">
        <span className="truncate tabular-nums" title={preset?.size.label} data-page-size>
          {width} × {height} px
        </span>
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-haspopup="dialog"
          title="Change the page size"
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-muted hover:bg-hover hover:text-fg"
        >
          <Scaling size={12} />
          Resize
        </button>
      </dd>
      {open && (
        <PageSizeDialog
          title="Page size"
          confirmLabel="Resize"
          initial={{ width, height }}
          scaleOption
          onClose={() => setOpen(false)}
          onConfirm={(size, scaleContent) => {
            const result = resizePage(size.width, size.height, scaleContent);
            if (result.status === "rejected" || result.status === "failed") return result.message;
            setOpen(false);
            return null;
          }}
        />
      )}
    </div>
  );
}
