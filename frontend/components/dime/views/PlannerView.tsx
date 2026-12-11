"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { loadCapDraft, syncCapDraft } from "@/lib/cap-draft";
import { teamColor } from "@/lib/team-colors";
import { BACKEND } from "@/lib/chat";
import { apiPath } from "@/lib/api";
import type { CapSheetResponse } from "@/lib/capsheet-fixture";
import { initialTeamParam } from "@/lib/open-in-view";
import { NBA_TEAM_ABBRS, TEAM_ABBR_BY_FULL_NAME } from "@/lib/teams";
import { Skeleton } from "@/components/ds/Skeleton";
import { Select } from "@/components/ds/Select";
import { Button } from "@/components/ds/Button";
import { ChevronDown } from "lucide-react";
import { fetchProjection, type ProjectionResponse } from "@/lib/planner";
import type { ScenarioMove } from "@/lib/capsheet-fixture";
import { pruneGroups, type MoveGroupsMap } from "@/lib/move-groups";
import { BASE_SEASON, SeasonSummaries } from "./planner-panels";
import { CapHoldsSection, EffectsSection, ExceptionsTable, ExtensionPanel, PayrollGrid, ScenarioMovesPanel, SigningForm, type ShareState } from "./planner-sections";

const TEAM_NAME_BY_ABBR: Record<string, string> = Object.fromEntries(
  Object.entries(TEAM_ABBR_BY_FULL_NAME).map(([name, abbr]) => [abbr, name]),
);

function TeamChip({ abbr }: { abbr: string }) {
  const color = teamColor(abbr);
  return (
    <span
      aria-hidden="true"
      className="flex h-5 min-w-6 shrink-0 items-center justify-center rounded px-1 text-[9px] font-bold tracking-[0.05em] text-ink shadow-hairline"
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
  const [playerIds, setPlayerIds] = useState<Record<string, number>>({});
  const [share, setShare] = useState<ShareState>({ phase: "idle" });
  const [signingOpen, setSigningOpen] = useState(false);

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

  useEffect(() => {
    let cancelled = false;
    void fetch(`${BACKEND}${apiPath(`/cap/sheet?team=${encodeURIComponent(team)}&season=${BASE_SEASON}`)}`)
      .then(async (response) => {
        const body = (await response.json().catch(() => null)) as CapSheetResponse | null;
        if (cancelled || !body || body.ok === false || !Array.isArray(body.players)) return;
        const ids: Record<string, number> = {};
        for (const player of body.players) {
          if (player.player_id != null) ids[player.player.trim().toLowerCase()] = player.player_id;
        }
        setPlayerIds(ids);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [team]);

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

  const selectExtensionTarget = (player: string) => {
    setExtendTarget(extendTarget === player ? null : player);
  };

  return (
    <div className="mx-auto w-full max-w-7xl px-6 py-6">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="font-head text-[19px] font-semibold tracking-[-0.015em] text-ink">Cap planner</h1>
        <Select
          aria-label="Team"
          value={team}
          onValueChange={setTeam}
          options={TEAM_OPTIONS}
          className="h-8 w-auto min-w-0 max-w-[230px] gap-2 px-2 text-ui font-semibold text-ink shadow-none"
          contentClassName="w-56"
        />
      </div>

      <div aria-live="polite" className="mt-2 min-h-[18px] text-meta">
        {refreshing && !loading && <span role="status" className="text-ink-3">Updating the projection…</span>}
        {refreshFailed && !loading && <span role="alert" className="text-red">The projection could not be updated. Showing the last completed projection. <button type="button" className="ml-2 font-bold underline" onClick={() => { setRefreshFailed(false); setRefreshing(true); void project(team, moves, true); }}>Try again</button></span>}
      </div>

      {loading && (
        <div className="mt-4" role="status" aria-label={`Projecting ${team} across four seasons`}>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 4 }).map((_, index) => <Skeleton key={index} className="h-[108px] rounded-control" />)}
          </div>
          <Skeleton className="mt-6 h-[360px] rounded-control" />
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <Skeleton className="h-[150px] rounded-control" />
            <Skeleton className="h-[150px] rounded-control" />
          </div>
        </div>
      )}

      {failed && !loading && (
        <div role="alert" className="mt-8 rounded-control bg-surface p-6 shadow-hairline">
          <h2 className="text-body font-bold text-ink">The projection didn&apos;t complete</h2>
          <p className="mt-2 max-w-[520px] text-ui leading-[1.6] text-ink-2">The multi-year projection is temporarily unavailable. No estimated figures are shown in its place.</p>
          <button type="button" onClick={() => setAttempt((current) => current + 1)} className="mt-4 h-8 rounded-lg border border-line px-3 text-meta font-bold text-ink-2 hover:bg-field">
            Try again
          </button>
        </div>
      )}

      {projection && gridRows && !loading && (
        <>
          {syncFailed && (
            <div className="mt-4 rounded-control border border-red/30 bg-surface px-4 py-3">
              <p className="text-ui text-red">The moves below didn&apos;t save. They project here but won&apos;t survive reload or reach the cap sheet. Remove and re-add the last move to try again.</p>
            </div>
          )}

          {projection.errors.length > 0 && (
            <div className="mt-4 rounded-control border border-red/30 bg-surface px-4 py-3">
              {projection.errors.map((error, i) => (
                <p key={i} className="text-ui text-red">
                  Move {error.move}: {error.error}
                </p>
              ))}
            </div>
          )}

          <SeasonSummaries covered={coveredSeasons} beyond={beyondCoverageSeasons} domain={payrollScaleDomain} />

          <div className="mt-3 flex min-h-8 flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <h2 className="text-ui font-bold text-ink">Payroll ledger</h2>
            {editing && (
              <Button type="button" size="sm" variant="secondary" aria-expanded={signingOpen} onClick={() => setSigningOpen(open => !open)}>
                Sign a free agent
                <ChevronDown width={13} height={13} strokeWidth={2.2} className={`text-ink-3 transition-transform duration-150 ${signingOpen ? "rotate-0" : "-rotate-90"}`} aria-hidden="true" />
              </Button>
            )}
          </div>
          {editing && signingOpen && <SigningForm onAdd={addMove} onClose={() => setSigningOpen(false)} />}

          <div className="xl:flex xl:items-start xl:gap-5">
            <div className="min-w-0">
              <PayrollGrid team={team} seasons={projection.seasons} rows={gridRows} playerIds={playerIds} editing={editing} onAddMove={addMove} onExtend={selectExtensionTarget} />

              {extendTarget && (
                <ExtensionPanel
                  key={extendTarget}
                  target={extendTarget}
                  team={team}
                  playerIds={playerIds}
                  onAdd={addMove}
                  onCancel={() => setExtendTarget(null)}
                />
              )}
            </div>

            <div className="min-w-0 xl:flex-1">
              <ScenarioMovesPanel moves={moves} groups={groups} editing={editing} team={team} onChange={applyMoves} share={share} setShare={setShare} />

              <ExceptionsTable seasons={projection.seasons} />

              <CapHoldsSection seasons={projection.seasons} team={team} playerIds={playerIds} editing={editing} onAddMove={addMove} />

              <EffectsSection seasons={projection.seasons} />
            </div>
          </div>

          {projection.disclosures.length > 0 && (
            <ul className="mt-5 space-y-1">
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
