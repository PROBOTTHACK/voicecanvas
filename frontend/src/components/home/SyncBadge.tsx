import { AlertCircle, Cloud, CloudOff, CloudUpload, HardDrive, type LucideIcon } from "lucide-react";
import { SYNC_LABELS, useSyncStatus, type DesignSyncState } from "../../features/sync/syncStatus";

const ICONS: Record<DesignSyncState["state"], { icon: LucideIcon; className: string }> = {
  synced: { icon: Cloud, className: "text-success" },
  pending: { icon: CloudUpload, className: "text-accent" },
  local: { icon: HardDrive, className: "text-subtle" },
  offline: { icon: CloudOff, className: "text-subtle" },
  problem: { icon: AlertCircle, className: "text-danger" },
};

/** Where a design lives (P-4): a small icon with its explanation. Nothing when signed out. */
export function SyncBadge({ id }: { id: string }) {
  const active = useSyncStatus((state) => state.active);
  const status = useSyncStatus((state) => state.designs[id]);
  if (!active || !status) return null;
  const { icon: Icon, className } = ICONS[status.state];
  const label = status.state === "problem" ? `${SYNC_LABELS.problem}: ${status.message}` : SYNC_LABELS[status.state];
  return (
    <span role="img" aria-label={label} title={label} data-sync-state={status.state} className={`inline-flex shrink-0 ${className}`}>
      <Icon size={14} strokeWidth={1.75} aria-hidden />
    </span>
  );
}

/** The open design's place, for the editor header: a short quiet label. */
export function SyncLabel({ id }: { id: string }) {
  const active = useSyncStatus((state) => state.active);
  const status = useSyncStatus((state) => state.designs[id]);
  if (!active || !status) return null;
  const text = status.state === "synced" ? "Saved to your account" : status.state === "pending" ? "Saving…" : status.state === "offline" ? "Offline" : status.state === "local" ? "Only in this browser" : "Not saved to your account";
  const title = status.state === "problem" ? status.message : SYNC_LABELS[status.state];
  return (
    <span className={`text-xs ${status.state === "problem" ? "text-danger" : "text-subtle"}`} data-sync-label={status.state} title={title}>
      · {text}
    </span>
  );
}
