"use client";

import { contractLabel } from "@/lib/contract-labels";
import { StatusPill } from "@/components/ds/StatusPill";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject, type SetStateAction } from "react";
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
import { NBA_TEAM_ABBRS } from "@/lib/teams";
import { exactMoney, moneyMillions } from "@/lib/money";
import { playerHeadshotUrl, teamColor } from "@/lib/team-colors";
import { DataState } from "@/components/ds/DataState";
import { EvidenceFootnote } from "@/components/ds/EvidenceFootnote";
import { Button } from "@/components/ds/Button";
import { SyncStatus, type SyncStatusState } from "@/components/ds/SyncStatus";
import { listBoards, pinArtifact, saveBoard } from "@/lib/boards";
import { consumeCapHandoff } from "@/lib/cap-handoff";
import {
  syncCapDraft,
  loadLastCapDraft,
  shareCapDraft,
  fetchWarehouseBasis,
} from "@/lib/cap-draft";
import { toast } from "sonner";
import { Check, Plus } from "lucide-react";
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
import { playerInitials } from "@/lib/player-initials";

const TEAMS = NBA_TEAM_ABBRS;

const LAST_CAP_TEAM_KEY = "dime_cap_last_team";

const fieldClass =
  "h-8 rounded-[var(--radius-control)] border border-[color:var(--control-edge)] bg-surface px-3 text-ui text-ink transition-colors placeholder:text-ink-3 hover:border-ink-3 max-md:min-h-11 max-md:text-base";
const stickyPlayerCell =
  "sticky left-0 z-10 border-r border-line-strong bg-page px-3 text-left transition-colors group-hover:bg-inset";

function PlayerHeadshot({
  id,
  name,
}: {
  id: number | null | undefined;
  name: string;
}) {
  const [failed, setFailed] = useState(false);
  const url = playerHeadshotUrl(id);
  if (!url || failed) {
    return (
      <span
        aria-hidden="true"
        className="flex h-8 w-11 shrink-0 items-center justify-center rounded-md bg-inset text-meta font-bold tracking-wide text-ink-3"
      >
        {playerInitials(name)}
      </span>
    );
  }
  return (
    <img
      src={url}
      alt=""
      loading="lazy"
      width={44}
      height={32}
      className="h-8 w-11 shrink-0 rounded-md bg-inset object-cover object-top"
      onError={() => setFailed(true)}
    />
  );
}

function contractTypeLine(tag: string | null | undefined): string | null {
  const label = contractLabel(tag);
  return label === "type unavailable" ? null : label;
}

function MoneyWithOption({
  salary,
  option,
}: {
  salary: number | null | undefined;
  option?: string | null;
}) {
  return (
    <span className="relative inline-flex w-full items-baseline justify-end whitespace-nowrap">
      <span>{moneyMillions(salary)}</span>
      {option?.[0] && (
        <span
          title={`${option} option`}
          className="absolute left-full top-0 ml-0.5 text-[9px] font-bold uppercase leading-none text-ink-3"
        >
          {option[0]}
        </span>
      )}
    </span>
  );
}

