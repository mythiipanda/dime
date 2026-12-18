import { motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { CaretRightIcon } from "@phosphor-icons/react/dist/ssr/CaretRight";
import { PlusIcon } from "@phosphor-icons/react/dist/ssr/Plus";
import { XIcon } from "@phosphor-icons/react/dist/ssr/X";
import { EASE_OUT } from "@/lib/ease";
import { apiPath } from "@/lib/api";
import { BACKEND } from "@/lib/chat";
import { Button } from "../../ds/Button";
import PlayerSearch from "../PlayerSearch";
import { DEFAULT_SEASON, type Cite, type CompareData, type ExampleMatchup, type Pick, type ResolvePlayer, type SeasonLine } from "./compare-types";
import { CompareHeadshot } from "./compare-headshot";
import { playerSlotColor, shortPlayerName } from "./compare-slots";
import { METRICS, metricComparison } from "./compare-metrics";
import { humanDate, humanizeSourceName } from "@/lib/provenance";
import { sendToAsk } from "@/lib/ask-handoff";

const EXAMPLES: ExampleMatchup[] = [
  {
    key: "jokic-embiid",
    players: [
      { id: 203999, name: "Nikola Jokić", team: "DEN" },
      { id: 203954, name: "Joel Embiid", team: "PHI" },
    ],
  },
  {
    key: "wemby-chet",
    players: [
      { id: 1641705, name: "Victor Wembanyama", team: "SAS" },
      { id: 1631096, name: "Chet Holmgren", team: "OKC" },
    ],
  },
  {
    key: "ant-sga",
    players: [
      { id: 1630162, name: "Anthony Edwards", team: "MIN" },
      { id: 1628983, name: "Shai Gilgeous-Alexander", team: "OKC" },
    ],
  },
  {
    key: "luka-tatum",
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
const teaserCiteCache = new Map<string, Cite | null>();

function useExampleTeasers(): { teasers: Record<string, TeaserLines | null | undefined>; cites: Record<string, Cite | null | undefined> } {
  const [state, setState] = useState<{ teasers: Record<string, TeaserLines | null | undefined>; cites: Record<string, Cite | null | undefined> }>(() => {
    const teasers: Record<string, TeaserLines | null | undefined> = {};
    const cites: Record<string, Cite | null | undefined> = {};
    for (const example of EXAMPLES) {
      if (teaserCache.has(example.key)) teasers[example.key] = teaserCache.get(example.key);
      if (teaserCiteCache.has(example.key)) cites[example.key] = teaserCiteCache.get(example.key);
    }
    return { teasers, cites };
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
        if (!value?.ok || !Array.isArray(value.players)) return group.map(example => ({ key: example.key, lines: null, cite: null }));
        return group.map(example => ({
          key: example.key,
          lines: example.players.map(player => {
            const entry = value.players.find(candidate => candidate.player_id === player.id);
            return entry?.season_line?.ok && entry.season_line.row ? entry.season_line.row : null;
          }),
          cite: example.players.map(player => value.players.find(candidate => candidate.player_id === player.id)?.season_line.provenance).find(cite => cite?.table) ?? null,
        }));
      } catch {
        return group.map(example => ({ key: example.key, lines: null, cite: null }));
      }
    })).then(groupsResults => {
      const results = groupsResults.flat();
      if (!active) return;
      for (const result of results) {
        if (!result.lines?.some(Boolean)) continue;
        teaserCache.set(result.key, result.lines);
        teaserCiteCache.set(result.key, result.cite);
      }
      setState(current => {
        const teasers = { ...current.teasers };
        const cites = { ...current.cites };
        for (const result of results) {
          teasers[result.key] = result.lines;
          cites[result.key] = result.cite;
        }
        return { teasers, cites };
      });
    });
    return () => { active = false; };
  }, []);
  return state;
}

function teaserMetricValue(line: SeasonLine | null, metric: (typeof TEASER_METRICS)[number]): string {
  const value = line?.[metric.key];
  return typeof value === "number" && Number.isFinite(value) ? metric.fmt(value) : "—";
}

