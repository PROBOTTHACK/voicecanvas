import { create } from "zustand";
import { dispatchCommand } from "../commands/dispatch";
import type { CommandResult } from "../commands/types";
import type { CatalogIcon } from "./iconCatalog";

/*
 * Icon actions for the Icons panel and canvas drops. The catalog is loaded
 * on demand (one lazy chunk); each insert is one `icon.create`, each restyle
 * one `icon.update`.
 */

let catalog: Promise<CatalogIcon[]> | null = null;

/** The icon library (loaded once, on first use). */
export function loadIconCatalog(): Promise<CatalogIcon[]> {
  catalog ??= import("./lucideCatalog").then((module) => module.LUCIDE_CATALOG);
  return catalog;
}

/** The Icons panel's message (UI state): the last problem, or null. */
export const useIconMessage = create<{ message: string | null }>()(() => ({ message: null }));

type Point = { x: number; y: number };

/** Adds the library icon `name`, centered on the page or on `at` (document px). */
export async function insertIcon(name: string, at?: Point): Promise<CommandResult | null> {
  const icon = (await loadIconCatalog()).find((entry) => entry.name === name);
  if (!icon) {
    useIconMessage.setState({ message: `There's no icon called "${name}".` });
    return null;
  }
  const result = dispatchCommand({
    command: { operation: "icon.create", parameters: { icon: icon.name, nodes: icon.nodes, ...(at ? { cx: at.x, cy: at.y } : {}) } },
    origin: "ui",
  });
  useIconMessage.setState({ message: result.status === "success" ? null : result.message });
  return result;
}

/** Restyles icons (or the icons in selected groups). */
export const updateIcons = (objectIds: readonly string[], change: { color?: string; lineWeight?: number }): CommandResult =>
  dispatchCommand({ command: { operation: "icon.update", parameters: { objectIds: [...objectIds], ...change } }, origin: "ui" });
