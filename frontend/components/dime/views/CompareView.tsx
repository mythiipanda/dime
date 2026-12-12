"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import { apiPath } from "@/lib/api";
import { BACKEND } from "@/lib/chat";
import type { DimeArtifact } from "@/lib/dime-stream";
import { boardReportHtml, boardReportMarkdown } from "@/lib/board-report";
import PinButton from "../PinButton";
import PlayerSearch from "../PlayerSearch";
import { Button } from "../../ds/Button";
import { AskAction } from "../AskAction";
import { comparisonBoardUrlSegment, createComparisonBoard, newEntityId } from "@/lib/comparison-boards";
import { Skeleton } from "../../ds/Skeleton";
import { ChevronDown, X } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { SourceLine } from "@/components/ds/SourceLine";
import { DEFAULT_SEASON, PICKS_KEY, type Cite, type CompareData, type Pick, type ResolvePlayer } from "./compare-types";
import { playerColumnClass, PlayerSlotDot, shortPlayerName } from "./compare-slots";
import { formatSeasonMetric, METRICS, metricComparison, metricCountNoun, MetricCompareRows } from "./compare-metrics";
import { buildCompareReport, comparePinArtifact } from "./compare-report";
import { CompareEmptyState } from "./compare-starter";
import { ErrorSurface } from "@/components/shell/ErrorSurface";
import { ComparePlayerStrip } from "./compare-player-strip";
import { CompareZonesPanel } from "./compare-zones-panel";
import { CompareArcPanel } from "./compare-arc-panel";
import { CompareContractRows, CompareImpactRows } from "./compare-sections";

function Section({ title, cite, artifact, children, wide }: { title: string; cite?: Cite; artifact?: DimeArtifact; children: React.ReactNode; wide?: boolean }) {
  return (
    <section className={`min-w-0 border-t border-line pt-4 ${wide ? "xl:col-span-2" : ""}`}>
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h3 className="font-head text-body font-semibold text-ink" style={{ wordSpacing: "0.12em" }}>{title}</h3>
        {artifact && <PinButton artifact={artifact} />}
      </div>
      {children}
      <SourceLine table={cite?.table} asOf={cite?.as_of ? String(cite.as_of) : null} />
    </section>
  );
}