function ExampleIdentity({ player, index, side }: { player: ExampleMatchup["players"][number]; index: number; side: "left" | "right" }) {
  const headshot = <CompareHeadshot id={player.id} name={player.name} team={player.team} slotIndex={index} className="size-6 shrink-0 rounded-full sm:size-7" />;
  const name = (
    <span className="min-w-0 text-ui font-medium leading-tight text-ink line-clamp-2">
      {shortPlayerName(player.name)}
    </span>
  );
  return (
    <span className={`flex min-w-0 items-center gap-1.5 ${side === "left" ? "justify-start text-left" : "justify-end text-right"}`}>
      {side === "left" ? <>{headshot}{name}</> : <>{name}{headshot}</>}
    </span>
  );
}

function ExampleStat({ primary, secondary, primaryLeader, secondaryLeader }: { primary: string | null; secondary: string | null; primaryLeader: boolean; secondaryLeader: boolean }) {
  const primaryMissing = primary == null || primary === "—";
  const secondaryMissing = secondary == null || secondary === "—";
  return (
    <span className="flex flex-col items-center gap-1">
      <span className={`text-center text-data-sm tabular-nums leading-none sm:text-data-lg ${primaryMissing ? "font-medium text-ink-3" : primaryLeader ? "font-bold text-ink" : "font-semibold text-ink"}`}>
        {primary ?? ""}
      </span>
      <span className={`text-center text-meta tabular-nums leading-none sm:text-data-sm ${secondaryMissing ? "text-ink-3" : secondaryLeader ? "font-semibold text-ink-2" : "text-ink-3"}`}>
        {secondary ?? ""}
      </span>
    </span>
  );
}

function ExampleRow({ example, lines, onLoad }: { example: ExampleMatchup; lines: TeaserLines | null | undefined; onLoad: () => void }) {
  const [primaryMetric, secondaryMetric] = TEASER_METRICS;
  const pending = lines === undefined;
  const statValues = (metric: (typeof TEASER_METRICS)[number]) => example.players.map((_, index) => pending ? null : teaserMetricValue(lines?.[index] ?? null, metric));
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
      onClick={onLoad}
      className="group grid min-h-15 w-full min-w-0 flex-1 cursor-pointer grid-cols-[minmax(0,1fr)_2.25rem_1.125rem_2.25rem_minmax(0,1fr)_0.625rem] items-center gap-x-0.5 px-2 py-2 text-left transition-[background-color] duration-150 hover:bg-accent-tint/45 focus-visible:outline focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-accent-ink active:bg-accent-tint/70 disabled:cursor-not-allowed disabled:opacity-70 sm:min-h-14 sm:grid-cols-[minmax(0,1fr)_4rem_1.5rem_4rem_minmax(0,1fr)_1rem] sm:gap-x-2 sm:px-4"
    >
      <ExampleIdentity player={example.players[0]} index={0} side="left" />
      <ExampleStat primary={primaryStats[0]} secondary={secondaryStats[0]} primaryLeader={primaryLeader === 0} secondaryLeader={secondaryLeader === 0} />
      <span className="flex items-center justify-center" aria-hidden="true">
        <span className="text-meta font-semibold lowercase text-ink-3">vs</span>
      </span>
      <ExampleStat primary={primaryStats[1]} secondary={secondaryStats[1]} primaryLeader={primaryLeader === 1} secondaryLeader={secondaryLeader === 1} />
      <ExampleIdentity player={example.players[1]} index={1} side="right" />
      <span className="flex items-center justify-center" aria-hidden="true">
        <CaretRightIcon size={16} className="text-ink-3 transition-colors duration-150 group-hover:text-accent-ink motion-reduce:transition-none" />
      </span>
    </button>
  );
}

