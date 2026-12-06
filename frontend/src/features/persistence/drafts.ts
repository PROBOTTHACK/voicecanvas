import { create } from "zustand";
import { useEditorStore } from "../../store/editorStore";
import type { CanvasDocument } from "../../types/document";
import { createId } from "../../utils/id";
import { dispatchCommand, loadDocument } from "../commands/dispatch";
import { MAX_NAME_LENGTH } from "../commands/handlers/rename";
import { createEmptyDocument } from "../document/createDocument";
import { ImagesUnavailableError } from "./imageStorage";
import { parseProject, serializeProject } from "./projectFile";
import { memoryStorage, summaryOf, type DraftStorage, type DraftSummary } from "./storage";

/*
 * Drafts (EX-16): every design is kept in this browser and listed on Home.
 * The editor works on one draft at a time; autosave writes it back under its
 * own document ID (and refreshes its thumbnail). Opening a draft replaces the
 * document through the dispatcher's `loadDocument` (no history entry). The
 * thumbnail renderer is injected (it needs the canvas service), so this
 * module stays Fabric-free.
 */

export type ThumbnailRenderer = (document: CanvasDocument) => Promise<Blob>;

let storage: DraftStorage = memoryStorage();
let renderThumbnail: ThumbnailRenderer | null = null;

export function configureDrafts(options: { storage: DraftStorage; thumbnail?: ThumbnailRenderer | null }): void {
  storage = options.storage;
  renderThumbnail = options.thumbnail ?? null;
}
export const draftStorage = () => storage;

/** Home's list, newest first (UI state). */
export const useDrafts = create<{ drafts: DraftSummary[]; loaded: boolean }>()(() => ({ drafts: [], loaded: false }));