export default function CompareView({ onAsk, initialPicks, onOpenBoard }: { onAsk?: (text: string, context?: import("@/lib/view-context").ViewContext) => void; initialPicks?: Pick[]; onOpenBoard?: (id: string) => void }) {
  const [picks, setPicks] = useState<Pick[]>(initialPicks ?? []);
  const [data, setData] = useState<CompareData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [savingBoard, setSavingBoard] = useState(false);
  const [starterLoading, setStarterLoading] = useState<string | null>(null);
  const [starterError, setStarterError] = useState(false);
  const [started, setStarted] = useState(() => (initialPicks?.length ?? 0) >= 2);

  useEffect(() => {
    if (!initialPicks) {
      try {
        const saved = JSON.parse(window.localStorage.getItem(PICKS_KEY) ?? "[]");
        if (Array.isArray(saved)) setPicks(saved.filter((item): item is Pick => typeof item?.id === "number" && typeof item?.name === "string").slice(0, 4));
      } catch {}
    }
    setHydrated(true);
  }, [initialPicks]);

  useEffect(() => {
    if (!hydrated) return;
    try { window.localStorage.setItem(PICKS_KEY, JSON.stringify(picks)); } catch {}
    if (picks.length < 2 || !started) { setData(null); setError(null); return; }
    let active = true;
    setLoading(true);
    setError(null);
    const playersParam = picks.map(pick => `${pick.id}:${pick.season}`).join(",");
    fetch(`${BACKEND}${apiPath(`/compare?players=${encodeURIComponent(playersParam)}`)}`)
      .then(response => response.json())
      .then(value => {
        if (!active) return;
        if (!value.ok) setError(value.error ?? "Could not load the comparison");
        else setData(value);
      })
      .catch(() => { if (active) setError("Could not load the comparison"); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [picks, hydrated, attempt, started]);

  const addPick = (player: ResolvePlayer) => {
    if (picks.some(pick => pick.id === player.id) || picks.length >= 4) return;
    setPicks([...picks, { id: player.id, name: player.full_name, season: DEFAULT_SEASON }]);
  };
  const resolvePlayer = async (name: string): Promise<ResolvePlayer | null> => {
    try {
      const response = await fetch(`${BACKEND}${apiPath(`/resolve?q=${encodeURIComponent(name)}`)}`);
      const value = await response.json();
      return (value?.rows?.players ?? [])[0] ?? null;
    } catch {
      return null;
    }
  };
  const loadExample = async (key: string, names: string[]) => {
    if (starterLoading) return;
    setStarterLoading(key);
    setStarted(true);
    setStarterError(false);
    const resolved = await Promise.all(names.map(resolvePlayer));
    const players = resolved.filter((player): player is ResolvePlayer => player != null);
    setStarterLoading(null);
    if (players.length !== names.length) { setStarterError(true); return; }
    setPicks(current => {
      const merged = [...current];
      for (const player of players) {
        if (!merged.some(pick => pick.id === player.id) && merged.length < 4) merged.push({ id: player.id, name: player.full_name, season: DEFAULT_SEASON });
      }
      return merged;
    });
  };
  const setSeason = (id: number, season: string) => setPicks(picks.map(pick => pick.id === id ? { ...pick, season } : pick));
  const removePick = (id: number) => setPicks(picks.filter(pick => pick.id !== id));

  const players = useMemo(() => data?.players ?? [], [data]);

  const exportReport = (pdf: boolean) => {
    setExporting(true);
    try {
      const report = buildCompareReport(players);
      const base = `compare-${players.map(player => player.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")).join("-vs-")}`;
      if (pdf) {
        const win = window.open("", "_blank");
        if (!win) { setError("Pop-up blocked. Allow pop-ups to export the PDF report."); return; }
        win.document.write(boardReportHtml(report));
        win.document.close();
        win.print();
      } else {
        const url = URL.createObjectURL(new Blob([boardReportMarkdown(report)], { type: "text/markdown;charset=utf-8;" }));
        const a = document.createElement("a");
        a.href = url;
        a.download = `${base}-report.md`;
        a.click();
        URL.revokeObjectURL(url);
      }
    } finally { setExporting(false); }
  };

  const saveAsBoard = async () => {
    if (!players.length || savingBoard) return;
    setSavingBoard(true); setError(null);
    try {
      const title = `Player comparison · ${players.map(player => player.name).join(" vs ")}`.slice(0, 150);
      const minted = await createComparisonBoard(title, {
        entity_type: "player",
        season: DEFAULT_SEASON,
        entities: players.map(player => ({ id: newEntityId(), kind: "player" as const, player_id: player.player_id, label: player.name, season: player.season })),
      });
      const segment = comparisonBoardUrlSegment(minted.object_id);
      if (onOpenBoard) onOpenBoard(segment);
      else window.location.href = `/?tab=boards&board=${encodeURIComponent(segment)}`;
    } catch {
      setError("Could not save this comparison as a durable board");
    } finally {
      setSavingBoard(false);
    }
  };

  const askText = () => `Compare ${players.map(player => `${player.name} (${player.season})`).join(" vs ")}: season lines, impact and rank, shooting zones, contracts, and age curves.`;

  const lineCite = players.find(player => player.season_line.ok)?.season_line.provenance ?? players[0]?.season_line.provenance;
  const impactCite = players.find(player => player.impact.ok)?.impact.provenance ?? players[0]?.impact.provenance;
  const zonesCite = players.find(player => player.zones.ok)?.zones.provenance ?? players[0]?.zones.provenance;
  const contractCite = players.find(player => player.contract.ok)?.contract.provenance ?? players[0]?.contract.provenance;
  const arcCite = players.find(player => player.arc.ok)?.arc.provenance ?? players[0]?.arc.provenance;
  const matchupTitle = players.length ? players.map(player => shortPlayerName(player.name)).join(" vs ") : "Compare players";
  const metricOutcomes = METRICS.map(metric => metricComparison(players.map(player => player.season_line.row?.[metric.key]), metric.direction));
  const comparableMetricCount = metricOutcomes.filter(Boolean).length;
  const metricLeadCounts = players.map((_, playerIndex) => metricOutcomes.filter(comparison => comparison != null && !comparison.tied && comparison.leaderIndex === playerIndex).length);
  const highestLeadCount = Math.max(0, ...metricLeadCounts);
  const leadWinners = metricLeadCounts.map((count, index) => ({ count, index })).filter(entry => entry.count === highestLeadCount);
  const verdictLeaderIndex = players.length > 1 && highestLeadCount > 0 && leadWinners.length === 1 ? leadWinners[0].index : null;
  const verdictLeader = verdictLeaderIndex != null ? players[verdictLeaderIndex] : null;
  const tiedMetricCount = metricOutcomes.filter(comparison => comparison?.tied).length;
  const showVerdict = players.length > 1 && highestLeadCount > 0 && comparableMetricCount > 0;
  const hasAnyImpact = players.some(player => player.impact.ok && player.impact.raptor_total != null);

  const showingEmptyState = !data && !loading && (picks.length < 2 || !started);

  return (
    <div className={showingEmptyState ? "relative flex min-h-full flex-col" : "workspace-page relative"}>
      {!showingEmptyState && <div className="mb-2 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="ds-page-title font-head" style={{ wordSpacing: "0.1em" }}>{matchupTitle}</h1>
        </div>
        {data && (
          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
            <AskAction onAsk={onAsk} label="Ask Dime to compare the profiles" text={askText()} context={{ kind: "compare", summary: `compare ${players.map(p => p.name).join(" vs ")}`, entities: { players: players.map(p => ({ name: p.name, season: p.season })) } }} />
            <Button size="sm" variant="secondary" loading={savingBoard} onClick={() => void saveAsBoard()}>Save as board</Button>
            <Popover open={exportOpen} onOpenChange={setExportOpen}>
              <PopoverTrigger asChild><Button size="sm" variant="quiet" disabled={exporting}>Export<ChevronDown size={13} aria-hidden="true" /></Button></PopoverTrigger>
              <PopoverContent align="end" aria-label="Export comparison" className="w-44 rounded-2xl border-line-strong bg-surface p-1">
                <Button variant="quiet" className="w-full justify-start rounded-lg" disabled={exporting} onClick={() => { setExportOpen(false); exportReport(false); }}>Markdown</Button>
                <Button variant="quiet" className="w-full justify-start rounded-lg" disabled={exporting} onClick={() => { setExportOpen(false); exportReport(true); }}>PDF</Button>
              </PopoverContent>
            </Popover>
          </div>
        )}
      </div>}

      {!data && started && picks.length >= 2 && (
        <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line pb-3">
          {picks.map(pick => (
            <span key={pick.id} className="flex min-h-8 items-center gap-1 rounded-full border border-line bg-surface py-1 pl-3 pr-1 text-meta font-bold text-ink">
              {pick.name}
              <button type="button" aria-label={`Remove ${pick.name}`} className="flex size-6 items-center justify-center rounded-full text-ink-3 transition-colors duration-150 hover:bg-hover hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-ink" onClick={() => removePick(pick.id)}><X size={13} aria-hidden="true" /></button>
            </span>
          ))}
          <div className="w-56 min-w-[11rem] max-w-full">
            <PlayerSearch id="compare-player-search" onPick={addPick} disabled={picks.length >= 4} placeholder="Add player…" />
          </div>
        </div>
      )}

      {showingEmptyState && (
        <CompareEmptyState
          picks={picks}
          starterLoading={starterLoading}
          starterError={starterError}
          onAddPick={addPick}
          onRemovePick={removePick}
          onCompare={() => setStarted(true)}
          onLoadExample={(key, names) => void loadExample(key, names)}
        />
      )}
      {loading && picks.length >= 2 && !data && (
        <div role="status" aria-label="Loading the comparison" className="space-y-4">
          <div className={`grid items-stretch gap-4 ${playerColumnClass(picks.length)}`}>
            {picks.map(pick => <Skeleton key={pick.id} className="h-[128px] rounded-xl" />)}
          </div>
          <Skeleton className="h-[300px] rounded-xl" />
        </div>
      )}
      <div aria-live="polite" className="min-h-[18px] text-meta">
        {loading && data && <span role="status" className="text-ink-3">Updating the comparison…</span>}
        {error && data && !loading && <span role="alert" className="text-red">{error}. Showing the last completed comparison. <button type="button" className="ml-2 font-bold underline" onClick={() => setAttempt(current => current + 1)}>Try again</button></span>}
      </div>
      {error && !loading && !data && (
        <ErrorSurface
          compact
          level={2}
          title="The comparison couldn't be loaded"
          detail="Dime couldn't pull the season lines for these players right now. Your picks are unchanged. Retrying reloads the same comparison."
          onRetry={() => setAttempt(current => current + 1)}
        />
      )}

      {data && (
        <div>
          <ComparePlayerStrip players={players} picksFull={picks.length >= 4} onSetSeason={setSeason} onRemovePick={removePick} onAddPick={addPick} />

          {showVerdict && (
            <p className="mb-4 flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-line pb-3 text-meta leading-none" role="group" aria-label={verdictLeader ? `${shortPlayerName(verdictLeader.name)} has the stronger season line` : "Season metrics are split"}>
              {players.map((player, index) => (
                <Fragment key={player.player_id}>
                  {index > 0 && <span aria-hidden="true" className="text-ink-3">{" · "}</span>}
                  <span className="flex min-w-0 items-center gap-1.5">
                    <PlayerSlotDot index={index} />
                    <span className={`truncate ${index === verdictLeaderIndex ? "font-bold text-ink" : "text-ink-2"}`}>
                      {shortPlayerName(player.name)} <span className="tabular-nums">{metricLeadCounts[index]}</span>
                    </span>
                  </span>
                </Fragment>
              ))}
              <span className="text-ink-3">
                of {comparableMetricCount} {metricCountNoun(comparableMetricCount)} led{tiedMetricCount > 0 ? `, ${tiedMetricCount} even` : ""}
              </span>
            </p>
          )}

          <div className="grid gap-x-10 gap-y-10 xl:grid-cols-2">
          <Section title="Season line" cite={lineCite} artifact={comparePinArtifact(players)} wide>
            <div className="min-w-0 text-meta">
              <MetricCompareRows
                metricDefs={METRICS}
                playerNames={players.map(player => player.name)}
                valuesFor={metric => players.map(player => player.season_line.row?.[metric.key])}
                entriesFor={metric => players.map(player => ({
                  value: player.season_line.row?.[metric.key],
                  formatted: formatSeasonMetric(player, metric),
                  team: player.season_line.row?.team,
                }))}
                showGroups
              />
            </div>
            {players.some(player => !player.season_line.ok) && <p className="mt-3 text-meta text-ink-3">{players.filter(player => !player.season_line.ok).map(player => `${player.name}: ${player.season_line.error}`).join(" · ")}</p>}
          </Section>

          {hasAnyImpact && (
            <Section title="Impact and rank" cite={impactCite}>
              <CompareImpactRows players={players} />
            </Section>
          )}

          <Section title="Contract" cite={contractCite} wide={!hasAnyImpact}>
            <CompareContractRows players={players} hasAnyImpact={hasAnyImpact} />
          </Section>

          <Section title="Shooting zones vs league" cite={zonesCite} wide>
            <CompareZonesPanel players={players} />
          </Section>

          <Section title="Age curve: points per game" cite={arcCite} wide>
            <CompareArcPanel players={players} />
          </Section>
          </div>
        </div>
      )}
    </div>
  );
}
