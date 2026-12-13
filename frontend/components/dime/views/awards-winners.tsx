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
      <div className="max-w-[38rem]">
      <div className="flex items-baseline justify-between gap-3 text-meta leading-5">
        <span className="shrink-0 text-ink-3">Recent winners</span>
        {winners[0]?.source ? (
          <span className="min-w-0 truncate text-ink-3">Award history from {displayWinnerSource(winners[0].source)}</span>
        ) : null}
      </div>
      <table className="mt-1 w-full table-fixed border-collapse text-meta leading-6">
        <caption className="sr-only">Recent award winners by season</caption>
        <colgroup>
          <col className="w-[32%]" />
          <col />
        </colgroup>
        <thead>
          <tr className="text-ink-3">
            <th scope="col" className="pb-1 pr-4 text-left font-normal">Player</th>
            <th scope="col" className="pb-1 text-left font-normal">
              <span className="grid grid-cols-[4.5rem_3.5rem_minmax(0,1fr)] gap-x-2">
                <span>Season</span>
                <span className="whitespace-nowrap text-right">1st votes</span>
                <span className="text-right">Vote share</span>
              </span>
            </th>
          </tr>
        </thead>
        <tbody>
          {entries.map((entry) => (
            <tr key={entry.player} className="border-t border-line-strong align-top">
              <th scope="row" className="min-w-0 py-2 pr-4 align-top text-left font-medium text-ink">
                <span className="whitespace-normal [overflow-wrap:anywhere]" title={entry.player}>{entry.player}</span>
              </th>
              <td className="min-w-0 py-1 align-top">
                <ol>
                  {entry.seasons.map((slot, slotIndex) => (
                    <li
                      key={slot.season}
                      className={`grid grid-cols-[4.5rem_3.5rem_minmax(0,1fr)] items-center gap-x-2 py-1 ${slotIndex > 0 ? "border-t border-line-soft" : ""}`}
                    >
                      <span className="whitespace-nowrap tabular-nums text-ink-2">{slot.season}</span>
                      <span className="whitespace-nowrap text-right tabular-nums text-ink-2">
                        {slot.firstVotes !== null ? slot.firstVotes : "—"}
                      </span>
                      <span className="whitespace-nowrap text-right tabular-nums text-ink-2">
                        {slot.share !== null ? (
                          <span className="flex items-center justify-end gap-2">
                            <DataBar
                              value={slot.share}
                              domain={[0, 1]}
                              tone="ink"
                              className="min-w-0 flex-1 max-sm:hidden"
                              trackClassName="h-1.5 min-w-0 overflow-hidden rounded-full bg-line-strong"
                              trackless
                              barClassName="bg-ink-3/70"
                            />
                            <span className="w-11 shrink-0 text-right">{(slot.share * 100).toFixed(1)}%</span>
                          </span>
                        ) : "—"}
                      </span>
                    </li>
                  ))}
                </ol>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </section>
  );
}
