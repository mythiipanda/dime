"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { apiPath } from "@/lib/api";
import { BACKEND } from "@/lib/chat";
import type { DimeArtifact } from "@/lib/dime-stream";
import { desktopApp } from "@/lib/desktop";
import { exportDocumentFile } from "@/lib/export-file";
import PinButton from "../PinButton";
import PlayerSearch from "../PlayerSearch";
import { Button } from "../../ds/Button";
import { sendToAsk } from "@/lib/ask-handoff";
import { comparisonBoardUrlSegment, createComparisonBoard, newEntityId } from "@/lib/comparison-boards";
import { Skeleton } from "../../ds/Skeleton";
import { ChatCircleIcon, TableIcon, XIcon } from "@phosphor-icons/react";
import { OverflowMenu, OverflowMenuItem, OverflowMenuSeparator } from "@/components/ds/OverflowMenu";
import { SourceLine } from "@/components/ds/SourceLine";
import { comparisonPicks, DEFAULT_SEASON, comparePicksKey, type Cite, type CompareData, type Pick, type ResolvePlayer } from "./compare-types";
import { comparisonLabels, playerColumnClass } from "./compare-slots";
import { formatSeasonMetric, METRICS, metricComparison, MetricCompareRows } from "./compare-metrics";
import { CompareVerdict } from "./compare-verdict";
import { buildCompareReport, comparePinArtifact } from "./compare-report";
import { CompareEmptyState } from "./compare-starter";
import { ErrorSurface } from "@/components/shell/ErrorSurface";
import { useToolSelection } from "@/components/shell/ToolAgent";
import { ComparePlayerStrip } from "./compare-player-strip";
import { CompareZonesPanel } from "./compare-zones-panel";
import { CompareArcPanel } from "./compare-arc-panel";
import { CompareContractRows, CompareImpactRows } from "./compare-sections";
import { compareBlockError } from "./compare-errors";
import { impactMetric } from "./compare-impact";

function Section({ title, cite, artifact, children, wide }: { title: string; cite?: Cite; artifact?: DimeArtifact; children: React.ReactNode; wide?: boolean }) {
  return (
    <section className={`min-w-0 border-t border-line pt-4 ${wide ? "xl:col-span-2" : ""}`}>
      <div className="mb-2 flex items-center justify-between gap-3">
        <h2 className="font-head text-xl font-medium tracking-tight text-ink">{title}</h2>
        {artifact && <PinButton artifact={artifact} />}
      </div>
      {children}
      <SourceLine table={cite?.table} asOf={cite?.as_of ? String(cite.as_of) : null} />
    </section>
  );
}

function matchesPicks(players: CompareData["players"], picks: Pick[]) {
  return players.length === picks.length && players.every((player, index) =>
    player?.player_id === picks[index].id && player?.season === picks[index].season);
}

function readPicks(key: string | null) {
  const linked = comparisonPicks(new URL(window.location.href).searchParams.get("players"));
  if (linked.length) return linked;
  if (!key) return [];
  try {
    const saved = JSON.parse(window.localStorage.getItem(key) ?? "[]");
    if (Array.isArray(saved)) {
      return saved.filter((item): item is Pick => Number.isSafeInteger(item?.id) && typeof item?.name === "string" && typeof item?.season === "string").slice(0, 4);
    }
  } catch {}
  return [];
}

function rememberPicks(key: string | null, picks: Pick[], playersParam?: string) {
  if (!key || key !== comparePicksKey()) return;
  const url = new URL(window.location.href);
  if (playersParam) url.searchParams.set("players", playersParam);
  else url.searchParams.delete("players");
  if (url.href !== window.location.href) window.history.replaceState(window.history.state, "", url);
  try { window.localStorage.setItem(key, JSON.stringify(picks)); } catch {}
}

