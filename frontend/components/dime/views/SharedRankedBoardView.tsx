import { SharedFrame } from "./SharedScenarioView";

export interface SharedRankedBoardObject {
  kind: string;
  title: string;
  payload: {
    population: "draft" | "free_agency";
    season: string;
    entries: { name: string; tier: number; note?: string }[];
    tiers?: { label: string }[];
  };
  updated_at: string;
  pinned?: boolean;
  pinned_at?: string;
  newer_exists?: boolean;
}

function sharedDate(value: string): string {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

export function SharedRankedBoardView({ object, token }: { object: SharedRankedBoardObject; token: string }) {
  const { payload } = object;
  const tiers = payload.tiers ?? [];
  const populationLabel = payload.population === "draft" ? "draft big board" : "free-agency target list";
  const tierBreaks = new Map<number, string>();
  for (const entry of payload.entries) {
    if (!tierBreaks.has(entry.tier)) {
      const label = tiers[entry.tier - 1]?.label;
      tierBreaks.set(entry.tier, label ? `Tier ${entry.tier} · ${label}` : `Tier ${entry.tier}`);
    }
  }
  let lastTier = 0;
  return (
    <SharedFrame label={`shared ${populationLabel}`} fork={{ readToken: token, kind: "ranked_board", payload: object.payload as unknown as Record<string, unknown> }}>
      <div className="mt-6">
        <h1 className="font-head text-[19px] font-semibold tracking-[-0.015em] text-ink">{object.title}</h1>
        <p className="mt-1 text-ui text-ink-3">{payload.season} · shared {sharedDate(object.updated_at)}</p>
      </div>
      <ol className="mt-6">
        {payload.entries.map((entry, index) => {
          const showTier = entry.tier !== lastTier;
          lastTier = entry.tier;
          return (
            <li key={index}>
              {showTier ? (
                <p className="mb-1 mt-4 text-meta tracking-wide text-ink-3 first:mt-0">{tierBreaks.get(entry.tier)}</p>
              ) : null}
              <div className="flex items-baseline gap-3 py-2 last:border-0">
                <span className="w-7 shrink-0 text-right text-ui font-bold tabular-nums text-ink-3">{index + 1}</span>
                <span className="text-ui font-bold text-ink">{entry.name}</span>
                {entry.note ? <span className="min-w-0 flex-1 truncate text-meta text-ink-3">{entry.note}</span> : null}
              </div>
            </li>
          );
        })}
      </ol>
    </SharedFrame>
  );
}
