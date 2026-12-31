"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SpinnerGapIcon, PlusIcon } from "@phosphor-icons/react";
import { Skeleton } from "@/components/ds/Skeleton";
import { apiPath } from "@/lib/api";
import { initialTeamParam } from "@/lib/open-in-view";
import { NBA_TEAM_ABBRS, TEAM_ABBR_BY_FULL_NAME } from "@/lib/teams";
import { TeamMark } from "../TeamDot";
import { Checkbox } from "@/components/motion/checkbox";
import { ErrorSurface } from "@/components/shell/ErrorSurface";
import { Button } from "@/components/ds/Button";
import { Select } from "@/components/ds/Select";
import { BACKEND } from "@/lib/chat";
import {
  capSheetFixture,
  type CapPlayer,
  type CapSheetResponse,
  type ScenarioMove,
} from "@/lib/capsheet-fixture";
import { committedPartial, payrollPartial, type YearTotals } from "./cap-payroll";
import { CapGrid } from "./cap-grid";
import { CapOrientation, type ApronState } from "./cap-panels";
import { ScenarioWorkspace, scenarioContext } from "./cap-scenario";
import { useToolSelection } from "@/components/shell/ToolAgent";
import { LAST_CAP_TEAM_KEY, useCapScenario, type CapScenarioView } from "./use-cap-scenario";
import { toolDraftScope } from "@/lib/tool-draft-scope";
const TEAMS = NBA_TEAM_ABBRS;

const TEAM_NAME_BY_ABBR: Record<string, string> = Object.fromEntries(
  Object.entries(TEAM_ABBR_BY_FULL_NAME).map(([name, abbr]) => [abbr, name]),
);

function teamDisplayName(abbr: string): string {
  return TEAM_NAME_BY_ABBR[abbr] ?? abbr;
}

const TEAM_OPTIONS = TEAMS.map((abbr) => ({
  value: abbr,
  label: (
    <span className="flex min-w-0 items-center gap-3">
      <TeamMark team={abbr} className="size-6" />
      <span className="whitespace-nowrap text-left leading-tight max-[370px]:whitespace-normal">{teamDisplayName(abbr)}</span>
    </span>
  ),
}));


function TeamObjectSwitcher({
  team,
  onSelect,
}: {
  team: string;
  onSelect: (team: string) => void;
}) {
  return (
    <h1 className="min-w-0">
      <Select
        id="cap-team"
        aria-label={`Team, ${teamDisplayName(team)}`}
        value={team}
        onValueChange={onSelect}
        options={TEAM_OPTIONS}
        className="h-auto min-h-11 w-max max-w-full gap-2 rounded-full border-none bg-transparent py-1 pr-3 pl-0 font-head text-xl font-medium tracking-tight text-ink shadow-none hover:bg-hover sm:text-title [&>span]:flex-auto [&_img]:size-10"
        contentClassName="w-80"
      />
    </h1>
  );
}

