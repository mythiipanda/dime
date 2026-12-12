"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowLeftRight, ArrowUpDown, ChevronDown } from "lucide-react";
import { Button } from "@/components/ds/Button";
import { DateField } from "@/components/ds/DateField";
import { PageHeader, Panel } from "@/components/ds/Panel";
import { QuietDetails } from "@/components/ds/QuietDetails";
import { Select } from "@/components/ds/Select";
import { TextField } from "@/components/ds/TextField";
import { SegmentedControl } from "@/components/ds/SegmentedControl";
import { Tooltip } from "@/components/motion/tooltip";
import PlayerSearch from "@/components/dime/PlayerSearch";
import ScenarioMoveList from "@/components/dime/ScenarioMoveList";
import { MintedLink, copyToClipboard } from "@/components/dime/MintedLink";
import { pinShare, shareLink, fetchOwnedObject, readTokenFor } from "@/lib/objects-client";
import type { ScenarioMove } from "@/lib/capsheet-fixture";
import { mintGroupId, pruneGroups, type MoveGroupsMap } from "@/lib/move-groups";
import { fetchProjection, type ProjectionSeason } from "@/lib/planner";
import { formatMoneyCompact } from "@/lib/money";
import { initialTeamParam } from "@/lib/open-in-view";
import { NBA_TEAM_ABBRS, TEAM_ABBR_BY_FULL_NAME } from "@/lib/teams";
import { scenarioUnitCount, simulateScenario, validScenarioPayload, type ScenarioSimulation } from "@/lib/scenario-simulator";
import { ScenarioWorkspaceWriter } from "@/lib/scenario-workspace-writer";
import { TeamDot } from "../TeamDot";
import ScenarioEvaluationCard from "./scenario-evaluation";
import { PlayerChip } from "./scenario-players";
import { PayrollDistribution, PayrollHeader, PayrollRow, PayrollScaleBar, PayrollSection } from "./scenario-payroll";
import { faTypeLabel } from "@/lib/contract-labels";
import { projectionSeasons } from "@/lib/scenario-step-results";

const BASE_SEASON = "2026-27";
const EXCEPTIONS = ["cap_room", "ntmle", "tmle", "bae", "room_exception", "minimum", "bird"] as const;
const MOVE_TYPES: readonly MoveType[] = ["trade", "signing", "extension", "waive"];
const scenarioQuietFieldClass = "ds-field h-10 w-full border-line bg-inset px-3.5 text-ui font-medium text-ink shadow-none";
const scenarioSearchClass = "[&_.bg-field]:h-10 [&_.bg-field]:min-w-0 [&_.bg-field]:border-line [&_.bg-field]:bg-inset [&_.bg-field]:shadow-none [&_.bg-field]:px-4 [&_input]:h-10 [&_input]:min-w-0 [&_input]:w-full [&_input]:text-ui [&_input]:font-medium";
const scenarioSearchInputClass = "focus-visible:outline-none!";

type MoveType = "trade" | "signing" | "extension" | "waive";
type SaveState = "idle" | "saving" | "saved" | "error";
type ShareState = { phase: "idle" } | { phase: "working" } | { phase: "ready"; link: string; copied: boolean } | { phase: "error" };

function realignPartnerForTeam(current: string, team: string): string {
  return current === team ? NBA_TEAM_ABBRS.find(code => code !== team)! : current;
}

const TEAM_NAME_BY_ABBR: Record<string, string> = Object.fromEntries(Object.entries(TEAM_ABBR_BY_FULL_NAME).map(([name, abbr]) => [abbr, name]));

function teamDisplayName(abbr: string): string {
  return TEAM_NAME_BY_ABBR[abbr] ?? abbr;
}

function teamOption(abbr: string) {
  return { value: abbr, label: <span className="inline-flex min-w-0 items-center gap-2"><TeamDot team={abbr} /><span className="truncate">{teamDisplayName(abbr)}</span></span> };
}

function todayInputValue(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

function evaluationDateSummary(value: string): string {
  if (!value || value === todayInputValue()) return "Today";
  const date = new Date(`${value}T12:00:00`);
  if (!Number.isFinite(date.getTime())) return "Today";
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).format(date);
}

type MoveField = "outgoing" | "incoming" | "partner" | "player" | "amount" | "years" | "service";
type MoveFieldErrors = Partial<Record<MoveField, string>>;

const MOVE_FIELD_ORDER: readonly MoveField[] = ["outgoing", "incoming", "partner", "player", "amount", "years", "service"];
const MOVE_FIELD_INPUT_ID: Record<MoveField, string> = {
  outgoing: "scenario-outgoing-search",
  incoming: "scenario-incoming-search",
  partner: "scenario-partner-select",
  player: "scenario-player-search",
  amount: "scenario-amount-input",
  years: "scenario-years-select",
  service: "scenario-service-input",
};

function focusFirstMoveFieldError(errors: MoveFieldErrors) {
  const field = MOVE_FIELD_ORDER.find(candidate => errors[candidate]);
  if (field) document.getElementById(MOVE_FIELD_INPUT_ID[field])?.focus();
}

function validateMoveDraft(moveType: MoveType, partner: string, team: string, outgoing: string[], incoming: string[], player: string, amount: string, years: string, service: string): MoveFieldErrors {
  const errors: MoveFieldErrors = {};
  if (moveType === "trade") {
    if (!outgoing.length) errors.outgoing = "Choose at least one player to send.";
    if (!incoming.length) errors.incoming = "Choose at least one player to receive.";
    if (partner === team) errors.partner = "Choose a different partner team.";
    return errors;
  }
  if (!player.trim()) errors.player = "Choose a player.";
  if (moveType === "waive") return errors;
  const dollars = Number(amount) * 1_000_000;
  const contractYears = Number(years);
  if (!amount.trim()) errors.amount = "Enter the year-one salary in millions.";
  else if (!Number.isFinite(dollars) || dollars <= 0) errors.amount = "Enter a positive year-one salary in millions.";
  if (!Number.isInteger(contractYears) || contractYears < 1 || contractYears > 5) errors.years = "Choose a contract length from one to five years.";
  if (moveType === "signing") {
    const serviceYears = Number(service);
    if (!service.trim()) errors.service = "Enter years of service.";
    else if (!Number.isInteger(serviceYears) || serviceYears < 0) errors.service = "Years of service must be a whole number, zero or more.";
  }
  return errors;
}

