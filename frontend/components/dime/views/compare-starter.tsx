import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { apiPath } from "@/lib/api";
import { BACKEND } from "@/lib/chat";
import { Button } from "../../ds/Button";
import PlayerSearch from "../PlayerSearch";
import { DEFAULT_SEASON, type CompareData, type ExampleMatchup, type Pick, type ResolvePlayer, type SeasonLine } from "./compare-types";
import { CompareHeadshot } from "./compare-headshot";
import { playerSlotColor, PlayerSlotDot } from "./compare-slots";
import { METRICS } from "./compare-metrics";

const EXAMPLES: ExampleMatchup[] = [
  {
    key: "jokic-embiid",
    names: ["Nikola Jokic", "Joel Embiid"],
    label: "Jokić vs Embiid",
    players: [
      { id: 203999, name: "Nikola Jokić", team: "DEN" },
      { id: 203954, name: "Joel Embiid", team: "PHI" },
    ],
  },
  {
    key: "wemby-chet",
    names: ["Victor Wembanyama", "Chet Holmgren"],
    label: "Wembanyama vs Holmgren",
    players: [
      { id: 1641705, name: "Victor Wembanyama", team: "SAS" },
      { id: 1631096, name: "Chet Holmgren", team: "OKC" },
    ],
  },
  {
    key: "ant-sga",
    names: ["Anthony Edwards", "Shai Gilgeous-Alexander"],
    label: "Edwards vs Gilgeous-Alexander",
    players: [
      { id: 1630162, name: "Anthony Edwards", team: "MIN" },
      { id: 1628983, name: "Shai Gilgeous-Alexander", team: "OKC" },
    ],
  },
];

const TEASER_METRICS = METRICS.filter(metric => metric.key === "ppg" || metric.key === "rpg" || metric.key === "apg");
const TEASER_DELTA_SPANS: Partial<Record<keyof SeasonLine, number>> = { ppg: 12, rpg: 6, apg: 6 };

type TeaserLines = (SeasonLine | null)[];

const teaserCache = new Map<string, TeaserLines | null>();

function useExampleTeasers(): Record<string, TeaserLines | null | undefined> {
  const [teasers, setTeasers] = useState<Record<string, TeaserLines | null | undefined>>(() => {
    const initial: Record<string, TeaserLines | null | undefined> = {};
    for (const example of EXAMPLES) {
      if (teaserCache.has(example.key)) initial[example.key] = teaserCache.get(example.key);
    }
    return initial;
  });
  useEffect(() => {
    let active = true;
    const pending = EXAMPLES.filter(example => !teaserCache.has(example.key));
    if (!pending.length) return;
    void Promise.all(pending.map(async example => {
      const playersParam = example.players.map(player => `${player.id}:${DEFAULT_SEASON}`).join(",");
      try {
        const response = await fetch(`${BACKEND}${apiPath(`/compare?players=${encodeURIComponent(playersParam)}`)}`);
        const value = (await response.json()) as CompareData;
        if (!value?.ok || !Array.isArray(value.players)) return { key: example.key, lines: null };
        const lines = example.players.map(player => {
          const entry = value.players.find(candidate => candidate.player_id === player.id);
          return entry?.season_line?.ok && entry.season_line.row ? entry.season_line.row : null;
        });
        return { key: example.key, lines };
      } catch {
        return { key: example.key, lines: null };
      }
    })).then(results => {
      if (!active) return;
      for (const result of results) teaserCache.set(result.key, result.lines);
      setTeasers(current => {
        const next = { ...current };
        for (const result of results) next[result.key] = result.lines;
        return next;
      });
    });
    return () => { active = false; };
  }, []);
  return teasers;
}

function MetricDeltaMeter({ diff, span, leaderIndex }: { diff: number | null; span: number; leaderIndex: number | null }) {
  if (diff == null || !Number.isFinite(diff) || span <= 0) {
    return <span className="block h-1.5" aria-hidden="true" />;
  }
  const width = Math.min(50, (Math.abs(diff) / span) * 50);
  const side = diff >= 0 ? { right: "50%" } : { left: "50%" };
  return (
    <span className="relative block h-1.5 bg-inset">
      <span className="absolute inset-y-[-3px] left-1/2 w-px -translate-x-1/2 bg-line-strong" />
      {leaderIndex == null
        ? <span className="absolute left-1/2 top-1/2 size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-ink-3" />
        : <span className="absolute inset-y-0" style={{ ...side, width: `${width}%`, backgroundColor: playerSlotColor(leaderIndex) }} />}
    </span>
  );
}

