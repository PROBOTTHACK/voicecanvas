import { createElement, useEffect, useMemo, useState } from "react";
import { Search, X } from "lucide-react";
import { iconLabel } from "../../features/icons/iconRules";
import { searchIcons, type CatalogIcon } from "../../features/icons/iconCatalog";
import { insertIcon, loadIconCatalog, useIconMessage } from "../../features/icons/iconActions";
import type { IconNode } from "../../types/document";

/** Drag data type of an Icons panel entry (its library name). */
export const ICON_DRAG_TYPE = "application/x-voicecanvas-icon";

/** Results shown at first, and added per "Show more". */
const PAGE = 240;

/** An icon's drawing as inline SVG children (the panel preview). */
function nodeElement(node: IconNode, index: number) {
  switch (node.tag) {
    case "path":
      return createElement("path", { key: index, d: node.d });
    case "circle":
      return createElement("circle", { key: index, cx: node.cx, cy: node.cy, r: node.r, fill: node.filled ? "currentColor" : undefined });
    case "rect":
      return createElement("rect", { key: index, x: node.x, y: node.y, width: node.width, height: node.height, rx: node.rx, ry: node.ry });
    case "line":
      return createElement("line", { key: index, x1: node.x1, y1: node.y1, x2: node.x2, y2: node.y2 });
    case "ellipse":
      return createElement("ellipse", { key: index, cx: node.cx, cy: node.cy, rx: node.rx, ry: node.ry });
    case "polyline":
    case "polygon":
      return createElement(node.tag, { key: index, points: node.points });
  }
}

function IconPreview({ nodes }: { nodes: IconNode[] }) {
  return (
    <svg viewBox="0 0 24 24" width={22} height={22} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {nodes.map(nodeElement)}
    </svg>
  );
}

/**
 * The icon library: search Lucide's line icons by name, click one to add it
 * at the page center, or drag it onto the canvas to add it there.
 */
export function IconsPanel() {
  const [catalog, setCatalog] = useState<CatalogIcon[] | null>(null);
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState(PAGE);
  const message = useIconMessage((state) => state.message);

  useEffect(() => {
    let alive = true;
    void loadIconCatalog().then((loaded) => alive && setCatalog(loaded));
    return () => {
      alive = false;
    };
  }, []);

  const results = useMemo(() => (catalog ? searchIcons(catalog, query) : []), [catalog, query]);

  return (
    <section className="flex min-h-0 flex-1 flex-col px-2 pb-2" aria-label="Icons">
      <label className="mb-2 flex items-center gap-2 rounded-md border border-line bg-panel-raised px-2 focus-within:border-accent">
        <Search size={14} className="shrink-0 text-subtle" aria-hidden />
        <input
          type="search"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setShown(PAGE);
          }}
          placeholder="Search icons"
          aria-label="Search icons"
          className="h-8 min-w-0 flex-1 bg-transparent text-sm text-fg outline-none placeholder:text-subtle"
        />
        {query && (
          <button type="button" aria-label="Clear search" onClick={() => setQuery("")} className="text-subtle hover:text-fg">
            <X size={12} />
          </button>
        )}
      </label>

      {message && (
        <p role="alert" className="mb-2 rounded-md bg-panel-raised px-2 py-1.5 text-xs text-danger">
          {message}
        </p>
      )}

      {!catalog ? (
        <p className="px-2 text-xs text-subtle" role="status">
          Loading icons…
        </p>
      ) : results.length === 0 ? (
        <p className="px-2 text-xs text-subtle" role="status">
          No icons match “{query}”.
        </p>
      ) : (
        <>
          <p className="mb-1 px-1 text-[11px] text-subtle" role="status">
            {results.length} {results.length === 1 ? "icon" : "icons"}
          </p>
          <ul className="grid min-h-0 flex-1 auto-rows-min grid-cols-5 gap-1 overflow-y-auto" aria-label="Icon results">
            {results.slice(0, shown).map((icon) => (
              <li key={icon.name} data-icon={icon.name}>
                <button
                  type="button"
                  draggable
                  onDragStart={(event) => {
                    event.dataTransfer.setData(ICON_DRAG_TYPE, icon.name);
                    event.dataTransfer.effectAllowed = "copy";
                  }}
                  onClick={() => void insertIcon(icon.name)}
                  title={iconLabel(icon.name)}
                  aria-label={`Add ${iconLabel(icon.name)} icon`}
                  className="flex aspect-square w-full items-center justify-center rounded-md text-muted transition-colors hover:bg-hover hover:text-fg focus-visible:outline-2 focus-visible:outline-accent"
                >
                  <IconPreview nodes={icon.nodes} />
                </button>
              </li>
            ))}
            {results.length > shown && (
              <li className="col-span-5">
                <button
                  type="button"
                  onClick={() => setShown((count) => count + PAGE)}
                  className="mt-1 w-full rounded-md bg-panel-raised px-2 py-1.5 text-xs text-muted transition-colors hover:bg-hover hover:text-fg focus-visible:outline-2 focus-visible:outline-accent"
                >
                  Show more ({results.length - shown} more)
                </button>
              </li>
            )}
          </ul>
        </>
      )}
    </section>
  );
}
