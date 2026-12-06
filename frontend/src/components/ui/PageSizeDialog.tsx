import { useEffect, useRef, useState } from "react";
import { ArrowLeftRight, X } from "lucide-react";
import {
  ALL_PAGE_SIZES,
  PAGE_MAX_SIDE,
  PAGE_MIN_SIDE,
  PAGE_SIZE_CATEGORIES,
  checkPageSide,
  matchPreset,
  orientationOf,
  type PageSizeCategory,
} from "../../features/document/pageSizes";

type CategoryId = PageSizeCategory["id"] | "custom";
type Size = { width: number; height: number };

const TABS: { id: CategoryId; label: string }[] = [...PAGE_SIZE_CATEGORIES.map(({ id, label }) => ({ id, label })), { id: "custom", label: "Custom" }];

/** Last "Scale content to fit" choice, kept while the app runs. */
const remembered = { scale: false };

export interface PageSizeDialogProps {
  title: string;
  confirmLabel: string;
  /** The current page size (marked in the list); the starting choice. */
  initial: Size;
  /** Shows the "Scale content to fit" switch (resizing an existing page). */
  scaleOption?: boolean;
  /** Applies the choice; returns a user-facing problem to show, or null when done. */
  onConfirm: (size: Size, scaleContent: boolean) => string | null;
  onClose: () => void;
}

/**
 * Page size picker (EX-15): presets by category (Social, Print, Presentation,
 * Ratios) or a custom size, a portrait/landscape swap, and optionally
 * "Scale content to fit". Escape or a click outside closes it.
 */
