import { useEffect, useRef, useState } from "react";
import { LoaderCircle, X } from "lucide-react";
import { apiPath } from "@/lib/api";
import { BACKEND } from "@/lib/chat";
import { Button } from "../../ds/Button";
import PlayerSearch from "../PlayerSearch";
import { DEFAULT_SEASON, type CompareData, type ExampleMatchup, type Pick, type ResolvePlayer, type SeasonLine } from "./compare-types";
import { CompareHeadshot } from "./compare-headshot";
import { PlayerSlotDot } from "./compare-slots";
import { METRICS } from "./compare-metrics";

const EXAMPLES: ExampleMatchup[] = [
  {
    key: "jokic-embiid",
    names: ["Nikola Jokic", "Joel Embiid"],
    players: [
      { id: 203999, name: "Nikola Jokić", team: "DEN" },
      { id: 203954, name: "Joel Embiid", team: "PHI" },
    ],
  },
  {
    key: "wemby-chet",
    names: ["Victor Wembanyama", "Chet Holmgren"],
    players: [
      { id: 1641705, name: "Victor Wembanyama", team: "SAS" },
      { id: 1631096, name: "Chet Holmgren", team: "OKC" },
    ],
  },
  {
    key: "ant-sga",
    names: ["Anthony Edwards", "Shai Gilgeous-Alexander"],
    players: [
      { id: 1630162, name: "Anthony Edwards", team: "MIN" },
      { id: 1628983, name: "Shai Gilgeous-Alexander", team: "OKC" },
    ],
  },
  {
    key: "luka-tatum",
    names: ["Luka Dončić", "Jayson Tatum"],
    players: [
      { id: 1629029, name: "Luka Dončić", team: "LAL" },
      { id: 1628369, name: "Jayson Tatum", team: "BOS" },
    ],
  },
  {
    key: "davis-giannis",
    names: ["Anthony Davis", "Giannis Antetokounmpo"],
    players: [
      { id: 203076, name: "Anthony Davis", team: "WAS" },
      { id: 203507, name: "Giannis Antetokounmpo", team: "MIL" },
    ],
  },
  {
    key: "lebron-durant",
    names: ["LeBron James", "Kevin Durant"],
    players: [
      { id: 2544, name: "LeBron James", team: "LAL" },
      { id: 201142, name: "Kevin Durant", team: "HOU" },
    ],
  },
];

