import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { apiPath } from "@/lib/api";
import { BACKEND } from "@/lib/chat";
import { Button } from "../../ds/Button";
import PlayerSearch from "../PlayerSearch";
import { DEFAULT_SEASON, type CompareData, type ExampleMatchup, type Pick, type ResolvePlayer, type SeasonLine } from "./compare-types";
import { CompareHeadshot } from "./compare-headshot";
import { PlayerSlotDot } from "./compare-slots";
import { METRICS } from "./compare-metrics";
import { EmptyStage, EmptyStageHeader, EmptyTeaserSection, teaserCardChrome } from "./empty-stage";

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

function TeaserStatRows({ lines }: { lines: TeaserLines }) {
  return (
    <span className="mt-4 block border-t border-line-soft pt-3" aria-hidden="true">
      {TEASER_METRICS.map(metric => {
        const values = lines.map(line => {
          const value = line?.[metric.key];
          return typeof value === "number" && Number.isFinite(value) ? value : null;
        });
        const best = Math.max(-Infinity, ...values.filter((value): value is number => value != null));
        return (
          <span key={metric.key} className="grid grid-cols-[minmax(0,1fr)_3rem_minmax(0,1fr)] items-baseline gap-1 py-0.5">
            <span className={`text-right text-ui tabular-nums ${values[0] != null && values[0] === best && values[0] !== values[1] ? "font-bold text-ink" : "font-medium text-ink-2"}`}>
              {values[0] != null ? metric.fmt(values[0]) : "–"}
            </span>
            <span className="text-center text-meta text-ink-3">{metric.label}</span>
            <span className={`text-ui tabular-nums ${values[1] != null && values[1] === best && values[0] !== values[1] ? "font-bold text-ink" : "font-medium text-ink-2"}`}>
              {values[1] != null ? metric.fmt(values[1]) : "–"}
            </span>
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
      className={`group ${teaserCardChrome}`}
    >
      <span className="grid grid-cols-[minmax(0,1fr)_2rem_minmax(0,1fr)] items-center">
        {example.players.map((player, index) => (
          <span key={player.id} className={`flex min-w-0 flex-col items-center ${index === 0 ? "" : "col-start-3"}`}>
            <CompareHeadshot
              id={player.id}
              name={player.name}
              team={player.team}
              slotIndex={index}
              className="h-14 w-[4.5rem] rounded-lg"
            />
            <span className="mt-2 flex min-h-[2.1rem] max-w-full items-end justify-center gap-1.5 text-ui font-bold leading-tight text-ink transition-colors duration-150 group-hover:text-accent-ink">
              <PlayerSlotDot index={index} className="self-center" />
              <span className="min-w-0 text-center text-balance">{player.name}</span>
            </span>
            <span className="mt-0.5 text-meta leading-tight text-ink-3">{player.team}</span>
          </span>
        ))}
        <span aria-hidden="true" className="col-start-2 row-start-1 self-start pt-6 text-center text-meta font-bold text-ink-3">vs</span>
      </span>
      {lines ? <TeaserStatRows lines={lines} /> : null}
      {loading ? <span className="mt-3 block text-center text-meta text-ink-3">Loading…</span> : null}
    </button>
  );
}

function ComposerChip({ pick, index, onRemovePick }: { pick: Pick; index: number; onRemovePick: (id: number) => void }) {
  return (
    <span className="flex min-h-9 items-center gap-1 rounded-full border border-line bg-surface py-1 pl-3 pr-1 text-meta font-bold text-ink">
      <PlayerSlotDot index={index} className="mr-1" />
      {pick.name}
      <button type="button" aria-label={`Remove ${pick.name}`} className="flex size-6 items-center justify-center rounded-full text-ink-3 transition-colors duration-150 hover:bg-hover hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-ink" onClick={() => onRemovePick(pick.id)}><X size={13} aria-hidden="true" /></button>
    </span>
  );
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
    <EmptyStage>
      <EmptyStageHeader
        title="Compare players"
        lede="Season lines, impact, contracts, and shooting zones for two to four players, side by side."
        actions={
          <div className="mx-auto max-w-lg">
            {picks.length > 0 && (
              <div className="mb-4 flex flex-wrap items-center justify-center gap-2">
                {picks.map((pick, index) => (
                  <ComposerChip key={pick.id} pick={pick} index={index} onRemovePick={onRemovePick} />
                ))}
              </div>
            )}
            <div className="flex items-center justify-center gap-3">
              <div className="min-w-52 flex-1">
                <PlayerSearch id="compare-player-search" wide onPick={onAddPick} disabled={picks.length >= 4} placeholder="Search players…" />
              </div>
              {canCompare && <Button variant="primary" onClick={onCompare}>Compare</Button>}
            </div>
          </div>
        }
      />

      <EmptyTeaserSection label="Start with a matchup" meta={`${DEFAULT_SEASON} season`}>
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
      </EmptyTeaserSection>
      {starterError && <p role="alert" className="mt-3 text-center text-meta text-red">Could not load those players right now. Try the search instead.</p>}
    </EmptyStage>
  );
}
