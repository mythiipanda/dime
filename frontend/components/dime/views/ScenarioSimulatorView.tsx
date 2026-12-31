"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowsLeftRightIcon, CaretDownIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ds/Button";
import { Checkbox } from "@/components/ds/Checkbox";
import { DateField } from "@/components/ds/DateField";
import { PageHeader, Panel } from "@/components/ds/Panel";
import { QuietDetails } from "@/components/ds/QuietDetails";
import { Select } from "@/components/ds/Select";
import { TextField } from "@/components/ds/TextField";
import { SegmentedControl } from "@/components/ds/SegmentedControl";
import { Tooltip } from "@/components/motion/tooltip";
import PlayerSearch from "@/components/dime/PlayerSearch";
import ScenarioMoveList from "@/components/dime/ScenarioMoveList";
import { ScenarioMoveExport } from "@/components/dime/ScenarioMoveExport";
import { desktopApp } from "@/lib/desktop";
import { MintedLink, copyToClipboard } from "@/components/dime/MintedLink";
import { useDraftSave } from "../useDraftSave";
import { projectItems, type Project } from "@/lib/analyst-projects";
import { getClientId } from "@/lib/api";
import { selectedProjectId } from "@/lib/project-selection";
import { mintObject, pinShare, shareLink, fetchOwnedObject, readTokenFor, listObjectsDetailed, type ObjectMetadata } from "@/lib/objects-client";
import { deadMoneyBasisWords, type ScenarioMove } from "@/lib/capsheet-fixture";
import { mintGroupId, pruneGroups, type MoveGroupsMap } from "@/lib/move-groups";
import { fetchProjection, type ProjectionSeason } from "@/lib/planner";
import { formatMoneyCompact } from "@/lib/money";
import { initialTeamParam } from "@/lib/open-in-view";
import { NBA_TEAM_ABBRS, TEAM_ABBR_BY_FULL_NAME } from "@/lib/teams";
import { dollarsFromMillions } from "@/lib/cap-amount";
import { scenarioUnits, tradeSides, simulateScenario, validScenarioPayload, type ScenarioSimulation } from "@/lib/scenario-simulator";
import { ScenarioWorkspaceWriter } from "@/lib/scenario-workspace-writer";
import { TeamDot } from "../TeamDot";
import ScenarioEvaluationCard from "./scenario-evaluation";
import { PlayerAssetRow, PlayerChip } from "./scenario-players";
import { nearestPayrollLineText, PayrollDistribution, PayrollHeader, PayrollRow, PayrollScaleBar, PayrollSection } from "./scenario-payroll";
import { faTypeLabel } from "@/lib/contract-labels";
import { isPartialPayroll, payrollBasis, reviewStep } from "@/lib/scenario-step-results";
import { useToolSelection } from "@/components/shell/ToolAgent";
import { boundedViewContext } from "@/lib/view-context";

const BASE_SEASON = "2026-27";
const EXCEPTIONS = ["cap_room", "ntmle", "tmle", "bae", "room_exception", "minimum", "bird"] as const;
const MOVE_TYPES: readonly MoveType[] = ["trade", "signing", "extension", "waive"];
const scenarioQuietFieldClass = "ds-field h-10 w-full border-line bg-material-inset px-4 text-ui font-medium text-ink shadow-none";
const scenarioSearchClass = "[&_.bg-field]:h-10 [&_.bg-field]:min-w-0 [&_.bg-field]:border-line [&_.bg-field]:bg-material-inset [&_.bg-field]:shadow-none [&_.bg-field]:px-4 [&_input]:h-10 [&_input]:min-w-0 [&_input]:w-full [&_input]:text-ui [&_input]:font-medium";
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
    if (!outgoing.length) errors.outgoing = "Choose at least one player for the team to send.";
    if (!incoming.length) errors.incoming = "Choose at least one player for the partner to send.";
    const overlap = outgoing.filter(name => incoming.includes(name));
    if (overlap.length) errors.incoming = `${overlap.join(", ")} cannot appear on both sides of the trade.`;
    if (partner === team) errors.partner = "Choose a different partner team.";
    return errors;
  }
  if (!player.trim()) errors.player = "Choose a player.";
  if (moveType === "waive") return errors;
  const dollars = dollarsFromMillions(amount);
  const contractYears = Number(years);
  if (!amount.trim()) errors.amount = "Enter the year-one salary in millions.";
  else if (dollars === null) errors.amount = "Enter a positive year-one salary in millions.";
  if (!Number.isInteger(contractYears) || contractYears < 1 || contractYears > 5) errors.years = "Choose a contract length from one to five years.";
  if (moveType === "signing") {
    const serviceYears = Number(service);
    if (!service.trim()) errors.service = "Enter years of service.";
    else if (!Number.isInteger(serviceYears) || serviceYears < 0) errors.service = "Years of service must be a whole number, zero or more.";
  }
  return errors;
}

function FieldLabel({ children }: { children: ReactNode }) {
  return <span className="mb-2 flex items-center gap-2 text-meta font-semibold text-ink-2">{children}</span>;
}

function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return <span id={id} role="alert" className="mt-2 block text-meta leading-snug text-red">{message}</span>;
}