function ExampleRail({ teasers, onLoadExample }: { teasers: Record<string, TeaserLines | null | undefined>; onLoadExample: (players: ExampleMatchup["players"]) => void }) {
  const renderExample = (example: ExampleMatchup) => (
    <ExampleRow
      key={example.key}
      example={example}
      lines={teasers[example.key]}
      onLoad={() => onLoadExample(example.players)}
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
          triggerClassName="h-14 min-w-0! rounded-control border-line bg-field px-3.5 shadow-inset-field transition-[border-color,box-shadow,background-color] duration-150 hover:border-ink-3 focus-within:outline focus-within:outline-2 focus-within:outline-accent-ink"
          inputClassName="h-14 text-ui focus-visible:outline-none!"
        />
      </div>
    );
  }
  return (
    <motion.div
      initial={reduce ? false : { opacity: 0, scale: 0.97 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.18, ease: EASE_OUT }}
      className="relative flex h-14 items-center rounded-control border border-line-soft bg-surface px-2.5"
    >
      <span className="shrink-0 rounded-full" style={{ outline: `2px solid color-mix(in srgb, ${playerSlotColor(index)} 65%, transparent)` }}>
        <CompareHeadshot id={pick.id} name={pick.name} team="" slotIndex={index} className="size-9 rounded-full" />
      </span>
      <span className="ml-2.5 min-w-0 pr-6">
        <span className="block truncate text-ui font-semibold leading-tight text-ink">{pick.name}</span>
        <span className="mt-0.5 block text-meta leading-none text-ink-2">{pick.season}</span>
      </span>
      <button
        type="button"
        aria-label={`Remove ${pick.name}`}
        data-compare-remove={pick.id}
        className="absolute right-1.5 top-1/2 flex size-8 -translate-y-1/2 items-center justify-center rounded-full text-ink-3 transition-colors duration-150 hover:bg-hover hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-ink any-pointer-coarse:size-11"
        onClick={() => onRemovePick(pick.id)}
      ><XIcon size={14} aria-hidden="true" /></button>
    </motion.div>
  );
}

function AddSlotButton({ index, onReveal }: { index: number; onReveal: () => void }) {
  return (
    <Button
      variant="quiet"
      onClick={onReveal}
      className="h-11 w-full border border-dashed border-material-line-strong font-medium text-ink-2 hover:border-ink-3 hover:text-ink"
    >
      <PlusIcon size={16} aria-hidden="true" />
      Add a {index === 2 ? "third" : "fourth"} player
    </Button>
  );
}

function ExampleSourceLine({ cite }: { cite: Cite }) {
  const fresh = humanDate(cite.as_of ? String(cite.as_of) : null);
  return (
    <p className="text-meta text-ink-3" title={cite.table}>
      {humanizeSourceName(cite.table ?? "")}{fresh ? ` · as of ${fresh}` : ""}
    </p>
  );
}

function teaserCaption(teasers: Record<string, TeaserLines | null | undefined>): string | null {
  const lines = EXAMPLES.map(example => teasers[example.key]);
  if (lines.some(value => value === undefined)) return TEASER_CAPTION;
  return lines.some(value => value?.some(Boolean)) ? TEASER_CAPTION : null;
}

