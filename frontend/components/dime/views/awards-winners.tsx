import { humanizeSourceName } from "@/lib/provenance";

export type WinnerReference = {
  season: string;
  player: string;
  share: number | null;
  source: string;
};


function displayWinnerSource(source: string): string {
  const label = humanizeSourceName(source);
  return label === "Basketball reference" ? "Basketball Reference" : label;
}

type WinnerEntry = {
  player: string;
  seasons: { season: string; share: number | null }[];
};

function collapseWinnerEntries(winners: WinnerReference[]): WinnerEntry[] {
  const entries: WinnerEntry[] = [];
  for (const winner of winners) {
    const last = entries[entries.length - 1];
    if (last && last.player === winner.player) {
      last.seasons.push({ season: winner.season, share: winner.share });
    } else {
      entries.push({ player: winner.player, seasons: [{ season: winner.season, share: winner.share }] });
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
      <table className="mt-1 w-full border-collapse text-meta leading-6">
        <caption className="sr-only">Recent award winners by season</caption>
        <thead>
          <tr className="text-ink-3">
            <th scope="col" className="pb-0.5 pr-3 text-left font-normal">Player</th>
            <th scope="col" className="w-[3.5rem] whitespace-nowrap pb-0.5 pr-3 text-left font-normal">Season</th>
            <th scope="col" className="w-[3.25rem] whitespace-nowrap pb-0.5 text-right font-normal">Vote share</th>
          </tr>
        </thead>
        <tbody>
          {entries.flatMap((entry, entryIndex) =>
            entry.seasons.map((slot, slotIndex) => (
              <tr
                key={`${entry.player}-${slot.season}`}
                className={slotIndex === 0 && entryIndex > 0 ? "border-t border-line" : undefined}
              >
                {slotIndex === 0 ? (
                  <th
                    scope="row"
                    rowSpan={entry.seasons.length}
                    className="min-w-0 py-1 pr-3 align-top text-left font-semibold text-ink-2"
                  >
                    <span className="whitespace-normal [overflow-wrap:anywhere]" title={entry.player}>{entry.player}</span>
                  </th>
                ) : null}
                <td className="whitespace-nowrap py-1 pr-3 align-top tabular-nums text-ink-3">{slot.season}</td>
                <td className="whitespace-nowrap py-1 align-top text-right tabular-nums text-ink-3">
                  {slot.share !== null ? `${(slot.share * 100).toFixed(1)}%` : "—"}
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </section>
  );
}
