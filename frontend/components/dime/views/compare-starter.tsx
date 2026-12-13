import { motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { LoaderCircle, X } from "lucide-react";
import { EASE_OUT } from "@/lib/ease";
import { apiPath } from "@/lib/api";
import { BACKEND } from "@/lib/chat";
import { Button } from "../../ds/Button";
import PlayerSearch from "../PlayerSearch";
import { DEFAULT_SEASON, type CompareData, type ExampleMatchup, type Pick, type ResolvePlayer, type SeasonLine } from "./compare-types";
import { CompareHeadshot } from "./compare-headshot";
import { playerSlotColor, shortPlayerName } from "./compare-slots";
import { METRICS, metricComparison } from "./compare-metrics";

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
];

const TEASER_METRICS = METRICS.filter(metric => metric.key === "ppg" || metric.key === "net_rating");
const TEASER_CAPTION = `${TEASER_METRICS.map(metric => metric.label).join(" · ")} · ${DEFAULT_SEASON} season lines`;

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

function ExampleIdentity({ player, index, side }: { player: ExampleMatchup["players"][number]; index: number; side: "left" | "right" }) {
  const headshot = <CompareHeadshot id={player.id} name={player.name} team={player.team} slotIndex={index} className="size-7 shrink-0 rounded-full" />;
  const name = (
    <span className="min-w-0 text-ui font-medium leading-tight text-ink line-clamp-2">
      {shortPlayerName(player.name)}
    </span>
  );
  return (
    <span className={`flex min-w-0 items-center gap-1.5 ${side === "left" ? "justify-end text-right" : "justify-start text-left"}`}>
      {side === "left" ? <>{headshot}{name}</> : <>{name}{headshot}</>}
    </span>
  );
}

function ExampleStat({ primary, secondary, primaryLeader, secondaryLeader }: { primary: string | null; secondary: string | null; primaryLeader: boolean; secondaryLeader: boolean }) {
  const primaryMissing = primary == null || primary === "—";
  const secondaryMissing = secondary == null || secondary === "—";
  return (
    <span className="hidden flex-col items-center gap-1 sm:flex">
      <span className={`text-center text-data-sm tabular-nums leading-none ${primaryMissing ? "font-medium text-ink-3" : primaryLeader ? "font-bold text-ink" : "font-medium text-ink-2"}`}>
        {primary ?? ""}
      </span>
      <span className={`text-center text-meta tabular-nums leading-none ${secondaryMissing ? "text-ink-3" : secondaryLeader ? "font-semibold text-ink-2" : "text-ink-3"}`}>
        {secondary ?? ""}
      </span>
    </span>
  );
}