function draftPristine(moveType: MoveType, outgoing: string[], incoming: string[], player: string, amount: string): boolean {
  if (moveType === "trade") return !outgoing.length && !incoming.length;
  return !player.trim() && !amount.trim();
}

function draftSummary(moveType: MoveType, outgoing: string[], incoming: string[], player: string, amount: string, years: string, exception: string, stretch: boolean): string {
  const money = formatMoneyCompact(Number(amount) * 1_000_000);
  const name = player.trim();
  if (moveType === "trade") return `${outgoing.length} sent, ${incoming.length} received`;
  if (moveType === "waive") return `waive ${name}${stretch ? " with the stretch provision" : ""}`;
  if (moveType === "signing") return `sign ${name} at ${money}, ${exception.replace(/_/g, " ")}`;
  return `extend ${name} at ${money} over ${years} year${years === "1" ? "" : "s"}`;
}

function FieldLabel({ children }: { children: ReactNode }) {
  return <span className="mb-1.5 flex items-center gap-1.5 text-meta font-semibold text-ink-2">{children}</span>;
}

function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return <span id={id} role="alert" className="mt-1.5 block text-meta leading-snug text-red">{message}</span>;
}

function TradeLane({ direction, teamSelect, laneLabel, names, playerIds, onRemove, searchId, searchKey, placeholder, invalid, onPick, error, errorId }: {
  direction: string;
  teamSelect: ReactNode;
  laneLabel: string;
  names: string[];
  playerIds: Record<string, number>;
  onRemove: (name: string) => void;
  searchId: string;
  searchKey: string;
  placeholder: string;
  invalid: boolean;
  onPick: (picked: { id: number; full_name: string }) => void;
  error?: string;
  errorId: string;
}) {
  return <div role="group" aria-label={laneLabel} className="min-w-0">
    <span className="mb-1.5 block text-meta font-semibold text-ink-2">{direction}</span>
    <div className="mb-2 min-w-0">{teamSelect}</div>
    {names.length ? <div className="mb-1.5 flex flex-wrap gap-1">{names.map(name => <PlayerChip key={name} name={name} id={playerIds[name]} onRemove={() => onRemove(name)} />)}</div> : null}
    <div className={scenarioSearchClass}><PlayerSearch key={searchKey} id={searchId} wide placeholder={placeholder} triggerClassName={invalid ? "border-red!" : undefined} inputClassName={scenarioSearchInputClass} onPick={onPick} /></div>
    <FieldError id={errorId} message={error} />
  </div>;
}

function LaneTeamSelect({ value, label, onValueChange, excluded, id, invalid = false, describedBy }: { value: string; label: string; onValueChange: (value: string) => void; excluded?: string; id?: string; invalid?: boolean; describedBy?: string }) {
  return <Select aria-label={label} id={id} value={value} onValueChange={onValueChange} options={NBA_TEAM_ABBRS.filter(code => code !== excluded).map(teamOption)} aria-invalid={invalid || undefined} aria-describedby={describedBy} className="h-9 w-full min-w-0 gap-1.5 rounded-control border-line bg-inset px-2.5 py-0 text-ui font-semibold text-ink shadow-none hover:border-line-strong" contentClassName="w-64" />;
}

function ScenarioFact({ label, value, detail, tone = "text-ink" }: { label: string; value: ReactNode; detail?: string; tone?: string }) {
  return <div className="min-w-0">
    <dt className="text-meta font-semibold uppercase tracking-wide text-ink-3">{label}</dt>
    <dd className="mt-2">
      <span className={`block font-head text-[1.5rem] font-bold leading-[1.05] tracking-[-0.02em] tabular-nums ${tone}`}>{value}</span>
      {detail ? <span className="mt-1.5 block text-meta font-medium leading-tight text-ink-3">{detail}</span> : null}
    </dd>
  </div>;
}

function signedMoneyFixed(value: number): string {
  return `${value >= 0 ? "+" : "\u2212"}${formatMoneyCompact(Math.abs(value))}`;
}

function marginFact(payroll: number | null, line: number | null | undefined, roomLabel: string, overLabel: string, lineLabel: string): { label: string; value: string; detail: string; over: boolean } | null {
  if (payroll == null || line == null || !Number.isFinite(line)) return null;
  const margin = line - payroll;
  const over = margin < 0;
  return { label: over ? overLabel : roomLabel, value: formatMoneyCompact(Math.abs(margin)), detail: `${lineLabel} ${formatMoneyCompact(line)}`, over };
}

function marginTone(fact: { over: boolean } | null): string {
  return fact ? fact.over ? "text-orange" : "text-ink" : "text-ink-3";
}

function optionNote(option: string | null | undefined): string | undefined {
  if (option === "team") return "team option";
  if (option === "player") return "player option";
  return undefined;
}

function describeMove(move: ScenarioMove): string {
  if (move.kind === "extend") return `extend ${move.player ?? "player"} · ${move.years ?? 1}yr from ${formatMoneyCompact(move.first_year_amount ?? 0)}`;
  if (move.kind === "signing") return `sign ${move.player ?? "free agent"} · ${formatMoneyCompact(move.amount ?? 0)} · ${String(move.exception ?? "cap room").replace(/_/g, " ")}`;
  if (move.kind === "trade_out") return `send ${move.player ?? "player"}`;
  if (move.kind === "trade_in") return `receive ${move.player ?? "player"}`;
  if (move.kind === "waive") return `waive ${move.player ?? "player"}${move.stretch ? " · stretch provision" : ""}`;
  return `${move.kind} ${move.player ?? move.label ?? ""}`.trim();
}

type ScenarioCapLines = { cap: number; tax: number; apron1: number; apron2: number };

function trajectoryMargin(payroll: number, line: number | null | undefined): string {
  if (line == null || !Number.isFinite(line)) return "–";
  const margin = line - payroll;
  return `${formatMoneyCompact(Math.abs(margin))} ${margin < 0 ? "over" : "below"}`;
}

