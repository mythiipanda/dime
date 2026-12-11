import { Fragment, useEffect, useRef, useState } from "react";
import { ChevronRight, LoaderCircle, X } from "lucide-react";
import { apiPath } from "@/lib/api";
import { BACKEND } from "@/lib/chat";
import { Button } from "../../ds/Button";
import PlayerSearch from "../PlayerSearch";
import { DEFAULT_SEASON, type CompareData, type ExampleMatchup, type Pick, type ResolvePlayer, type SeasonLine } from "./compare-types";
import { CompareHeadshot } from "./compare-headshot";
import { PlayerSlotDot, shortPlayerName } from "./compare-slots";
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

const TEASER_METRICS = METRICS.filter(metric => metric.key === "ppg" || metric.key === "rpg" || metric.key === "apg");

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

const exampleGridWithMetrics = "grid-cols-[auto_minmax(0,1fr)_repeat(3,2rem)]";
const exampleGridPlain = "grid-cols-[auto_minmax(0,1fr)]";

function ExampleRow({ example, lines, loading, disabled, onLoad }: { example: ExampleMatchup; lines: TeaserLines | null | undefined; loading: boolean; disabled: boolean; onLoad: () => void }) {
  return (
    <button
      type="button"
      aria-label={`Compare ${example.players.map(player => player.name).join(" vs ")}`}
      aria-busy={loading || undefined}
      disabled={disabled}
      onClick={onLoad}
      className="group flex w-full min-w-0 items-center gap-2.5 px-2.5 py-2.5 text-left transition-[background-color] duration-150 hover:bg-accent-tint/45 focus-visible:outline focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-accent-ink active:bg-inset disabled:cursor-not-allowed disabled:opacity-70"
    >
      <span className={`grid min-w-0 flex-1 items-center gap-x-1 gap-y-2 ${lines === null ? exampleGridPlain : exampleGridWithMetrics}`}>
        {example.players.map((player, index) => (
          <Fragment key={player.id}>
            <CompareHeadshot id={player.id} name={player.name} team={player.team} slotIndex={index} className="size-7 rounded-full" />
            <span className="flex min-w-0 items-center gap-1.5" title={`${player.name} · ${player.team}`}>
              <PlayerSlotDot index={index} />
              <span className="truncate text-ui font-semibold text-ink transition-colors duration-150 group-hover:text-accent-ink">{shortPlayerName(player.name)}</span>
              <span className="shrink-0 text-meta text-ink-3 max-sm:hidden">{player.team}</span>
            </span>
            {lines !== null && TEASER_METRICS.map(metric => {
              const text = lines ? teaserMetricValue(lines[index] ?? null, metric) : "";
              return (
                <span key={metric.key} className={`text-right text-ui tabular-nums ${text && text !== "—" ? "font-bold text-ink" : "text-ink-3"}`}>
                  {text}
                </span>
              );
            })}
          </Fragment>
        ))}
      </span>
      {loading
        ? <LoaderCircle size={15} className="shrink-0 animate-spin text-accent-ink motion-reduce:animate-none" aria-hidden="true" />
        : <ChevronRight size={15} className="shrink-0 text-ink-3 transition-[color,transform] duration-150 group-hover:translate-x-0.5 group-hover:text-accent-ink motion-reduce:transition-none motion-reduce:group-hover:translate-x-0" aria-hidden="true" />}
    </button>
  );
}

function ExampleRail({ teasers, starterLoading, onLoadExample }: { teasers: Record<string, TeaserLines | null | undefined>; starterLoading: string | null; onLoadExample: (key: string, names: string[]) => void }) {
  const showMetricKey = EXAMPLES.some(example => teasers[example.key] !== null);
  return (
    <div className="border-y border-line-soft">
      {showMetricKey && (
        <div aria-hidden="true" className="flex items-center gap-2.5 border-b border-line-soft px-2.5 pb-1.5 pt-2">
          <span className={`grid min-w-0 flex-1 items-center gap-x-1 ${exampleGridWithMetrics}`}>
            <span />
            <span />
            {TEASER_METRICS.map(metric => (
              <span key={metric.key} className="text-right text-meta font-semibold text-ink-3">{metric.label}</span>
            ))}
          </span>
          <span className="w-[15px] shrink-0" />
        </div>
      )}
      <div className="divide-y divide-line-soft">
        {EXAMPLES.map(example => (
          <ExampleRow
            key={example.key}
            example={example}
            lines={teasers[example.key]}
            loading={starterLoading === example.key}
            disabled={starterLoading != null}
            onLoad={() => onLoadExample(example.key, example.names)}
          />
        ))}
      </div>
    </div>
  );
}

