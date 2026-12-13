import { DataBar } from "@/components/ds/DataBar";
import { humanizeSourceName } from "@/lib/provenance";

export type WinnerReference = {
  season: string;
  player: string;
  share: number | null;
  firstVotes: number | null;
  source: string;
};


function displayWinnerSource(source: string): string {
  const label = humanizeSourceName(source);
  return label === "Basketball reference" ? "Basketball Reference" : label;
}

type WinnerEntry = {
  player: string;
  seasons: { season: string; share: number | null; firstVotes: number | null }[];
};

function collapseWinnerEntries(winners: WinnerReference[]): WinnerEntry[] {
  const entries: WinnerEntry[] = [];
  for (const winner of winners) {
    const last = entries[entries.length - 1];
    if (last && last.player === winner.player) {
      last.seasons.push({ season: winner.season, share: winner.share, firstVotes: winner.firstVotes });
    } else {
      entries.push({ player: winner.player, seasons: [{ season: winner.season, share: winner.share, firstVotes: winner.firstVotes }] });
    }
  }
  return entries;
}

export function WinnerHistory({ winners }: { winners: WinnerReference[] }) {
  if (winners.length === 0) return null;
  const entries = collapseWinnerEntries(winners);
  return (
    <section
      aria-label="Recent award winners"
      className="border-t border-line px-1 py-2"
    >
      <div className="flex items-baseline justify-between gap-3 text-meta leading-5">
        <span className="shrink-0 text-ink-3">Recent winners</span>
        {winners[0]?.source ? (
          <span className="min-w-0 truncate text-ink-3">Award history from {displayWinnerSource(winners[0].source)}</span>
        ) : null}
      </div>
      <table className="mt-1 w-full table-fixed border-collapse text-meta leading-6">
        <caption className="sr-only">Recent award winners by season</caption>
        <colgroup>
          <col className="w-[36%] sm:w-[28%]" />
          <col className="w-[16%]" />
          <col className="w-[20%]" />
          <col className="w-[28%] sm:w-[36%]" />
        </colgroup>
        <thead>
          <tr className="text-ink-3">
            <th scope="col" className="pb-0.5 pr-3 text-left font-normal">Player</th>
            <th scope="col" className="whitespace-nowrap pb-0.5 pr-3 text-left font-normal">Season</th>
            <th scope="col" className="whitespace-nowrap pb-0.5 pr-3 text-right font-normal">1st votes</th>
            <th scope="col" className="whitespace-nowrap pb-0.5 text-right font-normal">Vote share</th>
          </tr>
        </thead>
        <tbody>
          {entries.flatMap((entry, entryIndex) =>
            entry.seasons.map((slot, slotIndex) => (
              <tr
                key={`${entry.player}-${slot.season}`}
                className={slotIndex === 0 && entryIndex > 0 ? "border-t border-line-strong" : "border-t border-line-soft"}
              >
                {slotIndex === 0 ? (
                  <th
                    scope="row"
                    rowSpan={entry.seasons.length}
                    className="min-w-0 py-1.5 pr-3 align-top text-left font-semibold text-ink"
                  >
                    <span className="whitespace-normal [overflow-wrap:anywhere]" title={entry.player}>{entry.player}</span>
                  </th>
                ) : null}
                <td className="whitespace-nowrap py-1.5 pr-3 align-middle tabular-nums text-ink-2">{slot.season}</td>
                <td className="whitespace-nowrap py-1.5 pr-3 align-middle text-right tabular-nums text-ink-2">
                  {slot.firstVotes !== null ? slot.firstVotes : "—"}
                </td>
                <td className="whitespace-nowrap py-1.5 align-middle text-right tabular-nums text-ink-2">
                  {slot.share !== null ? (
                    <span className="flex items-center justify-end gap-2">
                      <DataBar
                        value={slot.share}
                        domain={[0, 1]}
                        tone="accent"
                        className="w-10 shrink-0 sm:w-16 lg:w-20"
                        trackClassName="h-1.5 min-w-0 overflow-hidden rounded-full bg-line-strong"
                        trackless
                        barClassName="bg-accent"
                      />
                      <span className="w-11 shrink-0 text-right">{(slot.share * 100).toFixed(1)}%</span>
                    </span>
                  ) : "—"}
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </section>
  );
}
