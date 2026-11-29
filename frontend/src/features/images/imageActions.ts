import { create } from "zustand";
import { dispatchCommand } from "../commands/dispatch";
import type { CommandResult } from "../commands/types";
import { readImageFile } from "./readImageFile";

/*
 * Image actions for the Uploads panel and the canvas (drop, paste). Each
 * inserted image is one `image.create` (undoable); removing an upload is one
 * `asset.delete`. Problems are collected for the panel's message.
 */

/** The Uploads panel's message (UI state): the last problems, or null. */
export const useUploadMessage = create<{ message: string | null }>()(() => ({ message: null }));
export const dismissUploadMessage = () => useUploadMessage.setState({ message: null });

type Point = { x: number; y: number };
const run = (command: Parameters<typeof dispatchCommand>[0]["command"]): CommandResult => dispatchCommand({ command, origin: "ui" });
const placement = (at?: Point) => (at ? { cx: at.x, cy: at.y } : {});

/**
 * Uploads `files` and inserts each as an image: centered on the page, or
 * around `at` (document px; several files are offset 20 px apart). Returns
 * the created object IDs.
 */
export async function uploadFiles(files: readonly File[], at?: Point): Promise<string[]> {
  const created: string[] = [];
  const problems: string[] = [];
  for (const [index, file] of files.entries()) {
    const read = await readImageFile(file);
    if (!read.ok) {
      problems.push(read.message);
      continue;
    }
    const offset = at ? { x: at.x + index * 20, y: at.y + index * 20 } : undefined;
    const result = run({ operation: "image.create", parameters: { asset: read.asset, ...placement(offset) } });
    if (result.status === "success") created.push(result.targetIds[0]);
    else problems.push(`${file.name}: ${result.message}`);
  }
  useUploadMessage.setState({ message: problems.length > 0 ? problems.join(" ") : null });
  return created;
}

/** Inserts an existing upload again (thumbnail click or drop). */
export function insertAsset(assetId: string, at?: Point): CommandResult {
  const result = run({ operation: "image.create", parameters: { assetId, ...placement(at) } });
  useUploadMessage.setState({ message: result.status === "success" ? null : result.message });
  return result;
}

/** Removes an upload no object uses. */
export function removeAsset(assetId: string): CommandResult {
  const result = run({ operation: "asset.delete", parameters: { assetId } });
  useUploadMessage.setState({ message: result.status === "success" ? null : result.message });
  return result;
}
