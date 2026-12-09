"use client";

import { useEffect, useMemo, useState } from "react";
import { Check, Plus } from "lucide-react";
import { Skeleton } from "@/components/ds/Skeleton";
import { apiPath } from "@/lib/api";
import { initialTeamParam } from "@/lib/open-in-view";
import { NBA_TEAM_ABBRS } from "@/lib/teams";
import { teamColor } from "@/lib/team-colors";
import { DataState } from "@/components/ds/DataState";
import { Button } from "@/components/ds/Button";
import { BACKEND } from "@/lib/chat";
import {
  capSheetFixture,
  type CapPlayer,
  type CapSheetResponse,
  type ScenarioMove,
} from "@/lib/capsheet-fixture";
import { type YearTotals } from "./cap-payroll";
import { CapGrid } from "./cap-grid";
import { CapOrientation } from "./cap-panels";
import { ScenarioAside, SigningForm } from "./cap-scenario";
import { useCapScenario } from "./use-cap-scenario";

const TEAMS = NBA_TEAM_ABBRS;

const LAST_CAP_TEAM_KEY = "dime_cap_last_team";

const fieldClass =
  "h-8 rounded-[var(--radius-control)] border border-[color:var(--control-edge)] bg-surface px-3 text-ui text-ink transition-colors placeholder:text-ink-3 hover:border-ink-3 max-md:min-h-11 max-md:text-base";

function initialCapTeam(): string {
  const explicit = initialTeamParam();
  if (explicit && TEAMS.includes(explicit)) return explicit;
  try {
    if (typeof window !== "undefined") {
      const saved = window.localStorage.getItem(LAST_CAP_TEAM_KEY);
      if (saved && TEAMS.includes(saved)) return saved;
    }
  } catch {}
  return "BOS";
}

function useFixture(): boolean {
  return (
    process.env.NODE_ENV === "development" &&
    typeof window !== "undefined" &&
    new URLSearchParams(window.location.search).get("fixture") === "cap"
  );
}

