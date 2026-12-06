import { useRef, useState, type DragEvent } from "react";
import { ImagePlus, Trash2, X } from "lucide-react";
import { dismissUploadMessage, insertAsset, removeAsset, uploadFiles, useUploadMessage } from "../../features/images/imageActions";
import { ASSET_DRAG_TYPE } from "../../hooks/useImageDrop";
import { useEditorStore } from "../../store/editorStore";
import { IMAGE_MIME_TYPES } from "../../types/document";

/**
 * This project's uploads. Upload images (button or drop here), then click a
 * thumbnail to add it at the page center, or drag it onto the canvas to add
 * it there. An upload no object uses can be removed.
 */
export function UploadsPanel() {
  const assets = useEditorStore((state) => state.document.assets);
  const message = useUploadMessage((state) => state.message);
  const input = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const list = Object.values(assets);

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragOver(false);
    const files = Array.from(event.dataTransfer.files);
    if (files.length > 0) void uploadFiles(files);
  };

  return (
    <section className="flex min-h-0 flex-1 flex-col px-2 pb-2" aria-label="Uploads">
      <input
        ref={input}
        type="file"
        multiple
        accept={IMAGE_MIME_TYPES.join(",")}
        aria-label="Choose images to upload"
        className="hidden"
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = ""; // the same file can be picked again
          if (files.length > 0) void uploadFiles(files);
        }}
      />
      <div
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes("Files")) return;
          event.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={onDrop}
        className={`mb-2 rounded-lg border border-dashed p-3 text-center transition-colors ${dragOver ? "border-accent bg-accent-soft" : "border-line"}`}
      >
        <button
          type="button"
          onClick={() => input.current?.click()}
          className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-fg px-3 py-1.5 text-[13px] font-medium text-app transition-colors hover:bg-fg/90 focus-visible:outline-2 focus-visible:outline-accent"
        >
          <ImagePlus size={16} strokeWidth={1.75} />
          Upload images
        </button>
        <p className="mt-1.5 text-[11px] leading-snug text-subtle">or drop them here · PNG, JPEG, WebP, GIF · up to 10 MB</p>
      </div>

      {message && (
        <div role="alert" className="mb-2 flex items-start gap-2 rounded-md bg-panel-raised px-2 py-1.5 text-xs text-danger">
          <span className="flex-1">{message}</span>
          <button type="button" aria-label="Dismiss" onClick={dismissUploadMessage} className="text-subtle hover:text-fg">
            <X size={12} />
          </button>
        </div>
      )}

      {list.length === 0 ? (
        <p className="px-2 text-xs leading-relaxed text-subtle">No uploads yet. Images you upload stay with this project.</p>
      ) : (
        <ul className="grid min-h-0 flex-1 auto-rows-min grid-cols-2 gap-2 overflow-y-auto" aria-label="Uploaded images">
          {list.map((asset) => (
            <li key={asset.id} data-asset-id={asset.id} className="group relative">
              <button
                type="button"
                draggable
                onDragStart={(event) => {
                  event.dataTransfer.setData(ASSET_DRAG_TYPE, asset.id);
                  event.dataTransfer.effectAllowed = "copy";
                }}
                onClick={() => insertAsset(asset.id)}
                title={`Add ${asset.name} (${asset.width} × ${asset.height} px)`}
                aria-label={`Add ${asset.name}`}
                className="flex aspect-square w-full items-center justify-center overflow-hidden rounded-md bg-panel-raised p-1 transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:outline-accent"
              >
                <img src={asset.dataUrl} alt="" draggable={false} className="max-h-full max-w-full object-contain" />
              </button>
              <button
                type="button"
                aria-label={`Remove ${asset.name} from uploads`}
                title="Remove from uploads"
                onClick={() => removeAsset(asset.id)}
                className="absolute top-1 right-1 inline-flex h-6 w-6 items-center justify-center rounded bg-panel/90 text-subtle opacity-0 transition-opacity hover:text-fg focus-visible:opacity-100 group-focus-within:opacity-100 group-hover:opacity-100"
              >
                <Trash2 size={12} />
              </button>
              <p className="mt-0.5 truncate text-[11px] text-muted">{asset.name}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
