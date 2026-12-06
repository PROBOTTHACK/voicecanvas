import { useEffect, useRef, useState } from "react";
import { MoreHorizontal } from "lucide-react";
import { goToDesign } from "../../features/app/location";
import { matchPreset } from "../../features/document/pageSizes";
import { deleteDraft, draftStorage, duplicateDraft, relativeTime, renameDraft } from "../../features/persistence/drafts";
import type { DraftSummary } from "../../features/persistence/storage";
import { SyncBadge } from "./SyncBadge";

/** The draft's thumbnail as an object URL (revoked when no longer shown). */
function useThumbnail(id: string, version: string): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    let created: string | null = null;
    void draftStorage()
      .thumbnail(id)
      .then((blob) => {
        if (!live || !blob) return;
        created = URL.createObjectURL(blob);
        setUrl(created);
      })
      .catch(() => {});
    return () => {
      live = false;
      if (created) URL.revokeObjectURL(created);
    };
  }, [id, version]);
  return url;
}

/** One design on Home: thumbnail, name, size, last edit; opens on click; Rename / Duplicate / Delete in its menu. */
export function DraftCard({ draft }: { draft: DraftSummary }) {
  const thumbnail = useThumbnail(draft.id, draft.updatedAt);
  const [menu, setMenu] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const preset = matchPreset(draft.width, draft.height);

  return (
    <article data-draft-id={draft.id} className="relative rounded-xl border border-line bg-panel transition-colors hover:border-accent/70">
      <button
        type="button"
        onClick={() => goToDesign(draft.id)}
        aria-label={`Open ${draft.name}`}
        className="block w-full rounded-t-xl focus-visible:outline-2 focus-visible:outline-accent"
      >
        <div className="flex aspect-[16/10] items-center justify-center rounded-t-xl bg-app p-4">
          {thumbnail ? (
            <img src={thumbnail} alt="" data-draft-thumbnail className="max-h-full max-w-full rounded-sm shadow-sm" />
          ) : (
            <div
              className="max-h-full max-w-full rounded-sm bg-canvas shadow-sm"
              style={{ aspectRatio: `${draft.width} / ${draft.height}`, [draft.width >= draft.height * 1.6 ? "width" : "height"]: "100%" }}
            />
          )}
        </div>
      </button>
      <div className="flex items-start justify-between gap-2 px-3 py-2.5">
        <div className="min-w-0 flex-1">
          {renaming ? (
            <RenameField
              initial={draft.name}
              onDone={async (name) => {
                const result = name === null ? null : await renameDraft(draft.id, name);
                if (result?.status === "rejected") return result.message;
                setRenaming(false);
                return null;
              }}
            />
          ) : (
            <div className="flex items-center gap-1.5">
              <h3 className="min-w-0 truncate text-sm font-medium" title={draft.name} data-draft-name>
                {draft.name}
              </h3>
              <SyncBadge id={draft.id} />
            </div>
          )}
          <p className="truncate text-xs text-subtle" data-draft-meta>
            <span className="tabular-nums">
              {draft.width} × {draft.height}
            </span>
            {preset && !preset.rotated ? ` · ${preset.size.label}` : ""} · Edited {relativeTime(draft.updatedAt)}
          </p>
        </div>
        <button
          type="button"
          aria-label={`More actions for ${draft.name}`}
          aria-haspopup="menu"
          aria-expanded={menu}
          onClick={() => setMenu((open) => !open)}
          className="rounded-md p-1 text-subtle hover:bg-hover hover:text-fg"
        >
          <MoreHorizontal size={16} />
        </button>
      </div>
      {menu && (
        <CardMenu
          onClose={() => setMenu(false)}
          items={[
            { label: "Rename", run: () => setRenaming(true) },
            { label: "Duplicate", run: () => void duplicateDraft(draft.id) },
            {
              label: "Delete",
              danger: true,
              run: () => {
                if (window.confirm(`Delete "${draft.name}"? This can't be undone.`)) void deleteDraft(draft.id);
              },
            },
          ]}
        />
      )}
    </article>
  );
}

function CardMenu({ items, onClose }: { items: { label: string; danger?: boolean; run: () => void }[]; onClose: () => void }) {
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    menu.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
    const onPointer = (event: PointerEvent) => {
      if (!menu.current?.contains(event.target as Node)) onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("pointerdown", onPointer, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onPointer, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [onClose]);
  return (
    <div ref={menu} role="menu" className="absolute right-2 bottom-12 z-20 w-36 rounded-lg border border-line bg-panel-raised p-1 shadow-sm shadow-black/30">
      {items.map((item) => (
        <button
          key={item.label}
          type="button"
          role="menuitem"
          onClick={() => {
            onClose();
            item.run();
          }}
          className={`block w-full rounded-md px-2.5 py-1.5 text-left text-xs hover:bg-hover ${item.danger ? "text-danger" : "text-fg"}`}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

/** Name field: Enter or leaving it saves, Escape cancels (`onDone(null)`); a returned message keeps it open. */
function RenameField({ initial, onDone }: { initial: string; onDone: (name: string | null) => Promise<string | null> }) {
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const finished = useRef(false);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);
  const finish = async (name: string | null) => {
    if (finished.current) return;
    finished.current = true;
    const message = await onDone(name !== null && name.trim() === initial.trim() ? null : name);
    if (message) {
      finished.current = false;
      setError(message);
    }
  };
  return (
    <div>
      <input
        ref={input}
        aria-label="Design name"
        aria-invalid={error !== null}
        value={value}
        onChange={(event) => {
          setValue(event.target.value);
          setError(null);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") void finish(value);
          if (event.key === "Escape") void finish(null);
        }}
        onBlur={() => void finish(value)}
        className="w-full rounded border border-accent bg-app px-1.5 py-0.5 text-sm text-fg outline-none aria-invalid:border-danger"
      />
      {error && <p className="mt-1 text-xs text-danger">{error}</p>}
    </div>
  );
}
