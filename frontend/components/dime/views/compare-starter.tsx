import { useEffect, useMemo, useState } from "react";
import { apiPath } from "@/lib/api";
import { BACKEND } from "@/lib/chat";
import { moneyMillions } from "@/lib/money";
import { SourceLine } from "@/components/ds/SourceLine";
import { ArrowRight } from "lucide-react";
import { Button } from "../../ds/Button";
import { Skeleton } from "../../ds/Skeleton";
import { DEFAULT_SEASON, type ComparePlayer, type ExampleMatchup } from "./compare-types";
import { CompareHeadshot } from "./compare-headshot";
import { PlayerSlotDot } from "./compare-slots";
import { formatSeasonMetric, MetricCompareRows, PREVIEW_METRICS } from "./compare-metrics";

const money = moneyMillions;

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

const FEATURED_EXAMPLE = EXAMPLES[0];

export function useExampleData(picksLength: number, hydrated: boolean) {
  const [exampleData, setExampleData] = useState<Record<string, ComparePlayer[]>>({});
  const [previewReady, setPreviewReady] = useState(false);

  useEffect(() => {
    if (!hydrated || picksLength >= 2) return;
    let active = true;
    void Promise.all(EXAMPLES.map(async example => {
      const playersParam = example.players.map(player => `${player.id}:${DEFAULT_SEASON}`).join(",");
      try {
        const response = await fetch(`${BACKEND}${apiPath(`/compare?players=${encodeURIComponent(playersParam)}`)}`);
        const value = await response.json();
        return [example.key, value?.ok && Array.isArray(value.players) ? value.players : []] as const;
      } catch {
        return [example.key, []] as const;
      }
    })).then(entries => {
      if (!active) return;
      setExampleData(Object.fromEntries(entries) as Record<string, ComparePlayer[]>);
      setPreviewReady(true);
    });
    return () => { active = false; };
  }, [picksLength, hydrated]);

  return { exampleData, previewReady };
}

function ExampleCardHeadshots({ example }: { example: ExampleMatchup }) {
  return (
    <span className="relative h-9 w-[58px] shrink-0" aria-hidden="true">
      {example.players.map((player, index) => (
        <CompareHeadshot
          key={player.id}
          id={player.id}
          name={player.name}
          team={player.team}
          slotIndex={index}
          className={`absolute top-0 h-9 w-12 rounded-md ${index === 0 ? "left-0" : "left-[22px]"}`}
        />
      ))}
    </span>
  );
}

