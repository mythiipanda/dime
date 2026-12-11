"use client";

import { useEffect, useMemo, useState } from "react";
import { Check, ChevronDown, Plus } from "lucide-react";
import { Skeleton } from "@/components/ds/Skeleton";
import { apiPath } from "@/lib/api";
import { initialTeamParam } from "@/lib/open-in-view";
import { NBA_TEAM_ABBRS, TEAM_ABBR_BY_FULL_NAME } from "@/lib/teams";
import { TeamDot } from "../TeamDot";
import { ErrorSurface } from "@/components/shell/ErrorSurface";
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
import { CapOrientation, type ApronState } from "./cap-panels";
import { ScenarioAside, SigningForm } from "./cap-scenario";
import { useCapScenario, type CapScenarioView } from "./use-cap-scenario";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";

const TEAMS = NBA_TEAM_ABBRS;

const TEAM_NAME_BY_ABBR: Record<string, string> = Object.fromEntries(
  Object.entries(TEAM_ABBR_BY_FULL_NAME).map(([name, abbr]) => [abbr, name]),
);

function teamDisplayName(abbr: string): string {
  return TEAM_NAME_BY_ABBR[abbr] ?? abbr;
}

const LAST_CAP_TEAM_KEY = "dime_cap_last_team";

function TeamObjectSwitcher({
  team,
  onSelect,
}: {
  team: string;
  onSelect: (team: string) => void;
}) {
  return (
    <span className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
      <span className="relative inline-flex items-center gap-2.5">
        <TeamDot team={team} className="size-3.5 self-center" />
        <label className="sr-only" htmlFor="cap-team">
          Team
        </label>
        <span className="relative inline-flex items-center">
          <span
            aria-hidden="true"
            className="invisible whitespace-nowrap py-1 pr-6 font-head text-[1.35rem] font-bold tracking-[-0.02em] sm:text-title"
          >
            {teamDisplayName(team)}
          </span>
          <select
            id="cap-team"
            value={team}
            onChange={(e) => onSelect(e.target.value)}
            className="absolute inset-0 w-full cursor-pointer appearance-none bg-transparent py-1 pr-6 font-head text-[1.35rem] font-bold tracking-[-0.02em] text-ink sm:text-title outline-none transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-ink max-md:min-h-11"
          >
            {TEAMS.map((t) => (
              <option key={t} value={t}>
                {teamDisplayName(t)}
              </option>
            ))}
          </select>
          <ChevronDown
            aria-hidden="true"
            className="pointer-events-none absolute right-0 top-1/2 size-4 -translate-y-1/2 text-ink-3"
          />
        </span>
      </span>
      <span className="text-meta text-ink-3">Cap sheet</span>
    </span>
  );
}

function ViewOptionsControl({
  includePending,
  setIncludePending,
}: {
  includePending: boolean;
  setIncludePending: (include: boolean) => void;
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          size="sm"
          variant="quiet"
          className="font-medium text-ink-2 hover:text-ink max-md:min-h-11"
        >
          View options
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64" aria-label="Cap sheet view options">
        <PopoverTitle className="text-ui">View options</PopoverTitle>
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
      </PopoverContent>
    </Popover>
  );
}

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

function useCapSheetData(team: string, fixture: boolean) {
  const [sheet, setSheet] = useState<CapSheetResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);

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

  return {
    sheet,
    error,
    loading,
    retry: () => setAttempt((current) => current + 1),
  };
}

function seasonCarriesData(sheet: CapSheetResponse, season: string): boolean {
  const contracted = sheet.players.some((player) =>
    player.years.some((year) => year.season === season && year.salary != null),
  );
  if (contracted) return true;
  const totals = sheet.totals[season];
  if (!totals) return false;
  return [
    totals.roster_payroll,
    totals.dead_money,
    totals.cap_holds,
    totals.pending_option,
    totals.incomplete_roster_charges,
  ].some((value) => (value ?? 0) !== 0);
}

function seasonsFor(sheet: CapSheetResponse | null): string[] {
  if (!sheet?.players?.length) return [];
  const all = sheet.players[0].years.map((year) => year.season);
  const current = sheet.season ?? all[0];
  const horizon = all.filter((season) => season >= current);
  let lastDataIndex = -1;
  horizon.forEach((season, index) => {
    if (seasonCarriesData(sheet, season)) lastDataIndex = index;
  });
  return horizon.slice(0, Math.max(1, lastDataIndex + 1));
}

function toggleOptionMove(
  current: ScenarioMove[],
  player: CapPlayer,
  season: string,
): ScenarioMove[] {
  const existing = current.findIndex(
    (move) =>
      move.kind === "option_decision" &&
      move.player === player.player &&
      move.season === season,
  );
  if (existing >= 0) return current.filter((_, index) => index !== existing);
  return [
    ...current,
    {
      kind: "option_decision",
      player: player.player,
      season,
      exercise: false,
    },
  ];
}

function findOptionDecision(
  moves: ScenarioMove[],
  player: CapPlayer,
  season: string,
): ScenarioMove | undefined {
  return moves.find(
    (move) =>
      move.kind === "option_decision" &&
      move.player === player.player &&
      move.season === season,
  );
}

function removalSeason(
  moves: ScenarioMove[],
  player: CapPlayer,
  fallbackSeason: string | undefined,
): string | null {
  const removal = moves
    .filter(
      (move) =>
        (move.kind === "waive" || move.kind === "trade_out") &&
        move.player === player.player,
    )
    .map((move) => move.season ?? fallbackSeason)
    .filter((season): season is string => typeof season === "string")
    .sort()[0];
  return removal ?? null;
}