function TeaserStatRows({ lines }: { lines: TeaserLines }) {
  return (
    <span className="mt-3 block border-t border-line-soft pt-2.5">
      {TEASER_METRICS.map(metric => {
        const values = lines.map(line => {
          const value = line?.[metric.key];
          return typeof value === "number" && Number.isFinite(value) ? value : null;
        });
        const diff = values[0] != null && values[1] != null ? values[0] - values[1] : null;
        const leaderIndex = diff == null || Math.abs(diff) < 0.000001 ? null : diff > 0 ? 0 : 1;
        const span = TEASER_DELTA_SPANS[metric.key] ?? 1;
        return (
          <span key={metric.key} className="grid grid-cols-[2.4rem_2.3rem_minmax(3rem,1fr)_2.4rem] items-center gap-2 py-1.5" title={diff == null ? `${metric.label} unavailable` : leaderIndex == null ? `${metric.label} even` : `${metric.label} difference ${metric.fmt(Math.abs(diff))}`}>
            <span className={`text-right text-meta tabular-nums ${leaderIndex === 0 ? "font-bold text-ink" : "text-ink-2"}`}>{values[0] != null ? metric.fmt(values[0]) : "–"}</span>
            <span className="text-center text-meta text-ink-3">{metric.label}</span>
            <MetricDeltaMeter diff={diff} span={span} leaderIndex={leaderIndex} />
            <span className={`text-meta tabular-nums ${leaderIndex === 1 ? "font-bold text-ink" : "text-ink-2"}`}>{values[1] != null ? metric.fmt(values[1]) : "–"}</span>
          </span>
        );
      })}
    </span>
  );
}

function ExampleCard({ example, lines, loading, disabled, onLoad }: { example: ExampleMatchup; lines: TeaserLines | null | undefined; loading: boolean; disabled: boolean; onLoad: () => void }) {
  return (
    <button
      type="button"
      aria-label={`Compare ${example.players.map(player => player.name).join(" vs ")}`}
      disabled={disabled}
      onClick={onLoad}
      className="group flex min-w-0 flex-col rounded-2xl border border-line-soft bg-surface px-3 py-3 text-left transition-colors duration-150 hover:border-line-strong hover:bg-hover/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-ink disabled:opacity-60"
    >
      <span className="flex min-w-0 items-center gap-3">
        <span className="flex shrink-0 items-center gap-1.5">
          {example.players.map((player, index) => (
            <CompareHeadshot
              key={player.id}
              id={player.id}
              name={player.name}
              team={player.team}
              slotIndex={index}
              className="size-10 rounded-full"
            />
          ))}
        </span>
        <span className="min-w-0 flex-1">
          {example.players.map((player, index) => (
            <span key={player.id} className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-meta leading-snug">
              <PlayerSlotDot index={index} />
              <span className={`min-w-0 font-bold text-ink transition-colors duration-150 group-hover:text-accent-ink ${index === 0 ? "" : "text-ink-2"}`}>{player.name}</span>
              <span className="shrink-0 text-ink-3">{player.team}</span>
            </span>
          ))}
        </span>
      </span>
      {lines ? <TeaserStatRows lines={lines} /> : null}
      {loading ? <span className="mt-2 block text-meta text-ink-3">Loading…</span> : null}
    </button>
  );
}

