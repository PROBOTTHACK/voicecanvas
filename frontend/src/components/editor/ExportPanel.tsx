import { useEffect, useRef, useState } from "react";
import {
  EXPORT_SCALES,
  exportDesign,
  exportPixelSize,
  setExportPanelOpen,
  type ExportFormat,
  type ExportRenderer,
  type ExportScale,
} from "../../features/export/exportActions";
import { exportRaster, exportSvg } from "../../services/canvas/exportScene";
import { selectDocument, useEditorStore } from "../../store/editorStore";

const renderer: ExportRenderer = { raster: exportRaster, svg: exportSvg };

const FORMATS: { value: ExportFormat; label: string }[] = [
  { value: "png", label: "PNG" },
  { value: "jpeg", label: "JPG" },
  { value: "svg", label: "SVG" },
];

function Segmented<T extends string | number>({ label, options, value, onChange }: { label: string; options: { value: T; label: string }[]; value: T; onChange: (value: T) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="grid auto-cols-fr grid-flow-col gap-1 rounded-lg bg-app p-1">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          onClick={() => onChange(option.value)}
          className={`rounded-md px-2 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-accent ${
            option.value === value ? "bg-accent text-white" : "text-subtle hover:bg-hover hover:text-fg"
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/**
 * The Export popover under the header's Export button: format, size (PNG/JPG),
 * transparent background (PNG). Escape or a click outside closes it; the
 * choices are kept for the next export in this session.
 */
export function ExportPanel({ anchor }: { anchor: React.RefObject<HTMLElement | null> }) {
  const doc = useEditorStore(selectDocument);
  const [format, setFormat] = useState<ExportFormat>(() => remembered.format);
  const [scale, setScale] = useState<ExportScale>(() => remembered.scale);
  const [transparent, setTransparent] = useState(() => remembered.transparent);
  const [busy, setBusy] = useState(false);
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    remembered = { format, scale, transparent };
  }, [format, scale, transparent]);

  useEffect(() => {
    panel.current?.querySelector<HTMLElement>("[aria-checked='true']")?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setExportPanelOpen(false);
      anchor.current?.focus();
    };
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!panel.current?.contains(target) && !anchor.current?.contains(target)) setExportPanelOpen(false);
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onPointer, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onPointer, true);
    };
  }, [anchor]);

  const raster = format !== "svg";
  const size = exportPixelSize(doc, raster ? scale : 1);

  const run = async () => {
    setBusy(true);
    const result = await exportDesign({ format, scale, transparent }, renderer);
    setBusy(false);
    if (result.status === "success") setExportPanelOpen(false);
  };

  return (
    <div
      ref={panel}
      role="dialog"
      aria-label="Export"
      className="absolute top-12 right-0 z-30 w-64 space-y-3 rounded-xl border border-line bg-panel-raised p-3 text-sm shadow-2xl"
    >
      <div className="space-y-1.5">
        <div className="text-xs text-subtle">Format</div>
        <Segmented label="Format" options={FORMATS} value={format} onChange={setFormat} />
      </div>
      {raster && (
        <div className="space-y-1.5">
          <div className="text-xs text-subtle">Size</div>
          <Segmented label="Size" options={EXPORT_SCALES.map((value) => ({ value, label: `${value}×` }))} value={scale} onChange={setScale} />
        </div>
      )}
      {format === "png" && (
        <label className="flex items-center gap-2 text-xs text-fg">
          <input type="checkbox" checked={transparent} onChange={(event) => setTransparent(event.target.checked)} className="accent-accent" />
          Transparent background
        </label>
      )}
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-subtle" data-export-size>
          {raster ? `${size.width} × ${size.height} px` : "Vector, any size"}
        </span>
        <button
          type="button"
          disabled={busy}
          onClick={() => void run()}
          className="inline-flex h-8 items-center rounded-lg bg-accent px-3 text-xs font-medium text-white transition-colors hover:bg-accent/90 disabled:opacity-50"
        >
          {busy ? "Exporting…" : "Export"}
        </button>
      </div>
    </div>
  );
}

/** The last choices, kept while the app runs. */
let remembered: { format: ExportFormat; scale: ExportScale; transparent: boolean } = { format: "png", scale: 1, transparent: false };
