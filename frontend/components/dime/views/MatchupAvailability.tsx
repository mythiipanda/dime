import { StatusPill } from "@/components/ds/StatusPill";
import type { AvailabilityEntry } from "@/lib/matchup-availability";

export function AvailabilityEntryRow({ entry }: { entry: AvailabilityEntry }) {
  return (
    <li className="min-w-0 border-t border-line py-2 first:border-t-0 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
        <span className="min-w-0 break-words text-body font-semibold leading-snug text-ink">{entry.player}</span>
        <StatusPill tone={entry.status.tone} dot={false} className="h-[18px] shrink-0 whitespace-nowrap bg-surface px-1.5 text-meta leading-none shadow-hairline">
          {entry.status.label}
        </StatusPill>
      </div>
      {entry.detail ? <p className="mt-0.5 text-meta leading-snug text-ink-3">{entry.detail}</p> : null}
    </li>
  );
}