export function PageSizeDialog({ title, confirmLabel, initial, scaleOption = false, onConfirm, onClose }: PageSizeDialogProps) {
  const initialMatch = matchPreset(initial.width, initial.height);
  const [tab, setTab] = useState<CategoryId>(() => (initialMatch ? (PAGE_SIZE_CATEGORIES.find((c) => c.sizes.includes(initialMatch.size))?.id ?? "social") : "custom"));
  const [width, setWidth] = useState(String(initial.width));
  const [height, setHeight] = useState(String(initial.height));
  const [scaleContent, setScaleContent] = useState(() => remembered.scale);
  const [problem, setProblem] = useState<string | null>(null);
  const [pickedId, setPickedId] = useState<string | null>(initialMatch?.size.id ?? null);
  const dialog = useRef<HTMLDivElement>(null);

  useEffect(() => {
    dialog.current?.querySelector<HTMLElement>("[role=radio][aria-checked='true'], [role=tab][aria-selected='true']")?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const numeric = (text: string) => (text.trim() === "" ? undefined : Number(text));
  const chosen = { width: numeric(width), height: numeric(height) };
  const choose = (size: Size & { id: string }) => {
    setPickedId(size.id);
    setWidth(String(size.width));
    setHeight(String(size.height));
    setProblem(null);
  };
  const swap = () => {
    setWidth(height);
    setHeight(width);
    setProblem(null);
  };
  const confirm = () => {
    const w = checkPageSide(chosen.width, "width");
    if (!w.ok) return setProblem(w.message);
    const h = checkPageSide(chosen.height, "height");
    if (!h.ok) return setProblem(h.message);
    const message = onConfirm({ width: w.value, height: h.value }, scaleContent);
    if (message) setProblem(message);
  };

  const category = PAGE_SIZE_CATEGORIES.find((c) => c.id === tab);
  const sameSize = (size: Size, other: Partial<Size>) =>
    (size.width === other.width && size.height === other.height) || (size.width === other.height && size.height === other.width);
  // One preset is marked: the one picked while its size (either way round) is still chosen, else the first with that size.
  const picked = ALL_PAGE_SIZES.find((size) => size.id === pickedId);
  const activeId = picked && sameSize(picked, chosen) ? picked.id : chosen.width && chosen.height ? matchPreset(chosen.width, chosen.height)?.size.id : undefined;
  const isChosen = (size: { id: string }) => size.id === activeId;
  const isCurrent = (size: Size) => sameSize(size, initial);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60" onPointerDown={(event) => event.target === event.currentTarget && onClose()}>
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="flex max-h-[min(640px,90vh)] w-[min(640px,94vw)] flex-col rounded-lg border border-line bg-panel text-sm shadow-lg shadow-black/40"
      >
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <h2 className="text-sm font-semibold">{title}</h2>
          <button type="button" aria-label="Close" onClick={onClose} className="rounded-md p-1 text-subtle hover:bg-hover hover:text-fg">
            <X size={16} />
          </button>
        </div>

        <div className="flex min-h-0 flex-1">
          <div role="tablist" aria-orientation="vertical" aria-label="Size categories" className="w-36 shrink-0 space-y-0.5 border-r border-line p-2">
            {TABS.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={item.id === tab}
                onClick={() => setTab(item.id)}
                className={`block w-full rounded-md px-2.5 py-1.5 text-left text-xs font-medium transition-colors ${
                  item.id === tab ? "bg-hover text-fg" : "text-subtle hover:bg-hover hover:text-fg"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            {category ? (
              <div role="radiogroup" aria-label={`${category.label} sizes`} className="space-y-0.5">
                {category.sizes.map((size) => (
                  <button
                    key={size.id}
                    type="button"
                    role="radio"
                    aria-checked={isChosen(size)}
                    onClick={() => choose(size)}
                    className={`flex w-full items-center justify-between gap-3 rounded-md px-2.5 py-2 text-left text-xs transition-colors ${
                      isChosen(size) ? "bg-accent-soft text-fg ring-1 ring-accent/60 ring-inset" : "text-fg hover:bg-hover"
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <PageGlyph size={size} />
                      <span className="truncate">{size.label}</span>
                      {isCurrent(size) && <span className={`text-[10px] ${isChosen(size) ? "text-white/80" : "text-subtle"}`}>Current</span>}
                    </span>
                    <span className={`shrink-0 tabular-nums ${isChosen(size) ? "text-white/80" : "text-subtle"}`}>
                      {size.width} × {size.height}
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <p className="px-2.5 py-2 text-xs text-subtle">
                Any size from {PAGE_MIN_SIDE} to {PAGE_MAX_SIDE} px on each side. Type it below.
              </p>
            )}
          </div>
        </div>

        <div className="space-y-3 border-t border-line px-4 py-3">
          <div className="flex items-end gap-2">
            <SideField id="page-width" label="Width" value={width} onChange={(value) => (setWidth(value), setProblem(null))} onEnter={confirm} />
            <button
              type="button"
              aria-label="Swap width and height"
              title="Portrait / landscape"
              onClick={swap}
              className="mb-0.5 rounded-md p-1.5 text-subtle hover:bg-hover hover:text-fg"
            >
              <ArrowLeftRight size={14} />
            </button>
            <SideField id="page-height" label="Height" value={height} onChange={(value) => (setHeight(value), setProblem(null))} onEnter={confirm} />
            <span className="mb-1.5 text-xs text-subtle">px</span>
            <span className="mb-1.5 ml-auto text-xs text-subtle capitalize" data-page-orientation>
              {chosen.width && chosen.height ? orientationOf({ width: chosen.width, height: chosen.height }) : ""}
            </span>
          </div>
          {scaleOption && (
            <label className="flex items-center gap-2 text-xs text-fg">
              <input type="checkbox" checked={scaleContent} onChange={(event) => {
                  remembered.scale = event.target.checked;
                  setScaleContent(event.target.checked);
                }} className="accent-accent" />
              Scale content to fit
              <span className="text-subtle">{scaleContent ? "(resized and centered)" : "(same size, centered)"}</span>
            </label>
          )}
          {problem && (
            <p role="alert" className="text-xs text-danger">
              {problem}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={onClose} className="h-8 rounded-lg px-3 text-xs font-medium text-subtle hover:bg-hover hover:text-fg">
              Cancel
            </button>
            <button type="button" onClick={confirm} className="h-8 rounded-md bg-fg px-3 text-xs font-medium text-app hover:bg-fg/90">
              {confirmLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function SideField({ id, label, value, onChange, onEnter }: { id: string; label: string; value: string; onChange: (value: string) => void; onEnter: () => void }) {
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-[11px] text-subtle">
        {label}
      </label>
      <input
        id={id}
        inputMode="numeric"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => event.key === "Enter" && onEnter()}
        className="w-24 rounded-md border border-line bg-app px-2 py-1 text-xs text-fg tabular-nums outline-none focus:border-accent"
      />
    </div>
  );
}

/** A small outline of the page's proportions. */
export function PageGlyph({ size, box = 16 }: { size: Size; box?: number }) {
  const k = box / Math.max(size.width, size.height);
  return (
    <span aria-hidden className="flex shrink-0 items-center justify-center" style={{ width: box, height: box }}>
      <span className="rounded-[2px] border border-current opacity-70" style={{ width: Math.max(size.width * k, 3), height: Math.max(size.height * k, 3) }} />
    </span>
  );
}
