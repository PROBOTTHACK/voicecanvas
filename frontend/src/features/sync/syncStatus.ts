import { create } from "zustand";

/**
 * How each design stands with the account, for Home and the editor header
 * (UI state, written by the sync engine). `active` is false when signed out:
 * nothing is shown then.
 */
export type DesignSyncState =
  /** In the account, nothing waiting. */
  | { state: "synced" }
  /** Changes waiting to be uploaded. */
  | { state: "pending" }
  /** Only in this browser (made while signed out and not uploaded). */
  | { state: "local" }
  /** Waiting, and the account can't be reached right now. */
  | { state: "offline" }
  /** The upload was refused; `message` says why. */
  | { state: "problem"; message: string };

export interface SyncStatus {
  active: boolean;
  offline: boolean;
  designs: Record<string, DesignSyncState>;
  /** How many drafts the upload offer is about (0: no offer shown). */
  offer: number;
}

export const createInitialSyncStatus = (): SyncStatus => ({ active: false, offline: false, designs: {}, offer: 0 });

export const useSyncStatus = create<SyncStatus>()(() => createInitialSyncStatus());

export const SYNC_LABELS: Record<DesignSyncState["state"], string> = {
  synced: "In your account",
  pending: "Saving to your account…",
  local: "Only in this browser",
  offline: "Offline: saved in this browser",
  problem: "Not saved to your account",
};