export async function refreshDrafts(): Promise<DraftSummary[]> {
  const drafts = (await storage.list()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  useDrafts.setState({ drafts, loaded: true });
  return drafts;
}

/** Writes a document as its draft (summary + project file). */
export async function saveDraft(document: CanvasDocument): Promise<void> {
  await storage.save(summaryOf(document), serializeProject(document));
}

async function saveThumbnail(document: CanvasDocument): Promise<void> {
  if (!renderThumbnail) return;
  await storage.saveThumbnail(document.id, await renderThumbnail(document));
}

/** A new empty design (default page or `size`), opened in the editor and saved as a draft right away. Returns its ID. */
export async function createDraft(size?: { width: number; height: number }): Promise<string> {
  const document: CanvasDocument = { ...createEmptyDocument(), ...(size ? { width: size.width, height: size.height } : {}) };
  loadDocument(document, { saved: false });
  await saveDraft(document);
  return document.id;
}

/** How opening a draft went: opened, not there (or unreadable), or its images couldn't be loaded (P-5). */
export type OpenDraftResult = "opened" | "not-found" | "images-unavailable";

/** Opens a draft in the editor; when it can't be opened, nothing changes. */
export async function openDraftResult(id: string): Promise<OpenDraftResult> {
  let text: string | null;
  try {
    text = await storage.load(id);
  } catch (error) {
    return error instanceof ImagesUnavailableError ? "images-unavailable" : "not-found";
  }
  if (text === null) return "not-found";
  const parsed = parseProject(text);
  if (!parsed.ok || parsed.value.id !== id) return "not-found";
  loadDocument(parsed.value, { saved: false });
  return "opened";
}

/** Opens a draft in the editor; false when it can't be opened (nothing changes). */
export async function openDraft(id: string): Promise<boolean> {
  return (await openDraftResult(id)) === "opened";
}

const copyName = (name: string) => {
  const suffix = " (copy)";
  return name.length + suffix.length <= MAX_NAME_LENGTH ? `${name}${suffix}` : `${name.slice(0, MAX_NAME_LENGTH - suffix.length).trimEnd()}${suffix}`;
};

async function readDraft(id: string): Promise<CanvasDocument | null> {
  const text = await storage.load(id);
  if (text === null) return null;
  const parsed = parseProject(text);
  return parsed.ok ? parsed.value : null;
}

/** A copy of a draft under a new ID ("Name (copy)"), thumbnail included. Returns the new ID, or null. */
export async function duplicateDraft(id: string, now = new Date().toISOString()): Promise<string | null> {
  // Images that can't be loaded now (offline): nothing to copy yet.
  const original = await readDraft(id).catch((error: unknown) => {
    if (error instanceof ImagesUnavailableError) return null;
    throw error;
  });
  if (!original) return null;
  const copy: CanvasDocument = { ...original, id: createId(), name: copyName(original.name), createdAt: now, updatedAt: now };
  await saveDraft(copy);
  const thumbnail = await storage.thumbnail(id);
  if (thumbnail) await storage.saveThumbnail(copy.id, thumbnail);
  await refreshDrafts();
  return copy.id;
}

export type DraftActionResult = { status: "success" } | { status: "rejected"; message: string };

/** Renames a draft from Home (trimmed; 1–100 characters). */
export async function renameDraft(id: string, name: string, now = new Date().toISOString()): Promise<DraftActionResult> {
  const trimmed = name.trim();
  if (trimmed.length === 0) return { status: "rejected", message: "The design's name can't be empty." };
  if (trimmed.length > MAX_NAME_LENGTH) return { status: "rejected", message: `A name can be at most ${MAX_NAME_LENGTH} characters.` };
  if (useEditorStore.getState().document.id === id) {
    // The design last open in the editor: rename it as an edit (undoable there; autosave writes it).
    const result = dispatchCommand({ command: { operation: "document.rename", parameters: { name: trimmed } }, origin: "ui" });
    if (result.status === "rejected" || result.status === "failed") return { status: "rejected", message: result.message };
    await flushAutosave();
  } else {
    let document: CanvasDocument | null;
    try {
      document = await readDraft(id);
    } catch (error) {
      if (error instanceof ImagesUnavailableError) return { status: "rejected", message: error.message };
      throw error;
    }
    if (!document) return { status: "rejected", message: "That design couldn't be found." };
    if (document.name !== trimmed) await saveDraft({ ...document, name: trimmed, updatedAt: now });
  }
  await refreshDrafts();
  return { status: "success" };
}

export async function deleteDraft(id: string): Promise<void> {
  await flushAutosave();
  // The design last open in the editor: let go of it, so its address can't reopen it from memory.
  if (useEditorStore.getState().document.id === id) loadDocument(createEmptyDocument(), { saved: false });
  await storage.remove(id);
  await refreshDrafts();
}

/** "just now", "5 min ago", "3 h ago", "yesterday", or a date ("Nov 2", "Nov 2, 2025"). */
export function relativeTime(iso: string, now: Date = new Date()): string {
  const then = new Date(iso);
  const seconds = (now.getTime() - then.getTime()) / 1000;
  if (!Number.isFinite(seconds)) return "";
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} h ago`;
  if (seconds < 2 * 86400) return "yesterday";
  return then.toLocaleDateString("en-US", { month: "short", day: "numeric", ...(then.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) });
}

// ---------------------------------------------------------------------------
// Autosave
// ---------------------------------------------------------------------------

export const AUTOSAVE_DELAY_MS = 800;
export const THUMBNAIL_DELAY_MS = 2000;

let flushNow: (() => Promise<void>) | null = null;

/** Writes any pending draft change and thumbnail right away (e.g. before showing Home). */
export async function flushAutosave(): Promise<void> {
  await flushNow?.();
}

/**
 * Keeps the open design's draft current: after each edit (debounced), its
 * file; a little later, its thumbnail; both right away when the page is
 * hidden, when another design replaces it, or on `flushAutosave`. Opening a
 * design (`loadDocument`: fresh, empty history) isn't an edit: only its
 * thumbnail is refreshed. Returns a stop function.
 */
export function startAutosave({ delay = AUTOSAVE_DELAY_MS, thumbnailDelay = THUMBNAIL_DELAY_MS }: { delay?: number; thumbnailDelay?: number } = {}): () => void {
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let thumbTimer: ReturnType<typeof setTimeout> | null = null;
  let toSave: CanvasDocument | null = null;
  let toThumbnail: CanvasDocument | null = null;

  // Each writer takes its pending document synchronously, so a design opened meanwhile isn't mixed up with it.
  const writeFile = (): Promise<void> => {
    if (saveTimer !== null) clearTimeout(saveTimer);
    saveTimer = null;
    const document = toSave;
    toSave = null;
    if (!document) return Promise.resolve();
    // Storage full or unavailable: the editor keeps working; the next change retries.
    return saveDraft(document).catch(() => {
      toSave ??= document;
    });
  };
  const writeThumbnail = (): Promise<void> => {
    if (thumbTimer !== null) clearTimeout(thumbTimer);
    thumbTimer = null;
    const document = toThumbnail;
    toThumbnail = null;
    return document ? saveThumbnail(document).catch(() => {}) : Promise.resolve();
  };
  const flush = async () => {
    await Promise.all([writeFile(), writeThumbnail()]);
  };
  flushNow = flush;

  const unsubscribe = useEditorStore.subscribe((state, previous) => {
    if (state.document === previous.document) return;
    const replaced = state.document.id !== previous.document.id;
    // Another design took its place: write the previous one's pending work first.
    if (replaced && (toSave || toThumbnail)) void flush();
    const loaded = state.history !== previous.history && state.history.past.length === 0 && state.history.future.length === 0;
    if (!loaded) {
      toSave = state.document;
      if (saveTimer !== null) clearTimeout(saveTimer);
      saveTimer = setTimeout(() => void writeFile(), delay);
    }
    toThumbnail = state.document;
    if (thumbTimer !== null) clearTimeout(thumbTimer);
    thumbTimer = setTimeout(() => void writeThumbnail(), thumbnailDelay);
  });
  const onHide = () => {
    if (document.visibilityState === "hidden") void flush();
  };
  const hasDom = typeof document !== "undefined";
  if (hasDom) document.addEventListener("visibilitychange", onHide);
  return () => {
    void flush();
    if (flushNow === flush) flushNow = null;
    unsubscribe();
    if (hasDom) document.removeEventListener("visibilitychange", onHide);
  };
}
