import { cn } from "@/lib/utils";

export type SyncStatusState = "synced" | "syncing" | "session-only" | "save-failed";

const LABELS: Record<SyncStatusState, string> = {
  synced: "synced",
  syncing: "syncing",
  "session-only": "session-only",
  "save-failed": "save failed",
};

const TEXT_TONES: Record<SyncStatusState, string> = {
  synced: "text-ink-3",
  syncing: "text-ink-2",
  "session-only": "text-orange",
  "save-failed": "text-red",
};

const DOT_TONES: Record<SyncStatusState, string> = {
  synced: "bg-green",
  syncing: "bg-accent",
  "session-only": "bg-orange",
  "save-failed": "bg-red",
};

export function SyncStatus({
  state,
  label,
  className,
}: {
  state: SyncStatusState;
  label?: string;
  className?: string;
}) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap text-meta leading-none", TEXT_TONES[state], className)}>
      <span aria-hidden="true" className={cn("size-1.5 shrink-0 rounded-full", DOT_TONES[state])} />
      <span>{label ?? LABELS[state]}</span>
    </span>
  );
}