export default function CompareView({ initialPicks, onOpenBoard, projectId }: { initialPicks?: Pick[]; onOpenBoard?: (id: string) => void; projectId?: string | null }) {
  const [picksKey] = useState(() => comparePicksKey(projectId));
  const [actionError, setActionError] = useState<string | null>(null);
  const [picks, setPicks] = useState<Pick[]>(initialPicks ?? []);
  const [data, setData] = useState<CompareData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [savingBoard, setSavingBoard] = useState(false);
  const [started, setStarted] = useState(() => (initialPicks?.length ?? 0) >= 2);
  const [pickNotice, setPickNotice] = useState<string | null>(null);
  const removalFocusIndex = useRef<number | null>(null);
  const capacityPickFocus = useRef<number | null>(null);
  const transitionFocus = useRef<"composer" | "comparison" | null>(null);

  useEffect(() => {
    if (!initialPicks) {
      const restored = readPicks(picksKey);
      setPicks(restored);
      setStarted(restored.length >= 2);
    }
    setHydrated(true);
  }, [initialPicks, picksKey]);

  useEffect(() => {
    if (!hydrated) return;
    setActionError(null);
    if (picks.length < 2 || !started) {
      setData(null);
      setLoading(false);
      setError(null);
      if (!initialPicks) rememberPicks(picksKey, picks);
      return;
    }
    let active = true;
    setLoading(true);
    setError(null);
    const playersParam = picks.map(pick => `${pick.id}:${pick.season}`).join(",");
    fetch(`${BACKEND}${apiPath(`/compare?players=${encodeURIComponent(playersParam)}`)}`)
      .then(response => response.json())
      .then((value: CompareData) => {
        if (!active) return;
        if (!value || value.ok !== true || !Array.isArray(value.players) || !matchesPicks(value.players, picks)) setError(value?.error ?? "Could not load the comparison");
        else {
          setData(value);
          if (!initialPicks) {
            rememberPicks(picksKey, value.players.map(player => ({ id: player.player_id, name: player.name, season: player.season })), playersParam);
          }
        }
      })
      .catch(() => { if (active) setError("Could not load the comparison"); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [picks, hydrated, attempt, started, initialPicks, picksKey]);

  const addPick = (player: ResolvePlayer) => {
    if (picks.some(pick => pick.id === player.id)) {
      setPickNotice(`${player.full_name} is already in this comparison.`);
      return;
    }
    if (picks.length >= 4) {
      setPickNotice("Four players is the comparison limit.");
      return;
    }
    setPickNotice(null);
    if (picks.length === 3 && started) capacityPickFocus.current = player.id;
    setPicks([...picks, { id: player.id, name: player.full_name, season: DEFAULT_SEASON }]);
  };
  const setSeason = (id: number, season: string) => setPicks(picks.map(pick => pick.id === id ? { ...pick, season } : pick));
  const removePick = (id: number) => {
    removalFocusIndex.current = Math.max(0, picks.findIndex(pick => pick.id === id));
    const remaining = picks.filter(pick => pick.id !== id);
    setPickNotice(null);
    setPicks(remaining.map(pick => ({ ...pick, name: data?.players.find(player => player.player_id === pick.id)?.name ?? pick.name })));
    if (remaining.length < 2) setStarted(false);
  };
  const beginComparison = () => {
    transitionFocus.current = "comparison";
    setStarted(true);
  };
  const startOver = () => {
    transitionFocus.current = "composer";
    setPickNotice(null);
    setPicks([]);
    setStarted(false);
  };

  useEffect(() => {
    const index = removalFocusIndex.current;
    if (index == null) return;
    removalFocusIndex.current = null;
    const frame = requestAnimationFrame(() => {
      const controls = [...document.querySelectorAll<HTMLElement>("[data-compare-remove]")];
      const target = controls[Math.min(index, controls.length - 1)];
      (target ?? document.getElementById("compare-player-search"))?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [picks]);

  useEffect(() => {
    const id = capacityPickFocus.current;
    if (id == null) return;
    capacityPickFocus.current = null;
    const frame = requestAnimationFrame(() => {
      document.querySelector<HTMLElement>(`[data-compare-remove="${id}"]`)?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [picks]);

  useEffect(() => {
    const target = transitionFocus.current;
    if (!target) return;
    if (target === "comparison" && !(started && picks.length >= 2)) return;
    if (target === "composer" && started) return;
    transitionFocus.current = null;
    const frame = requestAnimationFrame(() => {
      const control = target === "comparison"
        ? document.querySelector<HTMLElement>("[data-compare-heading]")
        : document.getElementById("compare-player-search");
      control?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [started, picks.length, hydrated]);

  const activeData = started && picks.length >= 2 ? data : null;
  const players = useMemo(() => activeData?.players ?? [], [activeData]);
  const current = !!activeData && !loading && !error && matchesPicks(players, picks);
  const stripSlots = useMemo(() => picks.map(pick => ({ pick, player: activeData?.players?.find(player => player.player_id === pick.id) })), [picks, activeData]);

  const exportReport = (format: "md" | "print") => {
    if (!current) return;
    setActionError(null);
    setExporting(true);
    try {
      const report = buildCompareReport(players);
      const base = `compare-${players.map(player => player.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")).join("-vs-")}`;
      if (!exportDocumentFile(report, `${base}-report`, format)) {
        setActionError("Pop-up blocked. Allow pop-ups to export the PDF report.");
      }
    } finally { setExporting(false); }
  };

  const saveAsBoard = async () => {
    if (!current || savingBoard || !picksKey || picksKey !== comparePicksKey()) return;
    setSavingBoard(true); setActionError(null);
    try {
      const title = `Player comparison, ${players.map(player => player.name).join(" vs ")}`.slice(0, 150);
      const minted = await createComparisonBoard(title, {
        entity_type: "player",
        season: players[0].season,
        entities: players.map(player => ({ id: newEntityId(), kind: "player" as const, player_id: player.player_id, label: player.name, season: player.season })),
      });
      const segment = comparisonBoardUrlSegment(minted.object_id);
      if (picksKey !== comparePicksKey()) return;
      if (onOpenBoard) onOpenBoard(segment);
      else window.location.href = `/?tab=boards&board=${encodeURIComponent(segment)}`;
    } catch {
      setActionError("Could not save this comparison as a board. Try again.");
    } finally {
      setSavingBoard(false);
    }
  };

  const selected = stripSlots.slice(0, 4).map(({ pick, player }) => {
    const line = player?.season === pick.season ? player.season_line : undefined;
    const row = line?.ok !== false ? line?.row : undefined;
    return {
      player_id: pick.id, name: (player?.name ?? pick.name).slice(0, 100), season: pick.season.slice(0, 12),
      team: row?.team, source: line?.provenance?.table, as_of: line?.provenance?.as_of,
      stats: row && { gp: row.gp, ppg: row.ppg, rpg: row.rpg, apg: row.apg, ts_pct: row.ts_pct, fg3_pct: row.fg3_pct },
    };
  });
  const comparison = selected.map(item => `${item.name} (${item.season})`).join(" vs ");
  const context = { kind: "compare", summary: comparison, entities: { players: selected } };
  useToolSelection(selected.length ? context : undefined);
  const askText = () => `Compare ${comparison}: season lines, impact and rank, shooting zones, contracts, and age curves.`;

  const lineCite = players.find(player => player.season_line.ok)?.season_line.provenance ?? players[0]?.season_line.provenance;
  const impactCite = players.find(player => player.impact.ok)?.impact.provenance ?? players[0]?.impact.provenance;
  const zonesCite = players.find(player => player.zones.ok)?.zones.provenance ?? players[0]?.zones.provenance;
  const contractCite = players.find(player => player.contract.ok)?.contract.provenance ?? players[0]?.contract.provenance;
  const arcCite = players.find(player => player.arc.ok)?.arc.provenance ?? players[0]?.arc.provenance;
  const playerNames = players.map(player => player.name);
  const matchupTitle = players.length ? comparisonLabels(playerNames).join(" vs ") : "Compare players";
  const metricOutcomes = METRICS.map(metric => metricComparison(players.map(player => player.season_line.row?.[metric.key]), metric.direction));
  const comparableMetricCount = metricOutcomes.filter(Boolean).length;
  const metricLeadCounts = players.map((_, playerIndex) => metricOutcomes.filter(comparison => comparison != null && !comparison.tied && comparison.leaderIndex === playerIndex).length);
  const highestLeadCount = Math.max(0, ...metricLeadCounts);
  const tiedMetricCount = metricOutcomes.filter(comparison => comparison?.tied).length;
  const showVerdict = players.length > 1 && highestLeadCount > 0 && comparableMetricCount > 0;
  const hasAnyImpact = players.some(player => impactMetric(player.impact) != null);

  const showingEmptyState = hydrated && !activeData && (picks.length < 2 || !started);
  const interruptedComparison = !!error && !loading && !activeData && started && picks.length >= 2;

  return (
    <div className={showingEmptyState ? "relative flex min-h-full flex-col" : "workspace-page relative"}>
      {!showingEmptyState && (
        <header className="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
          <h1 data-compare-heading tabIndex={-1} className="min-w-0 font-head text-title leading-tight font-medium tracking-tight text-balance wrap-anywhere focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent-ink">
            {matchupTitle}
          </h1>
          {(activeData || interruptedComparison) && (
            <div className="flex max-w-full items-center gap-2">
              <Button
                size="md"
                variant="primary"
                data-testid="send-to-ask"
                title="Stage this comparison as an editable question in your Ask chat"
                onClick={() => sendToAsk({
                  text: askText(),
                  source: "compare",
                  context,
                })}
              >
                <ChatCircleIcon size={20} aria-hidden="true" />Send to Ask
              </Button>
              {activeData && (
                <Button size="md" variant="quiet" disabled={!current || !picksKey} loading={savingBoard} title="Save as board" onClick={() => void saveAsBoard()}>
                  <TableIcon size={20} aria-hidden="true" />
                  <span className="max-[400px]:sr-only">Save as board</span>
                </Button>
              )}
              <OverflowMenu label="Comparison actions" size="icon">
                {activeData && (
                  <>
                    <OverflowMenuItem disabled={exporting || !current} onSelect={() => exportReport("md")}>Export Markdown</OverflowMenuItem>
                    <OverflowMenuItem disabled={exporting || !current} onSelect={() => exportReport("print")}>{desktopApp ? "Export HTML" : "Export PDF"}</OverflowMenuItem>
                    <OverflowMenuSeparator />
                  </>
                )}
                <OverflowMenuItem onSelect={startOver}>Start over</OverflowMenuItem>
              </OverflowMenu>
            </div>
          )}
        </header>
      )}

      {!activeData && started && picks.length >= 2 && !interruptedComparison && (
        <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line pb-3">
          {picks.map(pick => (
            <span key={pick.id} className="flex min-h-8 min-w-0 max-w-full items-center gap-1 rounded-full border border-line bg-surface py-1 pl-3 pr-1 text-meta font-bold text-ink">
              <span className="min-w-0 truncate">{pick.name}</span>
              <button type="button" aria-label={`Remove ${pick.name}`} data-compare-remove={pick.id} className="flex size-6 shrink-0 items-center justify-center rounded-full text-ink-3 transition-colors duration-150 hover:bg-hover hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-ink any-pointer-coarse:size-11" onClick={() => removePick(pick.id)}><XIcon size={16} aria-hidden="true" /></button>
            </span>
          ))}
          {picks.length < 4 && (
            <div className="w-56 min-w-[11rem] max-w-full">
              <PlayerSearch id="compare-player-search" onPick={addPick} placeholder="Add player…" />
            </div>
          )}
        </div>
      )}

      {showingEmptyState && (
        <CompareEmptyState
          picks={picks}
          onAddPick={addPick}
          onRemovePick={removePick}
          onCompare={beginComparison}
          onLoadExample={pair => {
            transitionFocus.current = "comparison";
            setPickNotice(null);
            setPicks(pair.map(({ id, name }) => ({ id, name, season: DEFAULT_SEASON })));
            setStarted(true);
          }}
          notice={pickNotice}
        />
      )}
      {loading && picks.length >= 2 && !activeData && (
        <div role="status" aria-label="Loading the comparison" className="space-y-4">
          <div className={`grid items-stretch gap-4 ${playerColumnClass(picks.length)}`}>
            {picks.map(pick => <Skeleton key={pick.id} className="h-[128px] rounded-card" />)}
          </div>
          <Skeleton className="h-[300px] rounded-card" />
        </div>
      )}
      <div aria-live="polite" className="text-meta not-empty:mb-4">
        {actionError && <span role="alert" className="text-red">{actionError}</span>}
        {loading && activeData && <span role="status" className="text-ink-3">Updating the comparison. The current results stay visible until the new comparison is ready.</span>}
        {error && activeData && !loading && <span role="alert" className="text-red">Could not update the comparison. Showing the last completed comparison. <button type="button" className="ml-2 font-bold underline" onClick={() => setAttempt(current => current + 1)}>Try again</button></span>}
      </div>
      {interruptedComparison && <ComparePlayerStrip players={[]} slots={stripSlots} picksFull={picks.length >= 4} onSetSeason={setSeason} onRemovePick={removePick} onAddPick={addPick} />}
      {error && !loading && !activeData && (
        <ErrorSurface
          compact
          level={2}
          title="The comparison couldn't be loaded"
          detail="Dime couldn't pull the season lines for these players. Your picks are unchanged."
          onRetry={() => setAttempt(current => current + 1)}
        />
      )}

      {activeData && (
        <div>
          <ComparePlayerStrip players={players} slots={stripSlots} picksFull={picks.length >= 4} onSetSeason={setSeason} onRemovePick={removePick} onAddPick={addPick} />
          {pickNotice && <p role="status" className="mb-3 text-meta leading-snug text-ink-2">{pickNotice}</p>}

          {showVerdict && (
            <CompareVerdict players={players} metricLeadCounts={metricLeadCounts} comparableMetricCount={comparableMetricCount} tiedMetricCount={tiedMetricCount} />
          )}

          <div className="grid gap-8 xl:grid-cols-2">
          <Section title="Season line" cite={lineCite} artifact={current ? comparePinArtifact(players) : undefined} wide>
            <div className="min-w-0 text-meta">
              <details className="mb-3">
                <summary className="w-fit py-2 font-medium text-ink-2 hover:text-ink">Stat definitions</summary>
                <dl className="grid gap-x-8 gap-y-3 pb-4 sm:grid-cols-2">
                  {METRICS.map(metric => (
                    <div key={metric.key}>
                      <dt className="font-bold">{metric.label}</dt>
                      <dd className="mt-1 text-ink-2">{metric.definition}</dd>
                    </div>
                  ))}
                </dl>
              </details>
              <MetricCompareRows
                metricDefs={METRICS}
                playerNames={playerNames}
                valuesFor={metric => players.map(player => player.season_line.row?.[metric.key])}
                entriesFor={metric => players.map(player => ({
                  value: player.season_line.row?.[metric.key],
                  formatted: formatSeasonMetric(player, metric),
                }))}
                showGroups
              />
            </div>
            {players.some(player => !player.season_line.ok) && <p className="mt-3 text-meta text-ink-3">{players.filter(player => !player.season_line.ok).map(player => `${player.name}: ${compareBlockError(player.season_line.error, "Season line unavailable")}`).join(", ")}</p>}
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
