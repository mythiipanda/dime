"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { loadCapDraft, syncCapDraft } from "@/lib/cap-draft";
import { teamColor } from "@/lib/team-colors";
import { initialTeamParam } from "@/lib/open-in-view";
import { NBA_TEAM_ABBRS, TEAM_ABBR_BY_FULL_NAME } from "@/lib/teams";
import { Skeleton } from "@/components/ds/Skeleton";
import { Select } from "@/components/ds/Select";
import { ErrorSurface } from "@/components/shell/ErrorSurface";
import { fetchProjection, type ProjectionResponse } from "@/lib/planner";
import type { ScenarioMove } from "@/lib/capsheet-fixture";
import { pruneGroups, type MoveGroupsMap } from "@/lib/move-groups";
import { BASE_SEASON, SeasonSummaries } from "./planner-panels";
import { useToolSelection } from "@/components/shell/ToolAgent";
import { boundedViewContext } from "@/lib/view-context";
import { CapHoldsSection, EffectsSection, ExceptionsTable, ExtensionPanel, PayrollGrid, ScenarioMovesPanel, type ShareState } from "./planner-sections";

const TEAM_NAME_BY_ABBR: Record<string, string> = Object.fromEntries(
  Object.entries(TEAM_ABBR_BY_FULL_NAME).map(([name, abbr]) => [abbr, name]),
);

function TeamChip({ abbr }: { abbr: string }) {
  const color = teamColor(abbr);
  return (
    <span
      aria-hidden="true"
      className="flex h-5 min-w-6 shrink-0 items-center justify-center rounded px-1 text-meta font-bold tracking-[0.05em] text-ink shadow-hairline"
      style={{ backgroundColor: color ? `color-mix(in srgb, ${color} 26%, var(--surface))` : "var(--surface-2)" }}
    >
      {abbr}
    </span>
  );
}

const TEAM_OPTIONS = NBA_TEAM_ABBRS.map((abbr) => ({
  value: abbr,
  label: (
    <span className="flex min-w-0 items-center gap-2">
      <TeamChip abbr={abbr} />
      <span className="min-w-0 truncate">{TEAM_NAME_BY_ABBR[abbr] ?? abbr}</span>
    </span>
  ),
}));

