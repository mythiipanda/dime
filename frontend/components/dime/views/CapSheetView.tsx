"use client";

import { contractLabel } from "@/lib/contract-labels";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Skeleton } from "@/components/ds/Skeleton";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import { apiPath } from "@/lib/api";
import { initialTeamParam } from "@/lib/open-in-view";
import { DataState } from "@/components/ds/DataState";
import { Button } from "@/components/ds/Button";
import { listBoards, pinArtifact, saveBoard } from "@/lib/boards";
import { consumeCapHandoff } from "@/lib/cap-handoff";
import {
  syncCapDraft,
  loadLastCapDraft,
  shareCapDraft,
  fetchWarehouseBasis,
} from "@/lib/cap-draft";
import { toast } from "sonner";
import { Check } from "lucide-react";
import { pruneGroups, type MoveGroupsMap } from "@/lib/move-groups";
import ScenarioMoveList from "@/components/dime/ScenarioMoveList";
import { MintedLink, copyToClipboard } from "@/components/dime/MintedLink";
import { BACKEND } from "@/lib/chat";
import {
  capSheetFixture,
  capScenarioFixture,
  describeScenarioMove,
  deadMoneyBasisWords,
  type CapPlayer,
  type CapSheetResponse,
  type ScenarioMove,
  type ScenarioResponse,
} from "@/lib/capsheet-fixture";

const TEAMS = [
  "ATL",
  "BOS",
  "BKN",
  "CHA",
  "CHI",
  "CLE",
  "DAL",
  "DEN",
  "DET",
  "GSW",
  "HOU",
  "IND",
  "LAC",
  "LAL",
  "MEM",
  "MIA",
  "MIL",
  "MIN",
  "NOP",
  "NYK",
  "OKC",
  "ORL",
  "PHI",
  "PHX",
  "POR",
  "SAC",
  "SAS",
  "TOR",
  "UTA",
  "WAS",
];

const LAST_CAP_TEAM_KEY = "dime_cap_last_team";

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

function money(value: number | null | undefined): string {
  if (value == null) return "-";
  return `$${(value / 1e6).toFixed(1)}M`;
}

function exactMoney(value: number | null | undefined): string {
  if (value == null) return "-";
  const sign = value < 0 ? "−" : "";
  return `${sign}$${Math.abs(value).toLocaleString("en-US")}`;
}

function deadMoneyHasUnknown(base: CapTotals | undefined): boolean {
  return (base?.dead_money_detail ?? []).some((row) => row.amount_unknown);
}

function shortSeason(season: string): string {
  return `’${season.slice(5)}`;
}

type CapTotals = CapSheetResponse["totals"][string];

type YearTotals = {
  committed: number;
  rosterPayroll: number;
  pending: number;
  payroll: number;
  base: CapTotals;
};

type ComponentKey =
  "roster_payroll" | "dead_money" | "cap_holds" | "incomplete_roster_charges";

function componentStatus(
  base: CapTotals,
  key: ComponentKey,
): "counted" | "partial" | "undeclared" {
  const declared = base.component_availability?.[key];
  if (declared === true) return "counted";
  const detailCount =
    key === "dead_money" ? (base.dead_money_detail ?? []).length : 0;
  if (base[key] !== 0 || detailCount > 0) return "partial";
  return "undeclared";
}

function committedPartial(totals: YearTotals | null | undefined): boolean {
  if (!totals) return false;
  return (
    componentStatus(totals.base, "roster_payroll") !== "counted" ||
    componentStatus(totals.base, "dead_money") !== "counted"
  );
}

function payrollPartial(totals: YearTotals | null | undefined): boolean {
  if (!totals) return false;
  return (
    [
      "roster_payroll",
      "dead_money",
      "cap_holds",
      "incomplete_roster_charges",
    ] as ComponentKey[]
  ).some((key) => componentStatus(totals.base, key) !== "counted");
}

type BreakdownRow = {
  label: string;
  amount: number | null;
  status: "counted" | "partial" | "excluded" | "undeclared";
};

function payrollBreakdownRows(
  totals: YearTotals,
  includePending: boolean,
): BreakdownRow[] {
  const rows: BreakdownRow[] = [
    {
      label: "Roster payroll",
      amount: totals.rosterPayroll,
      status: componentStatus(totals.base, "roster_payroll"),
    },
    {
      label: "Dead money",
      amount: totals.base.dead_money,
      status: componentStatus(totals.base, "dead_money"),
    },
    {
      label: "Cap holds",
      amount: totals.base.cap_holds,
      status: componentStatus(totals.base, "cap_holds"),
    },
    {
      label: "Minimum-roster charges",
      amount: totals.base.incomplete_roster_charges,
      status: componentStatus(totals.base, "incomplete_roster_charges"),
    },
    {
      label: "Team-option salary",
      amount: totals.pending,
      status: includePending ? "counted" : "excluded",
    },
  ];
  return rows.map((row) =>
    row.status === "undeclared" ? { ...row, amount: null } : row,
  );
}