const SLOT_LABELS = ["First player", "Second player", "Third player", "Fourth player"];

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
        className="flex min-h-[5.5rem] min-w-0 flex-col justify-center rounded-xl px-3 py-2"
      >
        <span className="mb-1 flex items-center gap-1.5 px-1 text-meta font-semibold text-ink-3"><PlayerSlotDot index={index} />{label}</span>
        <PlayerSearch
          id={activeSearch ? "compare-player-search" : `compare-player-search-slot-${index}`}
          wide
          inputLabel={`Search ${label.toLowerCase()}`}
          onPick={onAddPick}
          disabled={picksFull}
          placeholder={`Search ${label.toLowerCase()}…`}
          triggerClassName="h-11 min-w-0 rounded-xl px-3 transition-[border-color,box-shadow,background-color] duration-150 hover:border-line-strong hover:bg-field focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent-ink"
          inputClassName="h-11 text-ui placeholder:text-ink-3 focus-visible:outline-none!"
        />
      </div>
    );
  }
  return (
    <div className="relative flex min-h-[5.5rem] items-center px-3 py-2">
      <CompareHeadshot id={pick.id} name={pick.name} team="" slotIndex={index} className="size-12 rounded-full" />
      <span className="ml-3 min-w-0 pr-6">
        <span className="flex items-center gap-1.5 text-meta font-semibold text-ink-3"><PlayerSlotDot index={index} />{label}</span>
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
  if (count === 0) return "Choose two players.";
  if (count === 1) return "Choose one more player.";
  if (count === 2) return "Compare this pair, or add another player.";
  if (count === 3) return "Compare these three, or add a fourth player.";
  return "Compare these four players.";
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
  const extraSlots = Array.from({ length: Math.max(0, visibleSlots - 2) }, (_, position) => position + 2);
  return (
    <div className="flex w-full flex-col pb-12 pt-1 sm:pt-2">
      <div className="grid min-w-0 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_400px] xl:gap-8">
        <section aria-labelledby="compare-composer-title" className="min-w-0 rounded-3xl border border-line bg-surface p-5 sm:p-6">
          <header className="max-w-xl">
            <h1 id="compare-composer-title" className="font-head text-title font-bold leading-tight tracking-tight text-ink">Compare players</h1>
            <p id="compare-composer-status" className="mt-2 text-ui leading-relaxed text-ink-2">{compareStatus(picks.length)}</p>
          </header>
          <div className="mt-5">
            <div className="grid sm:grid-cols-[minmax(0,1fr)_2.25rem_minmax(0,1fr)]">
              {renderSlot(0)}
              <span aria-hidden="true" className="relative flex items-center justify-center">
                <span className="absolute inset-x-0 top-1/2 h-px bg-line-soft sm:inset-y-0 sm:left-1/2 sm:right-auto sm:top-0 sm:h-auto sm:w-px" />
                <span className="relative bg-surface px-1.5 py-0.5 text-meta font-semibold text-ink-3">vs</span>
              </span>
              {renderSlot(1)}
            </div>
            {extraSlots.length > 0 && (
              <div className={`grid divide-y divide-line-soft border-t border-line-soft ${extraSlots.length > 1 ? "sm:grid-cols-2 sm:divide-x sm:divide-y-0" : ""}`}>
                {extraSlots.map(index => renderSlot(index))}
              </div>
            )}
          </div>
          <div className="mt-4 flex flex-wrap items-center justify-end gap-3 border-t border-line-soft pt-4">
            {visibleSlots > 2 && <p className="mr-auto text-meta tabular-nums text-ink-3">{picks.length} of 4 players</p>}
            <Button id="compare-composer-submit" variant="primary" onClick={onCompare} disabled={!canCompare} aria-describedby="compare-composer-status" className="max-sm:w-full sm:min-w-28">Compare</Button>
          </div>
          {starterError && <p role="alert" className="mt-3 rounded-control bg-red/10 px-3 py-2 text-meta text-red">Could not load those players right now. Try the search instead.</p>}
        </section>
        <aside className="min-w-0 xl:border-l xl:border-line-soft xl:pl-5" aria-labelledby="compare-examples-title">
          <div className="px-1">
            <h2 id="compare-examples-title" className="text-ui font-bold text-ink">Start with a matchup</h2>
            <p className="mt-1 text-meta text-ink-3">{DEFAULT_SEASON} season lines</p>
          </div>
          <div className="mt-3">
            <ExampleRail teasers={teasers} starterLoading={starterLoading} onLoadExample={onLoadExample} />
          </div>
        </aside>
      </div>
    </div>
  );
}