export function CompareEmptyState({ picks, onAddPick, onRemovePick, onCompare, onLoadExample, notice }: {
  picks: Pick[];
  onAddPick: (player: ResolvePlayer) => void;
  onRemovePick: (id: number) => void;
  onCompare: () => void;
  onLoadExample: (players: ExampleMatchup["players"]) => void;
  notice?: string | null;
}) {
  const canCompare = picks.length >= 2;
  const { teasers, cites } = useExampleTeasers();
  const previousPickCount = useRef(picks.length);
  const focusAfterPick = useRef(false);
  const [revealedSlot, setRevealedSlot] = useState<number | null>(null);
  const addFromSlot = (index: number, player: ResolvePlayer) => {
    focusAfterPick.current = true;
    if (revealedSlot === index) setRevealedSlot(null);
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
  useEffect(() => {
    if (picks.length < 2) setRevealedSlot(null);
  }, [picks.length]);
  useEffect(() => {
    if (revealedSlot == null) return;
    requestAnimationFrame(() => document.getElementById("compare-player-search")?.focus({ preventScroll: true }));
  }, [revealedSlot]);
  const renderSlot = (index: number) => (
    <ComposerSlot
      key={index}
      pick={picks[index]}
      index={index}
      picksFull={picks.length >= 4}
      activeSearch={index === picks.length}
      onAddPick={player => addFromSlot(index, player)}
      onRemovePick={onRemovePick}
    />
  );
  const baseSlotCount = Math.min(4, Math.max(2, picks.length));
  const slotIndexes = Array.from({ length: baseSlotCount }, (_, index) => index);
  if (revealedSlot != null && picks.length >= 2 && revealedSlot < 4 && !slotIndexes.includes(revealedSlot)) slotIndexes.push(revealedSlot);
  const canRevealSlot = picks.length >= 2 && picks.length < 4 && revealedSlot == null;
  const [submitAttempted, setSubmitAttempted] = useState(false);
  useEffect(() => {
    if (canCompare) setSubmitAttempted(false);
  }, [canCompare]);
  const handleCompareClick = () => {
    if (canCompare) {
      onCompare();
      return;
    }
    setSubmitAttempted(true);
    document.getElementById("compare-player-search")?.focus({ preventScroll: true });
  };
  const missingCount = Math.max(0, 2 - picks.length);
  const validationLabel = missingCount === 1 ? "Add one more player to compare." : "Add two players to compare.";
  const examplesCaption = teaserCaption(teasers);
  const exampleCites = EXAMPLES.map(example => cites[example.key]).filter((cite): cite is Cite => Boolean(cite?.table));
  const exampleCite = exampleCites.length === EXAMPLES.length && new Set(exampleCites.map(cite => `${cite.table}:${cite.as_of ?? ""}`)).size === 1 ? exampleCites[0] : null;
  return (
    <div className="flex w-full min-h-0 flex-1 flex-col bg-material-canvas px-4 py-5 sm:px-8 sm:py-6 lg:px-10 lg:py-8">
      <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col justify-center">
        <section
          aria-labelledby="compare-composer-title"
          className="grid w-full min-w-0 overflow-hidden rounded-3xl bg-material-panel shadow-material-panel lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]"
        >
          <div className="flex min-w-0 flex-col px-5 py-5 sm:px-6 lg:px-7 lg:py-6">
            <div className="flex h-full flex-col">
              <header>
                <h1 id="compare-composer-title" className="ds-page-title font-head">Compare players</h1>
              </header>
              <div className="mt-5 grid gap-3">
                {slotIndexes.map(renderSlot)}
              </div>
              {notice && <p role="status" className="pt-2 text-meta leading-snug text-ink-2">{notice}</p>}
              {canRevealSlot && <div className="pt-3"><AddSlotButton index={picks.length} onReveal={() => setRevealedSlot(picks.length)} /></div>}
              <div className="mt-auto pt-5">
                {submitAttempted && !canCompare && (
                  <p role="alert" className="mb-2 text-meta leading-snug text-red">{validationLabel}</p>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    id="compare-composer-submit"
                    variant={canCompare ? "accent" : "secondary"}
                    size="md"
                    onClick={handleCompareClick}
                    className="h-11 w-full transition-[background-color,color,box-shadow,border-color,opacity] duration-200 sm:w-auto sm:min-w-40"
                  >Compare</Button>
                  {canCompare && (
                    <Button
                      variant="quiet"
                      size="md"
                      data-testid="send-to-ask"
                      title="Stage these players as an editable question in your Ask chat"
                      className="h-11"
                      onClick={() => sendToAsk({
                        text: `Compare ${picks.map(pick => `${pick.name} (${pick.season})`).join(" vs ")}: season lines, impact and rank, shooting zones, contracts, and age curves.`,
                        source: "compare",
                        context: { kind: "compare", summary: `compare ${picks.map(pick => pick.name).join(" vs ")}`, entities: { players: picks.map(pick => ({ name: pick.name, season: pick.season })) } },
                      })}
                    >Send to Ask</Button>
                  )}
                </div>
              </div>
            </div>
          </div>
          <aside className="flex min-w-0 flex-col border-t border-line-soft bg-material-inset lg:border-l lg:border-t-0" aria-labelledby="compare-examples-title">
            <div className="px-4 pb-2 pt-5 lg:pt-6">
              <h2 id="compare-examples-title" className="font-head text-ui font-semibold tracking-tight text-ink">Start with a matchup</h2>
              {examplesCaption && <p className="mt-1 text-meta text-ink-2">{examplesCaption}</p>}
            </div>
            <div className="flex min-h-0 flex-1 flex-col pb-3 pt-1">
              <ExampleRail teasers={teasers} onLoadExample={onLoadExample} />
            </div>
          </aside>
        </section>
      </div>
      {exampleCite && (
        <div className="mx-auto w-full max-w-6xl border-t border-line-soft pt-3">
          <ExampleSourceLine cite={exampleCite} />
        </div>
      )}
    </div>
  );
}