const TEASER_METRICS = METRICS.filter(metric => metric.key === "ppg");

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
    const groups: ExampleMatchup[][] = [];
    for (let index = 0; index < pending.length; index += 2) groups.push(pending.slice(index, index + 2));
    void Promise.all(groups.map(async group => {
      const playerIds = [...new Set(group.flatMap(example => example.players.map(player => player.id)))];
      const playersParam = playerIds.map(id => `${id}:${DEFAULT_SEASON}`).join(",");
      try {
        const response = await fetch(`${BACKEND}${apiPath(`/compare?players=${encodeURIComponent(playersParam)}`)}`);
        const value = (await response.json()) as CompareData;
        if (!value?.ok || !Array.isArray(value.players)) return group.map(example => ({ key: example.key, lines: null }));
        return group.map(example => ({
          key: example.key,
          lines: example.players.map(player => {
            const entry = value.players.find(candidate => candidate.player_id === player.id);
            return entry?.season_line?.ok && entry.season_line.row ? entry.season_line.row : null;
          }),
        }));
      } catch {
        return group.map(example => ({ key: example.key, lines: null }));
      }
    })).then(groupsResults => {
      const results = groupsResults.flat();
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

function teaserMetricValue(line: SeasonLine | null, metric: (typeof TEASER_METRICS)[number]): string {
  const value = line?.[metric.key];
  return typeof value === "number" && Number.isFinite(value) ? metric.fmt(value) : "—";
}

function compactPlayerName(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) return name;
  return `${parts[0][0]}. ${parts.at(-1)}`;
}

function ExampleIdentity({ player, index, reverse }: { player: ExampleMatchup["players"][number]; index: number; reverse: boolean }) {
  return (
    <span className={`flex min-w-0 items-center gap-2.5 @xl:gap-3 ${reverse ? "flex-row-reverse text-right" : ""}`}>
      <CompareHeadshot id={player.id} name={player.name} team={player.team} slotIndex={index} className="size-9 shrink-0 rounded-full @xl:size-10" />
      <span className="min-w-0">
        <span className={`flex items-center gap-1.5 ${reverse ? "justify-end" : ""}`}>
          {!reverse && <PlayerSlotDot index={index} />}
          <span className="truncate text-ui font-semibold leading-tight text-ink transition-colors duration-150 group-hover:text-accent-ink">
            {compactPlayerName(player.name)}
          </span>
          {reverse && <PlayerSlotDot index={index} />}
        </span>
        <span className="mt-1 block truncate text-meta leading-none text-ink-3">{player.team}</span>
      </span>
    </span>
  );
}

function ExampleStat({ line, pending, metric, reverse }: { line: SeasonLine | null | undefined; pending: boolean; metric: (typeof TEASER_METRICS)[number]; reverse: boolean }) {
  const value = pending ? "—" : teaserMetricValue(line ?? null, metric);
  return (
    <span className={`block w-12 shrink-0 whitespace-nowrap font-head text-xl font-bold tabular-nums leading-none text-ink ${reverse ? "text-left" : "text-right"}`}>{value}</span>
  );
}

function ExampleRow({ example, lines, loading, disabled, onLoad }: { example: ExampleMatchup; lines: TeaserLines | null | undefined; loading: boolean; disabled: boolean; onLoad: () => void }) {
  const metric = TEASER_METRICS[0];
  return (
    <button
      type="button"
      aria-label={`Compare ${example.players.map(player => player.name).join(" vs ")}`}
      aria-busy={loading || undefined}
      disabled={disabled}
      onClick={onLoad}
      className="group grid min-h-[4.75rem] w-full min-w-0 flex-1 grid-cols-[minmax(0,1fr)_2rem_minmax(0,1fr)] items-center gap-x-2 gap-y-2 px-4 py-3 text-left transition-[background-color] duration-150 hover:bg-accent-tint/45 focus-visible:outline focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-accent-ink active:bg-material-panel disabled:cursor-not-allowed disabled:opacity-70 @xl:grid-cols-[minmax(0,1fr)_3rem_2rem_3rem_minmax(0,1fr)] @xl:gap-x-3 @xl:px-6"
    >
      <span className="col-start-1 row-start-1 min-w-0"><ExampleIdentity player={example.players[0]} index={0} reverse={false} /></span>
      <span className="col-start-1 row-start-2 flex justify-end @xl:col-start-2 @xl:row-start-1"><ExampleStat line={lines?.[0]} pending={lines === undefined} metric={metric} reverse={false} /></span>
      <span className="col-start-2 row-start-2 flex min-h-8 items-center justify-center text-meta font-semibold uppercase tracking-[0.08em] leading-none text-ink-3 @xl:col-start-3 @xl:row-start-1 @xl:min-h-10">
        {loading ? <LoaderCircle size={15} className="animate-spin text-accent-ink motion-reduce:animate-none" aria-hidden="true" /> : "vs"}
      </span>
      <span className="col-start-3 row-start-2 flex justify-start @xl:col-start-4 @xl:row-start-1"><ExampleStat line={lines?.[1]} pending={lines === undefined} metric={metric} reverse /></span>
      <span className="col-start-3 row-start-1 min-w-0 @xl:col-start-5"><ExampleIdentity player={example.players[1]} index={1} reverse /></span>
    </button>
  );
}

function ExampleRail({ teasers, starterLoading, onLoadExample }: { teasers: Record<string, TeaserLines | null | undefined>; starterLoading: string | null; onLoadExample: (key: string, names: string[]) => void }) {
  const renderExample = (example: ExampleMatchup) => (
    <ExampleRow
      key={example.key}
      example={example}
      lines={teasers[example.key]}
      loading={starterLoading === example.key}
      disabled={starterLoading != null}
      onLoad={() => onLoadExample(example.key, example.names)}
    />
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col divide-y divide-line-soft">
      {EXAMPLES.map(renderExample)}
    </div>
  );
}

const SLOT_LABELS = ["Player 1", "Player 2", "Player 3", "Player 4"];
const SLOT_PLACEHOLDERS = ["First player…", "Second player…", "Third player…", "Fourth player…"];

function ComposerSlot({ pick, index, picksFull, activeSearch, onAddPick, onRemovePick }: { pick: Pick | undefined; index: number; picksFull: boolean; activeSearch: boolean; onAddPick: (player: ResolvePlayer) => void; onRemovePick: (id: number) => void }) {
  const slotRef = useRef<HTMLDivElement | null>(null);
  const label = SLOT_LABELS[index] ?? `Player ${index + 1}`;
  if (!pick) {
    return (
      <div
        ref={slotRef}
        onPointerDown={event => {
          if (event.target instanceof HTMLInputElement) return;
          event.preventDefault();
          slotRef.current?.querySelector("input")?.focus({ preventScroll: true });
        }}
        className="min-w-0"
      >
        <PlayerSearch
          id={activeSearch ? "compare-player-search" : `compare-player-search-slot-${index}`}
          wide
          inputLabel={label}
          onPick={onAddPick}
          disabled={picksFull}
          placeholder={SLOT_PLACEHOLDERS[index] ?? "Another player…"}
          triggerClassName="h-12 min-w-0! rounded-control border-line px-4 transition-[border-color,box-shadow,background-color] duration-150 hover:border-ink-3 hover:bg-field focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent-ink"
          inputClassName="h-12 text-ui placeholder:text-ink-3 focus-visible:outline-none!"
        />
      </div>
    );
  }
  return (
    <div className="relative flex h-12 items-center rounded-control border border-line bg-surface px-3">
      <CompareHeadshot id={pick.id} name={pick.name} team="" slotIndex={index} className="size-9 rounded-full" />
      <span className="ml-2.5 min-w-0 pr-6">
        <span className="flex items-center gap-1.5">
          <PlayerSlotDot index={index} />
          <span className="truncate text-ui font-semibold leading-tight text-ink">{pick.name}</span>
        </span>
        <span className="mt-0.5 block text-meta leading-none text-ink-3">{pick.season}</span>
      </span>
      <button
        type="button"
        aria-label={`Remove ${pick.name}`}
        className="absolute right-1.5 top-1/2 flex size-8 -translate-y-1/2 items-center justify-center rounded-full text-ink-3 transition-colors duration-150 hover:bg-hover hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-ink any-pointer-coarse:size-11"
        onClick={() => onRemovePick(pick.id)}
      ><X size={13} aria-hidden="true" /></button>
    </div>
  );
}

function compareStatus(count: number): string | null {
  if (count === 0) return "Choose two players.";
  if (count === 1) return "Choose one more player.";
  return null;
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
  const previousPickCount = useRef(picks.length);
  const focusAfterPick = useRef(false);
  const visibleSlots = Math.min(4, Math.max(2, picks.length + 1));
  const addFromSlot = (player: ResolvePlayer) => {
    focusAfterPick.current = true;
    onAddPick(player);
  };
  useEffect(() => {
    const gainedPick = picks.length > previousPickCount.current;
    previousPickCount.current = picks.length;
    if (!gainedPick || !focusAfterPick.current) return;
    focusAfterPick.current = false;
    const targetId = picks.length === 1 ? "compare-player-search" : "compare-composer-submit";
    requestAnimationFrame(() => document.getElementById(targetId)?.focus({ preventScroll: true }));
  }, [picks.length]);
  const renderSlot = (index: number) => (
    <ComposerSlot
      key={index}
      pick={picks[index]}
      index={index}
      picksFull={picks.length >= 4}
      activeSearch={index === picks.length}
      onAddPick={addFromSlot}
      onRemovePick={onRemovePick}
    />
  );
  const status = compareStatus(picks.length);
  return (
    <div className="flex w-full flex-1 flex-col">
      <section
        aria-labelledby="compare-composer-title"
        className="grid w-full min-w-0 flex-1 overflow-hidden rounded-3xl bg-material-panel shadow-material-panel lg:min-h-[calc(100dvh-8.25rem)] lg:grid-cols-[minmax(0,46%)_minmax(0,54%)]"
      >
        <div className="flex min-w-0 flex-col px-5 py-8 sm:px-9 sm:py-10 lg:px-11 xl:px-12">
          <div className="my-auto max-w-xl">
            <h1 id="compare-composer-title" className="max-w-[11ch] font-head text-[clamp(2.5rem,4.2vw,3.75rem)] font-bold leading-[0.98] tracking-[-0.045em] text-ink">Compare players on the same evidence</h1>
            <p className="mt-5 max-w-[31rem] text-body leading-relaxed text-ink-2">Season lines, impact, contracts, shooting zones, and age curves in one sourced read.</p>
          </div>
          <div className="mt-10 grid max-w-xl gap-3 sm:grid-cols-[minmax(0,1fr)_2rem_minmax(0,1fr)] sm:items-center">
            {renderSlot(0)}
            <span aria-hidden="true" className="flex h-8 items-center justify-center text-meta font-semibold uppercase tracking-[0.12em] text-ink-3 sm:h-12">vs</span>
            {renderSlot(1)}
            {visibleSlots > 2 && (
              <div className={`grid gap-3 sm:col-span-3 ${visibleSlots === 3 ? "sm:grid-cols-1" : "sm:grid-cols-2"}`}>
                {Array.from({ length: visibleSlots - 2 }, (_, index) => renderSlot(index + 2))}
              </div>
            )}
            <div className="mt-2 flex flex-col gap-3 sm:col-span-3 sm:flex-row sm:items-center sm:justify-between">
              <p id="compare-composer-status" role="status" className="min-h-5 text-ui leading-normal text-ink-2">{status}</p>
              <Button
                id="compare-composer-submit"
                variant={canCompare ? "primary" : "secondary"}
                size="md"
                onClick={onCompare}
                disabled={!canCompare}
                aria-describedby={status ? "compare-composer-status" : undefined}
                className="h-12 shrink-0 transition-[background-color,color,box-shadow,border-color] duration-200 max-sm:w-full sm:min-w-36 sm:px-6"
              >Compare</Button>
            </div>
          </div>
          {starterError && <p role="alert" className="mt-4 max-w-xl rounded-control bg-red/10 px-3 py-2 text-meta text-red">Could not load those players right now. Try the search instead.</p>}
        </div>
        <aside className="@container flex min-h-[34rem] min-w-0 flex-col border-t border-line-soft bg-material-inset lg:border-l lg:border-t-0" aria-labelledby="compare-examples-title">
          <div className="px-5 pb-5 pt-6 sm:px-6 lg:pt-8">
            <h2 id="compare-examples-title" className="font-head text-title font-semibold tracking-tight text-ink">Start with a matchup</h2>
            <p className="mt-2 text-meta text-ink-3">{TEASER_METRICS[0].label} · {DEFAULT_SEASON} season lines</p>
          </div>
          <ExampleRail teasers={teasers} starterLoading={starterLoading} onLoadExample={onLoadExample} />
        </aside>
      </section>
    </div>
  );
}