function useOverflowingRight(ref: RefObject<HTMLDivElement | null>): boolean {
  const [overflowing, setOverflowing] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      setOverflowing(el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(el);
    Array.from(el.children).forEach((child) => observer.observe(child));
    return () => {
      el.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, [ref]);
  return overflowing;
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

function deadMoneyHasUnknown(base: CapTotals | undefined): boolean {
  return (base?.dead_money_detail ?? []).some((row) => row.amount_unknown);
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
        className="w-full cursor-pointer touch-manipulation rounded-full text-right font-bold tabular-nums text-current underline decoration-line decoration-dotted underline-offset-4 transition-colors hover:text-ink active:text-ink [-webkit-tap-highlight-color:transparent]"
      >
        {children}
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="end"
        aria-label={`Payroll components for ${season}`}
        className="scrollcue w-80 bg-surface text-ink"
      >
        <PopoverTitle>
          {team} payroll · {season}
        </PopoverTitle>
        <PopoverDescription className="text-meta leading-5">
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

function scenarioSeasonForMoves(
  moves: ScenarioMove[],
  fallbackSeason = DEFAULT_SCENARIO_SEASON,
): string | null {
  const optionMoves = moves.filter((move) => move.kind === "option_decision");
  if (optionMoves.length === 0 || optionMoves.length !== moves.length)
    return fallbackSeason;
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
  const movesVersion = useRef(0);
  const [moves, setMovesState] = useState<ScenarioMove[]>([]);
  const movesRef = useRef<ScenarioMove[]>([]);
  const setMoves = useCallback((next: SetStateAction<ScenarioMove[]>) => {
    movesVersion.current += 1;
    setMovesState(next);
  }, []);
  const [groups, setGroups] = useState<MoveGroupsMap>({});
  const [scenario, setScenario] = useState<ScenarioResponse | null>(null);
  const [scenarioError, setScenarioError] = useState<string | null>(null);
  const [evaluating, setEvaluating] = useState(false);
  const [saveState, setSaveState] = useState<string | null>(null);
  const [draftSyncState, setDraftSyncState] = useState<SyncStatusState>("synced");
  const syncSeq = useRef(0);
  const [share, setShare] = useState<
    | { phase: "idle" }
    | { phase: "minting" }
    | { phase: "minted"; link: string; copied: boolean; moves: ScenarioMove[] }
    | { phase: "error" }
  >({ phase: "idle" });
  const [signingAmount, setSigningAmount] = useState("");
  const [signingLabel, setSigningLabel] = useState("");
  const [signingOpen, setSigningOpen] = useState(false);
  const gridScrollRef = useRef<HTMLDivElement>(null);
  const gridOverflowsRight = useOverflowingRight(gridScrollRef);
  const fixture = useFixture();
  const [draftSeason, setDraftSeason] = useState(DEFAULT_SCENARIO_SEASON);
  const scenarioSeason = useMemo(
    () => scenarioSeasonForMoves(moves, draftSeason),
    [moves, draftSeason],
  );

  const seedImportBlocksRestore = useRef(Boolean(seed?.team));
  useEffect(() => {
    if (!seed?.team) return;
    seedImportBlocksRestore.current = true;
    setTeam(seed.team);
    setDraftSeason(seed.season);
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
    setDraftSeason(handoff.season);
    setMoves(handoff.moves);
    if (handoff.groups) setGroups(handoff.groups);
    setHandoffNote(
      handoff.source
        ? `Imported from the trade machine (${handoff.source}). Edits here do not change the trade.`
        : null,
    );
  }, []);

  useEffect(() => {
    movesRef.current = moves;
  }, [moves]);

  useEffect(() => {
    if (moves.length === 0) return;
    const nextSeason = scenarioSeasonForMoves(moves, draftSeason);
    if (nextSeason && nextSeason !== draftSeason) setDraftSeason(nextSeason);
  }, [moves, draftSeason]);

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
    if (settledDrafts.current.has(draftKey)) return;
    if (handoffConsumed.current || seedImportBlocksRestore.current || movesRef.current.length > 0) {
      settledDrafts.current.add(draftKey);
      setDraftSettled((count) => count + 1);
      return;
    }
    let active = true;
    const requestedSeason = scenarioSeason ?? DEFAULT_SCENARIO_SEASON;
    const versionAtStart = movesVersion.current;
    loadLastCapDraft(team, requestedSeason).then((restored) => {
      if (!active) return;
      const unchanged = versionAtStart === movesVersion.current;
      const settledSeason = restored && unchanged ? restored.season : requestedSeason;
      settledDrafts.current.add(`${team}:${settledSeason}`);
      setDraftSettled((count) => count + 1);
      if (!restored || !unchanged) return;
      setDraftSeason(restored.season);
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
    });
    return () => {
      active = false;
    };
  }, [draftKey, team, scenarioSeason]);

  useEffect(() => {
    if (!settledDrafts.current.has(draftKey)) return;
    const currentSeason = scenarioSeason ?? DEFAULT_SCENARIO_SEASON;
    setDraftSyncState("session-only");
    const timer = setTimeout(() => {
      const seq = ++syncSeq.current;
      setDraftSyncState("syncing");
      void syncCapDraft(
        team,
        currentSeason,
        moves,
        pruneGroups(moves, groups),
      ).then((ok) => {
        if (syncSeq.current === seq) setDraftSyncState(ok ? "synced" : "save-failed");
        if (
          ok &&
          moves.length === 0 &&
          movesRef.current.length === 0 &&
          currentSeason !== DEFAULT_SCENARIO_SEASON
        ) {
          settledDrafts.current.delete(`${team}:${DEFAULT_SCENARIO_SEASON}`);
          setDraftSeason(DEFAULT_SCENARIO_SEASON);
        }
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

  const unavailableTypeCount = useMemo(() => {
    if (!sheet?.players?.length) return 0;
    return sheet.players.filter((p) => contractTypeLine(p.contract_type) === null).length;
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

  function optionDecision(player: CapPlayer, season: string): ScenarioMove | undefined {
    return moves.find(
      (m) =>
        m.kind === "option_decision" &&
        m.player === player.player &&
        m.season === season,
    );
  }

  function optionActionCopy(decision: ScenarioMove | undefined): string {
    if (!decision) return "mark declined in the scenario";
    return decision.exercise === true
      ? "clear the exercise from the scenario"
      : "clear the decline from the scenario";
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
  const signingAmountValue = Number.parseFloat(signingAmount);
  const canAddSigning =
    signingLabel.trim().length > 0 &&
    Number.isFinite(signingAmountValue) &&
    signingAmountValue > 0;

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
        return `- sign ${move.label} at ${moneyMillions(move.amount)}/yr`;
      if (move.kind === "option_decision")
        return `- ${move.exercise ? "exercise" : "decline"} ${move.player}'s ${move.season} ${move.exercise ? "option" : "option"}`;
      if (move.kind === "waive")
        return `- waive ${move.player}${move.stretch ? " using the stretch provision" : ""}`;
      if (move.kind === "trade_out") return `- trade out ${move.player}`;
      return `- trade in ${move.player}`;
    });
    const evaluationSeason =
      scenario?.season ?? scenarioSeason ?? "mixed seasons";
    return `Cap scenario for ${sheet?.team ?? team} (${evaluationSeason}):\n${lines.join("\n")}\nPost-scenario payroll: ${scenario ? moneyMillions(scenario.pay_after) : "not evaluated"}. Analyze this scenario: what restrictions trigger, what is the apron exposure, and what are the basketball consequences?`;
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
          season?: string;
          moves?: ScenarioMove[];
        };
        if (artifact.team && Array.isArray(artifact.moves)) {
          setTeam(artifact.team);
          if (typeof artifact.season === "string") setDraftSeason(artifact.season);
          setMoves(artifact.moves);
          setSaveState(`Loaded scenario from "${board.title}"`);
          return;
        }
      }
    }
    setSaveState("No saved cap scenario found on any board");
  }

  const signingForm = (
    <form
      className={moves.length > 0 ? "mt-4 border-t border-line pt-3" : "mt-2"}
      onSubmit={(e) => {
        e.preventDefault();
        if (!canAddSigning) return;
        const amount = Math.round(signingAmountValue * 1e6);
        setMoves((current) => [
          ...current,
          { kind: "signing", label: signingLabel.trim(), amount },
        ]);
        setSigningAmount("");
        setSigningLabel("");
      }}
    >
      <div className="overflow-hidden rounded-[var(--radius-control)] border border-[color:var(--control-edge)] bg-surface transition-colors focus-within:border-ink-3 hover:border-ink-3">
        <label className="flex items-center gap-2 border-b border-line-soft px-3">
          <span className="w-11 shrink-0 text-meta text-ink-3">
            Player
          </span>
          <input
            value={signingLabel}
            onChange={(e) => setSigningLabel(e.target.value)}
            placeholder="Name"
            aria-label="Signing name"
            className="h-10 min-w-0 flex-1 bg-transparent text-ui text-ink placeholder:text-ink-3 focus:outline-none max-md:min-h-11 max-md:text-base"
          />
        </label>
        <label className="flex items-center gap-2 px-3">
          <span className="w-11 shrink-0 text-meta text-ink-3">
            Salary
          </span>
          <input
            value={signingAmount}
            onChange={(e) => setSigningAmount(e.target.value)}
            placeholder="0.0"
            aria-label="Signing amount in millions of dollars per year"
            inputMode="decimal"
            className="h-10 min-w-0 flex-1 bg-transparent text-right text-ui tabular-nums text-ink placeholder:text-ink-3 focus:outline-none max-md:min-h-11 max-md:text-base"
          />
          <span className="shrink-0 text-meta text-ink-3">
            $M/yr
          </span>
        </label>
        <Button
          type="submit"
          variant="quiet"
          aria-label="Add signing"
          disabled={!canAddSigning}
          className="h-10 w-full justify-center gap-1.5 rounded-none border-t border-line-soft font-medium text-ink-2 hover:bg-inset hover:text-ink disabled:opacity-50 max-md:min-h-11"
        >
          <Plus aria-hidden="true" className="size-4" />
          Add signing
        </Button>
      </div>
    </form>
  );

  return (
    <div className="mx-auto w-full max-w-[1280px] px-4 py-6 sm:px-6 lg:px-8">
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
            onChange={(e) => {
              seedImportBlocksRestore.current = false;
              setTeam(e.target.value);
              setDraftSeason(DEFAULT_SCENARIO_SEASON);
              setMoves([]);
            }}
            className={fieldClass}
          >
            {TEAMS.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </div>
      </header>

      <div aria-live="polite" className="mt-3 min-h-[18px] text-meta">
        {loading && sheet && <span role="status" className="text-ink-3">Updating to {team}…</span>}
        {!loading && error && sheet && <span role="alert" className="text-red">{error} The last completed cap sheet is shown read-only; no sample data is substituted. <button type="button" className="ml-2 font-bold underline" onClick={() => setAttempt((current) => current + 1)}>Try again</button></span>}
      </div>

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
            <p className="text-meta leading-5 text-ink-3">
              Loading the warehouse salary ledger. The first team can take up to
              half a minute.
            </p>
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
          className="mt-6 flex flex-col gap-8 lg:flex-row"
          inert={loading || error ? true : undefined}
          aria-busy={loading}
        >
          <section className="min-w-0 flex-1" aria-labelledby="cap-grid-title">
            <div className="border-b border-line-strong pb-4">
              <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
                <div>
                  <h2 id="cap-grid-title" className="font-head text-body font-bold text-ink">
                    {sheet.team} payroll estimate by season
                  </h2>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                {moves.length === 0 && (
                  <>
                    <Button
                      size="sm"
                      variant="quiet"
                      className="rounded-full"
                      aria-expanded={signingOpen}
                      onClick={() => setSigningOpen((open) => !open)}
                    >
                      <Plus aria-hidden="true" className="size-4" />
                      Add signing
                    </Button>
                    <Button
                      size="sm"
                      variant="quiet"
                      className="rounded-full"
                      onClick={loadFromBoard}
                    >
                      Load saved scenario
                    </Button>
                  </>
                )}
                <label className="flex min-h-8 cursor-pointer select-none items-center gap-2.5 rounded-[var(--radius-control)] border border-[color:var(--control-edge)] bg-surface px-3 text-ui text-ink-2 transition-colors hover:border-ink-3 max-md:min-h-11">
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
              {moves.length === 0 && signingOpen && (
                <div className="mt-3 max-w-xs">{signingForm}</div>
              )}
              {moves.length === 0 && saveState && (
                <p className="mt-2 text-meta text-ink-2">{saveState}</p>
              )}
              {(() => {
                const cur = sheet.season;
                const totals = yearTotals(cur);
                const lines = sheet.lines[cur];
                if (!totals || !lines) return null;
                const fmtDelta = (v: number) => `${v >= 0 ? "+" : "−"}${moneyMillions(Math.abs(v))}`;
                const roomTone = (v: number) => (v >= 0 ? "text-green" : "text-red");
                const capRoomVal = lines.cap - totals.payroll;
                const a1 = lines.apron1 - totals.payroll;
                const a2 = lines.apron2 - totals.payroll;
                const stats: { label: string; value: string; tone: string }[] = [
                  { label: `${cur} payroll`, value: moneyMillions(totals.payroll), tone: "text-ink" },
                  { label: "Cap room", value: fmtDelta(capRoomVal), tone: roomTone(capRoomVal) },
                  { label: "1st-apron room", value: fmtDelta(a1), tone: roomTone(a1) },
                  { label: "2nd-apron room", value: fmtDelta(a2), tone: roomTone(a2) },
                ];
                return (
                  <dl aria-label={`${sheet.team} cap orientation for ${cur}`} className="mt-4 grid grid-cols-2 gap-x-5 gap-y-4 sm:grid-cols-4">
                    {stats.map((stat) => (
                      <div key={stat.label} className="min-w-0">
                        <dt className="text-meta font-bold uppercase tracking-wide text-ink-3">
                          {stat.label}
                        </dt>
                        <dd className={`mt-1 font-head text-[26px] font-bold leading-none tabular-nums sm:text-[30px] ${stat.tone}`}>
                          {stat.value}
                        </dd>
                      </div>
                    ))}
                  </dl>
                );
              })()}
              {moves.length === 0 &&
                (state ? (
                  (() => {
                    const estimated =
                      sheet.meta.ats_exact === false ||
                      Boolean(sheet.meta.salary_basis) ||
                      payrollPartial(yearTotals(sheet.season));
                    return (
                      <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-meta">
                        {(
                          [
                            ["Tax", state.over_tax],
                            ["First apron", state.over_apron1],
                            ["Second apron", state.over_apron2],
                          ] as const
                        ).map(([label, over]) => (
                          <span key={label} className="flex items-center gap-1.5">
                            <span className="text-ink-3">{label}</span>
                            <StatusPill tone={over ? "red" : "green"}>
                              {over ? "over" : "under"}
                            </StatusPill>
                          </span>
                        ))}
                        {estimated && (
                          <span className="text-ink-3">
                            Screening estimate from the salary ledger; not a
                            final CBA legality determination.
                          </span>
                        )}
                      </div>
                    );
                  })()
                ) : (
                  <DataState
                    tone="absent"
                    label="Apron state unavailable."
                    className="mt-4"
                  />
                ))}
            </div>
            <div
              id="cap-grid-scroll-hint"
              className="mt-3 flex min-h-8 items-center justify-between gap-3 rounded-lg border border-line bg-surface px-3 py-1.5 text-meta text-ink-2 sm:hidden"
            >
              <span>Swipe sideways for all seasons</span>
              <span aria-hidden="true" className="text-ui text-ink">
                →
              </span>
            </div>
            <div className="relative">
            <div ref={gridScrollRef} className="mt-2 overflow-x-auto overscroll-x-contain [scrollbar-width:thin] [scrollbar-color:var(--line-strong)_transparent] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent-ink" role="region" aria-label="Cap sheet season grid" aria-describedby="cap-grid-scroll-hint" tabIndex={0}>
              <table className="w-full min-w-[656px] table-fixed border-collapse text-meta sm:min-w-[772px]">
                <colgroup>
                  <col className={moves.length === 0 ? "w-[196px] sm:w-[256px]" : "w-[196px] sm:w-[232px]"} />
                  {seasons.map((season) => (
                    <col key={season} className="w-[76px] sm:w-[86px]" />
                  ))}
                </colgroup>
                <thead>
                  <tr>
                    <th
                      scope="col"
                      className="sticky left-0 z-10 border-b border-r border-line-strong bg-page px-3 pb-2 pt-3 text-left align-bottom text-meta font-bold text-ink-3"
                    >
                      Player
                    </th>
                    {seasons.map((season) => (
                      <th
                        key={season}
                        scope="col"
                        className="whitespace-nowrap border-b border-line-strong px-2 pb-2 pt-3 text-right align-bottom"
                      >
                        <span className="block text-ui font-bold text-ink-2">
                          {season}
                        </span>
                        <span className="block min-h-4 text-meta font-normal text-ink-3">
                          {sheet.lines[season]?.projected
                            ? "projected"
                            : season === sheet.season
                              ? "current"
                              : ""}
                        </span>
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
                      <td className={`${stickyPlayerCell} border-b border-line-soft py-1 align-middle`}>
                        <span className="flex items-center gap-2.5">
                          <PlayerHeadshot
                            id={player.player_id}
                            name={player.player}
                          />
                          <span className="min-w-0">
                            <span
                              className="block truncate text-ui leading-5 text-ink"
                              title={player.player}
                            >
                              {player.player}
                            </span>
                            {contractTypeLine(player.contract_type) && (
                              <span
                                className="block truncate text-meta leading-4 text-ink-2"
                                title={contractTypeLine(player.contract_type) ?? undefined}
                              >
                                {contractTypeLine(player.contract_type)}
                              </span>
                            )}
                          </span>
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
                              className="border-b border-line-soft px-2 py-2 text-right align-middle tabular-nums text-ink-3 transition-colors group-hover:bg-inset"
                            >
                              <span className="inline-block w-full text-right">-</span>
                            </td>
                          );
                        const decision = optionDecision(player, year.season);
                        const decided = decision != null;
                        const declined = decided && decision.exercise !== true;
                        const actionCopy = optionActionCopy(decision);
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
                            className={`border-b border-line-soft text-right align-middle tabular-nums transition-colors group-hover:bg-inset ${
                              clickable ? "p-0" : "px-2 py-2"
                            } ${
                              nonStandard
                                ? "text-ink-3 opacity-60"
                                : !year.guaranteed
                                  ? "text-ink-3"
                                  : "text-ink"
                            } ${declined || removed ? "line-through opacity-40" : ""}`}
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
                                className="block min-h-11 w-full cursor-pointer touch-manipulation px-2 py-2 text-right tabular-nums transition-colors hover:bg-field active:bg-inset [-webkit-tap-highlight-color:transparent]"
                                title={`${year.option} option for ${player.player} in ${year.season}: ${actionCopy}`}
                                aria-label={`${year.option} option for ${player.player} in ${year.season}: ${actionCopy}`}
                                aria-pressed={decided}
                                onClick={() =>
                                  optionToggled(player, year.season)
                                }
                              >
                                <MoneyWithOption
                                  salary={year.salary}
                                  option={year.option}
                                />
                              </button>
                            ) : (
                              <>
                                <MoneyWithOption
                                  salary={year.salary}
                                  option={
                                    year.option && year.salary != null
                                      ? year.option
                                      : null
                                  }
                                />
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
                        className={`sticky left-0 z-10 border-r bg-page px-3 py-2 text-meta ${row === "committed" ? "border-t border-line-strong text-ink-2" : "border-t border-line font-bold text-ink"}`}
                      >
                        {row === "payroll"
                          ? "Payroll estimate"
                          : "Committed salary"}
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
                          <span className="flex flex-col items-end leading-tight">
                            <span>{moneyMillions(value)}</span>
                            {partial && (
                              <span className="font-sans text-meta font-normal normal-case text-ink-3">
                                partial
                              </span>
                            )}
                          </span>
                        );
                        return (
                          <td
                            key={season}
                            className={`px-2 py-2 text-right align-middle tabular-nums ${row === "committed" ? "border-t border-line-strong" : "border-t border-line"} ${row === "payroll" ? "font-bold text-ink" : "text-ink-2"} ${over ? "text-red" : ""}`}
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
                      <td className="sticky left-0 z-10 border-t border-r border-line bg-page px-3 py-1.5 text-meta text-ink-3">
                        {line === "cap"
                          ? "Salary cap"
                          : line === "tax"
                            ? "Luxury tax"
                            : line === "apron1"
                              ? "First apron"
                              : "Second apron"}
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
                            className={`border-t border-line px-2 py-1.5 text-right align-middle text-meta tabular-nums ${breached ? "text-red" : "text-ink-3"}`}
                          >
                            {moneyMillions(threshold)}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tfoot>
              </table>
            </div>
            <span
              aria-hidden="true"
              className={`pointer-events-none absolute bottom-0 right-0 top-2 z-20 w-16 bg-gradient-to-l from-page from-15% via-page/85 to-transparent transition-opacity duration-200 ${gridOverflowsRight ? "opacity-100" : "opacity-0"}`}
            />
            </div>
            <div className="mt-3 max-w-[92ch] text-meta leading-5 text-ink-3">
              <EvidenceFootnote text={`Source: ${sheet.meta.source} · salaries as of ${sheet.meta.salary_date}`} className="break-words text-meta leading-5 text-ink-3" />
              {unavailableTypeCount > 0 && (
                <p className="mt-1">
                  Contract type unavailable for {unavailableTypeCount}{" "}
                  {unavailableTypeCount === 1 ? "player" : "players"}.
                </p>
              )}
            </div>
          </section>

          {moves.length > 0 && (
          <aside className={`w-full shrink-0 space-y-3 lg:sticky lg:top-6 lg:self-start lg:w-[300px]`}>
            <section className="rounded-[var(--radius-card)] border border-line-soft bg-surface px-4 py-3">
              <div className="flex items-baseline justify-between gap-3">
                <h2 className="font-head text-body font-bold text-ink">Scenario</h2>
                <span className="flex items-center gap-3">
                  {(moves.length > 0 || draftSyncState !== "synced") && <SyncStatus state={draftSyncState} />}
                  {moves.length > 0 ? (
                    <span className="text-meta tabular-nums text-ink-3">
                      {moves.length} move{moves.length === 1 ? "" : "s"}
                    </span>
                  ) : (
                    <span className="text-meta text-ink-3">No moves yet</span>
                  )}
                </span>
              </div>
              {moves.length > 0 && (
                <p className="mt-1 text-meta text-ink-2">
                  Evaluation season {scenarioSeason ?? "mixed"}
                </p>
              )}
              {moves.length > 0 && (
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
                    <p className="text-meta leading-5 text-ink-3">
                      {handoffNote}
                    </p>
                  )}
                  {basisNote && (
                    <p className="text-meta leading-5 text-ink-3">
                      {basisNote}
                    </p>
                  )}
                  {scenarioError && (
                    <p className="text-meta text-red">{scenarioError}</p>
                  )}
                  {scenario && (
                    <p className="pt-1.5 text-meta tabular-nums text-ink">
                      <span className="text-ink-2">Payroll after:</span>{" "}
                      <span className="font-bold">{moneyMillions(scenario.pay_after)}</span>
                    </p>
                  )}
                </div>
              )}
              {moves.length > 0 && (
                <div className="mt-2 flex flex-wrap items-center gap-1.5 pt-2">
                  {onAsk && (
                    <Button
                      size="sm"
                      variant="quiet"
                      className="rounded-full"
                      onClick={() =>
                        onAsk(serializeScenario(), scenarioContext())
                      }
                    >
                      Ask about this scenario
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="quiet"
                    className="rounded-full"
                    onClick={saveToBoard}
                  >
                    Save to board
                  </Button>
                  {(share.phase !== "minted" ||
                    JSON.stringify(moves) !== JSON.stringify(share.moves)) && (
                    <Button
                      size="sm"
                      variant="quiet"
                      className="rounded-full"
                      onClick={mintShare}
                      disabled={share.phase === "minting"}
                    >
                      {share.phase === "minting"
                        ? "Sharing…"
                        : share.phase === "minted"
                          ? "Update shared link"
                          : "Share scenario"}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="quiet"
                    className="rounded-full"
                    onClick={loadFromBoard}
                  >
                    Load saved scenario
                  </Button>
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
                    <p className="w-full text-meta leading-5 text-red">
                      Could not share the scenario. Your moves are unchanged. Try again.
                    </p>
                  )}
                </div>
              )}
              {signingForm}
            </section>

            <section className="rounded-[var(--radius-card)] border border-line-soft bg-surface px-4 py-3">
              <h2 className="font-head text-body font-bold text-ink">
                Apron state
              </h2>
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
                        <p className="pb-1 text-meta leading-5 text-ink-3">
                          Screening estimate from the salary ledger; not a final
                          CBA legality determination.
                        </p>
                      )}
                      {(
                        [
                          ["Tax", state.over_tax],
                          ["First apron", state.over_apron1],
                          ["Second apron", state.over_apron2],
                        ] as const
                      ).map(([label, over]) => (
                        <div
                          key={label}
                          className="flex items-baseline justify-between gap-3"
                        >
                          <span className="text-ink-2">{label}</span>
                          <StatusPill tone={over ? "red" : "green"}>
                            {over ? "over" : "under"}
                          </StatusPill>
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

            <section className="rounded-[var(--radius-card)] border border-line-soft bg-surface px-4 py-3">
              {scenario?.restrictions?.length ? (
                <>
                  <h2 className="font-head text-body font-bold text-ink">
                    Restrictions
                  </h2>
                  <div className="mt-2 space-y-2">
                    {scenario.restrictions.map((r, i) => (
                      <div key={i}>
                        <div className="flex items-baseline gap-1.5">
                          <span
                            className={`text-meta font-bold tracking-wide ${r.status === "active" ? "text-red" : r.status === "trigger" ? "text-ink" : "text-ink-3"}`}
                          >
                            {r.status}
                          </span>
                          <span className="text-meta text-ink-3">
                            {r.threshold}
                          </span>
                        </div>
                        <p className="mt-0.5 text-meta leading-5 text-ink-2">
                          {r.rule}
                        </p>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <div className="flex items-baseline justify-between gap-3">
                  <h2 className="font-head text-body font-bold text-ink">
                    Restrictions
                  </h2>
                  <span className="text-meta text-ink-3">none active</span>
                </div>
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
          )}
        </div>
      )}
    </div>
  );
}