export default function CapSheetView({
  onAsk,
  seed,
}: {
  onAsk?: (
    text: string,
    context?: import("@/lib/view-context").ViewContext,
  ) => void;
  seed?: import("@/lib/workbench-navigation").CapScenarioSeed | null;
}) {
  const [team, setTeam] = useState(initialCapTeam);
  const [sheet, setSheet] = useState<CapSheetResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [includePending, setIncludePending] = useState(false);
  const fixture = useFixture();
  const vm = useCapScenario({ team, setTeam, sheet, seed, fixture });
  const { moves } = vm;

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    if (fixture) {
      setSheet(capSheetFixture);
      setLoading(false);
      return;
    }
    fetch(
      `${BACKEND}${apiPath(`/cap/sheet?team=${encodeURIComponent(team)}&season=2026-27`)}`,
    )
      .then(async (response) => {
        const body = await response.json().catch(() => null);
        if (!response.ok)
          throw new Error(
            body?.error || "Could not load the cap sheet.",
          );
        return body as CapSheetResponse;
      })
      .then((value) => {
        if (cancelled) return;
        if (!value || value.ok === false) {
          setError(value?.error || "Could not load the cap sheet.");
        } else {
          setSheet(value);
        }
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Could not load the cap sheet.");
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [team, fixture, attempt]);

  const seasons = useMemo(() => {
    if (!sheet?.players?.length) return [] as string[];
    const all = sheet.players[0].years.map((y) => y.season);
    const current = sheet.season ?? all[0];
    return all.filter((season) => season >= current);
  }, [sheet]);

  function optionToggled(player: CapPlayer, season: string) {
    vm.setMoves((current) => {
      const existing = current.findIndex(
        (m) =>
          m.kind === "option_decision" &&
          m.player === player.player &&
          m.season === season,
      );
      if (existing >= 0) return current.filter((_, i) => i !== existing);
      return [
        ...current,
        {
          kind: "option_decision",
          player: player.player,
          season,
          exercise: false,
        },
      ];
    });
  }

  function optionDecision(player: CapPlayer, season: string): ScenarioMove | undefined {
    return moves.find(
      (m) =>
        m.kind === "option_decision" &&
        m.player === player.player &&
        m.season === season,
    );
  }

  function removedFromSeason(player: CapPlayer): string | null {
    const removal = moves
      .filter(
        (m) =>
          (m.kind === "waive" || m.kind === "trade_out") &&
          m.player === player.player,
      )
      .map((m) => m.season ?? seasons[0])
      .filter((s): s is string => typeof s === "string")
      .sort()[0];
    return removal ?? null;
  }

  function yearTotals(season: string): YearTotals | null {
    if (!sheet) return null;
    const base = sheet.totals[season];
    if (!base) return null;
    let rosterPayroll = base.roster_payroll;
    let pending = base.pending_option ?? 0;
    for (const move of moves) {
      if (
        move.kind === "option_decision" &&
        move.season === season &&
        move.exercise === false
      ) {
        const player = sheet.players.find((p) => p.player === move.player);
        const year = player?.years.find((y) => y.season === season);
        if (year?.counts_as_standard === false) continue;
        if (year?.salary && year.option === "player")
          rosterPayroll -= year.salary;
        if (year?.salary && year.option === "team") pending -= year.salary;
      }
    }
    const committed = rosterPayroll + base.dead_money;
    const payroll =
      committed +
      (includePending ? Math.max(0, pending) : 0) +
      base.cap_holds +
      base.incomplete_roster_charges;
    return { committed, rosterPayroll, pending, payroll, base };
  }

  const state = vm.scenario?.state ?? sheet?.state;

  return (
    <div className="mx-auto w-full max-w-[1280px] px-4 py-3 sm:px-6 lg:px-8">
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
        <div className="min-w-0">
          <h1 className="font-head text-[19px] font-semibold tracking-[-0.015em] text-ink">
            Cap sheet
          </h1>
          {fixture && (
            <p className="mt-2 text-ui leading-6 font-bold text-ink-3">
              Fictional fixture
            </p>
          )}
        </div>
      </header>

      {sheet && (loading || error) && (
        <div aria-live="polite" className="mt-3 text-meta">
          {loading && <span role="status" className="text-ink-3">Updating to {team}…</span>}
          {!loading && error && <span role="alert" className="text-red">{error} The last completed cap sheet is shown read-only; no sample data is substituted. <button type="button" className="ml-2 font-bold underline" onClick={() => setAttempt((current) => current + 1)}>Try again</button></span>}
        </div>
      )}

      {loading && !sheet && (
        <div
          className="mt-4 flex flex-col gap-3 lg:flex-row"
          role="status"
          aria-label="Loading the cap sheet"
        >
          <div className="min-w-0 flex-1 border-t border-line-strong pt-4">
            <Skeleton className="h-4 w-52" />
            <div className="mt-4 divide-y divide-line border-y border-line">
              {Array.from({ length: 12 }).map((_, i) => (
                <Skeleton key={i} className="h-[34px] rounded-none" />
              ))}
            </div>
          </div>
          <div className="w-full shrink-0 space-y-5 lg:w-[300px]">
            <Skeleton className="h-[120px] rounded-2xl" />
            <Skeleton className="h-[96px] rounded-2xl" />
          </div>
        </div>
      )}

      {!loading && error && !sheet && (
        <div
          role="alert"
          className="mt-4 border-y border-line py-10 text-center"
        >
          <DataState
            tone="error"
            label={error}
            detail="No substitute data is shown."
          />
          <Button size="sm" variant="accent" className="mt-4 rounded-full" onClick={() => setAttempt((current) => current + 1)}>Try again</Button>
        </div>
      )}

      {sheet && (
        <div
          key={sheet.team ?? team}
          className="mt-2 flex flex-col gap-8 lg:flex-row"
          inert={loading || error ? true : undefined}
          aria-busy={loading}
        >
          <section className="min-w-0 flex-1" aria-labelledby="cap-grid-title">
            <div className="border-b border-line-strong pb-2">
              <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
                <div>
                  <h2 id="cap-grid-title" className="font-head text-body font-bold text-ink">
                    <span className="mr-1">{sheet.team}</span> payroll estimate by season
                    <span className="ml-2 text-meta font-normal text-ink-3">
                      {sheet.players.length} players
                    </span>
                  </h2>
                </div>
                <div className="flex flex-wrap items-center gap-x-5 gap-y-2" role="group" aria-label="Cap sheet controls">
                <div className="flex items-center gap-2 text-ui">
                  <label className="text-meta text-ink-3" htmlFor="cap-team">
                    Team
                  </label>
                  {teamColor(team) ? (
                    <span
                      className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: teamColor(team) ?? undefined }}
                      aria-hidden="true"
                    />
                  ) : null}
                  <select
                    id="cap-team"
                    value={team}
                    onChange={(e) => vm.selectTeam(e.target.value)}
                    className={fieldClass}
                  >
                    {TEAMS.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>
                {moves.length === 0 && (
                  <div className="flex items-center gap-1">
                    <Button
                      size="sm"
                      variant="quiet"
                      className="font-medium text-ink-2 hover:text-ink"
                      aria-expanded={vm.signingOpen}
                      onClick={() => vm.setSigningOpen((open) => !open)}
                    >
                      <Plus aria-hidden="true" className="size-3.5" />
                      Add signing
                    </Button>
                    <Button
                      size="sm"
                      variant="quiet"
                      className="font-medium text-ink-2 hover:text-ink"
                      onClick={vm.loadFromBoard}
                    >
                      Load saved scenario
                    </Button>
                  </div>
                )}
                <label className="flex min-h-8 cursor-pointer select-none items-center gap-2 text-meta text-ink-2 max-md:min-h-11">
                <input
                  type="checkbox"
                  checked={includePending}
                  onChange={(e) => setIncludePending(e.target.checked)}
                  className="peer sr-only"
                />
                <span aria-hidden="true" className="flex size-4 shrink-0 items-center justify-center rounded-sm border border-[color:var(--control-edge)] text-transparent transition-colors peer-checked:border-accent peer-checked:bg-accent peer-checked:text-page peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent">
                  <Check className="size-3" strokeWidth={3} />
                </span>
                Count team-option salary
              </label>
              </div>
              </div>
              {moves.length === 0 && vm.signingOpen && (
                <div className="mt-3 max-w-xs"><SigningForm vm={vm} bordered={false} /></div>
              )}
              {moves.length === 0 && vm.saveState && (
                <p className="mt-2 text-meta text-ink-2">{vm.saveState}</p>
              )}
              <CapOrientation
                sheet={sheet}
                totals={yearTotals(sheet.season)}
                lines={sheet.lines[sheet.season]}
                state={state}
                showStatus={moves.length === 0}
              />
            </div>
            <CapGrid
              sheet={sheet}
              seasons={seasons}
              movesEmpty={moves.length === 0}
              includePending={includePending}
              yearTotals={yearTotals}
              optionDecision={optionDecision}
              optionToggled={optionToggled}
              removedFromSeason={removedFromSeason}
            />
          </section>

          {moves.length > 0 && (
            <ScenarioAside
              vm={vm}
              sheet={sheet}
              team={team}
              state={state}
              yearTotals={yearTotals}
              onAsk={onAsk}
            />
          )}
        </div>
      )}
    </div>
  );
}