function ComposerSlot({ pick, index, onRemovePick }: { pick: Pick | undefined; index: number; onRemovePick: (id: number) => void }) {
  if (!pick) {
    return (
      <div className="flex min-h-20 items-center rounded-2xl border border-dashed border-line-strong bg-inset p-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-surface font-head text-ui font-bold tabular-nums text-ink-3">{index + 1}</span>
        <span className="ml-3 min-w-0">
          <span className="block text-ui font-semibold text-ink-2">Player {index + 1}</span>
          <span className="mt-0.5 block text-meta text-ink-3">{index < 2 ? "Required" : "Optional"}</span>
        </span>
      </div>
    );
  }
  return (
    <div className="relative flex min-h-20 items-center rounded-2xl border border-line bg-inset p-3">
      <CompareHeadshot id={pick.id} name={pick.name} team="" slotIndex={index} className="size-12 rounded-full" />
      <span className="ml-3 min-w-0 pr-6">
        <span className="flex items-center gap-1.5 text-meta font-semibold text-ink-3"><PlayerSlotDot index={index} />Player {index + 1}</span>
        <span className="mt-1 block truncate text-ui font-bold leading-tight text-ink">{pick.name}</span>
        <span className="mt-0.5 block text-meta text-ink-3">{pick.season}</span>
      </span>
      <button
        type="button"
        aria-label={`Remove ${pick.name}`}
        className="absolute right-2 top-2 flex size-7 items-center justify-center rounded-full text-ink-3 transition-colors duration-150 hover:bg-hover hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-ink"
        onClick={() => onRemovePick(pick.id)}
      ><X size={13} aria-hidden="true" /></button>
    </div>
  );
}

function compareStatus(count: number): string {
  if (count === 0) return "Fill at least the first two slots.";
  if (count === 1) return "Add one more player to compare.";
  const remaining = 4 - count;
  return remaining > 0 ? `${count} selected. Compare now or add up to ${remaining} more.` : "Four players selected. Compare now.";
}

export function CompareEmptyState({ picks, starterLoading, starterError, onAddPick, onRemovePick, onCompare, onLoadExample }: {
  picks: Pick[];
  starterLoading: string | null;
  starterError: boolean;
  onAddPick: (player: ResolvePlayer) => void;
  onRemovePick: (id: number) => void;
  onCompare: () => void;
  onLoadExample: (key: string, names: string[]) => void;
}) {
  const canCompare = picks.length >= 2;
  const teasers = useExampleTeasers();
  return (
    <div className="mx-auto w-full max-w-[1180px] px-4 py-5 sm:px-6 sm:py-7">
      <div className="grid min-w-0 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        <section aria-labelledby="compare-composer-title" className="min-w-0 rounded-3xl border border-line bg-surface p-4 shadow-card sm:p-5">
          <header className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h1 id="compare-composer-title" className="font-head text-[1.375rem] font-bold leading-tight tracking-[-0.02em] text-ink sm:text-[1.625rem]">Compare players</h1>
              <p className="mt-2 max-w-xl text-ui leading-relaxed text-ink-2">Build a comparison of two to four players across season lines, impact, contracts, and shooting zones.</p>
            </div>
            <span className="rounded-full border border-line bg-inset px-3 py-1.5 text-meta font-semibold tabular-nums text-ink-2">{picks.length} of 4 selected</span>
          </header>
          <div className="mt-5 grid gap-2.5 sm:grid-cols-2">
            {Array.from({ length: 4 }, (_, index) => <ComposerSlot key={index} pick={picks[index]} index={index} onRemovePick={onRemovePick} />)}
          </div>
          <div className="mt-4 grid gap-2.5 border-t border-line-soft pt-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start">
            <PlayerSearch id="compare-player-search" wide onPick={onAddPick} disabled={picks.length >= 4} placeholder="Search players for the next slot…" />
            <Button variant="primary" onClick={onCompare} disabled={!canCompare} aria-describedby="compare-composer-status" className="sm:min-w-28">Compare</Button>
          </div>
          <p id="compare-composer-status" className="mt-2 text-meta text-ink-3">{compareStatus(picks.length)}</p>
          {starterError && <p role="alert" className="mt-3 rounded-control bg-red/10 px-3 py-2 text-meta text-red">Could not load those players right now. Try the search instead.</p>}
        </section>
        <aside className="min-w-0 xl:border-l xl:border-line-soft xl:pl-5" aria-labelledby="compare-examples-title">
          <div className="flex items-baseline justify-between gap-3 px-1">
            <h2 id="compare-examples-title" className="text-meta font-bold text-ink-3">Start with a matchup</h2>
            <span className="text-meta text-ink-3">{DEFAULT_SEASON} season</span>
          </div>
          <div className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-1">
            {EXAMPLES.map(example => (
              <ExampleCard
                key={example.key}
                example={example}
                lines={teasers[example.key]}
                loading={starterLoading === example.key}
                disabled={starterLoading != null}
                onLoad={() => onLoadExample(example.key, example.names)}
              />
            ))}
          </div>
        </aside>
      </div>
    </div>
  );
}