function trajectorySeasonStatus(season: ProjectionSeason): string {
  if (!season.lines) return "lines not projected";
  return season.lines_projected ? "projected lines" : "official lines";
}

function TrajectoryPreview({ seasons }: { seasons: ProjectionSeason[] }) {
  return <div className="mt-3 overflow-x-auto overscroll-x-contain focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent-ink" role="region" aria-label="Baseline payroll trajectory" tabIndex={0}>
    <table className="w-full min-w-[34rem] table-fixed border-collapse">
      <thead>
        <tr>
          <th scope="col" className="w-28 border-b border-line-strong pb-2 text-left text-meta font-semibold text-ink-3">Season</th>
          <th scope="col" className="border-b border-line-strong pb-2 text-right text-meta font-semibold text-ink-3">Payroll</th>
          <th scope="col" className="border-b border-line-strong pb-2 text-right text-meta font-semibold text-ink-3">Tax</th>
          <th scope="col" className="border-b border-line-strong pb-2 text-right text-meta font-semibold text-ink-3">Apron 1</th>
          <th scope="col" className="w-14 border-b border-line-strong pb-2 text-right text-meta font-semibold text-ink-3">Roster</th>
        </tr>
      </thead>
      <tbody>
        {seasons.map((season, index) => <tr key={`${season.season}-${index}`}>
          <th scope="row" className="border-t border-line py-2.5 text-left align-top">
            <span className="block text-ui font-semibold tabular-nums text-ink">{season.season}</span>
            <span className="mt-0.5 block whitespace-nowrap text-meta font-normal leading-none text-ink-3">{trajectorySeasonStatus(season)}</span>
          </th>
          <td className="border-t border-line py-2.5 text-right align-top font-head text-ui font-bold tabular-nums text-ink">{formatMoneyCompact(season.pay_after)}</td>
          <td className="border-t border-line py-2.5 text-right align-top text-ui tabular-nums text-ink-2">{trajectoryMargin(season.pay_after, season.lines?.tax)}</td>
          <td className="border-t border-line py-2.5 text-right align-top text-ui tabular-nums text-ink-2">{trajectoryMargin(season.pay_after, season.lines?.apron1)}</td>
          <td className="border-t border-line py-2.5 text-right align-top text-ui tabular-nums text-ink-2">{Number.isFinite(season.roster_after) ? season.roster_after : "–"}</td>
        </tr>)}
      </tbody>
    </table>
  </div>;
}

function MoveVerdictPreview() {
  return <ol className="mt-4 flex flex-1 list-none flex-col justify-between gap-3">
    {["First move", "Second move", "Third move"].map((label, index) => <li key={label} className="grid grid-cols-[2rem_minmax(0,1fr)_auto] items-center gap-x-3 border-b border-line-soft pb-2 last:border-b-0 last:pb-0">
      <span className="row-span-2 self-center font-head text-[1.45rem] font-bold leading-none tabular-nums text-ink">{index + 1}</span>
      <span className="min-w-0 truncate text-ui font-semibold text-ink">{label}</span>
      <span className="text-ui font-semibold text-ink-3">Not evaluated</span>
      <span className="col-start-2 col-end-4 mt-0.5 block text-meta leading-snug text-ink-3">Validation · league baseline · cap effect</span>
    </li>)}
  </ol>;
}

function RestingOutcomePreview({ team, basePayroll, baseLines, baseRoster, seasons, payrollBreakdown }: { team: string; basePayroll: number | null; baseLines: ScenarioCapLines | null; baseRoster: number | null; seasons: ProjectionSeason[]; payrollBreakdown: ReactNode }) {
  const payrollText = basePayroll != null ? formatMoneyCompact(basePayroll) : "—";
  const trajectory = seasons.slice(0, 3);
  return <aside className="@container flex min-h-0 min-w-0 flex-col overflow-y-auto border-t border-line-soft bg-material-inset lg:border-l lg:border-t-0" aria-labelledby="scenario-output-preview-title">
    <div className="px-5 pb-4 pt-6 sm:px-7 lg:px-8 lg:pt-7">
      <p className="text-meta font-semibold uppercase tracking-[0.12em] text-ink-3">Evaluation output</p>
      <h2 id="scenario-output-preview-title" className="mt-2 font-head text-title font-semibold leading-tight tracking-tight text-ink">The cap sheet moves with every transaction.</h2>
    </div>
    <div className="flex min-h-0 flex-1 flex-col px-5 pb-6 sm:px-7 lg:px-8 lg:pb-7">
      <section aria-label={`Starting cap position, ${teamDisplayName(team)} ${BASE_SEASON}`} className="border-b border-line-soft pb-4">
        <div className="flex flex-wrap items-end justify-between gap-x-5 gap-y-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <TeamDot team={team} />
            <div className="min-w-0">
              <div className="truncate text-ui font-semibold text-ink">{teamDisplayName(team)}</div>
              <div className="mt-0.5 text-meta leading-none text-ink-3">{BASE_SEASON}{baseRoster != null ? ` · ${baseRoster} player${baseRoster === 1 ? "" : "s"}` : ""}</div>
            </div>
          </div>
          <div className="text-right">
            <div className="text-meta font-semibold uppercase tracking-wide text-ink-3">Starting payroll</div>
            <div className={`mt-1 font-head text-[2.5rem] font-bold leading-none tracking-[-0.04em] tabular-nums ${basePayroll != null ? "text-ink" : "text-ink-2"}`}>{payrollText}</div>
          </div>
        </div>
        {basePayroll != null && baseLines ? <PayrollScaleBar payroll={basePayroll} lines={baseLines} team={team} /> : null}
      </section>
      <section aria-label="Payroll trajectory before moves" className="border-b border-line-soft py-4">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <h3 className="text-ui font-semibold text-ink">Payroll trajectory</h3>
          <p className="text-meta text-ink-3">baseline before moves</p>
        </div>
        {trajectory.length ? <TrajectoryPreview seasons={trajectory} /> : <p className="mt-3 text-ui text-ink-2">The baseline projection appears here when team data is available.</p>}
      </section>
      <div className="grid min-h-0 flex-1 gap-x-7 gap-y-5 pt-4 @2xl:grid-cols-[minmax(0,0.92fr)_minmax(0,1.08fr)]">
        <section aria-label="Move verdict preview" className="flex min-h-0 min-w-0 flex-col">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <h3 className="text-ui font-semibold text-ink">Legality, move by move</h3>
            <p className="text-meta text-ink-3">verdicts return in order</p>
          </div>
          <MoveVerdictPreview />
        </section>
        {payrollBreakdown ? <div className="min-w-0">{payrollBreakdown}</div> : null}
      </div>
    </div>
  </aside>;
}