function TradeLane({ teamFieldLabel, directionFirst = false, teamSelect, names, playerIds, onRemove, searchId, searchKey, placeholder, invalid, onPick, error, errorId }: {
  teamFieldLabel: string;
  directionFirst?: boolean;
  teamSelect: ReactNode;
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
  const populated = names.length > 0;
  const searchControl = <PlayerSearch key={searchKey} id={searchId} wide placeholder={placeholder} triggerClassName={invalid ? "border-red!" : undefined} inputClassName={scenarioSearchInputClass} onPick={onPick} />;
  return <div role="group" aria-label={teamFieldLabel} className={`min-w-0 ${directionFirst ? "sm:border-l sm:border-line-soft sm:pl-6" : ""}`}>
    <div>
      <FieldLabel>{teamFieldLabel}</FieldLabel>
      {teamSelect}
    </div>
    <div className="pt-3">
      <FieldLabel>Players</FieldLabel>
      {populated ? <div className="mb-2 flex flex-col gap-0 [&_button]:size-8 any-pointer-coarse:[&_button]:size-11">{names.map(name => <PlayerAssetRow key={name} name={name} id={playerIds[name]} onRemove={() => onRemove(name)} />)}</div> : null}
      <div className={scenarioSearchClass}>{searchControl}</div>
    </div>
    <FieldError id={errorId} message={error} />
  </div>;
}

function ExchangeControl({ onSwap }: { onSwap: () => void }) {
  return <div className="flex items-center justify-center py-1 sm:block sm:py-0">
    <span aria-hidden="true" className="invisible mb-2 hidden select-none text-meta font-semibold sm:block">Swap</span>
    <div className="flex justify-center">
      <Tooltip side="top" content="Swap teams">
        <Button variant="quiet" size="icon" aria-label="Swap teams" onClick={onSwap} className="size-9 rounded-full border border-line-soft text-ink-2 shadow-none hover:text-ink any-pointer-coarse:size-11"><ArrowsLeftRightIcon width={16} height={16} aria-hidden="true" className="rotate-90 sm:rotate-0" /></Button>
      </Tooltip>
    </div>
  </div>;
}

function LaneTeamSelect({ value, label, onValueChange, excluded, id, invalid = false, describedBy }: { value: string; label: string; onValueChange: (value: string) => void; excluded?: string; id?: string; invalid?: boolean; describedBy?: string }) {
  return <Select aria-label={label} id={id} value={value} onValueChange={onValueChange} options={NBA_TEAM_ABBRS.filter(code => code !== excluded).map(teamOption)} aria-invalid={invalid || undefined} aria-describedby={describedBy} className="h-10 w-full max-w-full min-w-0 gap-2 rounded-control border-line bg-material-inset px-3 py-0 text-ui font-semibold text-ink shadow-none hover:bg-hover" contentClassName="w-64" />;
}

function ScenarioFact({ label, value, detail, tone = "text-ink" }: { label: string; value: ReactNode; detail?: string; tone?: string }) {
  return <div className="min-w-0">
    <dt className="text-meta font-semibold text-ink-3">{label}</dt>
    <dd className="mt-2">
      <span className={`block ds-data-hero ${tone}`}>{value}</span>
      {detail ? <span className="mt-2 block text-meta font-medium leading-tight text-ink-3">{detail}</span> : null}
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

const moveTitles: Partial<Record<ScenarioMove["kind"], string>> = {
  signing: "Signing", extend: "Extension", waive: "Waiver", trade_in: "Incoming player", trade_out: "Outgoing player",
};

function describeMove(move: ScenarioMove): string {
  if (move.kind === "extend") return `Extend ${move.player ?? "player"}, ${move.years ?? 1} ${move.years && move.years > 1 ? "years" : "year"} from ${formatMoneyCompact(move.first_year_amount ?? 0)}`;
  if (move.kind === "signing") return `Sign ${move.player ?? "free agent"}, ${formatMoneyCompact(move.amount ?? 0)}, ${String(move.exception ?? "cap room").replace(/_/g, " ")}`;
  if (move.kind === "trade_out") return `Send ${move.player ?? "player"}`;
  if (move.kind === "trade_in") return `Receive ${move.player ?? "player"}`;
  if (move.kind === "waive") return `Waive ${move.player ?? "player"}${move.stretch ? ", stretch provision" : ""}`;
  return `${move.kind} ${move.player ?? move.label ?? ""}`.trim();
}

type ScenarioCapLines = { cap: number; tax: number; apron1: number; apron2: number };

function trajectoryMargin(payroll: number, line: number | null | undefined): { amount: string; direction: string } | null {
  if (line == null || !Number.isFinite(line)) return null;
  const margin = line - payroll;
  return { amount: formatMoneyCompact(Math.abs(margin)), direction: margin < 0 ? "over" : margin > 0 ? "below" : "even" };
}

function TrajectoryMarginCell({ payroll, line }: { payroll: number; line: number | null | undefined }) {
  const margin = trajectoryMargin(payroll, line);
  if (!margin) return <span className="text-ink-3">–</span>;
  return <span className="grid justify-items-end whitespace-nowrap leading-none">
    <span className="text-ui tabular-nums text-ink-2">{margin.amount}</span>{" "}
    <span className="mt-1 text-meta leading-none text-ink-3">{margin.direction}</span>
  </span>;
}

function TrajectoryPreview({ seasons }: { seasons: ProjectionSeason[] }) {
  return <div className="mt-3 overflow-x-auto overscroll-x-contain [contain:paint] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent-ink" role="region" aria-label="Baseline payroll trajectory" tabIndex={0}>
    <table className="w-full min-w-[19rem] table-fixed border-collapse">
      <thead>
        <tr>
          <th scope="col" className="w-20 border-b border-line-strong pb-2 pr-2 text-left text-meta font-semibold text-ink-3 sm:w-24">Season</th>
          <th scope="col" className="border-b border-line-strong pb-2 px-1 text-right text-meta font-semibold text-ink-3 sm:px-2">Payroll</th>
          <th scope="col" className="border-b border-line-strong pb-2 px-1 text-right text-meta font-semibold text-ink-3 sm:px-2">vs. tax</th>
          <th scope="col" className="border-b border-line-strong pb-2 px-1 text-right text-meta font-semibold text-ink-3 sm:px-2">vs. <span className="whitespace-nowrap">apron 1</span></th>
          <th scope="col" className="w-11 border-b border-line-strong pb-2 pl-1 text-right text-meta font-semibold text-ink-3 sm:w-14 sm:pl-2">Roster</th>
        </tr>
      </thead>
      <tbody>
        {seasons.map((season, index) => <tr key={`${season.season}-${index}`}>
          <th scope="row" className="border-t border-line py-2 pr-2 text-left align-top">
            <span className="block whitespace-nowrap text-ui font-semibold tabular-nums text-ink">{season.season}</span>
          </th>
          <td className="border-t border-line px-1 py-2 text-right align-top ds-data-cell font-semibold text-ink whitespace-nowrap sm:px-2">{formatMoneyCompact(season.pay_after)}</td>
          <td className="border-t border-line px-1 py-2 text-right align-top sm:px-2"><TrajectoryMarginCell payroll={season.pay_after} line={season.lines?.tax} /></td>
          <td className="border-t border-line px-1 py-2 text-right align-top sm:px-2"><TrajectoryMarginCell payroll={season.pay_after} line={season.lines?.apron1} /></td>
          <td className="border-t border-line py-2 pl-1 text-right align-top text-ui tabular-nums text-ink-2 whitespace-nowrap sm:pl-2">{Number.isFinite(season.roster_after) ? season.roster_after : "–"}</td>
        </tr>)}
      </tbody>
    </table>
  </div>;
}

function RestingBaselineStrip({ team, basePayroll, baseLines, baseRoster, seasons, baselineStatus, distribution, rosterLedger }: { team: string; basePayroll: number | null; baseLines: ScenarioCapLines | null; baseRoster: number | null; seasons: ProjectionSeason[]; baselineStatus: "loading" | "ready" | "unavailable"; distribution?: ReactNode; rosterLedger: ReactNode }) {
  const trajectory = seasons.filter(season => season.season !== BASE_SEASON).slice(0, 3);
  const basis = payrollBasis(seasons.find(season => season.season === BASE_SEASON));
  const marginText = basePayroll != null && baseLines ? nearestPayrollLineText(basePayroll, baseLines) : null;
  const scale = basePayroll != null && baseLines ? <PayrollScaleBar payroll={basePayroll} lines={baseLines} team={team} /> : null;
  const facts = [
    basePayroll != null && !scale ? `${BASE_SEASON} payroll ${formatMoneyCompact(basePayroll)}` : null,
    baseRoster != null ? `${baseRoster} player${baseRoster === 1 ? "" : "s"}` : null,
    scale ? null : marginText,
  ].filter((fact): fact is string => Boolean(fact));
  const hasBaselineDetail = scale != null || distribution != null || trajectory.length > 0 || rosterLedger != null;
  return <aside className="bg-material-inset px-4 pb-6 pt-4 sm:px-8 xl:px-12" aria-label={`Cap position before moves, ${teamDisplayName(team)}`}>
    <div className="flex flex-wrap items-center gap-x-6 gap-y-1">
      <div className="flex min-w-0 items-center gap-2">
        <TeamDot team={team} />
        <span className="truncate text-ui font-semibold text-ink">{teamDisplayName(team)}</span>
      </div>
      {baselineStatus === "loading" ? <p role="status" className="text-meta font-medium text-ink-3">Loading baseline payroll…</p> : null}
      {baselineStatus === "unavailable" ? <p role="status" className="text-meta font-medium leading-snug text-ink-2">Baseline payroll is unavailable. Moves can still be drafted.</p> : null}
      {baselineStatus === "ready" && facts.length ? <p className="flex min-w-0 flex-wrap gap-x-4 gap-y-1 text-meta font-medium leading-snug text-ink-2">{facts.map(fact => <span key={fact} className="whitespace-nowrap">{fact}{" "}</span>)}</p> : null}
    </div>
    {hasBaselineDetail ? <div className="mt-6 border-t border-line-soft pt-6">
      <div className={`grid min-w-0 gap-x-12 gap-y-6 ${(scale || distribution) && (trajectory.length || rosterLedger) ? "lg:grid-cols-2" : ""}`}>
        {scale || distribution ? <div className="min-w-0 space-y-6">
          {scale ? <section aria-label="Cap lines before moves" className="min-w-0">{scale}</section> : null}
          {basis && <p className="text-meta text-ink-2">{basis}</p>}
          {distribution ? <div className="min-w-0">{distribution}</div> : null}
        </div> : null}
        {trajectory.length || rosterLedger ? <div className="min-w-0 space-y-6">
          {trajectory.length ? <section aria-label="Payroll trajectory before moves" className="min-w-0">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <h3 className="text-ui font-semibold text-ink">Following seasons</h3>
              <p className="text-meta text-ink-3">{[trajectory.some(season => season.lines && season.lines_projected) ? "projected figures are estimates" : null, trajectory.some(season => !season.lines) ? "some seasons lack cap lines" : null].filter(Boolean).join(", ")}</p>
            </div>
            <TrajectoryPreview seasons={trajectory} />
          </section> : null}
          {rosterLedger ? <section aria-label="Roster ledger before moves" className="min-w-0">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <h3 className="text-ui font-semibold text-ink">Roster ledger</h3>
              <p className="text-meta text-ink-3">{BASE_SEASON}</p>
            </div>
            <div className="mt-2">{rosterLedger}</div>
          </section> : null}
        </div> : null}
      </div>
    </div> : null}
  </aside>;
}

function parseScenarioTitle(title: string): { abbr: string; season: string } | null {
  const match = /^([A-Z]{3}) multi-move scenario\s*[·,]\s+(\d{4}-\d{2})$/.exec(title.trim());
  if (!match || !(NBA_TEAM_ABBRS as readonly string[]).includes(match[1])) return null;
  return { abbr: match[1], season: match[2] };
}

function scenarioUpdatedLabel(updatedAt: string): string {
  const date = new Date(updatedAt);
  if (!Number.isFinite(date.getTime())) return "";
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) }).format(date);
}

