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

function WinnerSeasonSlot({ season, share }: { season: string; share: number | null }) {
  return (
    <span className="flex shrink-0 items-baseline gap-1.5">
      <span className="inline-block w-[3.5rem] shrink-0 whitespace-nowrap tabular-nums text-ink-3">{season}</span>
      {share !== null ? (
        <span className="inline-block w-[2.75rem] shrink-0 text-right tabular-nums text-ink-3">{(share * 100).toFixed(1)}%</span>
      ) : (
        <span className="inline-block w-[2.75rem] shrink-0 text-right text-ink-3">—</span>
      )}
    </span>
  );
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
      <div className="mt-0.5 flex flex-wrap gap-x-7 gap-y-0.5">
        {entries.map((entry) => (
          <div
            key={`${entry.player}-${entry.seasons[0]?.season ?? ""}`}
            className="flex min-w-0 items-baseline gap-2.5 text-meta leading-6"
          >
            <span className="min-w-0 whitespace-normal font-semibold text-ink-2 [overflow-wrap:anywhere]" title={entry.player}>{entry.player}</span>
            <span className="flex shrink-0 items-baseline gap-4">
              {entry.seasons.map((season) => (
                <WinnerSeasonSlot key={season.season} season={season.season} share={season.share} />
              ))}
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}