function SaveStatus({ state, hasObject }: { state: SaveState; hasObject: boolean }) {
  const saved = state === "saved" || (hasObject && state !== "saving" && state !== "error");
  const label = state === "saving" ? "Saving…" : state === "error" ? "Save failed" : saved ? "Saved" : "Draft";
  const live = state === "saving" || state === "error" || saved;
  return <span className="flex items-center gap-1.5 whitespace-nowrap text-meta text-ink-3">
    {live ? <span aria-hidden="true" className={`inline-block size-1.5 rounded-full ${state === "error" ? "bg-red" : "bg-accent"}`} /> : null}
    {label}
  </span>;
}

function ShareAction({ blocked, muted, working, hint, onShare }: { blocked: boolean; muted: boolean; working: boolean; hint?: string; onShare: () => void }) {
  const button = <Button variant="quiet" size="sm" disabled={blocked} className={`${muted ? "opacity-45" : ""} ${blocked ? "cursor-not-allowed pointer-events-none" : ""}`} onClick={() => { if (!blocked) onShare(); }}>{working ? "Sharing…" : "Share"}</Button>;
  const control = <span className="inline-flex">{button}</span>;
  if (!hint) return control;
  return <Tooltip side="bottom" align="end" content={hint}>{control}</Tooltip>;
}