function RecentScenarioRow({ object, projectId }: { object: ObjectMetadata; projectId?: string }) {
  const parsed = parseScenarioTitle(object.title ?? "");
  const updated = scenarioUpdatedLabel(object.updated_at ?? "");
  return <li>
    <a href={`/scenarios?object=${encodeURIComponent(object.object_id)}${projectId ? `&project=${projectId}` : ""}`} className="group flex min-w-0 items-center gap-x-3 px-1 py-2 outline-none">
      {parsed ? <TeamDot team={parsed.abbr} /> : null}
      <span className="min-w-0 flex-1 truncate text-ui font-medium text-ink underline-offset-4 group-hover:underline group-focus-visible:underline">
        {parsed ? `${teamDisplayName(parsed.abbr)}, ${parsed.season}` : object.title}
      </span>
      {updated ? <span className="shrink-0 text-meta tabular-nums text-ink-3">{updated}</span> : null}
    </a>
  </li>;
}

function RecentScenarioRail({ objects, projectId }: { objects: ObjectMetadata[]; projectId?: string }) {
  if (!objects.length) return null;
  return <section aria-label="Your scenarios" className="mt-8">
    <h2 className="px-1 text-meta font-semibold text-ink-3">Your scenarios</h2>
    <ul className="mt-2 divide-y divide-line-soft border-y border-line-soft">
      {objects.map(object => <RecentScenarioRow key={object.object_id} object={object} projectId={projectId} />)}
    </ul>
  </section>;
}

function SaveStatus({ state, hasObject, onRetry }: { state: SaveState; hasObject: boolean; onRetry: () => void }) {
  const saved = state === "saved" || (hasObject && state !== "saving" && state !== "error");
  const label = state === "saving" ? "Saving…" : state === "error" ? "Save failed" : saved ? "Saved" : "Draft";
  const live = state === "saving" || state === "error" || saved;
  return <span className="flex items-center gap-2 whitespace-nowrap text-meta text-ink-3">
    <span role="status" className="flex items-center gap-2">
      {live ? <span aria-hidden="true" className={`inline-block size-1.5 rounded-full ${state === "error" ? "bg-red" : "bg-accent"}`} /> : null}
      {label}
    </span>
    {state === "error" ? <button type="button" className="min-h-8 rounded-control px-2 font-semibold text-ink-2 underline-offset-2 hover:text-ink hover:underline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent-ink any-pointer-coarse:min-h-11" onClick={onRetry}>Retry</button> : null}
  </span>;
}