function ExampleRow({ example, lines, loading, disabled, onLoad }: { example: ExampleMatchup; lines: TeaserLines | null | undefined; loading: boolean; disabled: boolean; onLoad: () => void }) {
  const [primaryMetric, secondaryMetric] = TEASER_METRICS;
  const pending = lines === undefined;
  const hasTeaser = Array.isArray(lines) && lines.some(Boolean);
  const statValues = (metric: (typeof TEASER_METRICS)[number]) => example.players.map((_, index) => pending || !hasTeaser ? null : teaserMetricValue(lines?.[index] ?? null, metric));
  const primaryStats = statValues(primaryMetric);
  const secondaryStats = statValues(secondaryMetric);
  const leaderFor = (metric: (typeof TEASER_METRICS)[number]) => {
    const comparison = metricComparison(example.players.map((_, index) => lines?.[index]?.[metric.key]), metric.direction);
    return comparison && !comparison.tied ? comparison.leaderIndex : null;
  };
  const primaryLeader = leaderFor(primaryMetric);
  const secondaryLeader = leaderFor(secondaryMetric);
  return (
    <button
      type="button"
      aria-label={`Compare ${example.players.map(player => player.name).join(" vs ")}`}
      aria-busy={loading || undefined}
      disabled={disabled}
      onClick={onLoad}
      className="grid min-h-12 w-full min-w-0 cursor-pointer grid-cols-[minmax(0,1fr)_1.5rem_minmax(0,1fr)] items-center gap-x-2 px-4 py-2 text-left transition-[background-color] duration-150 hover:bg-accent-tint/45 focus-visible:outline focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-accent-ink active:bg-accent-tint/70 disabled:cursor-not-allowed disabled:opacity-70 sm:grid-cols-[minmax(0,1fr)_3.25rem_1.5rem_3.25rem_minmax(0,1fr)]"
    >
      <ExampleIdentity player={example.players[0]} index={0} side="left" />
      <ExampleStat primary={loading ? null : primaryStats[0]} secondary={loading ? null : secondaryStats[0]} primaryLeader={primaryLeader === 0} secondaryLeader={secondaryLeader === 0} />
      <span className="flex items-center justify-center" aria-hidden="true">
        {loading
          ? <LoaderCircle size={15} className="animate-spin text-accent-ink motion-reduce:animate-none" />
          : <span className="text-meta font-semibold lowercase text-ink-3">vs</span>}
      </span>
      <ExampleStat primary={loading ? null : primaryStats[1]} secondary={loading ? null : secondaryStats[1]} primaryLeader={primaryLeader === 1} secondaryLeader={secondaryLeader === 1} />
      <ExampleIdentity player={example.players[1]} index={1} side="right" />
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

const QUICK_ADD_PLAYERS: { id: number; name: string; team: string }[] = [
  { id: 2544, name: "LeBron James", team: "LAL" },
  { id: 201939, name: "Stephen Curry", team: "GSW" },
  { id: 201142, name: "Kevin Durant", team: "HOU" },
  { id: 203507, name: "Giannis Antetokounmpo", team: "MIL" },
  { id: 1628973, name: "Jalen Brunson", team: "NYK" },
  { id: 1630169, name: "Tyrese Haliburton", team: "IND" },
];

function QuickAddRail({ picks, picksFull, onAdd }: { picks: Pick[]; picksFull: boolean; onAdd: (player: ResolvePlayer) => void }) {
  if (picksFull) return null;
  const pickedIds = new Set(picks.map(pick => pick.id));
  const available = QUICK_ADD_PLAYERS.filter(player => !pickedIds.has(player.id));
  if (!available.length) return null;
  return (
    <div className="mt-4">
      <p className="text-meta font-medium text-ink-3">Quick add</p>
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {available.map(player => (
          <button
            key={player.id}
            type="button"
            aria-label={`Add ${player.name}`}
            onClick={() => onAdd({ id: player.id, full_name: player.name, is_active: true })}
            className="flex h-8 min-w-0 max-w-36 cursor-pointer items-center gap-1.5 rounded-full border border-line bg-surface py-1 pl-1 pr-2.5 text-meta font-medium text-ink-2 transition-[border-color,color,background-color] duration-150 hover:border-ink-3 hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-ink active:bg-inset any-pointer-coarse:h-11 any-pointer-coarse:max-w-44 any-pointer-coarse:pr-3.5"
          >
            <CompareHeadshot id={player.id} name={player.name} team={player.team} className="size-6 shrink-0 rounded-full" />
            <span className="min-w-0 truncate">{shortPlayerName(player.name)}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

const SLOT_LABELS = ["Player 1", "Player 2", "Player 3", "Player 4"];
const SLOT_PLACEHOLDERS = ["First player…", "Second player…", "Third player…", "Fourth player…"];

function ComposerSlot({ pick, index, picksFull, activeSearch, onAddPick, onRemovePick }: { pick: Pick | undefined; index: number; picksFull: boolean; activeSearch: boolean; onAddPick: (player: ResolvePlayer) => void; onRemovePick: (id: number) => void }) {
  const slotRef = useRef<HTMLDivElement | null>(null);
  const reduce = useReducedMotion() ?? false;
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
          triggerClassName="h-12 min-w-0! rounded-control border-line bg-field px-3.5 shadow-inset-field transition-[border-color,box-shadow,background-color] duration-150 hover:border-ink-3 focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent-ink"
          inputClassName="h-12 text-ui focus-visible:outline-none!"
        />
      </div>
    );
  }
  return (
    <motion.div
      initial={reduce ? false : { opacity: 0, scale: 0.97 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.18, ease: EASE_OUT }}
      className="relative flex h-12 items-center rounded-control border border-line-soft bg-surface px-2.5 shadow-btn"
    >
      <span className="shrink-0 rounded-full" style={{ boxShadow: `0 0 0 2px color-mix(in srgb, ${playerSlotColor(index)} 65%, transparent)` }}>
        <CompareHeadshot id={pick.id} name={pick.name} team="" slotIndex={index} className="size-9 rounded-full" />
      </span>
      <span className="ml-2.5 min-w-0 pr-6">
        <span className="block truncate text-ui font-semibold leading-tight text-ink">{pick.name}</span>
        <span className="mt-0.5 block text-meta leading-none text-ink-2">{pick.season}</span>
      </span>
      <button
        type="button"
        aria-label={`Remove ${pick.name}`}
        className="absolute right-1.5 top-1/2 flex size-8 -translate-y-1/2 items-center justify-center rounded-full text-ink-3 transition-colors duration-150 hover:bg-hover hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-ink any-pointer-coarse:size-11"
        onClick={() => onRemovePick(pick.id)}
      ><X size={13} aria-hidden="true" /></button>
    </motion.div>
  );
}

function pickHelperLabel(count: number): string {
  return count === 0 ? "Pick two players" : "Pick one more player";
}

function teaserCaption(teasers: Record<string, TeaserLines | null | undefined>): string | null {
  const lines = EXAMPLES.map(example => teasers[example.key]);
  if (lines.some(value => value === undefined)) return TEASER_CAPTION;
  return lines.some(value => value?.some(Boolean)) ? TEASER_CAPTION : null;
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
  const examplesCaption = teaserCaption(teasers);
  return (
    <div className="flex w-full min-h-0 flex-1 flex-col bg-material-canvas px-4 py-5 sm:px-8 sm:py-6 lg:px-10 lg:py-8">
      <div className="mx-auto my-auto w-full max-w-6xl">
        <header className="w-full max-w-2xl">
          <h1 id="compare-composer-title" className="ds-page-title font-head">Compare players</h1>
          <p className="mt-2 text-body leading-normal text-ink-2">Season lines, impact, contracts, shooting zones, and age curves for two to four players.</p>
        </header>
        <section
          aria-labelledby="compare-composer-title"
          className="mt-5 grid w-full min-w-0 overflow-hidden rounded-3xl bg-material-panel shadow-material-panel lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]"
        >
          <div className="flex min-w-0 flex-col px-5 py-5 sm:px-6 lg:px-7 lg:py-6">
            <div className="grid gap-2.5">
              {Array.from({ length: visibleSlots }, (_, index) => renderSlot(index))}
            </div>
            <QuickAddRail picks={picks} picksFull={picks.length >= 4} onAdd={addFromSlot} />
            <div className="mt-auto pt-5">
              {starterError && <p role="alert" className="mb-3 rounded-control bg-red/10 px-3 py-2 text-meta text-red">Could not load that matchup. Search for the players instead.</p>}
              <div className="flex items-center gap-3">
                <Button
                  id="compare-composer-submit"
                  variant={canCompare ? "accent" : "secondary"}
                  size="md"
                  disabled={!canCompare}
                  onClick={onCompare}
                  className="h-11 flex-1 transition-[background-color,color,box-shadow,border-color,opacity] duration-200"
                >Compare</Button>
                {!canCompare && <p aria-live="polite" className="min-w-0 shrink-0 text-meta leading-snug text-ink-2">{pickHelperLabel(picks.length)}</p>}
              </div>
            </div>
          </div>
          <aside className="flex min-w-0 flex-col border-t border-line-soft bg-material-inset lg:border-l lg:border-t-0" aria-labelledby="compare-examples-title">
            <div className="px-4 pb-2 pt-5 lg:pt-6">
              <h2 id="compare-examples-title" className="font-head text-ui font-semibold tracking-tight text-ink">Start with a matchup</h2>
              {examplesCaption && <p className="mt-1 text-meta text-ink-2">{examplesCaption}</p>}
            </div>
            <div className="flex min-h-0 flex-1 flex-col pb-3 pt-1">
              <ExampleRail teasers={teasers} starterLoading={starterLoading} onLoadExample={onLoadExample} />
            </div>
          </aside>
        </section>
      </div>
    </div>
  );
}