function PlannerLoadingSkeleton({ team }: { team: string }) {
  return (
    <div className="mt-6 xl:grid xl:grid-cols-[minmax(0,1fr)_20rem] xl:gap-x-6" role="status" aria-label={`Projecting ${team} across four seasons`}>
      <div className="min-w-0">
        <div className="space-y-6 border-b border-line/70 pb-6">
          {Array.from({ length: 4 }).map((_, index) => (
            <div key={index} className="grid grid-cols-[4.8rem_minmax(0,1fr)_4.5rem] items-center gap-x-4">
              <Skeleton className="h-4 w-14" />
              <Skeleton className="h-[7px]" />
              <Skeleton className="h-5 w-16 justify-self-end" />
            </div>
          ))}
        </div>
        <div className="mt-8">
          <Skeleton className="h-6 w-36" />
          <div className="mt-3 border-y border-line">
            {Array.from({ length: 6 }).map((_, index) => (
              <div key={index} className="flex items-center gap-4 border-t border-line/70 py-3 first:border-t-0">
                <Skeleton className="h-4 w-28" />
                <div className="ml-auto flex items-center gap-6">
                  <Skeleton className="h-3.5 w-12" />
                  <Skeleton className="hidden h-3.5 w-12 sm:block" />
                  <Skeleton className="hidden h-3.5 w-12 md:block" />
                  <Skeleton className="hidden h-3.5 w-12 lg:block" />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="mt-8 min-w-0 xl:mt-0 xl:border-l xl:border-line-soft xl:pl-6">
        <Skeleton className="h-4 w-16" />
        <Skeleton className="mt-3 h-8 w-32" />
        <div className="mt-8 border-t border-line-soft pt-4">
          <Skeleton className="h-4 w-20" />
          <div className="mt-3 space-y-3">
            {Array.from({ length: 3 }).map((_, index) => (
              <div key={index} className="flex items-center justify-between gap-4">
                <Skeleton className="h-3.5 w-20" />
                <Skeleton className="h-3.5 w-24" />
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function PlannerView() {
  const [team, setTeam] = useState(() => initialTeamParam() ?? "BOS");
  const [moves, setMoves] = useState<ScenarioMove[]>([]);
  const [projection, setProjection] = useState<ProjectionResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const projectSeq = useRef(0);
  const [hydratedTeam, setHydratedTeam] = useState<string | null>(null);
  const [extendTarget, setExtendTarget] = useState<string | null>(null);
  const [syncFailed, setSyncFailed] = useState(false);
  const [groups, setGroups] = useState<MoveGroupsMap>({});
  const [share, setShare] = useState<ShareState>({ phase: "idle" });

  const project = useCallback(async (teamCode: string, scenarioMoves: ScenarioMove[], refresh = false) => {
    const seq = ++projectSeq.current;
    const result = await fetchProjection(teamCode, BASE_SEASON, scenarioMoves);
    if (seq !== projectSeq.current) return;
    if (result === null && refresh) {
      setRefreshFailed(true);
      setRefreshing(false);
      return;
    }
    setProjection(result);
    setFailed(result === null);
    setRefreshFailed(false);
    setLoading(false);
    setRefreshing(false);
  }, []);

  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("team") === team) return;
    url.searchParams.set("team", team);
    window.history.replaceState(null, "", url);
  }, [team]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setRefreshing(false);
    setRefreshFailed(false);
    setFailed(false);
    setProjection(null);
    projectSeq.current += 1;
    void (async () => {
      const draft = await loadCapDraft(team, BASE_SEASON).catch(() => null);
      const scenarioMoves = draft?.moves ?? [];
      if (draft?.groups) setGroups(draft.groups);
      if (cancelled) return;
      setMoves(scenarioMoves);
      setHydratedTeam(team);
      await project(team, scenarioMoves);
    })();
    return () => {
      cancelled = true;
    };
  }, [team, project, attempt]);

  const applyMoves = useCallback(
    (next: ScenarioMove[]) => {
      setMoves(next);
      setSyncFailed(false);
      const liveGroups = pruneGroups(next, groups);
      if (liveGroups !== groups) setGroups(liveGroups);
      void syncCapDraft(team, BASE_SEASON, next, liveGroups).then((ok) => setSyncFailed(!ok));
      setRefreshFailed(false);
      setRefreshing(true);
      void project(team, next, true);
    },
    [team, project, groups],
  );

  const addMove = useCallback(
    (move: ScenarioMove) => {
      applyMoves([...moves, move]);
    },
    [moves, applyMoves],
  );

  const gridRows = useMemo(() => {
    if (!projection) return null;
    const seasons = projection.seasons;
    const players = [...new Set(seasons.flatMap((block) => block.players.map((row) => row.player)))];
    const rows = players
      .map((player) => ({
        player,
        cells: seasons.map((block) => {
          const hit = block.players.find((p) => p.player === player);
          return hit ? { salary: hit.salary, option: hit.option } : null;
        }),
      }))
      .sort((a, b) => {
        const aFirst = a.cells[0]?.salary ?? 0;
        const bFirst = b.cells[0]?.salary ?? 0;
        if (aFirst !== bFirst) return bFirst - aFirst;
        const aMax = Math.max(0, ...a.cells.map((cell) => cell?.salary ?? 0));
        const bMax = Math.max(0, ...b.cells.map((cell) => cell?.salary ?? 0));
        if (aMax !== bMax) return bMax - aMax;
        return a.player.localeCompare(b.player);
      });
    return rows;
  }, [projection]);

  const payrollScaleRawMax = projection
    ? Math.max(
        1,
        ...projection.seasons.map((season) => season.pay_after),
        ...projection.seasons.flatMap((season) => season.lines ? [season.lines.apron2] : []),
      )
    : 1;
  const payrollScaleMax = Math.max(25_000_000, Math.ceil(payrollScaleRawMax / 25_000_000) * 25_000_000);
  const payrollScaleDomain = [0, payrollScaleMax] as const;
  const coveredSeasons = projection?.seasons.filter((block) => block.lines != null) ?? [];
  const beyondCoverageSeasons = projection?.seasons.filter((block) => block.lines == null) ?? [];
  const editing = hydratedTeam === team;
  const currentProjection = !refreshing && !refreshFailed && projection?.ok && (!projection.team || projection.team === team) ? projection : null;
  useToolSelection(!editing || loading ? undefined : boundedViewContext({
    kind: "planner",
    summary: `${team} payroll plan from ${BASE_SEASON}, ${moves.length} move${moves.length === 1 ? "" : "s"}`,
    entities: {
      team, season: BASE_SEASON, moves,
      ...(currentProjection ? {
        projection: currentProjection.seasons.map(({ season, pay_after, cap_room, hard_cap_violation, coverage_status }) =>
          ({ season, pay_after, cap_room, hard_cap_violation, coverage_status })),
        issues: currentProjection.errors,
      } : {}),
    },
  }));

  const selectExtensionTarget = (player: string) => {
    setExtendTarget(extendTarget === player ? null : player);
  };

  return (
    <div className={`workspace-page mx-auto w-full px-6 py-6 ${failed && !loading ? "flex flex-col" : ""}`}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <h1 className="font-head text-title font-bold leading-none tracking-tight text-ink">Cap planner</h1>
          <Select
            aria-label="Team"
            value={team}
            onValueChange={setTeam}
            options={TEAM_OPTIONS}
            className="h-8 w-auto min-w-0 max-w-[230px] gap-2 px-2 text-ui font-semibold text-ink shadow-none"
            contentClassName="w-56"
          />
        </div>
        {(refreshing || refreshFailed) && (
          <div className="flex min-w-0 flex-wrap items-center justify-end gap-x-3 gap-y-2">
            <div aria-live="polite" className="text-meta">
              {refreshing && !loading && <span role="status" className="text-ink-3">Updating projection…</span>}
              {refreshFailed && !loading && <span role="alert" className="text-red">Projection update failed. Showing the last completed projection. <button type="button" className="ml-2 font-bold underline" onClick={() => { setRefreshFailed(false); setRefreshing(true); void project(team, moves, true); }}>Try again</button></span>}
            </div>
          </div>
        )}
      </div>

      {loading && <PlannerLoadingSkeleton team={team} />}

      {failed && !loading && (
        <ErrorSurface
          compact
          level={2}
          title="The cap projection couldn't be completed"
          detail="Your scenario is saved. Run the same projection again or choose another team."
          onRetry={() => setAttempt((current) => current + 1)}
        />
      )}

      {projection && gridRows && !loading && (
        <>
          {syncFailed && (
            <div className="mt-4 rounded-card border border-red/30 bg-surface px-4 py-3">
              <p className="text-ui text-red">The moves below didn&apos;t save. They project here but won&apos;t survive reload or reach the cap sheet. Remove and re-add the last move to try again.</p>
            </div>
          )}

          {projection.errors.length > 0 && (
            <div className="mt-4 rounded-card border border-red/30 bg-surface px-4 py-3">
              {projection.errors.map((error, i) => (
                <p key={i} className="text-ui text-red">
                  Move {error.move}: {error.error}
                </p>
              ))}
            </div>
          )}

          <div className="mt-6 xl:grid xl:grid-cols-[minmax(0,1fr)_20rem] xl:items-start xl:gap-x-6">
            <div className="min-w-0">
              <SeasonSummaries covered={coveredSeasons} beyond={beyondCoverageSeasons} domain={payrollScaleDomain} />

              <section aria-labelledby="payroll-ledger-title" className="mt-8">
                <h2 id="payroll-ledger-title" className="font-head text-xl font-semibold tracking-tight text-ink">Payroll ledger</h2>
                <PayrollGrid team={team} seasons={projection.seasons} rows={gridRows} editing={editing} onAddMove={addMove} onExtend={selectExtensionTarget} />

                {extendTarget && (
                  <ExtensionPanel
                    key={extendTarget}
                    target={extendTarget}
                    onAdd={addMove}
                    onCancel={() => setExtendTarget(null)}
                  />
                )}
              </section>
            </div>

            <aside aria-label="Scenario and cap availability" className="mt-6 min-w-0 xl:mt-0 xl:border-l xl:border-line-soft xl:pl-6">
              <div className="xl:sticky xl:top-5">
                <ScenarioMovesPanel moves={moves} groups={groups} editing={editing} team={team} onChange={applyMoves} share={share} setShare={setShare} />

                <ExceptionsTable seasons={projection.seasons} />

                <CapHoldsSection seasons={projection.seasons} editing={editing} onAddMove={addMove} />

                <EffectsSection seasons={projection.seasons} />
              </div>
            </aside>
          </div>

          {projection.disclosures.length > 0 && (
            <ul className="mt-6 space-y-1">
              {projection.disclosures.map((disclosure, i) => (
                <li key={i} className="text-meta leading-[1.55] text-ink-3">
                  {disclosure}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
