import { PROJECT_EXTENSION, PROJECT_MIME } from "./projectFile";

/*
 * Reading and writing project files in the browser. Where the File System
 * Access API exists (Chrome, Edge), the system Save/Open dialogs are used and
 * the chosen file can be written again without asking. Elsewhere, Save is a
 * download and Open is a file input. Cancelling a dialog is not an error.
 */

/** The parts of the File System Access API used here (not in every TypeScript DOM lib). */
interface WritableFile {
  write(data: string | Blob): Promise<void>;
  close(): Promise<void>;
}
export interface ProjectFileHandle {
  readonly name: string;
  createWritable(): Promise<WritableFile>;
  getFile(): Promise<File>;
}
/** A file type offered by the system Save/Open dialogs. */
export interface PickerType {
  description: string;
  accept: Record<string, string[]>;
}
interface FileSystemAccessWindow {
  showSaveFilePicker?: (options: { suggestedName: string; types: PickerType[] }) => Promise<ProjectFileHandle>;
  showOpenFilePicker?: (options: { types: PickerType[]; multiple: false }) => Promise<ProjectFileHandle[]>;
}

const TYPES: PickerType[] = [{ description: "VoiceCanvas project", accept: { [PROJECT_MIME]: [PROJECT_EXTENSION] } }];

const fsa = () => window as unknown as FileSystemAccessWindow;
const isAbort = (error: unknown) => error instanceof DOMException && error.name === "AbortError";

export type SaveOutcome = { kind: "saved"; handle: ProjectFileHandle | null } | { kind: "cancelled" };

/**
 * Writes `text`: to `handle` when given (no dialog), else to a file the user
 * picks, else (no dialog API) as a download named `suggestedName`.
 */
export function saveFile(text: string, suggestedName: string, handle: ProjectFileHandle | null): Promise<SaveOutcome> {
  return saveBlob(new Blob([text], { type: PROJECT_MIME }), suggestedName, TYPES[0], handle);
}

/**
 * Writes `blob`: to `handle` when given, else to a file the user picks in the
 * system Save dialog (offering `type`), else as a download. Cancelling the
 * dialog is not an error.
 */
export async function saveBlob(blob: Blob, suggestedName: string, type: PickerType, handle: ProjectFileHandle | null = null): Promise<SaveOutcome> {
  let target = handle;
  if (!target && fsa().showSaveFilePicker) {
    try {
      target = await fsa().showSaveFilePicker!({ suggestedName, types: [type] });
    } catch (error) {
      if (isAbort(error)) return { kind: "cancelled" };
      throw error;
    }
  }
  if (target) {
    const writable = await target.createWritable();
    await writable.write(blob);
    await writable.close();
    return { kind: "saved", handle: target };
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = suggestedName;
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return { kind: "saved", handle: null };
}

export type OpenOutcome = { kind: "opened"; text: string; handle: ProjectFileHandle | null } | { kind: "cancelled" };

/** Lets the user pick a project file and reads it. */
export async function openFile(): Promise<OpenOutcome> {
  if (fsa().showOpenFilePicker) {
    try {
      const [handle] = await fsa().showOpenFilePicker!({ types: TYPES, multiple: false });
      return { kind: "opened", text: await (await handle.getFile()).text(), handle };
    } catch (error) {
      if (isAbort(error)) return { kind: "cancelled" };
      throw error;
    }
  }
  const file = await pickWithInput();
  return file ? { kind: "opened", text: await file.text(), handle: null } : { kind: "cancelled" };
}

/** A hidden file input (no dialog API). Resolves null if the user cancels. */
function pickWithInput(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = `${PROJECT_EXTENSION},${PROJECT_MIME},application/json`;
    input.dataset.projectOpen = "true";
    input.style.display = "none";
    const done = (file: File | null) => {
      input.remove();
      resolve(file);
    };
    input.addEventListener("change", () => done(input.files?.[0] ?? null), { once: true });
    input.addEventListener("cancel", () => done(null), { once: true });
    document.body.appendChild(input);
    input.click();
  });
}