function initialCapTeam(scope: string | null): string {
  const explicit = initialTeamParam();
  if (explicit && TEAMS.includes(explicit)) return explicit;
  try {
    if (typeof window !== "undefined" && scope !== null) {
      const saved = window.localStorage.getItem(LAST_CAP_TEAM_KEY + scope);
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

function validCapSheetResponse(value: unknown): value is CapSheetResponse {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const candidate = value as Partial<CapSheetResponse>;
  return candidate.ok === true
    && typeof candidate.team === "string"
    && typeof candidate.season === "string"
    && !!candidate.lines && typeof candidate.lines === "object" && !Array.isArray(candidate.lines)
    && Array.isArray(candidate.players)
    && !!candidate.totals && typeof candidate.totals === "object" && !Array.isArray(candidate.totals)
    && !!candidate.state && typeof candidate.state === "object" && !Array.isArray(candidate.state)
    && !!candidate.meta && typeof candidate.meta === "object" && !Array.isArray(candidate.meta);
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
        if (!response.ok) {
          return {
            ok: false,
            error: body?.error || "Could not load the cap sheet.",
          } as CapSheetResponse;
        }
        return body as CapSheetResponse;
      })
      .then((value: unknown) => {
        if (cancelled) return;
        if (!validCapSheetResponse(value)) {
          setError(value && typeof value === "object" && "error" in value && typeof value.error === "string" ? value.error : "Could not load the cap sheet.");
        } else {
          setSheet(value);
        }
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(
          err instanceof Error
            ? "The cap sheet service is unavailable."
            : "Could not load the cap sheet.",
        );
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
      move.season === season
    ) {
      const player = sheet.players.find((entry) => entry.player === move.player);
      const year = player?.years.find((entry) => entry.season === season);
      if (year?.counts_as_standard === false) continue;
      if (year?.salary && year.option === "player" && move.exercise === false)
        rosterPayroll -= year.salary;
      if (year?.salary && year.option === "team" && typeof move.exercise === "boolean") {
        pending -= year.salary;
        if (move.exercise) rosterPayroll += year.salary;
      }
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

function UpdateStatus({
  team,
  shownTeam,
  loading,
  error,
  retry,
}: {
  team: string;
  shownTeam: string | null;
  loading: boolean;
  error: string | null;
  retry: () => void;
}) {
  return (
    <div aria-live="polite" className="mt-3 text-meta">
      {loading && <span role="status" className="inline-flex items-center gap-2 text-ink-3"><SpinnerGapIcon aria-hidden="true" className="size-3.5 animate-spin motion-reduce:animate-none" />Updating to {teamDisplayName(team)}… The {shownTeam && shownTeam !== team ? `${teamDisplayName(shownTeam)} sheet` : "current sheet"} stays visible, dimmed, until the new one is ready.</span>}
      {!loading && error && <span role="alert" className="text-red">{error} The last completed cap sheet is shown read-only. <button type="button" className="ml-2 rounded-control font-bold underline transition-colors duration-150 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-ink" onClick={retry}>Try again</button></span>}
    </div>
  );
}

function LoadingSkeleton() {
  return (
    <div className="mt-2" role="status" aria-label="Loading the cap sheet">
      <div className="border-t border-line pt-6">
        <Skeleton className="h-7 w-44" />
        <Skeleton className="mt-6 h-4 w-full" />
        <Skeleton className="mt-2 h-3 w-2/3" />
      </div>
      <div className="mt-6 border-t border-line-strong pt-4">
        <div className="mt-2 divide-y divide-line border-y border-line">
          {Array.from({ length: 12 }).map((_, i) => (
            <Skeleton key={i} className="h-[34px] rounded-none" />
          ))}
        </div>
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
      detail="Live contract and payroll data for this team is unavailable right now."
      onRetry={retry}
    />
  );
}

function CapSheetWorkspace({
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
  playerMoveAdded,
  signingOpen,
  onCloseSigning,
}: {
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
  playerMoveAdded: (move: ScenarioMove) => void;
  signingOpen: boolean;
  onCloseSigning: () => void;
}) {
  const { moves } = vm;
  const evaluationSeason = vm.scenario?.season ?? sheet.season;
  const baseOrientationTotals =
    yearTotals(evaluationSeason) ?? yearTotals(sheet.season);
  const orientationTotals =
    vm.scenario && baseOrientationTotals
      ? {
          ...baseOrientationTotals,
          committed: vm.scenario.pay_after,
          payroll: vm.scenario.pay_after,
        }
      : baseOrientationTotals;
  return (
    <div
      key={sheet.team ?? team}
      className={`mt-4 transition-opacity duration-200${loading ? " opacity-45" : ""}`}
      inert={loading || error ? true : undefined}
      aria-busy={loading}
    >
      <div className="border-t border-line pt-6">
        <CapOrientation
          sheet={sheet}
          totals={orientationTotals}
          lines={vm.scenario?.lines ?? sheet.lines[evaluationSeason]}
          afterMoves={!!vm.scenario}
          state={state}
          showStatus={moves.length === 0}
          includePending={includePending}
          season={evaluationSeason}
        />
        <Checkbox
          className="mt-3 min-h-11 gap-3 text-ui sm:min-h-8"
          checked={includePending}
          onCheckedChange={setIncludePending}
          label={vm.scenario ? "Include team options in the salary table" : "Include pending team options"}
        />
        <ScenarioWorkspace
          vm={vm}
          sheet={sheet}
          team={team}
          signingOpen={signingOpen}
          onCloseSigning={onCloseSigning}
        />
      </div>

      <section className="mt-6 min-w-0" aria-labelledby="cap-grid-title">
        <h2 id="cap-grid-title" className="sr-only">
          {sheet.team} payroll estimate by season
        </h2>
        {moves.some(move => move.kind !== "option_decision") && (
          <p className="mb-2 text-meta leading-5 text-ink-2">
            Salary table before signings, waivers and trades. Option decisions are reflected here.
          </p>
        )}
        <CapGrid
          sheet={sheet}
          seasons={seasons}
          includePending={includePending}
          yearTotals={yearTotals}
          optionDecision={optionDecision}
          optionToggled={optionToggled}
          removedFromSeason={removedFromSeason}
          moveAdded={playerMoveAdded}
        />
      </section>
    </div>
  );
}

export default function CapSheetView({
  seed,
  projectId,
}: {
  seed?: import("@/lib/workbench-navigation").CapScenarioSeed | null;
  projectId?: string | null;
}) {
  const [scope] = useState(() => toolDraftScope(projectId));
  const [team, setTeam] = useState(() => initialCapTeam(scope));
  const [includePending, setIncludePending] = useState(false);
  const [signingOpen, setSigningOpen] = useState(false);
  const signingTriggerRef = useRef<HTMLButtonElement>(null);
  const fixture = useFixture();
  const { sheet, error, loading, retry } = useCapSheetData(team, fixture);
  const vm = useCapScenario({ scope, team, setTeam, sheet, seed, fixture });
  const { moves } = vm;
  const seasons = useMemo(() => seasonsFor(sheet), [sheet]);
  const totals = sheet && !moves.length ? computeYearTotals(sheet, moves, includePending, sheet.season) : null;
  useToolSelection(!sheet || loading || error || sheet.team !== team ? undefined : moves.length
    ? scenarioContext(vm, sheet, team)
    : {
        kind: "cap_sheet",
        summary: `${team} cap sheet, ${sheet.season}`,
        entities: {
          team, season: sheet.season, include_pending: includePending,
          source: sheet.meta?.source, as_of: sheet.meta?.salary_date,
          committed: totals?.committed, payroll: totals?.payroll,
          committed_partial: committedPartial(totals), payroll_partial: payrollPartial(totals),
          floor: totals?.base.dead_money_detail?.some(row => row.amount_unknown),
        },
      });

  const setMoves = vm.setMoves;
  const optionToggled = useCallback(
    (player: CapPlayer, season: string) => {
      setMoves((current) => toggleOptionMove(current, player, season));
    },
    [setMoves],
  );

  const optionDecision = useCallback(
    (player: CapPlayer, season: string): ScenarioMove | undefined =>
      findOptionDecision(moves, player, season),
    [moves],
  );

  const removedFromSeason = useCallback(
    (player: CapPlayer): string | null => removalSeason(moves, player, seasons[0]),
    [moves, seasons],
  );

  const playerMoveAdded = useCallback(
    (move: ScenarioMove) => {
      setMoves((current) => {
        const replacedGroups = new Set(
          current
            .filter(
              (existing) =>
                (existing.kind === "waive" || existing.kind === "trade_out") &&
                existing.player === move.player &&
                existing.group,
            )
            .map((existing) => existing.group as string),
        );
        return [
          ...current.filter((existing) => {
            const samePlayerRemoval =
              (existing.kind === "waive" || existing.kind === "trade_out") &&
              existing.player === move.player;
            const incompleteTrade =
              existing.group != null && replacedGroups.has(existing.group);
            return !samePlayerRemoval && !incompleteTrade;
          }),
          move,
        ];
      });
    },
    [setMoves],
  );

  const yearTotals = useCallback(
    (season: string): YearTotals | null =>
      computeYearTotals(sheet, moves, includePending, season),
    [sheet, moves, includePending],
  );

  const state = vm.scenario?.state ?? sheet?.state;

  useEffect(() => {
    setSigningOpen(false);
  }, [team]);

  function closeSigningComposer() {
    setSigningOpen(false);
    signingTriggerRef.current?.focus();
  }

  return (
    <div className="workspace-page cap-workspace-page mx-auto w-full px-4 py-3 sm:px-6 lg:px-8">
      <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <TeamObjectSwitcher team={team} onSelect={vm.selectTeam} />
          {fixture && (
            <p className="mt-2 text-ui leading-6 font-bold text-ink-3">
              Fictional fixture
            </p>
          )}
        </div>
        {sheet && (
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Cap sheet controls">
            {moves.length === 0 && (
              <Button
                size="sm"
                variant="quiet"
                className="font-medium text-ink-2 hover:text-ink max-md:min-h-11 max-[360px]:px-2"
                onClick={vm.loadFromBoard}
                disabled={loading || !!error}
              >
                <span>Load <span className="sr-only sm:not-sr-only">saved </span>scenario</span>
              </Button>
            )}
            <Button
              ref={signingTriggerRef}
              size="sm"
              variant="primary"
              className="gap-2 max-md:min-h-11 max-[360px]:px-2"
              aria-expanded={signingOpen}
              aria-controls={signingOpen ? "cap-signing-composer" : undefined}
              onClick={() => setSigningOpen((open) => !open)}
              disabled={loading || !!error}
            >
              <PlusIcon aria-hidden="true" className="size-3.5" />
              Sign a free agent
            </Button>
          </div>
        )}
      </header>

      {sheet && moves.length === 0 && vm.saveState && (
        <p className="mt-2 text-meta text-ink-2">{vm.saveState}</p>
      )}

      {sheet && !loading && !error && vm.restoreFailed && (
        <div role="alert" className="mt-3 flex flex-wrap items-center gap-2 text-meta text-ink-2">
          <span>Couldn’t load the saved scenario. New moves will start a separate scenario.</span>
          <Button size="sm" variant="secondary" onClick={vm.retryRestore}>Try again</Button>
        </div>
      )}

      {sheet && (loading || error) && (
        <UpdateStatus team={team} shownTeam={sheet.team ?? null} loading={loading} error={error} retry={retry} />
      )}

      {loading && !sheet && <LoadingSkeleton />}

      {!loading && error && !sheet && <LoadError retry={retry} />}

      {sheet && (
        <CapSheetWorkspace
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
          playerMoveAdded={playerMoveAdded}
          signingOpen={signingOpen}
          onCloseSigning={closeSigningComposer}
        />
      )}
    </div>
  );
}
