import { useEffect, useRef, useState } from "react";
import { LoaderCircle, X } from "lucide-react";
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

function teaserLineSummary(line: SeasonLine | null): string {
  if (!line) return "Season line unavailable";
  return TEASER_METRICS.map(metric => {
    const value = line[metric.key];
    return typeof value === "number" && Number.isFinite(value) ? `${metric.fmt(value)} ${metric.label}` : null;
  }).filter(Boolean).join(" · ");
}

function TeaserStatLines({ example, lines }: { example: ExampleMatchup; lines: TeaserLines }) {
  return (
    <span className="mt-2.5 block border-t border-line-soft pt-1.5">
      {example.players.map((player, index) => (
        <span key={player.id} className="block py-1">
          <span className="flex items-center gap-2">
            <PlayerSlotDot index={index} />
            <span className="text-meta font-semibold text-ink-2">{shortPlayerName(player.name)}</span>
          </span>
          <span className="mt-0.5 block pl-4 text-meta tabular-nums text-ink-3">{teaserLineSummary(lines[index] ?? null)}</span>
        </span>
      ))}
    </span>
  );
}

function ExampleCard({ example, lines, loading, disabled, onLoad }: { example: ExampleMatchup; lines: TeaserLines | null | undefined; loading: boolean; disabled: boolean; onLoad: () => void }) {
  return (
    <button
      type="button"
      aria-label={`Compare ${example.players.map(player => player.name).join(" vs ")}`}
      aria-busy={loading || undefined}
      disabled={disabled}
      onClick={onLoad}
      className="group flex min-w-0 flex-col rounded-2xl border border-line bg-surface px-3 py-3 text-left transition-[background-color,border-color,box-shadow] duration-150 hover:border-accent-ink/50 hover:bg-accent-tint/45 hover:shadow-btn focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-ink active:border-accent-ink/70 active:bg-inset disabled:cursor-not-allowed disabled:border-line disabled:bg-inset disabled:shadow-none disabled:opacity-70"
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
          <span className="flex items-baseline gap-2">
            <span className="block min-w-0 text-ui font-bold leading-snug text-ink transition-colors duration-150 group-hover:text-accent-ink">{example.label}</span>
            {loading ? <LoaderCircle size={14} className="shrink-0 animate-spin text-accent-ink motion-reduce:animate-none" aria-hidden="true" /> : null}
          </span>
          <span className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-meta text-ink-3">
            {example.players.map((player, index) => (
              <span key={player.id} className="inline-flex min-w-0 items-center gap-1.5">
                <PlayerSlotDot index={index} />
                <span className="truncate">{player.team}</span>
              </span>
            ))}
          </span>
        </span>
      </span>
      {lines ? <TeaserStatLines example={example} lines={lines} /> : null}
    </button>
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
        className="flex min-h-[5.5rem] min-w-0 flex-col justify-center rounded-2xl border border-line-strong bg-field p-3 shadow-inset-field transition-[background-color,border-color,box-shadow] duration-150 focus-within:border-accent-ink focus-within:bg-surface focus-within:ring-1 focus-within:ring-accent-ink"
      >
        <span className="mb-1 flex items-center gap-1.5 px-1 text-meta font-semibold text-ink-3"><PlayerSlotDot index={index} />{label}</span>
        <PlayerSearch
          id={activeSearch ? "compare-player-search" : `compare-player-search-slot-${index}`}
          wide
          inputLabel={`Search ${label.toLowerCase()}`}
          onPick={onAddPick}
          disabled={picksFull}
          placeholder={`Search ${label.toLowerCase()}…`}
          triggerClassName="h-11 min-w-0 rounded-xl border-transparent bg-transparent px-1 shadow-none hover:border-transparent focus-within:ring-0"
          inputClassName="h-11 text-ui placeholder:text-ink-3"
        />
      </div>
    );
  }
  return (
    <div className="relative flex min-h-[5.5rem] items-center rounded-2xl border border-line bg-inset p-3">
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
  if (count === 0) return "Choose the first player.";
  if (count === 1) return "Choose the second player.";
  const remaining = 4 - count;
  return remaining > 0 ? `Compare now, or add up to ${remaining} more.` : "Compare these four players.";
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
    <div className="mx-auto flex min-h-[calc(100dvh-11rem)] w-full max-w-[1180px] flex-col justify-center px-4 py-5 sm:px-6 sm:py-7">
      <div className="grid min-w-0 items-center gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        <section aria-labelledby="compare-composer-title" className="min-w-0 rounded-3xl border border-line bg-surface p-4 shadow-card sm:p-5">
          <header className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h1 id="compare-composer-title" className="font-head text-[1.375rem] font-bold leading-tight tracking-[-0.02em] text-ink sm:text-[1.625rem]">Compare players</h1>
              <p className="mt-2 max-w-xl text-ui leading-relaxed text-ink-2">Choose two players to begin. Add up to two more before comparing.</p>
            </div>
            <span className="rounded-full border border-line bg-inset px-3 py-1.5 text-meta font-semibold tabular-nums text-ink-2">{picks.length} of 4</span>
          </header>
          <div className="mt-5 grid gap-2.5">
            <div className="grid items-center gap-2.5 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
              {renderSlot(0)}
              <span aria-hidden="true" className="flex size-8 items-center justify-center justify-self-center rounded-full border border-line-strong bg-surface text-meta font-bold text-ink-3 shadow-btn">vs</span>
              {renderSlot(1)}
            </div>
            {extraSlots.length > 0 && (
              <div className={`grid gap-2.5 ${extraSlots.length > 1 ? "sm:grid-cols-2" : ""}`}>
                {extraSlots.map(index => renderSlot(index))}
              </div>
            )}
          </div>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line-soft pt-4">
            <p id="compare-composer-status" className="min-w-0 flex-1 text-meta text-ink-3">{compareStatus(picks.length)}</p>
            <Button id="compare-composer-submit" variant="primary" onClick={onCompare} disabled={!canCompare} aria-describedby="compare-composer-status" className="max-sm:w-full sm:min-w-32">Compare players</Button>
          </div>
          {starterError && <p role="alert" className="mt-3 rounded-control bg-red/10 px-3 py-2 text-meta text-red">Could not load those players right now. Try the search instead.</p>}
        </section>
        <aside className="min-w-0 xl:border-l xl:border-line-soft xl:pl-5" aria-labelledby="compare-examples-title">
          <div className="px-1">
            <h2 id="compare-examples-title" className="text-ui font-bold text-ink">Start with a matchup</h2>
            <p className="mt-1 text-meta text-ink-3">{DEFAULT_SEASON} season lines</p>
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