function computeYearTotals(
  sheet: CapSheetResponse | null,
  moves: ScenarioMove[],
  includePending: boolean,
  season: string,
): YearTotals | null {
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
      const player = sheet.players.find((entry) => entry.player === move.player);
      const year = player?.years.find((entry) => entry.season === season);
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

type AskHandler = (
  text: string,
  context?: import("@/lib/view-context").ViewContext,
) => void;

function UpdateStatus({
  team,
  loading,
  error,
  retry,
}: {
  team: string;
  loading: boolean;
  error: string | null;
  retry: () => void;
}) {
  return (
    <div aria-live="polite" className="mt-3 text-meta">
      {loading && <span role="status" className="text-ink-3">Updating to {team}…</span>}
      {!loading && error && <span role="alert" className="text-red">{error} The last completed cap sheet is shown read-only; no sample data is substituted. <button type="button" className="ml-2 font-bold underline" onClick={retry}>Try again</button></span>}
    </div>
  );
}

function LoadingSkeleton() {
  return (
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
  );
}

function LoadError({ retry }: { retry: () => void }) {
  return (
    <ErrorSurface
      compact
      level={2}
      title="The cap sheet couldn't be loaded"
      detail="Dime couldn't reach the live contract and payroll data for this team right now. Retrying reloads the same sheet."
      onRetry={retry}
    />
  );
}

function CapSheetWorkspace({
  onAsk,
  sheet,
  team,
  seasons,
  vm,
  includePending,
  setIncludePending,
  loading,
  error,
  state,
  yearTotals,
  optionDecision,
  optionToggled,
  removedFromSeason,
}: {
  onAsk?: AskHandler;
  sheet: CapSheetResponse;
  team: string;
  seasons: string[];
  vm: CapScenarioView;
  includePending: boolean;
  setIncludePending: (include: boolean) => void;
  loading: boolean;
  error: string | null;
  state: ApronState | null | undefined;
  yearTotals: (season: string) => YearTotals | null;
  optionDecision: (player: CapPlayer, season: string) => ScenarioMove | undefined;
  optionToggled: (player: CapPlayer, season: string) => void;
  removedFromSeason: (player: CapPlayer) => string | null;
}) {
  const { moves } = vm;
  return (
    <div
      key={sheet.team ?? team}
      className="mt-2 flex flex-col gap-8 lg:flex-row"
      inert={loading || error ? true : undefined}
      aria-busy={loading}
    >
      <section className="min-w-0 flex-1" aria-labelledby="cap-grid-title">
        <div className="border-b border-line-strong pb-2">
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
            <h2 id="cap-grid-title" className="min-w-0 font-head text-body font-bold text-ink">
              <span className="sr-only">{sheet.team} </span>
              payroll estimate by season
              <span className="ml-2 text-meta font-normal text-ink-3">
                {sheet.players.length} players
              </span>
            </h2>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-2" role="group" aria-label="Cap sheet controls">
              {moves.length === 0 && (
                <>
                  <Button
                    size="sm"
                    variant="secondary"
                    className="font-medium max-md:min-h-11"
                    aria-expanded={vm.signingOpen}
                    onClick={() => vm.setSigningOpen((open) => !open)}
                  >
                    <Plus aria-hidden="true" className="size-3.5" />
                    Add signing
                  </Button>
                  <Button
                    size="sm"
                    variant="quiet"
                    className="font-medium text-ink-2 hover:text-ink max-md:min-h-11"
                    onClick={vm.loadFromBoard}
                  >
                    Load saved scenario
                  </Button>
                </>
              )}
              <ViewOptionsControl
                includePending={includePending}
                setIncludePending={setIncludePending}
              />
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
            includePending={includePending}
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
  const [includePending, setIncludePending] = useState(false);
  const fixture = useFixture();
  const { sheet, error, loading, retry } = useCapSheetData(team, fixture);
  const vm = useCapScenario({ team, setTeam, sheet, seed, fixture });
  const { moves } = vm;
  const seasons = useMemo(() => seasonsFor(sheet), [sheet]);

  function optionToggled(player: CapPlayer, season: string) {
    vm.setMoves((current) => toggleOptionMove(current, player, season));
  }

  function optionDecision(player: CapPlayer, season: string): ScenarioMove | undefined {
    return findOptionDecision(moves, player, season);
  }

  function removedFromSeason(player: CapPlayer): string | null {
    return removalSeason(moves, player, seasons[0]);
  }

  function yearTotals(season: string): YearTotals | null {
    return computeYearTotals(sheet, moves, includePending, season);
  }

  const state = vm.scenario?.state ?? sheet?.state;

  return (
    <div className="mx-auto w-full max-w-[1280px] px-4 py-3 sm:px-6 lg:px-8">
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
        <div className="min-w-0">
          <h1 className="sr-only">Cap sheet</h1>
          <TeamObjectSwitcher team={team} onSelect={vm.selectTeam} />
          {fixture && (
            <p className="mt-2 text-ui leading-6 font-bold text-ink-3">
              Fictional fixture
            </p>
          )}
        </div>
      </header>

      {sheet && (loading || error) && (
        <UpdateStatus team={team} loading={loading} error={error} retry={retry} />
      )}

      {loading && !sheet && <LoadingSkeleton />}

      {!loading && error && !sheet && <LoadError retry={retry} />}

      {sheet && (
        <CapSheetWorkspace
          onAsk={onAsk}
          sheet={sheet}
          team={team}
          seasons={seasons}
          vm={vm}
          includePending={includePending}
          setIncludePending={setIncludePending}
          loading={loading}
          error={error}
          state={state}
          yearTotals={yearTotals}
          optionDecision={optionDecision}
          optionToggled={optionToggled}
          removedFromSeason={removedFromSeason}
        />
      )}
    </div>
  );
}
