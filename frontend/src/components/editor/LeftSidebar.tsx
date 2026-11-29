import { useState } from "react";
import { CanvasToolbar } from "../canvas/CanvasToolbar";
import { LayersPanel } from "../layers/LayersPanel";
import { PanelSection } from "../ui/PanelSection";
import { UploadsPanel } from "../uploads/UploadsPanel";
import { IconsPanel } from "../icons/IconsPanel";

const TABS = [
  { id: "layers", label: "Layers" },
  { id: "uploads", label: "Uploads" },
  { id: "icons", label: "Icons" },
] as const;
type Tab = (typeof TABS)[number]["id"];

export function LeftSidebar() {
  const [tab, setTab] = useState<Tab>("layers");
  return (
    <aside className="flex min-h-0 flex-col border-r border-line bg-panel" aria-label="Tools and layers">
      <PanelSection title="Tools">
        <CanvasToolbar />
      </PanelSection>
      <div role="tablist" aria-label="Sidebar" className="mx-2 mt-1 mb-1 flex gap-1 rounded-md bg-panel-raised p-0.5">
        {TABS.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`sidebar-tab-${id}`}
            aria-selected={tab === id}
            aria-controls={`sidebar-panel-${id}`}
            onClick={() => setTab(id)}
            className={`flex-1 rounded px-2 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-accent ${
              tab === id ? "bg-panel text-fg shadow-sm" : "text-muted hover:text-fg"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`sidebar-panel-${tab}`} aria-labelledby={`sidebar-tab-${tab}`} className="flex min-h-0 flex-1 flex-col">
        {tab === "layers" ? <LayersPanel /> : tab === "uploads" ? <UploadsPanel /> : <IconsPanel />}
      </div>
    </aside>
  );
}