function FeaturedPreview({ exampleData, previewReady, starterLoading, onLoadExample }: {
  exampleData: Record<string, ComparePlayer[]>;
  previewReady: boolean;
  starterLoading: string | null;
  onLoadExample: (key: string, names: string[]) => void;
}) {
  const featuredExample = FEATURED_EXAMPLE;
  const previewPlayers = exampleData[featuredExample.key] ?? [];
  const previewPlayersById = useMemo(() => new Map(previewPlayers.map(player => [player.player_id, player])), [previewPlayers]);
  const previewCite = previewPlayers.find(player => player.season_line.ok)?.season_line.provenance ?? previewPlayers[0]?.season_line.provenance;
  return (
    <div className="mt-4 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-head text-body font-semibold text-ink" style={{ wordSpacing: "0.12em" }}>{featuredExample.label}</h2>
        <Button size="sm" variant="secondary" loading={starterLoading === featuredExample.key} onClick={() => onLoadExample(featuredExample.key, featuredExample.names)}>Run comparison</Button>
      </div>
      <div className="mt-4 grid gap-4 border-y border-line py-4 sm:grid-cols-2">
        {featuredExample.players.map((examplePlayer, exampleIndex) => {
          const player = previewPlayersById.get(examplePlayer.id);
          const team = player?.season_line.row?.team ?? examplePlayer.team;
          return (
            <div key={examplePlayer.id} className="flex min-w-0 items-center gap-3">
              <CompareHeadshot id={examplePlayer.id} name={examplePlayer.name} team={team} slotIndex={exampleIndex} className="h-[52px] w-[72px]" />
              <div className="min-w-0">
                <p className="flex items-center gap-1.5 truncate text-ui font-bold text-ink"><PlayerSlotDot index={exampleIndex} />{examplePlayer.name}</p>
                <p className="mt-1 flex items-center gap-1.5 text-meta text-ink-3">
                  {team}{player?.season_line.row ? ` · age ${player.season_line.row.age}` : ""}
                </p>
              </div>
            </div>
          );
        })}
      </div>
      {!previewReady ? (
        <div className="mt-4 space-y-3" role="status" aria-label="Loading comparison preview">
          {PREVIEW_METRICS.map(metric => <Skeleton key={metric.key} className="h-5 w-full" />)}
        </div>
      ) : (
        <>
          <div className="mt-4 min-w-0 text-meta">
            <MetricCompareRows
              metricDefs={PREVIEW_METRICS}
              playerNames={featuredExample.players.map(player => player.name)}
              valuesFor={metric => featuredExample.players.map(player => previewPlayersById.get(player.id)?.season_line.row?.[metric.key])}
              entriesFor={metric => featuredExample.players.map(player => ({
                value: previewPlayersById.get(player.id)?.season_line.row?.[metric.key],
                formatted: formatSeasonMetric(previewPlayersById.get(player.id), metric),
                team: previewPlayersById.get(player.id)?.season_line.row?.team ?? player.team,
              }))}
              showGroups={false}
            />
          </div>
          {previewPlayers.length > 0 && (
            <div className="mt-4 flex flex-wrap gap-x-8 gap-y-2 text-meta">
              {featuredExample.players.map((examplePlayer, exampleIndex) => {
                const player = previewPlayersById.get(examplePlayer.id);
                const contract = player?.contract.row;
                return (
                  <div key={examplePlayer.id} className="flex items-baseline gap-2">
                    <PlayerSlotDot index={exampleIndex} className="self-center" />
                    <span className="font-bold text-ink-2">{examplePlayer.name.split(" ").at(-1)}</span>
                    <span className="text-ink-3">salary</span>
                    <span className="tabular-nums font-bold text-ink">{contract ? money(contract.salary) : "-"}</span>
                  </div>
                );
              })}
            </div>
          )}
          {previewCite && <SourceLine table={previewCite.table} asOf={previewCite.as_of ? String(previewCite.as_of) : null} className="mt-4 border-t border-line/70" />}
        </>
      )}
    </div>
  );
}

export function CompareEmptyState({ exampleData, previewReady, starterLoading, starterError, onLoadExample }: {
  exampleData: Record<string, ComparePlayer[]>;
  previewReady: boolean;
  starterLoading: string | null;
  starterError: boolean;
  onLoadExample: (key: string, names: string[]) => void;
}) {
  return (
    <div className="border-y border-line py-5">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-meta font-bold text-ink-3">Start with an example</h2>
        <span className="text-meta text-ink-3">2025-26 season</span>
      </div>
      <FeaturedPreview exampleData={exampleData} previewReady={previewReady} starterLoading={starterLoading} onLoadExample={onLoadExample} />
      <div className="mt-4 grid gap-3 border-t border-line pt-4 sm:grid-cols-2">
        {EXAMPLES.filter(example => example.key !== FEATURED_EXAMPLE.key).map(example => (
          <button
            key={example.key}
            type="button"
            aria-label={`Compare ${example.players.map(player => player.name).join(" vs ")}`}
            disabled={starterLoading != null}
            onClick={() => onLoadExample(example.key, example.names)}
            className="group flex items-center gap-3 rounded-xl border border-line bg-surface px-3.5 py-3 text-left transition-colors duration-150 hover:border-line-strong hover:bg-hover/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-ink disabled:opacity-60"
          >
            <ExampleCardHeadshots example={example} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-meta font-bold text-ink transition-colors duration-150 group-hover:text-accent-ink">{example.label}</span>
              <span className="mt-0.5 block truncate text-meta tabular-nums text-ink-3">
                {example.players.map((player, index) => {
                  const line = exampleData[example.key]?.find(candidate => candidate.player_id === player.id)?.season_line.row;
                  const team = line?.team ?? player.team;
                  return (
                    <span key={player.id}>
                      {index > 0 && " · "}
                      {team}{line ? ` ${line.ppg.toFixed(1)} PTS` : ""}
                    </span>
                  );
                })}
              </span>
            </span>
            {starterLoading === example.key ? (
              <span className="shrink-0 text-meta text-ink-3">Loading…</span>
            ) : (
              <ArrowRight size={13} aria-hidden="true" className="shrink-0 text-ink-3 opacity-0 transition-opacity duration-150 group-hover:opacity-100" />
            )}
          </button>
        ))}
      </div>
      {starterError && <p role="alert" className="mt-3 text-meta text-red">Could not load those players right now. Try the search instead.</p>}
    </div>
  );
}