function ShareAction({ blocked, muted, working, hint, onShare }: { blocked: boolean; muted: boolean; working: boolean; hint?: string; onShare: () => void }) {
  const button = <Button variant="quiet" size="sm" disabled={blocked} className={`${muted ? "opacity-45" : ""} ${blocked ? "cursor-not-allowed pointer-events-none" : ""}`} onClick={() => { if (!blocked) onShare(); }}>{working ? "Sharing…" : "Share"}</Button>;
  const control = <span className="inline-flex">{button}</span>;
  if (!hint) return control;
  return <Tooltip side="bottom" align="end" content={hint}>{control}</Tooltip>;
}

export default function ScenarioSimulatorView({ project, projects }: { project?: Project; projects?: Project[] }) {
  const [team, setTeam] = useState(() => initialTeamParam() ?? "BOS");
  const [moves, setMoves] = useState<ScenarioMove[]>([]);
  const [groups, setGroups] = useState<MoveGroupsMap>({});
  const [hydrated, setHydrated] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [simulation, setSimulation] = useState<ScenarioSimulation | null>(null);
  const [simulationState, setSimulationState] = useState<"idle" | "loading" | "error">("idle");
  const [simulationAttempt, setSimulationAttempt] = useState(0);
  const { queue, flush, status } = useDraftSave(project?.id ?? "", 350);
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
  const [editing, setEditing] = useState<number | null>(null);
  const [pendingDate, setPendingDate] = useState<string | null>(null);
  const [tradeDraftReset, setTradeDraftReset] = useState(0);
  const [writer] = useState(() => new ScenarioWorkspaceWriter((kind, title, payload) =>
    mintObject(kind, title, payload, project?.id)));
  const [baseline, setBaseline] = useState<ProjectionSeason | null>(null);
  const [baselineSeasons, setBaselineSeasons] = useState<ProjectionSeason[]>([]);
  const [baselineStatus, setBaselineStatus] = useState<"loading" | "ready" | "unavailable">("loading");
  const [recentScenarios, setRecentScenarios] = useState<ObjectMetadata[]>([]);
  const edited = useRef(false);
  const moveFocusIndex = useRef<number | null>(null);
  const restoreBuilderFocus = useRef(false);
  const focusBuilderOnOpen = useRef(false);
  const focusAfterPlayerPick = useRef(false);
  const focusPlayerSearchOnEmpty = useRef(false);
  const focusTradeSearch = useRef<"outgoing" | "incoming" | null>(null);
  const units = useMemo(() => scenarioUnits(moves), [moves]);
  const unitCount = units.length;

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
      if (!object || object.archived || object.kind !== "cap_scenario" || !validScenarioPayload(object.payload)) {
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
    edited.current = true;
    const liveGroups = pruneGroups(nextMoves, nextGroups ?? groups);
    setMoves(nextMoves);
    setGroups(liveGroups);
  }, [groups]);

  useEffect(() => {
    const index = moveFocusIndex.current;
    if (index == null) return;
    moveFocusIndex.current = null;
    const frame = requestAnimationFrame(() => {
      const rows = [...document.querySelectorAll<HTMLElement>("[data-scenario-move-row]")];
      rows[Math.min(index, rows.length - 1)]?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [moves]);

  useEffect(() => {
    if (!restoreBuilderFocus.current || moves.length) return;
    restoreBuilderFocus.current = false;
    const frame = requestAnimationFrame(() => {
      document.querySelector<HTMLElement>("[data-scenario-add-move]")?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [moves.length]);

  useEffect(() => {
    if (!focusBuilderOnOpen.current || !formOpen) return;
    focusBuilderOnOpen.current = false;
    const frame = requestAnimationFrame(() => {
      const candidates = moveType === "trade"
        ? ["scenario-outgoing-search", "scenario-incoming-search"]
        : player
          ? ["scenario-amount-input", "scenario-service-input", "scenario-player-search"]
          : ["scenario-player-search"];
      for (const id of candidates) {
        const control = document.getElementById(id);
        if (control) {
          control.focus({ preventScroll: true });
          return;
        }
      }
      document.querySelector<HTMLElement>("[data-scenario-add-move]")?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [formOpen, moveType, player]);

  useEffect(() => {
    if (!focusAfterPlayerPick.current || !player) return;
    focusAfterPlayerPick.current = false;
    const frame = requestAnimationFrame(() => {
      const control = moveType === "waive"
        ? document.querySelector<HTMLElement>("[data-scenario-add-move]")
        : document.getElementById("scenario-amount-input");
      control?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [player, moveType]);

  useEffect(() => {
    if (!focusPlayerSearchOnEmpty.current || player) return;
    focusPlayerSearchOnEmpty.current = false;
    const frame = requestAnimationFrame(() => {
      document.getElementById("scenario-player-search")?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [player]);

  useEffect(() => {
    const lane = focusTradeSearch.current;
    if (!lane) return;
    focusTradeSearch.current = null;
    const frame = requestAnimationFrame(() => {
      document.getElementById(lane === "outgoing" ? "scenario-outgoing-search" : "scenario-incoming-search")?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [outgoing, incoming]);

  const payload = useMemo(() => ({
    team, season: BASE_SEASON, moves, groups, surface: "scenario_simulator" as const,
    ...(evaluationDate ? { evaluation_date: evaluationDate } : {}),
  }), [team, moves, groups, evaluationDate]);

  useEffect(() => {
    if (!hydrated || !edited.current) return;
    setShare({ phase: "idle" });
    const owner = getClientId();
    queue(async () => {
      if (owner !== getClientId()) return false;
      await writer.write(payload);
      return true;
    });
  }, [hydrated, payload, writer, queue]);

  useEffect(() => {
    if (!hydrated || status !== "synced" || !edited.current) return;
    const id = writer.peek()?.objectId ?? null;
    if (id === objectId || (project && selectedProjectId() !== project.id)) return;
    setObjectId(id);
    const url = new URL(window.location.href);
    if (id) url.searchParams.set("object", id);
    else url.searchParams.delete("object");
    window.history.replaceState(window.history.state, "", url);
  }, [hydrated, objectId, project, writer, status]);

  useEffect(() => {
    if (!hydrated) return;
    setSimulation(null);
    if (!payload.moves.length) {
      setSimulationState("idle");
      return;
    }
    let cancelled = false;
    setSimulationState("loading");
    const timer = window.setTimeout(() => {
      void simulateScenario(payload).then(result => {
        if (cancelled) return;
        setSimulation(result);
        setSimulationState(result ? "idle" : "error");
      });
    }, 350);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [hydrated, payload, simulationAttempt]);

  useEffect(() => {
    if (!hydrated || moves.length) return;
    let cancelled = false;
    const belongs = project && projects && projectItems(project, projects, "object");
    void listObjectsDetailed("cap_scenario").then(({ objects }) => {
      if (cancelled) return;
      setRecentScenarios(objects.filter(object => !object.archived && (!belongs || belongs(object.object_id))).slice(0, 5));
    });
    return () => { cancelled = true; };
  }, [hydrated, moves.length, project, projects]);

  useEffect(() => {
    if (!hydrated) return;
    let cancelled = false;
    setBaseline(null);
    setBaselineSeasons([]);
    setBaselineStatus("loading");
    void fetchProjection(team, BASE_SEASON, []).then(result => {
      if (cancelled) return;
      const seasons = Array.isArray(result?.seasons) ? result.seasons.filter(entry => entry && typeof entry === "object" && !Array.isArray(entry)) : [];
      const season = seasons.find(entry => entry.season === BASE_SEASON) ?? seasons[0] ?? null;
      setBaseline(season);
      setBaselineSeasons(seasons);
      setBaselineStatus(seasons.length ? "ready" : "unavailable");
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

  function removeOutgoing(name: string) {
    focusTradeSearch.current = "outgoing";
    setOutgoing(current => current.filter(item => item !== name));
    clearFieldError("outgoing");
  }

  function removeIncoming(name: string) {
    focusTradeSearch.current = "incoming";
    setIncoming(current => current.filter(item => item !== name));
    clearFieldError("incoming");
  }

  function pickOutgoing(picked: { id: number; full_name: string }) {
    rememberPlayer(picked);
    if (outgoing.includes(picked.full_name)) {
      setFieldErrors(current => ({ ...current, outgoing: `${picked.full_name} is already selected for the team.` }));
      return;
    }
    if (incoming.includes(picked.full_name)) {
      setFieldErrors(current => ({ ...current, outgoing: `${picked.full_name} is already on the partner side.` }));
      return;
    }
    setOutgoing(current => [...current, picked.full_name]);
    clearFieldError("outgoing");
  }

  function pickIncoming(picked: { id: number; full_name: string }) {
    rememberPlayer(picked);
    if (incoming.includes(picked.full_name)) {
      setFieldErrors(current => ({ ...current, incoming: `${picked.full_name} is already selected for the partner.` }));
      return;
    }
    if (outgoing.includes(picked.full_name)) {
      setFieldErrors(current => ({ ...current, incoming: `${picked.full_name} is already on the team side.` }));
      return;
    }
    setIncoming(current => [...current, picked.full_name]);
    clearFieldError("incoming");
  }

  function beginMove(index: number | null) {
    const current = index === null ? [] : units[index];
    const first = current[0];
    const sides = tradeSides(current);
    setEditing(index);
    if (first) {
      setMoveType(first.kind === "extend" ? "extension" : first.kind === "signing" || first.kind === "waive" ? first.kind : "trade");
      setPartner(first.group && groups[first.group]?.partner || partner);
    }
    setOutgoing(sides.outgoing);
    setIncoming(sides.incoming);
    setPlayer(sides.incoming.length || sides.outgoing.length ? "" : first?.player ?? "");
    const salary = first?.first_year_amount ?? first?.amount;
    setAmount(salary != null ? String(salary / 1_000_000) : "");
    setException(first?.exception ?? "cap_room");
    setYears(String(first?.years ?? 1));
    setService(String(first?.years_of_service ?? 4));
    setStretch(!!first?.stretch);
    setPendingDate(null);
    setFormError(null);
    setFieldErrors({});
    setTradeDraftReset(value => value + 1);
    focusBuilderOnOpen.current = true;
    setFormOpen(true);
  }

  function cancelMove() {
    setFormOpen(false);
    setPendingDate(null);
    setEditing(null);
    requestAnimationFrame(() => {
      const rows = document.querySelectorAll<HTMLElement>("[data-scenario-move-row]");
      const target = editing === null ? document.querySelector<HTMLElement>("[data-scenario-start]") : rows[editing];
      target?.focus({ preventScroll: true });
    });
  }

  function addMove() {
    setFormError(null);
    if (editing === null && unitCount >= 3) {
      setFormError("A sequence can hold three moves. Remove one before adding another.");
      return;
    }
    const errors = validateMoveDraft(moveType, partner, team, outgoing, incoming, player, amount, years, service);
    setFieldErrors(errors);
    if (Object.keys(errors).length) {
      focusFirstMoveFieldError(errors);
      return;
    }
    const name = player.trim();
    let transaction: ScenarioMove[];
    let nextGroups = groups;
    if (moveType === "trade") {
      const group = mintGroupId();
      transaction = [
        ...outgoing.map(player => ({ kind: "trade_out" as const, player, group })),
        ...incoming.map(player => ({ kind: "trade_in" as const, player, group })),
      ];
      nextGroups = { ...groups, [group]: { partner } };
    } else if (moveType === "waive") {
      transaction = [{ kind: "waive", player: name, stretch }];
    } else {
      const dollars = dollarsFromMillions(amount);
      if (dollars === null) return;
      transaction = [moveType === "signing"
        ? { kind: "signing", player: name, amount: dollars, years: Number(years), exception: exception as ScenarioMove["exception"], years_of_service: Number(service) }
        : { kind: "extend", player: name, first_year_amount: dollars, years: Number(years), extension_type: "veteran" }];
    }
    const next = units.slice();
    const index = editing ?? unitCount;
    next[index] = transaction;
    moveFocusIndex.current = index;
    if (pendingDate) setEvaluationDate(pendingDate);
    setPendingDate(null);
    setEditing(null);
    applyMoves(next.flat(), nextGroups);
    setFormOpen(false);
    setOutgoing([]);
    setIncoming([]);
    setPlayer("");
    setAmount("");
    setTradeDraftReset(value => value + 1);
  }

  function makeShare() {
    const current = writer.peek();
    if (status !== "synced" || !current?.objectId || share.phase === "working") return;
    const token = readTokenFor(current.objectId) ?? current.readToken;
    if (!token) return setShare({ phase: "error" });
    setShare({ phase: "working" });
    void pinShare(current.objectId).then(ok => {
      if (!ok) throw new Error("pin failed");
      setShare(previous => previous.phase === "working" ? { phase: "ready", link: shareLink(token), copied: false } : previous);
    }).catch(() => setShare(previous => previous.phase === "working" ? { phase: "error" } : previous));
  }

  const canAdd = editing !== null || unitCount < 3;
  const basePayroll = baseline && Number.isFinite(baseline.pay_before) ? baseline.pay_before : null;
  const baseLines = baseline?.lines ?? null;
  const baseRoster = baseline && Number.isFinite(baseline.roster_before) ? baseline.roster_before : null;
  const disclosures = Array.isArray(simulation?.disclosures) ? simulation.disclosures.filter(disclosure => typeof disclosure === "string") : [];
  const rosterPlayers = baseline && Array.isArray(baseline.players) ? baseline.players.filter(entry => entry && Number.isFinite(entry.salary)).sort((a, b) => b.salary - a.salary) : [];
  const capLine = baseLines && Number.isFinite(baseLines.cap) ? baseLines.cap : null;
  const capHolds = baseline && Array.isArray(baseline.cap_hold_details) ? baseline.cap_hold_details.filter(hold => hold && typeof hold === "object") : [];
  const deadMoneyPlayers = baseline && Array.isArray(baseline.dead_money_players) ? baseline.dead_money_players.filter(entry => entry && typeof entry === "object") : [];
  const rosterNames = new Set(rosterPlayers.map(entry => entry.player));
  const rosterLedgerRows = rosterPlayers.map(entry => <PayrollRow key={entry.player} name={entry.player} amount={entry.salary} cap={capLine} note={optionNote(entry.option)} />);
  const capHoldLedgerRows = capHolds.map(hold => <PayrollRow key={`hold-${hold.player}`} name={hold.player} amount={hold.amount} cap={capLine} note={hold.fa_type ? faTypeLabel(String(hold.fa_type)) : undefined} />);
  const deadMoneyLedgerRows = deadMoneyPlayers.map(entry => {
    const known = Number.isFinite(entry.salary);
    const notes = [
      !known ? (entry.basis ? `amount unknown, ${entry.basis.includes("_") ? deadMoneyBasisWords(entry.basis) : entry.basis}` : "amount unknown") : null,
      rosterNames.has(entry.player) ? "also on active roster" : null,
    ].filter(Boolean).join(", ");
    return <PayrollRow key={`dead-${entry.player}`} name={entry.player} amount={known ? entry.salary : null} cap={capLine} note={notes || undefined} muted />;
  });
  const capHoldLedger = capHoldLedgerRows.length ? <><PayrollSection label="Cap holds" />{capHoldLedgerRows}</> : null;
  const deadMoneyLedger = deadMoneyLedgerRows.length ? <><PayrollSection label="Dead money" />{deadMoneyLedgerRows}</> : null;
  const payrollRows = (rosterLedgerRows.length || capHoldLedgerRows.length || deadMoneyLedgerRows.length) ? <>
    <PayrollHeader />
    {rosterLedgerRows}
    {capHoldLedger}
    {deadMoneyLedger}
  </> : null;
  const payrollBreakdown = payrollRows ? <>
    <PayrollDistribution players={rosterPlayers} payroll={basePayroll} />
    <QuietDetails label={<>Full roster ledger<span className="ml-2 font-normal text-ink-3">every roster row, cap hold and dead-money charge</span></>}>
      {payrollRows}
    </QuietDetails>
  </> : null;
  const restingDistribution = payrollRows ? <PayrollDistribution players={rosterPlayers} payroll={basePayroll} /> : null;
  const restingVisibleLedgerRows = rosterLedgerRows.slice(0, 5);
  const restingRemainingCount = Math.max(0, rosterLedgerRows.length - restingVisibleLedgerRows.length) + capHoldLedgerRows.length + deadMoneyLedgerRows.length;
  const restingLedger = payrollRows ? <>
    <PayrollHeader />
    {restingVisibleLedgerRows}
    {restingRemainingCount ? <QuietDetails subtle label={`Show ${restingRemainingCount} more rows`}>
      <div className="pt-1">
        {rosterLedgerRows.slice(restingVisibleLedgerRows.length)}
        {capHoldLedger}
        {deadMoneyLedger}
      </div>
    </QuietDetails> : null}
  </> : null;
  const reviews = simulation?.steps.map(reviewStep) ?? [];
  const outcomeSeason = reviews.at(-1)?.seasons.find(season => season.season === BASE_SEASON);
  const hypothetical = reviews.some(review => review.status === "Blocked");
  const basis = payrollBasis(outcomeSeason);
  const partial = isPartialPayroll(outcomeSeason);
  const outcomePayroll = outcomeSeason && Number.isFinite(outcomeSeason.pay_after) ? outcomeSeason.pay_after : null;
  const evaluated = simulationState === "idle" && simulation?.ok && moves.length && (!simulation.team || simulation.team === team);
  useToolSelection(!hydrated || loadError ? undefined : boundedViewContext({
    kind: "scenario_simulator",
    summary: `${team} scenario, ${BASE_SEASON}, ${unitCount} move${unitCount === 1 ? "" : "s"}`,
    entities: {
      team, season: BASE_SEASON, moves, groups, evaluation_date: evaluationDate,
      ...(evaluated ? {
        payroll_after: outcomePayroll, outcome_season: outcomeSeason?.season, payroll_basis: basis || undefined,
        evaluations: simulation.steps.map((step, i) => ({
          kind: step.kind, move_indices: step.move_indices, status: reviews[i].status, issues: reviews[i].issues,
          ...(reviews[i].activeCaps.length ? { active_hard_caps: reviews[i].activeCaps } : {}),
          ...(step.trade_legality ? { legal: step.trade_legality.legal ?? null, possible_issues: reviews[i].possible } : {}),
        })),
      } : {}),
    },
  }));
  const outcomeDelta = outcomePayroll != null && basePayroll != null && outcomeSeason?.season === BASE_SEASON ? outcomePayroll - basePayroll : null;
  const outcomeTaxMargin = marginFact(outcomePayroll, outcomeSeason?.lines?.tax, "Room to tax", "Over the tax", "tax line");
  const outcomeApronMargin = marginFact(outcomePayroll, outcomeSeason?.lines?.apron1, "Room to apron 1", "Over apron 1", "apron 1");
  function marginLabel(margin: ReturnType<typeof marginFact>, fallback: string) {
    if (!margin || !partial) return margin?.label ?? fallback;
    return `${margin.label} (${margin.over ? "min." : "max."})`;
  }
  const outcomeSummaryPanel = moves.length && outcomeSeason ? <Panel title={hypothetical ? "Hypothetical payroll" : "Payroll after moves"}
    description={hypothetical ? "These figures include a blocked move." : teamDisplayName(team)} className="border-line-strong">
    <dl className="grid grid-cols-2 gap-x-4 gap-y-6">
      <ScenarioFact label={partial ? "Known payroll" : "Payroll"} value={outcomePayroll != null ? formatMoneyCompact(outcomePayroll) : "–"} detail={outcomeSeason.season} tone={outcomePayroll != null ? "text-ink" : "text-ink-3"} />
      <ScenarioFact label="Change" value={outcomeDelta === 0 ? "$0" : outcomeDelta != null ? signedMoneyFixed(outcomeDelta) : "–"}
        detail={outcomeDelta === 0 ? "no change" : outcomeDelta != null ? outcomeDelta > 0 ? "added payroll" : "reduced payroll" : undefined} tone={outcomeDelta != null ? "text-ink" : "text-ink-3"} />
      <ScenarioFact label={marginLabel(outcomeTaxMargin, "Room to tax")} value={outcomeTaxMargin?.value ?? "–"} detail={outcomeTaxMargin?.detail} tone={marginTone(outcomeTaxMargin)} />
      <ScenarioFact label={marginLabel(outcomeApronMargin, "Room to apron 1")} value={outcomeApronMargin?.value ?? "–"} detail={outcomeApronMargin?.detail} tone={marginTone(outcomeApronMargin)} />
    </dl>
    {basis && <p className="mt-4 border-t border-line-soft pt-3 text-meta text-ink-2">{basis}</p>}
  </Panel> : null;
  const payrollPanel = payrollBreakdown && moves.length > 0 ? <details className="group rounded-card border border-line-soft bg-surface">
    <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-0 px-4 py-2 [&::-webkit-details-marker]:hidden">
      <CaretDownIcon width={14} height={14} aria-hidden="true" className="-rotate-90 text-ink-3 transition-transform duration-150 group-open:rotate-0" />
      <span className="text-ui font-semibold text-ink-2">Baseline payroll</span>
      <span className="text-meta text-ink-3">{teamDisplayName(team)}, {BASE_SEASON}{basePayroll != null ? `, ${formatMoneyCompact(basePayroll)} before moves` : ""}</span>
    </summary>
    <div className="border-t border-line-soft px-4 pb-4 pt-2">{payrollBreakdown}</div>
  </details> : null;
  const saveState: SaveState = status === "save-failed" ? "error" : status !== "synced" ? "saving" : objectId ? "saved" : "idle";
  const shareBlocked = saveState !== "saved" || share.phase === "working";
  const shareHint = saveState === "error" ? "Retry saving before sharing." : saveState === "saving" ? "Available when the draft finishes saving." : !objectId ? "Add a move before sharing." : undefined;
  const sequenceActive = moves.length > 0;
  const teamField = sequenceActive
    ? <span className="flex h-10 items-center text-ui font-medium">{teamOption(team).label}</span>
    : <LaneTeamSelect label="Team" value={team} onValueChange={changeTeam} />;
  const builderFields = (
  <div className="space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 border-b border-line-soft pb-4">
              <div>
                <FieldLabel>Move type</FieldLabel>
                <SegmentedControl options={MOVE_TYPES} value={moveType} onChange={next => { setMoveType(next); setFieldErrors({}); setFormError(null); }} label="Move type" labels={{ trade: "Trade", signing: "Sign", extension: "Extend", waive: "Waive" }} className="w-fit max-w-full [&_button]:min-h-9 [&_button]:px-4 [&_button]:text-ui" />
              </div>
              <QuietDetails subtle className="mt-0" label={<>Evaluation date{" "}<span className="ml-1 text-ink-3">{evaluationDateSummary(pendingDate ?? evaluationDate)}</span></>}>
                <label className="block"><span className="sr-only">Evaluation date</span><DateField aria-label="Evaluation date" className={scenarioQuietFieldClass} value={pendingDate ?? evaluationDate} onChange={event => setPendingDate(event.target.value || todayInputValue())} /></label>
              </QuietDetails>
            </div>
            {moveType === "trade" ? <>
              <div data-trade-lanes className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] sm:items-stretch sm:gap-x-3">
                <TradeLane teamFieldLabel="Team sends" teamSelect={teamField} names={outgoing} playerIds={playerIds} onRemove={removeOutgoing} searchId="scenario-outgoing-search" searchKey={`scenario-outgoing-${tradeDraftReset}`} placeholder="Player to send…" invalid={fieldErrors.outgoing != null} onPick={pickOutgoing} error={fieldErrors.outgoing} errorId="scenario-outgoing-error" />
                {sequenceActive ? <span className="hidden sm:block" /> : <ExchangeControl onSwap={swapTradeSides} />}
                <TradeLane teamFieldLabel="Partner sends" directionFirst teamSelect={<LaneTeamSelect label="Partner" id="scenario-partner-select" value={partner} excluded={team} invalid={fieldErrors.partner != null} describedBy={fieldErrors.partner ? "scenario-partner-error" : undefined} onValueChange={next => { setPartner(next); clearFieldError("partner"); }} />} names={incoming} playerIds={playerIds} onRemove={removeIncoming} searchId="scenario-incoming-search" searchKey={`scenario-incoming-${tradeDraftReset}`} placeholder="Player to send…" invalid={fieldErrors.incoming != null || fieldErrors.partner != null} onPick={pickIncoming} error={fieldErrors.incoming} errorId="scenario-incoming-error" />
              </div>
              <FieldError id="scenario-partner-error" message={fieldErrors.partner} />
            </> : <>
              <div><FieldLabel>Team</FieldLabel>{teamField}</div>
              <div>
                <FieldLabel>Player</FieldLabel>
                {player ? <div className="mb-2 flex flex-wrap gap-2 [&_button]:grid [&_button]:size-8 [&_button]:place-items-center any-pointer-coarse:[&_button]:size-11"><PlayerChip name={player} id={playerIds[player]} onRemove={() => { focusPlayerSearchOnEmpty.current = true; setPlayer(""); }} /></div> : null}
                {!player ? <div className={scenarioSearchClass}><PlayerSearch id="scenario-player-search" wide placeholder="Search a player…" triggerClassName={fieldErrors.player ? "border-red!" : undefined} inputClassName={scenarioSearchInputClass} onPick={picked => { rememberPlayer(picked); focusAfterPlayerPick.current = true; setPlayer(picked.full_name); clearFieldError("player"); }} /></div> : null}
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
              {player && moveType === "waive" ? <label className="group flex items-center gap-2 text-meta font-medium text-ink-2"><Checkbox checked={stretch} onChange={event => setStretch(event.target.checked)} />Use stretch provision when eligible</label> : null}
            </>}
            <div className="border-t border-line-soft pt-4">
              {formError && <p role="alert" className="mb-2 rounded-control bg-red/10 px-2 py-1 text-meta leading-[1.45] text-red">{formError}</p>}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                {canAdd ? <Button variant="accent" data-scenario-add-move className="h-10 px-4 text-ui font-semibold" onClick={addMove}>{editing !== null ? "Save changes" : "Add move"}</Button> : <span className="text-meta font-semibold text-ink-3">Sequence full</span>}
                {sequenceActive && <Button variant="quiet" onClick={cancelMove}>Cancel</Button>}
              </div>
            </div>
          </div>
  );
  const formCollapsed = moves.length > 0 && !formOpen;
  if (!hydrated) return <div className="workspace-page" role="status">Loading scenario…</div>;
  if (!sequenceActive) {
    return <div className="workspace-page flex min-h-full flex-col">
      {loadError && <p role="alert" className="mb-3 rounded-control bg-red/10 px-3 py-2 text-meta text-red">{loadError}</p>}
      <section aria-labelledby="scenario-resting-title" className="mx-auto w-full max-w-[72rem] min-w-0 shrink-0 overflow-hidden rounded-3xl bg-material-panel shadow-material-raised">
        <div className="px-4 py-4 sm:px-8 xl:px-12">
          {saveState === "error" && <div role="alert" className="mb-4 flex flex-wrap items-center gap-2 text-ui text-ink-2">
            The last move is still in the saved scenario.
            <Button variant="quiet" size="sm" onClick={() => void flush()}>Retry removal</Button>
          </div>}
          <div className="mb-6">
            <h1 id="scenario-resting-title" className="ds-page-title font-head">New scenario</h1>
            <p className="mt-2 text-ui leading-relaxed text-ink-2">Up to three moves in order. Legality, roster, and payroll update after each.</p>
          </div>
          {builderFields}
        </div>
        <RestingBaselineStrip team={team} basePayroll={basePayroll} baseLines={baseLines} baseRoster={baseRoster} seasons={baselineSeasons} baselineStatus={baselineStatus} distribution={restingDistribution} rosterLedger={restingLedger} />
      </section>
      <div className="mx-auto w-full max-w-[72rem]">
        <RecentScenarioRail objects={recentScenarios} projectId={project?.id} />
      </div>
    </div>;
  }
  return <div className="@container mx-auto w-full max-w-[1180px] px-4 py-4 sm:px-6 sm:py-8">
    <PageHeader title="Roster scenario" actions={(
      <div className="flex flex-wrap items-center gap-3 pb-1">
        <SaveStatus state={saveState} hasObject={objectId != null} onRetry={() => void flush()} />
        {desktopApp
          ? <ScenarioMoveExport team={team} season={BASE_SEASON} moves={moves} groups={groups} describe={describeMove} />
          : <ShareAction blocked={shareBlocked} muted={saveState !== "saved"} working={share.phase === "working"} hint={shareHint} onShare={makeShare} />}
      </div>
    )} />
    {loadError && <p role="alert" className="mb-3 rounded-control bg-red/10 px-3 py-2 text-meta text-red">{loadError}</p>}
    {share.phase === "ready" && <div className="mb-3"><MintedLink link={share.link} copied={share.copied} onCopy={link => copyToClipboard(link, () => setShare(current => current.phase === "ready" ? { ...current, copied: true } : current))} note="Snapshot link" /></div>}
    {share.phase === "error" && <p role="alert" className="mb-3 rounded-control bg-red/10 px-3 py-2 text-meta text-red">The share link could not be created. Your scenario is unchanged; try again.</p>}
    <div className={`grid items-start gap-4 ${formCollapsed ? "@min-[60rem]:grid-cols-[minmax(0,3fr)_minmax(0,5fr)] @min-[60rem]:grid-rows-[max-content_1fr]" : ""}`}>
      <div className="min-w-0 space-y-4">
        {moves.length > 0 && <section aria-label="Ordered moves" className="grid min-w-0 gap-3">
          <header className="flex flex-wrap items-center gap-2">
            <TeamDot team={team} />
            <h2 className="min-w-0 text-ui font-semibold">{teamDisplayName(team)}</h2>
            <span className="text-meta text-ink-2">{BASE_SEASON}</span>
            {formCollapsed && (canAdd
              ? <Button variant="accent" size="sm" data-scenario-start className="ml-auto" onClick={() => beginMove(null)}>Add move</Button>
              : <span className="ml-auto text-meta text-ink-2">3 of 3 moves</span>)}
          </header>
          <div className="space-y-2"><ScenarioMoveList moves={moves} groups={groups} labels={{ describe: describeMove, title: move => moveTitles[move.kind] }} onEdit={beginMove}
            onChange={next => {
              applyMoves(next);
              if (!next.length) {
                restoreBuilderFocus.current = true;
                setFormOpen(true);
              }
            }} readOnly={!formCollapsed} reorderable numbered /></div>
        </section>}
        <div hidden={formCollapsed}>
        <Panel title={editing === null ? "Add a move" : `Edit move ${editing + 1}`} description={editing === null
          ? "Roster and payroll changes apply in order." : "Saving will recalculate this move and any that follow."}>
          {builderFields}
        </Panel>
        </div>
      </div>
      <div className={`min-w-0 space-y-4 ${formCollapsed ? "@min-[60rem]:col-start-2 @min-[60rem]:row-span-2 @min-[60rem]:row-start-1" : ""}`}>
        {sequenceActive ? <>
        {simulationState === "loading" && <p role="status" className="rounded-control bg-surface px-3 py-2 text-meta text-ink-2 shadow-hairline">Recalculating payroll and checking moves…</p>}
        {simulationState === "error" && <p role="alert" className="rounded-control bg-red/10 px-3 py-2 text-meta text-red">This scenario could not be evaluated right now. Your moves are unchanged. <button type="button" className="ml-2 inline-flex min-h-8 items-center rounded-control px-2 font-bold underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent-ink any-pointer-coarse:min-h-11" onClick={() => setSimulationAttempt(current => current + 1)}>Try again</button></p>}
        {simulation?.ok === false && <p role="alert" className="rounded-control bg-red/10 px-3 py-2 text-meta text-red">{simulation.error ?? "Scenario simulation failed."}</p>}
        {simulation?.steps.map((step, i) => <ScenarioEvaluationCard moves={units[i]} review={reviews[i]} key={`${step.index}-${step.move_indices.join(".")}`} step={step} playerIds={playerIds} />)}
        {disclosures.length ? <QuietDetails className="rounded-control bg-surface px-3 pb-1 text-meta text-ink-3 shadow-hairline" label="Evaluation basis and disclosures"><ul className="list-disc space-y-1 pl-4">{disclosures.map((disclosure, index) => <li key={index}>{disclosure}</li>)}</ul></QuietDetails> : null}
        </> : null}
      </div>
      {(outcomeSummaryPanel || payrollPanel) && <div className="min-w-0 space-y-4">
        {outcomeSummaryPanel}
        {payrollPanel}
      </div>}
    </div>
  </div>;
}