export default function ScenarioSimulatorView() {
  const [team, setTeam] = useState(() => initialTeamParam() ?? "BOS");
  const [moves, setMoves] = useState<ScenarioMove[]>([]);
  const [groups, setGroups] = useState<MoveGroupsMap>({});
  const [hydrated, setHydrated] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [simulation, setSimulation] = useState<ScenarioSimulation | null>(null);
  const [simulationState, setSimulationState] = useState<"idle" | "loading" | "error">("idle");
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [share, setShare] = useState<ShareState>({ phase: "idle" });
  const [objectId, setObjectId] = useState<string | null>(null);
  const [evaluationDate, setEvaluationDate] = useState("");
  const [moveType, setMoveType] = useState<MoveType>("trade");
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<MoveFieldErrors>({});
  const [partner, setPartner] = useState(() => team === "DEN" ? "ATL" : "DEN");
  const [outgoing, setOutgoing] = useState<string[]>([]);
  const [incoming, setIncoming] = useState<string[]>([]);
  const [player, setPlayer] = useState("");
  const [playerIds, setPlayerIds] = useState<Record<string, number>>({});
  const [amount, setAmount] = useState("");
  const [years, setYears] = useState("1");
  const [exception, setException] = useState<string>("cap_room");
  const [service, setService] = useState("4");
  const [stretch, setStretch] = useState(false);
  const [formOpen, setFormOpen] = useState(true);
  const [tradeDraftReset, setTradeDraftReset] = useState(0);
  const [writer] = useState(() => new ScenarioWorkspaceWriter());
  const [baseline, setBaseline] = useState<ProjectionSeason | null>(null);
  const [baselineSeasons, setBaselineSeasons] = useState<ProjectionSeason[]>([]);
  const simulationSeq = useRef(0);
  const saveSeq = useRef(0);
  const unitCount = useMemo(() => scenarioUnitCount(moves), [moves]);

  const rememberPlayer = useCallback((picked: { id: number; full_name: string }) => {
    setPlayerIds(current => current[picked.full_name] != null ? current : { ...current, [picked.full_name]: picked.id });
  }, []);

  const clearFieldError = useCallback((field: MoveField) => {
    setFieldErrors(current => {
      if (!current[field]) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
  }, []);

  useEffect(() => {
    setEvaluationDate(current => current || todayInputValue());
  }, []);

  useEffect(() => {
    let cancelled = false;
    const objectParam = new URL(window.location.href).searchParams.get("object");
    if (!objectParam || !/^obj-[A-Za-z0-9_-]+$/.test(objectParam)) {
      setHydrated(true);
      return;
    }
    void fetchOwnedObject(objectParam).then(object => {
      if (cancelled) return;
      if (!object || object.kind !== "cap_scenario" || !validScenarioPayload(object.payload)) {
        setLoadError("This scenario can't be edited from this browser. Open it from the browser that created or forked it.");
        setHydrated(true);
        return;
      }
      const payload = object.payload;
      writer.adopt({ objectId: object.object_id, readToken: object.read_token ?? readTokenFor(object.object_id) });
      setObjectId(object.object_id);
      setTeam(payload.team);
      setPartner(current => realignPartnerForTeam(current, payload.team));
      setMoves(payload.moves);
      if (payload.moves.length) setFormOpen(false);
      setGroups(payload.groups ?? {});
      setEvaluationDate(payload.evaluation_date || todayInputValue());
      setHydrated(true);
    });
    return () => { cancelled = true; };
  }, []);

  const applyMoves = useCallback((nextMoves: ScenarioMove[], nextGroups?: MoveGroupsMap) => {
    const liveGroups = pruneGroups(nextMoves, nextGroups ?? groups);
    setMoves(nextMoves);
    setGroups(liveGroups);
    setShare({ phase: "idle" });
  }, [groups]);

  useEffect(() => {
    if (!hydrated) return;
    const timer = window.setTimeout(() => {
      const payload = { team, season: BASE_SEASON, moves, groups, surface: "scenario_simulator" as const, ...(evaluationDate ? { evaluation_date: evaluationDate } : {}) };
      if (!moves.length && !writer.peek()) {
        setSaveState("idle");
        return;
      }
      const seq = ++saveSeq.current;
      setSaveState("saving");
      void writer.write(payload).then(() => {
        if (seq !== saveSeq.current) return;
        const saved = writer.peek();
        setObjectId(saved?.objectId ?? null);
        setSaveState(saved ? "saved" : "idle");
        const url = new URL(window.location.href);
        if (saved) url.searchParams.set("object", saved.objectId);
        else url.searchParams.delete("object");
        window.history.replaceState(null, "", url);
      }).catch(() => {
        if (seq === saveSeq.current) setSaveState("error");
      });
    }, 350);
    return () => window.clearTimeout(timer);
  }, [hydrated, moves, groups, team, evaluationDate, writer]);

  useEffect(() => {
    if (!hydrated) return;
    if (!moves.length) {
      setSimulation(null);
      setSimulationState("idle");
      return;
    }
    const seq = ++simulationSeq.current;
    setSimulationState("loading");
    const timer = window.setTimeout(() => {
      void simulateScenario({ team, season: BASE_SEASON, moves, groups, surface: "scenario_simulator", ...(evaluationDate ? { evaluation_date: evaluationDate } : {}) }).then(result => {
        if (seq !== simulationSeq.current) return;
        setSimulation(result);
        setSimulationState(result ? "idle" : "error");
      });
    }, 350);
    return () => window.clearTimeout(timer);
  }, [hydrated, team, moves, groups, evaluationDate]);

  useEffect(() => {
    if (!hydrated) return;
    let cancelled = false;
    setBaseline(null);
    setBaselineSeasons([]);
    void fetchProjection(team, BASE_SEASON, []).then(result => {
      if (cancelled) return;
      const seasons = Array.isArray(result?.seasons) ? result.seasons.filter(entry => entry && typeof entry === "object" && !Array.isArray(entry)) : [];
      const season = seasons.find(entry => entry.season === BASE_SEASON) ?? seasons[0] ?? null;
      setBaseline(season);
      setBaselineSeasons(seasons);
    });
    return () => { cancelled = true; };
  }, [hydrated, team]);

  function changeTeam(nextTeam: string) {
    setTeam(nextTeam);
    setPartner(current => realignPartnerForTeam(current, nextTeam));
  }

  function swapTradeSides() {
    setTeam(partner);
    setPartner(team);
    setOutgoing(incoming);
    setIncoming(outgoing);
    setFieldErrors(current => {
      const next = { ...current };
      delete next.partner;
      delete next.outgoing;
      delete next.incoming;
      return next;
    });
    setFormError(null);
    setTradeDraftReset(current => current + 1);
  }

  function addMove() {
    setFormError(null);
    if (unitCount >= 3) {
      setFormError("This simulator evaluates at most three sequential transactions. Remove or reorder an existing move first.");
      return;
    }
    const nextFieldErrors = validateMoveDraft(moveType, partner, team, outgoing, incoming, player, amount, years, service);
    if (Object.keys(nextFieldErrors).length) {
      setFieldErrors(nextFieldErrors);
      focusFirstMoveFieldError(nextFieldErrors);
      return;
    }
    setFieldErrors({});
    if (moveType === "trade") {
      const group = mintGroupId();
      const tradeMoves: ScenarioMove[] = [
        ...outgoing.map(name => ({ kind: "trade_out" as const, player: name, group })),
        ...incoming.map(name => ({ kind: "trade_in" as const, player: name, group })),
      ];
      const nextGroups = { ...groups, [group]: { partner } };
      applyMoves([...moves, ...tradeMoves], nextGroups);
      setFormOpen(false);
      setOutgoing([]);
      setIncoming([]);
      setTradeDraftReset(current => current + 1);
      return;
    }
    const name = player.trim();
    if (moveType === "waive") {
      applyMoves([...moves, { kind: "waive", player: name, stretch }]);
      setFormOpen(false);
      setPlayer("");
      return;
    }
    const dollars = Number(amount) * 1_000_000;
    const contractYears = Number(years);
    const serviceYears = Number(service);
    if (moveType === "signing") applyMoves([...moves, { kind: "signing", player: name, amount: dollars, years: contractYears, exception: exception as ScenarioMove["exception"], years_of_service: serviceYears }]);
    else applyMoves([...moves, { kind: "extend", player: name, first_year_amount: dollars, years: contractYears, extension_type: "veteran" }]);
    setFormOpen(false);
    setPlayer("");
    setAmount("");
  }

  function makeShare() {
    const current = writer.peek();
    if (!current?.objectId || !current.readToken || share.phase === "working") return;
    setShare({ phase: "working" });
    void pinShare(current.objectId).then(ok => {
      if (!ok) throw new Error("pin failed");
      setShare({ phase: "ready", link: shareLink(current.readToken!), copied: false });
    }).catch(() => setShare({ phase: "error" }));
  }

  const canAdd = unitCount < 3;
  const liveErrors = validateMoveDraft(moveType, partner, team, outgoing, incoming, player, amount, years, service);
  const draftReady = !Object.keys(liveErrors).length;
  const draftUntouched = draftPristine(moveType, outgoing, incoming, player, amount);
  const firstGap = MOVE_FIELD_ORDER.map(field => liveErrors[field]).find(Boolean) ?? "";
  const readinessText = !canAdd
    ? "This simulator evaluates at most three moves in order."
    : draftUntouched
      ? `Start with move ${unitCount + 1}.`
      : draftReady
        ? `Ready: ${draftSummary(moveType, outgoing, incoming, player, amount, years, exception, stretch)}`
        : firstGap;
  const basePayroll = baseline && Number.isFinite(baseline.pay_before) ? baseline.pay_before : null;
  const baseLines = baseline?.lines ?? null;
  const baseRoster = baseline && Number.isFinite(baseline.roster_before) ? baseline.roster_before : null;
  const disclosures = Array.isArray(simulation?.disclosures) ? simulation.disclosures.filter(disclosure => typeof disclosure === "string") : [];
  const rosterPlayers = baseline && Array.isArray(baseline.players) ? baseline.players.filter(entry => entry && Number.isFinite(entry.salary)).sort((a, b) => b.salary - a.salary) : [];
  const capLine = baseLines && Number.isFinite(baseLines.cap) ? baseLines.cap : null;
  const capHolds = baseline && Array.isArray(baseline.cap_hold_details) ? baseline.cap_hold_details.filter(hold => hold && typeof hold === "object") : [];
  const deadMoneyPlayers = baseline && Array.isArray(baseline.dead_money_players) ? baseline.dead_money_players.filter(entry => entry && typeof entry === "object") : [];
  const rosterNames = new Set(rosterPlayers.map(entry => entry.player));
  const payrollRows = (rosterPlayers.length || capHolds.length || deadMoneyPlayers.length) ? <>
    <PayrollHeader />
    {rosterPlayers.map(entry => <PayrollRow key={entry.player} name={entry.player} amount={entry.salary} cap={capLine} note={optionNote(entry.option)} />)}
    {capHolds.length ? <><PayrollSection label="Cap holds" />{capHolds.map(hold => <PayrollRow key={`hold-${hold.player}`} name={hold.player} amount={hold.amount} cap={capLine} note={hold.fa_type ? faTypeLabel(String(hold.fa_type)) : undefined} />)}</> : null}
    {deadMoneyPlayers.length ? <><PayrollSection label="Dead money" />{deadMoneyPlayers.map(entry => {
      const known = Number.isFinite(entry.salary);
      const notes = [
        !known ? (entry.basis ? `amount unknown · ${entry.basis}` : "amount unknown") : null,
        rosterNames.has(entry.player) ? "also on active roster" : null,
      ].filter(Boolean).join(" · ");
      return <PayrollRow key={`dead-${entry.player}`} name={entry.player} amount={known ? entry.salary : null} cap={capLine} note={notes || undefined} muted />;
    })}</> : null}
  </> : null;
  const payrollBreakdown = payrollRows ? <>
    <PayrollDistribution players={rosterPlayers} payroll={basePayroll} />
    <QuietDetails label={<>Full roster ledger<span className="ml-2 font-normal text-ink-3">every roster row, cap hold and dead-money charge</span></>}>
      {payrollRows}
    </QuietDetails>
  </> : null;
  const restingPayrollBreakdown = payrollRows ? <>
    <PayrollDistribution players={rosterPlayers} payroll={basePayroll} limit={3} />
    <QuietDetails label="Roster ledger">
      {payrollRows}
    </QuietDetails>
  </> : null;
  const finalStep = simulation?.steps.at(-1) ?? null;
  const finalStepSeasons = finalStep ? projectionSeasons(finalStep) : [];
  const outcomeSeason = finalStepSeasons.find(season => season.season === BASE_SEASON) ?? finalStepSeasons[0] ?? null;
  const outcomePayroll = outcomeSeason && Number.isFinite(outcomeSeason.pay_after) ? outcomeSeason.pay_after : null;
  const outcomeDelta = outcomePayroll != null && basePayroll != null && outcomeSeason?.season === BASE_SEASON ? outcomePayroll - basePayroll : null;
  const outcomeTaxMargin = marginFact(outcomePayroll, outcomeSeason?.lines?.tax, "Room to tax", "Over the tax", "tax line");
  const outcomeApronMargin = marginFact(outcomePayroll, outcomeSeason?.lines?.apron1, "Room to apron 1", "Over apron 1", "apron 1");
  const outcomeSummaryPanel = moves.length && outcomeSeason ? <Panel title="Sequence outcome" description="Cumulative cap position after the ordered moves" className="border-line-strong shadow-card">
    <dl className="grid grid-cols-2 gap-x-4 gap-y-5">
      <ScenarioFact label="Payroll" value={outcomePayroll != null ? formatMoneyCompact(outcomePayroll) : "–"} detail={outcomeSeason.season} tone={outcomePayroll != null ? "text-ink" : "text-ink-3"} />
      <ScenarioFact label="Change" value={outcomeDelta != null ? signedMoneyFixed(outcomeDelta) : "–"} detail={outcomeDelta != null ? outcomeDelta >= 0 ? "added payroll" : "reduced payroll" : undefined} tone={outcomeDelta != null ? "text-ink" : "text-ink-3"} />
      <ScenarioFact label={outcomeTaxMargin?.label ?? "Room to tax"} value={outcomeTaxMargin?.value ?? "–"} detail={outcomeTaxMargin?.detail} tone={marginTone(outcomeTaxMargin)} />
      <ScenarioFact label={outcomeApronMargin?.label ?? "Room to apron 1"} value={outcomeApronMargin?.value ?? "–"} detail={outcomeApronMargin?.detail} tone={marginTone(outcomeApronMargin)} />
    </dl>
  </Panel> : null;
  const payrollPanel = payrollBreakdown && moves.length > 0 ? <details className="group rounded-xl border border-line-soft bg-surface shadow-hairline">
    <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-0.5 px-4 py-2.5 [&::-webkit-details-marker]:hidden">
      <ChevronDown width={13} height={13} strokeWidth={2.2} aria-hidden="true" className="-rotate-90 text-ink-3 transition-transform duration-150 group-open:rotate-0" />
      <span className="text-ui font-semibold text-ink-2">Baseline payroll</span>
      <span className="text-meta text-ink-3">{teamDisplayName(team)} · {BASE_SEASON}{basePayroll != null ? ` · ${formatMoneyCompact(basePayroll)} before moves` : ""}</span>
    </summary>
    <div className="border-t border-line-soft px-4 pb-4 pt-2">{payrollBreakdown}</div>
  </details> : null;
  const shareBlocked = !objectId || saveState === "saving" || share.phase === "working";
  const shareHint = saveState === "saving" ? "Available when the draft finishes saving." : !objectId ? "Add a move before sharing." : undefined;
  const hasDraft = objectId != null || moves.length > 0;
  const sequenceActive = moves.length > 0;
  const builderFields = (
  <div className="space-y-3">
            <div>
              <FieldLabel>Move type</FieldLabel>
              <SegmentedControl options={MOVE_TYPES} value={moveType} onChange={next => { setMoveType(next); setFieldErrors({}); setFormError(null); }} label="Move type" labels={{ trade: "Trade", signing: "Sign", extension: "Extend", waive: "Waive" }} className="grid w-full grid-cols-4 [&_button]:min-h-10 [&_button]:text-ui" />
            </div>
            {moveType === "trade" ? <>
              <div data-trade-lanes className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] sm:gap-x-2">
                <TradeLane direction="Send" teamSelect={<LaneTeamSelect label="Team" value={team} onValueChange={changeTeam} />} laneLabel="Team trade lane" names={outgoing} playerIds={playerIds} onRemove={name => setOutgoing(current => current.filter(item => item !== name))} searchId="scenario-outgoing-search" searchKey={`scenario-outgoing-${tradeDraftReset}`} placeholder="Player to send…" invalid={fieldErrors.outgoing != null} onPick={picked => { rememberPlayer(picked); setOutgoing(current => current.includes(picked.full_name) ? current : [...current, picked.full_name]); clearFieldError("outgoing"); }} error={fieldErrors.outgoing} errorId="scenario-outgoing-error" />
                <div className="relative flex items-center justify-center">
                  <span aria-hidden="true" className="absolute inset-x-2 top-1/2 h-px -translate-y-1/2 bg-line sm:inset-x-auto sm:inset-y-1 sm:left-1/2 sm:h-auto sm:w-px sm:-translate-x-1/2 sm:translate-y-0" />
                  <button type="button" aria-label="Swap teams" title="Swap teams" onClick={swapTradeSides} className="relative grid size-8 shrink-0 place-items-center rounded-full border border-line bg-surface text-ink-2 shadow-hairline transition-colors hover:border-line-strong hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
                    <ArrowLeftRight className="hidden size-3.5 sm:block" strokeWidth={2} aria-hidden="true" />
                    <ArrowUpDown className="size-3.5 sm:hidden" strokeWidth={2} aria-hidden="true" />
                  </button>
                </div>
                <TradeLane direction="Receive" teamSelect={<LaneTeamSelect label="Partner" id="scenario-partner-select" value={partner} excluded={team} invalid={fieldErrors.partner != null} describedBy={fieldErrors.partner ? "scenario-partner-error" : undefined} onValueChange={next => { setPartner(next); clearFieldError("partner"); }} />} laneLabel="Partner trade lane" names={incoming} playerIds={playerIds} onRemove={name => setIncoming(current => current.filter(item => item !== name))} searchId="scenario-incoming-search" searchKey={`scenario-incoming-${tradeDraftReset}`} placeholder="Player to receive…" invalid={fieldErrors.incoming != null} onPick={picked => { rememberPlayer(picked); setIncoming(current => current.includes(picked.full_name) ? current : [...current, picked.full_name]); clearFieldError("incoming"); }} error={fieldErrors.incoming} errorId="scenario-incoming-error" />
              </div>
              <FieldError id="scenario-partner-error" message={fieldErrors.partner} />
            </> : <>
              <label className="block"><FieldLabel>Team</FieldLabel><Select aria-label="Team" className={scenarioQuietFieldClass} value={team} onValueChange={changeTeam} options={NBA_TEAM_ABBRS.map(teamOption)} /></label>
              <div>
                <FieldLabel>Player</FieldLabel>
                {player ? <div className="mb-1.5 flex flex-wrap gap-1.5"><PlayerChip name={player} id={playerIds[player]} onRemove={() => setPlayer("")} /></div> : null}
                {!player ? <div className={scenarioSearchClass}><PlayerSearch id="scenario-player-search" wide placeholder="Search a player…" triggerClassName={fieldErrors.player ? "border-red!" : undefined} inputClassName={scenarioSearchInputClass} onPick={picked => { rememberPlayer(picked); setPlayer(picked.full_name); clearFieldError("player"); }} /></div> : null}
                <FieldError id="scenario-player-error" message={fieldErrors.player} />
              </div>
              {player && moveType !== "waive" ? <div className="grid grid-cols-2 gap-2">
                <label className="block"><FieldLabel>{moveType === "signing" ? "Year-one salary ($M)" : "Extension year-one salary ($M)"}</FieldLabel><TextField id="scenario-amount-input" className={scenarioQuietFieldClass} inputMode="decimal" value={amount} onChange={event => { setAmount(event.target.value); clearFieldError("amount"); }} placeholder="30.0" aria-invalid={fieldErrors.amount ? true : undefined} aria-describedby={fieldErrors.amount ? "scenario-amount-error" : undefined} /><FieldError id="scenario-amount-error" message={fieldErrors.amount} /></label>
                <label className="block"><FieldLabel>Years</FieldLabel><Select aria-label="Years" id="scenario-years-select" className={scenarioQuietFieldClass} value={years} onValueChange={next => { setYears(next); clearFieldError("years"); }} options={[1, 2, 3, 4, 5].map(year => ({ value: String(year), label: String(year) }))} aria-invalid={fieldErrors.years ? true : undefined} aria-describedby={fieldErrors.years ? "scenario-years-error" : undefined} /><FieldError id="scenario-years-error" message={fieldErrors.years} /></label>
              </div> : null}
              {player && moveType === "signing" ? <div className="grid grid-cols-2 gap-2">
                <label className="block"><FieldLabel>Mechanism</FieldLabel><Select aria-label="Mechanism" className={scenarioQuietFieldClass} value={exception} onValueChange={setException} options={EXCEPTIONS.map(value => ({ value, label: value.replace(/_/g, " ") }))} /></label>
                <label className="block"><FieldLabel>Years of service</FieldLabel><TextField id="scenario-service-input" className={scenarioQuietFieldClass} inputMode="numeric" value={service} onChange={event => { setService(event.target.value); clearFieldError("service"); }} aria-invalid={fieldErrors.service ? true : undefined} aria-describedby={fieldErrors.service ? "scenario-service-error" : undefined} /><FieldError id="scenario-service-error" message={fieldErrors.service} /></label>
              </div> : null}
              {player && moveType === "waive" ? <label className="flex items-center gap-2 text-meta font-bold text-ink-2"><input type="checkbox" checked={stretch} onChange={event => setStretch(event.target.checked)} />Use stretch provision when eligible</label> : null}
            </>}
            <div className="border-t border-line-soft pt-3.5">
              {formError && <p role="alert" className="mb-2 rounded-control bg-red/10 px-2 py-1.5 text-meta leading-[1.45] text-red">{formError}</p>}
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5">
                <p className={`min-w-0 flex-1 basis-52 text-meta leading-snug ${draftReady && !draftUntouched ? "font-medium text-ink-2" : "text-ink-3"}`}>{readinessText}</p>
                {canAdd ? <Button variant="accent" className="h-10 shrink-0 px-6 text-ui font-semibold" onClick={addMove}>Add move</Button> : <span className="shrink-0 text-meta font-semibold text-ink-3">Sequence full</span>}
              </div>
              <QuietDetails label={<>Evaluation date<span className="ml-1.5 font-normal text-ink-3">{evaluationDateSummary(evaluationDate)}</span></>}>
                <label className="block"><span className="sr-only">Evaluation date</span><DateField aria-label="Evaluation date" className={scenarioQuietFieldClass} value={evaluationDate} onChange={event => setEvaluationDate(event.target.value || todayInputValue())} /></label>
              </QuietDetails>
            </div>
          </div>
  );
  const formCollapsed = moves.length > 0 && !formOpen;
  if (!sequenceActive) {
    return <div className="workspace-page flex min-h-full flex-col">
      {loadError && <p role="alert" className="mb-3 rounded-control bg-red/10 px-3 py-2 text-meta text-red">{loadError}</p>}
      <section aria-labelledby="scenario-resting-title" className="grid w-full min-w-0 shrink-0 overflow-hidden rounded-3xl lg:flex-1 bg-material-panel shadow-material-panel lg:min-h-[calc(100dvh-8.25rem)] lg:grid-cols-[minmax(0,46%)_minmax(0,54%)]">
        <div className="flex min-w-0 flex-col px-5 py-7 sm:px-8 sm:py-9 lg:px-10 xl:px-12">
          <div className="my-auto w-full">
            <div className="max-w-xl">
              <p className="text-meta font-semibold uppercase tracking-[0.12em] text-ink-3">Scenario simulator</p>
              <h1 id="scenario-resting-title" className="mt-3 max-w-[12ch] font-head text-[clamp(2.45rem,4vw,3.65rem)] font-bold leading-[0.98] tracking-[-0.045em] text-ink">See three moves ahead on the cap sheet.</h1>
              <p className="mt-5 max-w-[32rem] text-body leading-relaxed text-ink-2">Build the order once. Dime returns legality, roster shape, payroll trajectory, and the cap lines each move crosses.</p>
            </div>
            <div className="mt-9 border-t border-line-soft pt-5">
              <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <h2 className="font-head text-title font-semibold tracking-tight text-ink">Build the sequence</h2>
                <span className="text-meta font-medium text-ink-3">ordered evaluation</span>
              </div>
              {builderFields}
            </div>
          </div>
        </div>
        <RestingOutcomePreview team={team} basePayroll={basePayroll} baseLines={baseLines} baseRoster={baseRoster} seasons={baselineSeasons} payrollBreakdown={restingPayrollBreakdown} />
      </section>
    </div>;
  }
  return <div className="mx-auto w-full max-w-[1180px] px-4 py-5">
    <PageHeader title="Multi-move scenario simulator" actions={hasDraft ? <div className="flex items-center gap-3 pb-1"><SaveStatus state={saveState} hasObject={objectId != null} /><ShareAction blocked={shareBlocked} muted={!objectId || saveState === "saving"} working={share.phase === "working"} hint={shareHint} onShare={makeShare} /></div> : undefined} />
    {loadError && <p role="alert" className="mb-3 rounded-control bg-red/10 px-3 py-2 text-meta text-red">{loadError}</p>}
    {share.phase === "ready" && <div className="mb-3"><MintedLink link={share.link} copied={share.copied} onCopy={link => copyToClipboard(link, () => setShare(current => current.phase === "ready" ? { ...current, copied: true } : current))} note="Snapshot link" /></div>}
    {share.phase === "error" && <p role="alert" className="mb-3 rounded-control bg-red/10 px-3 py-2 text-meta text-red">The share link could not be created. Your scenario is unchanged; try again.</p>}
    <div className="grid gap-4 xl:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
      <div className="min-w-0 space-y-4 xl:sticky xl:top-5 xl:self-start">
        {moves.length ? <Panel title="Ordered moves">
          <div className="space-y-2"><ScenarioMoveList moves={moves} groups={groups} labels={{ describe: describeMove }} onChange={next => applyMoves(next)} reorderable numbered /></div>
        </Panel> : null}
        {formCollapsed ? <div className="flex items-center gap-2.5 rounded-xl border border-line-soft bg-surface px-4 py-2.5">
          <TeamDot team={team} />
          <span className="truncate text-ui font-semibold text-ink">{teamDisplayName(team)}</span>
          <span className="shrink-0 text-meta text-ink-3">{BASE_SEASON}</span>
          {canAdd ? <Button variant="accent" size="sm" className="ml-auto font-semibold" onClick={() => setFormOpen(true)}>Add move</Button> : <span className="ml-auto text-meta font-semibold text-ink-3">Sequence full</span>}
        </div> : null}
        <div hidden={formCollapsed}>
        <Panel title="Build the sequence" description="Legality and payroll update after each transaction">
          {builderFields}
        </Panel>
        </div>
        {outcomeSummaryPanel}
      </div>
      <div className="min-w-0 space-y-3">
        {sequenceActive ? <>
        {simulationState === "loading" && <p role="status" className="rounded-control bg-surface px-3 py-2 text-meta text-ink-2 shadow-hairline">Recalculating…</p>}
        {simulationState === "error" && <p role="alert" className="rounded-control bg-red/10 px-3 py-2 text-meta text-red">This scenario could not be evaluated right now. Your moves are unchanged; try again shortly.</p>}
        {simulation?.ok === false && <p role="alert" className="rounded-control bg-red/10 px-3 py-2 text-meta text-red">{simulation.error ?? "Scenario simulation failed."}</p>}
        {simulation?.steps.map(step => <ScenarioEvaluationCard key={`${step.index}-${step.move_indices.join(".")}`} step={step} playerIds={playerIds} />)}
        {disclosures.length ? <QuietDetails className="rounded-control bg-surface px-3 pb-1 text-meta text-ink-3 shadow-hairline" label="Evaluation basis and disclosures"><ul className="list-disc space-y-1 pl-4">{disclosures.map(disclosure => <li key={disclosure}>{disclosure}</li>)}</ul></QuietDetails> : null}
        </> : null}
      </div>
      {payrollPanel ? <div className="min-w-0 xl:col-span-2">{payrollPanel}</div> : null}
    </div>
  </div>;
}