function BreakdownRows({
  rows,
  muted = false,
  afterDeadMoney,
}: {
  rows: BreakdownRow[];
  muted?: boolean;
  afterDeadMoney?: ReactNode;
}) {
  return (
    <div className="mt-1.5 space-y-1">
      {rows.map((row) => (
        <div key={row.label}>
          <div className="flex items-baseline justify-between gap-4 text-meta">
            <span className="text-ink-2">{row.label}</span>
            <span
              className={`shrink-0 tabular-nums ${muted ? "text-ink-3" : "text-ink"}`}
            >
              {exactMoney(row.amount)}
              {row.status === "partial" && (
                <span className="ml-1 font-sans text-meta normal-case text-ink-3">
                  partial
                </span>
              )}
              {row.status === "undeclared" && (
                <span className="ml-1 font-sans text-meta normal-case text-ink-3">
                  not declared
                </span>
              )}
            </span>
          </div>
          {row.label === "Dead money" && afterDeadMoney}
        </div>
      ))}
    </div>
  );
}

function PayrollMathPopover({
  team,
  season,
  totals,
  lines,
  includePending,
  children,
}: {
  team: string;
  season: string;
  totals: YearTotals;
  lines: CapSheetResponse["lines"][string] | undefined;
  includePending: boolean;
  children: ReactNode;
}) {
  const rows = payrollBreakdownRows(totals, includePending);
  const counted = rows.filter(
    (row) =>
      (row.status === "counted" || row.status === "partial") &&
      row.label !== "Team-option salary",
  );
  const committedRows = counted.filter(
    (row) => row.label === "Roster payroll" || row.label === "Dead money",
  );
  const payrollAdditionRows = counted.filter(
    (row) =>
      row.label === "Cap holds" || row.label === "Minimum-roster charges",
  );
  const optionRows = rows.filter((row) => row.label === "Team-option salary");
  const excluded = rows.filter((row) => row.status === "excluded");
  const undeclared = rows.filter((row) => row.status === "undeclared");
  const capRoom = lines ? lines.cap - totals.payroll : null;
  const apronRoom = lines ? lines.apron2 - totals.payroll : null;
  return (
    <Popover>
      <PopoverTrigger
        aria-label={`Payroll math for ${season}`}
        className="w-full cursor-pointer rounded-[4px] text-right font-bold tabular-nums text-current underline decoration-line decoration-dotted underline-offset-4 transition-colors hover:text-ink"
      >
        {children}
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="end"
        aria-label={`Payroll components for ${season}`}
        className="w-80 bg-surface text-ink"
      >
        <PopoverTitle>
          {team} payroll · {season}
        </PopoverTitle>
        <PopoverDescription className="text-meta leading-[1.5]">
          Exact US dollars for declared rows. Committed salary is roster payroll
          plus dead money; payroll adds cap holds and minimum-roster charges.
          Partial amounts are known sums, not exact totals; unavailable
          components are not shown as zero.
        </PopoverDescription>
        <div className=" pt-2">
          <p className="text-meta font-bold text-ink-3">
            Counted in payroll
          </p>
          <BreakdownRows
            rows={committedRows}
            afterDeadMoney={
              (totals.base.dead_money_detail ?? []).length > 0 && (
            <div className="mt-1 space-y-1 pl-2">
              {(totals.base.dead_money_detail ?? []).map((row) => (
                    <div
                      key={`${row.player}-${row.salary}`}
                      className="flex items-baseline justify-between gap-4 text-meta"
                    >
                      <span
                        className="min-w-0 text-ink-3"
                        title={
                          row.amount_unknown
                            ? deadMoneyBasisWords(row.basis)
                            : undefined
                        }
                      >
                        {row.player}
                      </span>
                  {row.amount_unknown ? (
                        <span
                          className="shrink-0 text-ink-3"
                          title={deadMoneyBasisWords(row.basis)}
                        >
                          amount unknown
                        </span>
                  ) : (
                        <span className="shrink-0 tabular-nums text-ink-3">
                          {exactMoney(row.salary)}
                        </span>
                  )}
                </div>
              ))}
                  {(totals.base.dead_money_detail ?? []).some(
                    (row) => row.amount_unknown,
                  ) && (
                <p className="pt-1 text-meta leading-snug text-ink-3">
                      dead money excludes{" "}
                      {
                        (totals.base.dead_money_detail ?? []).filter(
                          (row) => row.amount_unknown,
                        ).length
                      }{" "}
                      obligations of unknown amount; totals are a floor, not an
                      exact figure
                </p>
              )}
            </div>
              )
            }
          />
          <div className="mt-2 flex items-baseline justify-between gap-4 pt-2 text-meta">
            <span className="text-ink-2">Committed salary subtotal</span>
            <span className="shrink-0 tabular-nums text-ink">
              {exactMoney(totals.committed)}
              {deadMoneyHasUnknown(totals.base) ? "+" : ""}
            </span>
          </div>
          <BreakdownRows rows={payrollAdditionRows} />
          {includePending && <BreakdownRows rows={optionRows} />}
          <div className="mt-2 flex items-baseline justify-between gap-4 pt-2 text-ui">
            <span className="font-bold text-ink">Payroll estimate</span>
            <span className="shrink-0 font-bold tabular-nums text-ink">
              {exactMoney(totals.payroll)}
              {deadMoneyHasUnknown(totals.base) ? "+" : ""}
            </span>
          </div>
        </div>
        {excluded.length > 0 && (
          <div className=" pt-2">
            <p className="text-meta font-bold text-ink-3">
              Outside this estimate
            </p>
            <BreakdownRows rows={excluded} muted />
          </div>
        )}
        {undeclared.length > 0 && (
          <div className=" pt-2">
            <p className="text-meta font-bold text-ink-3">Not available</p>
            <BreakdownRows rows={undeclared} muted />
          </div>
        )}
        {lines && (
          <div className=" pt-2">
            <p className="text-meta font-bold text-ink-3">Room math</p>
            <div className="mt-1.5 space-y-1 text-meta">
              <div className="flex items-baseline justify-between gap-4">
                <span className="text-ink-2">Salary cap</span>
                <span className="shrink-0 tabular-nums text-ink">
                  {exactMoney(lines.cap)}
                </span>
              </div>
              <div className="flex items-baseline justify-between gap-4">
                <span className="text-ink-2">Cap room estimate</span>
                <span className="shrink-0 tabular-nums text-ink">
                  {exactMoney(capRoom)}
                </span>
              </div>
              <div className="flex items-baseline justify-between gap-4">
                <span className="text-ink-2">Room under second apron</span>
                <span className="shrink-0 tabular-nums text-ink">
                  {exactMoney(apronRoom)}
                </span>
              </div>
            </div>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

function useFixture(): boolean {
  return (
    process.env.NODE_ENV === "development" &&
    typeof window !== "undefined" &&
    new URLSearchParams(window.location.search).get("fixture") === "cap"
  );
}

const DEFAULT_SCENARIO_SEASON = "2026-27";

function scenarioSeasonForMoves(moves: ScenarioMove[]): string | null {
  const optionMoves = moves.filter((move) => move.kind === "option_decision");
  if (optionMoves.length === 0 || optionMoves.length !== moves.length)
    return DEFAULT_SCENARIO_SEASON;
  const seasons = new Set(
    optionMoves.map((move) => move.season || DEFAULT_SCENARIO_SEASON),
  );
  return seasons.size === 1 ? Array.from(seasons)[0] : null;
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
  const [handoffNote, setHandoffNote] = useState<string | null>(null);
  const [basisNote, setBasisNote] = useState("");
  const [moves, setMoves] = useState<ScenarioMove[]>([]);
  const [groups, setGroups] = useState<MoveGroupsMap>({});
  const [scenario, setScenario] = useState<ScenarioResponse | null>(null);
  const [scenarioError, setScenarioError] = useState<string | null>(null);
  const [evaluating, setEvaluating] = useState(false);
  const [saveState, setSaveState] = useState<string | null>(null);
  const [share, setShare] = useState<
    | { phase: "idle" }
    | { phase: "minting" }
    | { phase: "minted"; link: string; copied: boolean; moves: ScenarioMove[] }
    | { phase: "error" }
  >({ phase: "idle" });
  const [signingAmount, setSigningAmount] = useState("");
  const [signingLabel, setSigningLabel] = useState("");
  const fixture = useFixture();
  const scenarioSeason = useMemo(() => scenarioSeasonForMoves(moves), [moves]);

  useEffect(() => {
    if (!seed?.team) return;
    setTeam(seed.team);
    setMoves(seed.moves as ScenarioMove[]);
    setGroups({});
    setHandoffNote(
      "Opened from a chat artifact. Edits here do not change the artifact.",
    );
  }, [seed]);

  const handoffConsumed = useRef(false);
  useEffect(() => {
    const handoff = consumeCapHandoff();
    if (!handoff) return;
    handoffConsumed.current = true;
    setTeam(handoff.team);
    setMoves(handoff.moves);
    if (handoff.groups) setGroups(handoff.groups);
    setHandoffNote(
      handoff.source
        ? `Imported from the trade machine (${handoff.source}). Edits here do not change the trade.`
        : null,
    );
  }, []);

  const draftKey = `${team}:${scenarioSeason ?? DEFAULT_SCENARIO_SEASON}`;
  const settledDrafts = useRef<Set<string>>(new Set());
  const [draftSettled, setDraftSettled] = useState(0);
  useEffect(() => {
    try {
      window.localStorage.setItem(LAST_CAP_TEAM_KEY, team);
    } catch {}
  }, [team]);

  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("team") === team) return;
    url.searchParams.set("team", team);
    window.history.replaceState({}, "", url);
  }, [team]);

  useEffect(() => {
    if (handoffConsumed.current) {
      settledDrafts.current.add(draftKey);
      setDraftSettled((count) => count + 1);
      return;
    }
    let active = true;
    loadLastCapDraft(team, scenarioSeason ?? DEFAULT_SCENARIO_SEASON).then(
      (restored) => {
      if (!active) return;
      settledDrafts.current.add(draftKey);
      setDraftSettled((count) => count + 1);
      if (!restored) return;
      if (restored.groups) setGroups(restored.groups);
      if (restored.basis?.warehouse_revision) {
        void fetchWarehouseBasis().then((current) => {
            if (current && current !== restored.basis?.warehouse_revision)
              setBasisNote(
                `The warehouse has been updated since this scenario was last evaluated. The figures shown are current.`,
              );
        });
      }
        setMoves((current) =>
          current.length === 0 ? restored.moves : current,
        );
      },
    );
    return () => {
      active = false;
    };
  }, [draftKey, team, scenarioSeason]);

  useEffect(() => {
    if (!settledDrafts.current.has(draftKey)) return;
    const currentSeason = scenarioSeason ?? DEFAULT_SCENARIO_SEASON;
    const timer = setTimeout(() => {
      void syncCapDraft(
        team,
        currentSeason,
        moves,
        pruneGroups(moves, groups),
      ).then((ok) => {
        if (!ok) {
          toast.error("Scenario changes aren't saving", {
            id: `cap-sync-${draftKey}`,
            description:
              "Dime could not save the working scenario. It will retry as you keep editing.",
          });
        }
      });
    }, 800);
    return () => clearTimeout(timer);
  }, [draftKey, draftSettled, team, scenarioSeason, moves, groups]);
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
            body?.error || `cap sheet request failed (${response.status})`,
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

  useEffect(() => {
    if (moves.length === 0) {
      setScenario(null);
      setScenarioError(null);
      return;
    }
    if (scenarioSeason === null) {
      setScenario(null);
      setScenarioError(
        "Option decisions span multiple seasons. Evaluate one season at a time.",
      );
      setEvaluating(false);
      return;
    }
    let cancelled = false;
    setEvaluating(true);
    if (fixture) {
      setScenario({ ...capScenarioFixture, season: scenarioSeason });
      setEvaluating(false);
      return;
    }
    fetch(`${BACKEND}${apiPath("/cap/scenario")}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ team, season: scenarioSeason, moves }),
    })
      .then(async (response) => {
        const body = await response.json().catch(() => null);
        if (!response.ok)
          throw new Error(
            body?.error || `Could not evaluate the scenario (${response.status})`,
          );
        return body as ScenarioResponse;
      })
      .then((value) => {
        if (cancelled) return;
        setScenario(value);
        setScenarioError(null);
        setEvaluating(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setScenario(null);
        setScenarioError(
          err instanceof Error ? err.message : "Could not evaluate the scenario.",
        );
        setEvaluating(false);
      });
    return () => {
      cancelled = true;
    };
  }, [moves, team, fixture, scenarioSeason]);

  const seasons = useMemo(() => {
    if (!sheet?.players?.length) return [] as string[];
    const all = sheet.players[0].years.map((y) => y.season);
    const current = sheet.season ?? all[0];
    return all.filter((season) => season >= current);
  }, [sheet]);

  function optionToggled(player: CapPlayer, season: string) {
    setMoves((current) => {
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

  function toggledOption(player: CapPlayer, season: string): boolean {
    return moves.some(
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

  const state = scenario?.state ?? sheet?.state;

  function scenarioContext(): import("@/lib/view-context").ViewContext {
    const evaluationSeason =
      scenario?.season ?? scenarioSeason ?? DEFAULT_SCENARIO_SEASON;
    return {
      kind: "cap_scenario",
      summary: `${sheet?.team ?? team} cap scenario · ${evaluationSeason} · ${moves.length} move${moves.length === 1 ? "" : "s"}`,
      entities: {
        team: sheet?.team ?? team,
        season: evaluationSeason,
        moves,
        ...(scenario ? { payroll_after: scenario.pay_after } : {}),
      },
    };
  }

  function serializeScenario(): string {
    const lines = moves.map((move) => {
      if (move.kind === "signing")
        return `- sign ${move.label} at ${money(move.amount)}/yr`;
      if (move.kind === "option_decision")
        return `- ${move.exercise ? "exercise" : "decline"} ${move.player}'s ${move.season} ${move.exercise ? "option" : "option"}`;
      if (move.kind === "waive")
        return `- waive ${move.player}${move.stretch ? " using the stretch provision" : ""}`;
      if (move.kind === "trade_out") return `- trade out ${move.player}`;
      return `- trade in ${move.player}`;
    });
    const evaluationSeason =
      scenario?.season ?? scenarioSeason ?? "mixed seasons";
    return `Cap scenario for ${sheet?.team ?? team} (${evaluationSeason}):\n${lines.join("\n")}\nPost-scenario payroll: ${scenario ? money(scenario.pay_after) : "not evaluated"}. Analyze this scenario: what restrictions trigger, what is the apron exposure, and what are the basketball consequences?`;
  }

  function mintShare() {
    if (moves.length === 0 || share.phase === "minting") return;
    setShare({ phase: "minting" });
    shareCapDraft(
      team,
      scenarioSeason ?? DEFAULT_SCENARIO_SEASON,
      moves,
      groups,
    )
      .then((shared) => {
        if (!shared) throw new Error("share failed");
        setShare({ phase: "minted", link: shared.link, copied: false, moves });
      })
      .catch(() => setShare({ phase: "error" }));
  }
  function copyShareLink(link: string) {
    copyToClipboard(link, () =>
      setShare((current) =>
        current.phase === "minted" ? { ...current, copied: true } : current,
      ),
    );
  }
  function saveToBoard() {
    const boards = listBoards();
    const board = boards[0];
    if (!board) {
      setSaveState("No board exists yet. Create a board first.");
      return;
    }
    const artifact = {
      kind: "cap_scenario",
      title: `${sheet?.team ?? team} cap scenario · ${moves.length} move${moves.length === 1 ? "" : "s"}`,
      team: sheet?.team ?? team,
      season:
        scenario?.season ??
        scenarioSeason ??
        sheet?.season ??
        DEFAULT_SCENARIO_SEASON,
      moves,
      pay_after: scenario?.pay_after ?? null,
      pinned_from: "cap_sheet_view",
    };
    const next = pinArtifact(board, artifact as never);
    saveBoard(next);
    setSaveState(`Saved to "${board.title}"`);
  }

  function loadFromBoard() {
    const boards = listBoards();
    for (const board of boards) {
      const pin = (board.pins ?? [])
        .filter(
          (p) => (p.artifact as { kind?: string }).kind === "cap_scenario",
        )
        .pop();
      if (pin) {
        const artifact = pin.artifact as {
          team?: string;
          moves?: ScenarioMove[];
        };
        if (artifact.team && Array.isArray(artifact.moves)) {
          setTeam(artifact.team);
          setMoves(artifact.moves);
          setSaveState(`Loaded scenario from "${board.title}"`);
          return;
        }
      }
    }
    setSaveState("No saved cap scenario found on any board");
  }

  return (
    <div className="mx-auto w-full max-w-[1100px] px-4 py-6 sm:px-8">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-body font-bold text-ink">Cap sheet</h1>
        {fixture && (
          <span className="rounded-md border border-line px-2 py-0.5 text-meta uppercase tracking-wide text-ink-3">
            Fictional fixture
          </span>
        )}
        <div className="ml-auto flex items-center gap-1.5 text-ui">
          <label className="text-ink-3" htmlFor="cap-team">
            Team
          </label>
          <select
            id="cap-team"
            value={team}
            onChange={(e) => {
              setTeam(e.target.value);
              setMoves([]);
            }}
            className="h-7 rounded-[7px] border border-line bg-surface px-1.5 text-ui text-ink"
          >
            {TEAMS.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div aria-live="polite" className="mt-2 min-h-[18px] text-[12px]">
        {loading && sheet && <span role="status" className="text-ink-3">Updating to {team}…</span>}
        {!loading && error && sheet && <span role="alert" className="text-red">{error} Showing the last completed cap sheet; no sample data is substituted. <button type="button" className="ml-2 font-medium underline" onClick={() => setAttempt((current) => current + 1)}>Try again</button></span>}
      </div>

      {loading && !sheet && (
        <div
          className="mt-4 flex flex-col gap-3 lg:flex-row"
          role="status"
          aria-label="Loading the cap sheet"
        >
          <div className="min-w-0 flex-1 rounded-[10px] bg-surface p-4 shadow-hairline">
            <Skeleton className="h-4 w-52" />
            <div className="mt-4 space-y-2.5">
              {Array.from({ length: 12 }).map((_, i) => (
                <Skeleton key={i} className="h-[22px]" />
              ))}
            </div>
          </div>
          <div className="w-full shrink-0 space-y-3 lg:w-[300px]">
            <Skeleton className="h-[150px] rounded-[10px]" />
            <Skeleton className="h-[110px] rounded-[10px]" />
            <p className="px-1 text-meta leading-[1.5] text-ink-3">
              Loading the warehouse salary ledger. The first team can take up to
              half a minute.
            </p>
          </div>
        </div>
      )}

      {!loading && error && !sheet && (
        <div
          role="alert"
          className="mt-4 rounded-[10px] border border-line bg-surface p-8 text-center shadow-hairline"
        >
          <DataState
            tone="error"
            label={error}
            detail="No substitute data is shown."
          />
          <Button size="sm" variant="secondary" className="mt-3" onClick={() => setAttempt((current) => current + 1)}>Try again</Button>
        </div>
      )}

      {sheet && (
        <div
          key={sheet.team ?? team}
          className="mt-4 flex flex-col gap-3 lg:flex-row"
          inert={loading ? true : undefined}
          aria-busy={loading}
        >
          <div className="min-w-0 flex-1 rounded-[10px] bg-surface shadow-hairline">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 pt-3">
              <span className="text-ui font-bold text-ink">
                {sheet.team} · payroll estimate by season
              </span>
              <label className="flex items-center gap-1.5 text-meta text-ink-2 max-md:relative max-md:min-h-11">
                <input
                  type="checkbox"
                  checked={includePending}
                  onChange={(e) => setIncludePending(e.target.checked)}
                  className="peer size-3 accent-[var(--accent)] max-md:absolute max-md:inset-0 max-md:size-full max-md:opacity-0"
                />
                <span aria-hidden="true" className="pointer-events-none hidden size-3 items-center justify-center rounded-sm border border-[var(--control-edge)] bg-surface text-transparent peer-checked:border-accent peer-checked:bg-accent peer-checked:text-page peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent max-md:flex">
                  <Check className="size-2.5" strokeWidth={3} />
                </span>
                Count team-option salary
              </label>
            </div>
            <div className="overflow-x-auto p-3" role="region" aria-label="Cap sheet season grid" tabIndex={0}>
              <table className="w-full min-w-[640px] border-separate border-spacing-0 text-meta">
                <thead>
                  <tr>
                    <th className="sticky left-0 z-10 bg-surface px-2 py-1.5 text-left text-meta font-normal uppercase tracking-wide text-ink-3">
                      player
                    </th>
                    {seasons.map((season) => (
                      <th
                        key={season}
                        className="whitespace-nowrap px-2 py-1.5 text-right text-meta font-normal uppercase tracking-wide text-ink-3"
                      >
                        ’{season.slice(2)}
                        {sheet.lines[season]?.projected && (
                          <span className="ml-1 text-meta text-ink-3">
                            proj
                          </span>
                        )}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {sheet.players.map((player) => (
                    <tr
                      key={player.player_id ?? `unsigned-${player.player}`}
                      className="group"
                    >
                      <td className="sticky left-0 z-10 max-w-[220px] bg-surface px-2 py-1.5 leading-snug">
                        <span className="block text-ui text-ink">
                          {player.player}
                        </span>
                        <span className="block text-meta text-ink-3">
                          {contractLabel(player.contract_type)}
                        </span>
                      </td>
                      {seasons.map((season) => {
                        const year = player.years.find(
                          (y) => y.season === season,
                        );
                        if (!year)
                          return (
                            <td
                              key={season}
                              className=" px-2 py-1.5 text-right tabular-nums text-ink-3"
                            >
                              -
                            </td>
                          );
                        const declined = toggledOption(player, year.season);
                        const removal = removedFromSeason(player);
                        const removed =
                          removal != null && year.season >= removal;
                        const nonStandard = year.counts_as_standard === false;
                        const clickable =
                          !!year.option &&
                          year.salary != null &&
                          !removed &&
                          !nonStandard;
                        return (
                          <td
                            key={season}
                            className={` px-2 py-1.5 text-right tabular-nums ${
                              nonStandard
                                ? "text-ink-3 opacity-60"
                                : !year.guaranteed
                                  ? "text-ink-3"
                                  : "text-ink-2"
                            } ${declined || removed ? "line-through opacity-40" : ""} ${clickable ? "p-0" : ""}`}
                            title={
                              removed
                                ? `${player.player} is removed by a scenario move in ${removal}; this season and forward are struck`
                                : nonStandard
                                  ? `${player.player} does not count as a standard roster contract in ${year.season}; this amount is excluded from roster payroll`
                                  : undefined
                            }
                          >
                            {clickable ? (
                              <button
                                type="button"
                                className="block w-full cursor-pointer px-2 py-1.5 text-right tabular-nums transition-colors hover:bg-field"
                                title={`${year.option} option: select to mark ${declined ? "exercised" : "declined"} in the scenario`}
                                aria-pressed={declined}
                                onClick={() =>
                                  optionToggled(player, year.season)
                                }
                              >
                                {money(year.salary)}
                                <span className="ml-1 text-meta uppercase text-ink-3">
                                  {year.option?.[0]}
                                </span>
                              </button>
                            ) : (
                              <>
                                {money(year.salary)}
                                {year.option && year.salary != null && (
                                  <span className="ml-1 rounded-sm border border-line px-0.5 text-meta uppercase">
                                    {year.option[0]}
                                  </span>
                                )}
                              </>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  {(["committed", "payroll"] as const).map((row) => (
                    <tr key={row}>
                      <td
                        className={`sticky left-0 z-10 bg-surface px-2 py-1.5 text-meta ${row === "payroll" ? "font-bold text-ink" : "text-ink-3"}`}
                      >
                        {row === "payroll"
                          ? "payroll estimate"
                          : "committed salary"}
                      </td>
                      {seasons.map((season) => {
                        const totals = yearTotals(season);
                        const value =
                          row === "payroll"
                            ? totals?.payroll
                            : totals?.committed;
                        const lines = sheet.lines[season];
                        const over =
                          row === "payroll" &&
                          value != null &&
                          lines &&
                          value > lines.apron2;
                        const partial =
                          row === "payroll"
                            ? payrollPartial(totals)
                            : committedPartial(totals);
                        const amount = (
                          <span>
                            {money(value)}
                            {partial && (
                              <span className="ml-1 font-sans text-meta font-normal normal-case text-ink-3">
                                partial
                              </span>
                            )}
                          </span>
                        );
                        return (
                          <td
                            key={season}
                            className={` px-2 py-1.5 text-right tabular-nums ${row === "payroll" ? "font-bold text-ink" : "text-ink-2"} ${over ? "text-red" : ""}`}
                            title={
                              partial
                                ? "uses the declared salary ledger; incomplete or unknown components make this a partial known sum, not exact apron team salary"
                                : undefined
                            }
                          >
                            {row === "payroll" && totals ? (
                              <PayrollMathPopover
                                team={sheet.team}
                                season={season}
                                totals={totals}
                                lines={lines}
                                includePending={includePending}
                              >
                                {amount}
                              </PayrollMathPopover>
                            ) : (
                              amount
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                  {(["cap", "tax", "apron1", "apron2"] as const).map((line) => (
                    <tr key={line}>
                      <td className="sticky left-0 z-10 bg-surface px-2 py-1 text-meta uppercase tracking-wide text-ink-3">
                        {line === "apron1"
                          ? "apron 1"
                          : line === "apron2"
                            ? "apron 2"
                            : line}
                      </td>
                      {seasons.map((season) => {
                        const lines = sheet.lines[season];
                        const totals = yearTotals(season);
                        const threshold = lines?.[line];
                        const breached =
                          threshold != null &&
                          totals != null &&
                          totals.payroll > threshold;
                        return (
                          <td
                            key={season}
                            className={` px-2 py-1 text-right text-meta tabular-nums ${breached ? "text-red" : "text-ink-3"}`}
                          >
                            {money(threshold)}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tfoot>
              </table>
            </div>
            <div className="px-4 pb-3 text-meta leading-[1.55] text-ink-3">
              <p>
                {sheet.meta.source} · salaries as of {sheet.meta.salary_date}
              </p>
              <p className="mt-1">
                Committed salary is roster payroll plus dead money. Payroll adds
                declared cap holds and minimum-roster charges; select a payroll
                figure for exact declared-row math. Amounts marked partial are
                known sums from incomplete inputs, not exact team salary. Team-option salary is counted only when enabled. Lines
                beyond 2027-28 use a 7% growth assumption. P and T mark player and team options.
              </p>
            </div>
          </div>

          <aside className="w-full shrink-0 space-y-3 lg:sticky lg:top-6 lg:w-[280px] lg:self-start">
            <section className="rounded-[10px] bg-surface p-4 shadow-hairline">
              <h3 className="text-ui font-bold text-ink">Scenario</h3>
              {moves.length > 0 && (
                <p className="mt-1 text-meta text-ink-2">
                  Evaluation season {scenarioSeason ?? "mixed"}
                </p>
              )}
              {moves.length === 0 ? (
                <p className="mt-2 text-ui leading-[1.55] text-ink-3">
                  No moves yet. Toggle an option cell or add a signing below.
                  The grid updates as you work.
                </p>
              ) : (
                <div className="mt-2 space-y-1.5">
                  <ScenarioMoveList
                    moves={moves}
                    groups={groups}
                    labels={{
                      describe: describeScenarioMove,
                      waiverBasis: (move) =>
                        move.kind === "waive"
                          ? scenario?.steps.find(
                              (step) =>
                                step.kind === "waive" &&
                                step.player === move.player,
                            )?.estimate_basis
                        : undefined,
                    }}
                    onChange={setMoves}
                  />
                  {evaluating && (
                    <p className="text-meta text-ink-3">Evaluating…</p>
                  )}
                  {handoffNote && (
                    <p className="text-meta leading-[1.45] text-ink-3">
                      {handoffNote}
                    </p>
                  )}
                  {basisNote && (
                    <p className="text-meta leading-[1.45] text-ink-3">
                      {basisNote}
                    </p>
                  )}
                  {scenarioError && (
                    <p className="text-meta text-red">{scenarioError}</p>
                  )}
                  {scenario && (
                    <p className=" pt-1.5 text-meta tabular-nums text-ink">
                      Payroll after: {money(scenario.pay_after)}
                    </p>
                  )}
                </div>
              )}
              {moves.length > 0 && (
                <div className="mt-2 flex flex-wrap items-center gap-1.5 pt-2">
                  {onAsk && (
                    <button
                      className="h-7 rounded-[7px] border border-line px-2 text-meta text-ink-2 hover:bg-field"
                      onClick={() =>
                        onAsk(serializeScenario(), scenarioContext())
                      }
                    >
                      Ask about this scenario
                    </button>
                  )}
                  <button
                    className="h-7 rounded-[7px] border border-line px-2 text-meta text-ink-2 hover:bg-field"
                    onClick={saveToBoard}
                  >
                    Save to board
                  </button>
                  {(share.phase !== "minted" ||
                    JSON.stringify(moves) !== JSON.stringify(share.moves)) && (
                    <button
                      className="h-7 rounded-[7px] border border-line px-2 text-meta text-ink-2 hover:bg-field disabled:opacity-50"
                      onClick={mintShare}
                      disabled={share.phase === "minting"}
                    >
                      {share.phase === "minting"
                        ? "Sharing…"
                        : share.phase === "minted"
                          ? "Update shared link"
                          : "Share scenario"}
                    </button>
                  )}
                  <button
                    className="h-7 rounded-[7px] border border-line px-2 text-meta text-ink-2 hover:bg-field"
                    onClick={loadFromBoard}
                  >
                    Load saved scenario
                  </button>
                  {saveState && (
                    <span className="w-full text-meta text-ink-2">
                      {saveState}
                    </span>
                  )}
                  {share.phase === "minted" && (
                    <MintedLink
                      link={share.link}
                      copied={share.copied}
                      onCopy={copyShareLink}
                      note={
                        <>
                          Recipients see the capture you last shared.
                          {JSON.stringify(moves) !== JSON.stringify(share.moves)
                            ? " You have edits since the last share. Update the shared link to show the current moves."
                            : " Editing here does not change what recipients see until you update the shared link."}
                        </>
                      }
                    />
                  )}
                  {share.phase === "error" && (
                    <p className="w-full text-meta leading-[1.45] text-red">
                      Could not share the scenario. Your moves are unchanged. Try again.
                    </p>
                  )}
                </div>
              )}
              <form
                className="mt-2 flex items-center gap-1.5"
                onSubmit={(e) => {
                  e.preventDefault();
                  const amount = Math.round(parseFloat(signingAmount) * 1e6);
                  if (!signingLabel || !amount || amount <= 0) return;
                  setMoves((current) => [
                    ...current,
                    { kind: "signing", label: signingLabel, amount },
                  ]);
                  setSigningAmount("");
                  setSigningLabel("");
                }}
              >
                <input
                  value={signingLabel}
                  onChange={(e) => setSigningLabel(e.target.value)}
                  placeholder="Alex Caruso"
                  aria-label="Signing name"
                  className="h-7 w-0 flex-1 rounded-[7px] border border-line bg-surface px-2 text-meta text-ink placeholder:text-ink-3 max-md:min-w-11"
                />
                <input
                  value={signingAmount}
                  onChange={(e) => setSigningAmount(e.target.value)}
                  placeholder="$M/yr"
                  aria-label="Signing amount in millions of dollars per year"
                  inputMode="decimal"
                  className="h-7 w-[64px] rounded-[7px] border border-line bg-surface px-2 text-meta text-ink placeholder:text-ink-3"
                />
                <button
                  type="submit"
                  className="h-7 rounded-[7px] border border-line px-2 text-meta text-ink-2 hover:bg-field"
                >
                  Add signing
                </button>
              </form>
            </section>

            <section className="rounded-[10px] bg-surface p-4 shadow-hairline">
              <h3 className="text-ui font-bold text-ink">
                Apron state
              </h3>
              {state ? (
                (() => {
                  const selectedTotals = yearTotals(sheet.season);
                  const estimated =
                    sheet.meta.ats_exact === false ||
                    Boolean(sheet.meta.salary_basis) ||
                    payrollPartial(selectedTotals);
                  return (
                <div className="mt-2 space-y-1 text-meta">
                      {estimated && (
                        <p className="pb-1 text-meta leading-[1.45] text-ink-3">
                          Screening estimate from the salary ledger; not a final
                          CBA legality determination.
                        </p>
                      )}
                      {(
                        [
                    ["tax", state.over_tax],
                    ["first apron", state.over_apron1],
                    ["second apron", state.over_apron2],
                        ] as const
                      ).map(([label, over]) => (
                        <div
                          key={label}
                          className="flex items-baseline justify-between gap-3"
                        >
                      <span className="text-ink-2">{label}</span>
                          <span
                            className={`text-right text-meta ${over ? "text-red" : "text-ink-3"}`}
                          >
                        {over ? "over" : "under"}
                      </span>
                    </div>
                  ))}
                </div>
                  );
                })()
              ) : (
                <DataState
                  tone="absent"
                  label="Apron state unavailable."
                  className="mt-2"
                />
              )}
            </section>

            <section className="rounded-[10px] bg-surface p-4 shadow-hairline">
              <h3 className="text-ui font-bold text-ink">
                Restrictions
              </h3>
              {scenario?.restrictions?.length ? (
                <div className="mt-2 space-y-2">
                  {scenario.restrictions.map((r, i) => (
                    <div key={i}>
                      <div className="flex items-baseline gap-1.5">
                        <span
                          className={`text-meta font-bold uppercase tracking-wide ${r.status === "active" ? "text-red" : r.status === "trigger" ? "text-ink" : "text-ink-3"}`}
                        >
                          {r.status}
                        </span>
                        <span className="text-meta text-ink-3">
                          {r.threshold}
                        </span>
                      </div>
                      <p className="mt-0.5 text-meta leading-[1.55] text-ink-2">
                        {r.rule}
                      </p>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="mt-2 text-ui leading-[1.55] text-ink-3">
                  CBA restriction triggers appear here after evaluation: hard caps, frozen picks and matching limits.
                </p>
              )}
              {scenario?.errors?.length ? (
                <div className="mt-2 pt-2">
                  {scenario.errors.map((err, i) => (
                    <p key={i} className="text-meta text-red">
                      {typeof err === "string"
                        ? err
                        : `Move ${err.move ?? i}: ${err.error ?? "Move unavailable"}`}
                    </p>
                  ))}
                </div>
              ) : null}
            </section>
          </aside>
        </div>
      )}
    </div>
  );
}
