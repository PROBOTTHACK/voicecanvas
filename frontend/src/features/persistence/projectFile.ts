import type { CanvasDocument } from "../../types/document";
import type { Check } from "../commands/validation";
import { validateDocument } from "./validateDocument";

/*
 * The project file (`.vcanvas`, JSON). Versioned: a file from an older
 * version is upgraded step by step through `MIGRATIONS` before validation; a
 * file from a newer version is refused (it may hold things this version
 * can't show). Pure and Fabric-free.
 */

export const PROJECT_FORMAT = "voicecanvas";
/**
 * File format version. 1: the first format (EX-11). 2: the design has
 * `assets` (uploaded images, EX-12a). 3: icons (EX-13), a new object type, so
 * older versions of the app refuse the file as newer instead of failing on it.
 */
export const PROJECT_VERSION = 3;
export const PROJECT_EXTENSION = ".vcanvas";
export const PROJECT_MIME = "application/vnd.voicecanvas+json";
/** Largest project file accepted (bytes of text). */
export const MAX_PROJECT_FILE_SIZE = 50 * 1024 * 1024;

export interface ProjectFile {
  format: typeof PROJECT_FORMAT;
  version: number;
  savedAt: string;
  document: CanvasDocument;
}

/** Upgrades a file body from version `v` to `v + 1`. */
export type Migration = (file: Record<string, unknown>) => Record<string, unknown>;
export const MIGRATIONS: Readonly<Record<number, Migration>> = {
  // 1 -> 2: uploads arrived; a version 1 design has none.
  1: (file) => {
    const document = file.document;
    if (typeof document !== "object" || document === null || Array.isArray(document)) return file;
    return { ...file, document: { ...document, assets: {} } };
  },
  // 2 -> 3: icons arrived; a version 2 design has none (nothing to change).
  2: (file) => file,
};

export function serializeProject(document: CanvasDocument, savedAt = new Date().toISOString()): string {
  const file: ProjectFile = { format: PROJECT_FORMAT, version: PROJECT_VERSION, savedAt, document };
  return JSON.stringify(file);
}

const notAProject: Check<never> = { ok: false, message: "This file isn't a VoiceCanvas project." };

/** Reads a project file: format, version (with upgrades), then full validation of the design. */
export function parseProject(text: string, migrations: Readonly<Record<number, Migration>> = MIGRATIONS, currentVersion = PROJECT_VERSION): Check<CanvasDocument> {
  if (text.length > MAX_PROJECT_FILE_SIZE) return { ok: false, message: "This project file is too large to open (limit 50 MB)." };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return notAProject;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return notAProject;
  let file = parsed as Record<string, unknown>;
  if (file.format !== PROJECT_FORMAT) return notAProject;
  const version = file.version;
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1) return notAProject;
  if (version > currentVersion) return { ok: false, message: "This project was made with a newer version of VoiceCanvas. Update the app to open it." };
  for (let v = version; v < currentVersion; v++) {
    const migrate = migrations[v];
    if (!migrate) return notAProject;
    file = { ...migrate(file), version: v + 1 };
  }
  return validateDocument(file.document);
}

/** A safe file name for the project (`Spring poster.vcanvas`). */
export function projectFileName(name: string): string {
  return `${safeFileBase(name)}${PROJECT_EXTENSION}`;
}

/** A file name without extension for a project name (also used by export). */
export function safeFileBase(name: string): string {
  // Characters file systems reject, and control characters, become spaces.
  const safe = Array.from(name, (char) => (char.charCodeAt(0) < 32 || '\\/:*?"<>|'.includes(char) ? " " : char)).join("");
  return safe.replace(/\s+/g, " ").trim().slice(0, 80) || "Untitled design";
}
