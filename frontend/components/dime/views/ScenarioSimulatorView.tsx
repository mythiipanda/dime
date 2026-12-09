"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ds/Button";
import { PageHeader, Panel } from "@/components/ds/Panel";
import { TextField } from "@/components/ds/TextField";
import { SegmentedControl } from "@/components/ds/SegmentedControl";
import PlayerSearch from "@/components/dime/PlayerSearch";
import ScenarioMoveList from "@/components/dime/ScenarioMoveList";
import { MintedLink, copyToClipboard } from "@/components/dime/MintedLink";
import { pinShare, shareLink, fetchOwnedObject, readTokenFor } from "@/lib/objects-client";
import type { ScenarioMove } from "@/lib/capsheet-fixture";
import { mintGroupId, pruneGroups, type MoveGroupsMap } from "@/lib/move-groups";
import { fetchProjection, formatMoney, type ProjectionSeason } from "@/lib/planner";
import { initialTeamParam } from "@/lib/open-in-view";
import { NBA_TEAM_ABBRS } from "@/lib/teams";
import { X } from "lucide-react";
import { scenarioUnitCount, simulateScenario, thresholdDelta, validScenarioPayload, type ScenarioSimulation, type SimulationStep } from "@/lib/scenario-simulator";
import { projectionDisclosures, projectionHasMalformedSeasonRows, projectionSeasons, projectionTruncatedSeasons, projectionWarnings, rosterIssues, stepBadge, stepErrors, stepNotes, tradeEvaluationIsClean, tradeIssues, tradeRows, validationRestrictions } from "@/lib/scenario-step-results";
import { ScenarioWorkspaceWriter } from "@/lib/scenario-workspace-writer";
import { playerHeadshotUrl, teamColor } from "@/lib/team-colors";
import { avatarInitials } from "@/lib/player-initials";
import { DataBar, DataBarScale } from "@/components/ds/DataBar";
import { TeamDot } from "../TeamDot";

const TEAMS = NBA_TEAM_ABBRS;
const BASE_SEASON = "2026-27";
const EXCEPTIONS = ["cap_room", "ntmle", "tmle", "bae", "room_exception", "minimum", "bird"] as const;
const MOVE_TYPES: readonly MoveType[] = ["trade", "signing", "extension", "waive"];
const scenarioFieldClass = "ds-field h-10 w-full px-4 text-ui font-medium text-ink";
const scenarioSearchClass = "[&_.bg-field]:h-10 [&_.bg-field]:border-[color:var(--control-edge)] [&_.bg-field]:bg-surface [&_.bg-field]:px-4 [&_input]:h-10 [&_input]:text-ui [&_input]:font-medium";

type MoveType = "trade" | "signing" | "extension" | "waive";
type SaveState = "idle" | "saving" | "saved" | "error";
type ShareState = { phase: "idle" } | { phase: "working" } | { phase: "ready"; link: string; copied: boolean } | { phase: "error" };

function realignPartnerForTeam(current: string, team: string): string {
  return current === team ? TEAMS.find(code => code !== team)! : current;
}


function FieldLabel({ children }: { children: ReactNode }) {
  return <span className="mb-1.5 flex items-center gap-1.5 text-ui font-semibold text-ink">{children}</span>;
}

function ScenarioFact({ label, children }: { label: string; children: ReactNode }) {
  return <div className="min-w-0"><dt className="text-meta font-semibold uppercase tracking-wide text-ink-3">{label}</dt><dd className="mt-1 flex items-center gap-1.5 text-ui font-semibold text-ink">{children}</dd></div>;
}

function thresholdWords(payroll: number, threshold: number | null | undefined): { text: string; over: boolean } | null {
  const delta = thresholdDelta(payroll, threshold);
  if (delta == null || !Number.isFinite(delta)) return null;
  return { text: delta >= 0 ? `${formatMoney(delta)} below` : `${formatMoney(Math.abs(delta))} over`, over: delta < 0 };
}

function PayrollScaleBar({ payroll, lines, team }: { payroll: number; lines: { cap: number; tax: number; apron1: number; apron2: number }; team: string }) {
  const markers = [
    { label: "Cap", value: lines.cap },
    { label: "Tax", value: lines.tax },
    { label: "Apron 1", value: lines.apron1 },
    { label: "Apron 2", value: lines.apron2 },
  ].filter(marker => Number.isFinite(marker.value) && marker.value > 0);
  const scale = Math.max(payroll, ...markers.map(marker => marker.value)) * 1.04;
  if (!Number.isFinite(scale) || scale <= 0) return null;
  const fill = teamColor(team) ?? "var(--accent)";
  const positioned = markers.map(marker => ({ ...marker, pct: (marker.value / scale) * 100 })).sort((a, b) => a.pct - b.pct);
  return <div className="mt-4">
    <div className="relative h-2 bg-inset" role="img" aria-label={`Payroll ${formatMoney(payroll)} against the cap, tax and apron lines`}>
      <div className="absolute inset-y-0 left-0" style={{ width: `${Math.min(100, (payroll / scale) * 100)}%`, backgroundColor: fill }} />
      {positioned.map(marker => <span key={marker.label} aria-hidden="true" className="absolute top-[-4px] bottom-[-4px] w-px bg-ink-2" style={{ left: `${marker.pct}%` }} />)}
    </div>
    <div className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-2">
      {positioned.map(marker => <div key={marker.label} className="flex items-center gap-1.5 whitespace-nowrap">
        <span aria-hidden="true" className="h-2.5 w-px shrink-0 bg-ink-3" />
        <span className="text-meta font-semibold uppercase tracking-wide text-ink-3">{marker.label}</span>
        <span className="text-meta font-semibold tabular-nums text-ink">{formatMoney(marker.value)}</span>
      </div>)}
    </div>
  </div>;
}

const payrollGrid = "grid grid-cols-[minmax(0,1fr)_72px] items-center gap-x-3 sm:grid-cols-[minmax(0,190px)_minmax(0,1fr)_56px_76px]";

function PayrollHeader({ max }: { max: number }) {
  return <>
    <div className={`${payrollGrid} border-b border-line pb-1.5`} aria-hidden="true">
      <span className="text-meta font-semibold uppercase tracking-wide text-ink-3">Player</span>
      <span className="hidden sm:block" />
      <span className="hidden text-right text-meta font-semibold uppercase tracking-wide text-ink-3 sm:block">Option</span>
      <span className="text-right text-meta font-semibold uppercase tracking-wide text-ink-3">Salary</span>
    </div>
    <div className="hidden grid-cols-[minmax(0,190px)_minmax(0,1fr)_56px_76px] items-center gap-x-3 border-b border-line-soft pb-1 sm:grid" aria-hidden="true">
      <span />
      <DataBarScale domain={[0, max > 0 ? max : 1]} format={formatMoney} className="min-w-0" />
      <span />
      <span />
    </div>
  </>;
}

function PayrollSection({ label }: { label: string }) {
  return <div className="border-b border-line-soft pb-1 pt-2.5"><span className="text-meta font-semibold uppercase tracking-wide text-ink-3">{label}</span></div>;
}

function PayrollRow({ name, amount, max, team, note }: { name: string; amount: number | null; max: number; team: string; note?: string }) {
  return <div className={`${payrollGrid} border-b border-line-soft py-[7px] last:border-b-0`}>
    <span className="flex min-w-0 items-baseline gap-1.5 text-meta text-ink"><span className="truncate">{name}</span>{note ? <span className="shrink-0 text-meta font-semibold uppercase tracking-wide text-ink-3 sm:hidden">{note}</span> : null}</span>
    <DataBar value={amount} domain={[0, max > 0 ? max : 1]} tone="ink" team={team} size="dense" className="hidden min-w-0 self-center sm:flex" trackClassName="h-[5px]" ariaLabel={amount != null ? `${name} salary ${formatMoney(amount)}` : undefined} />
    <span className="hidden truncate text-right text-meta font-semibold uppercase tracking-wide text-ink-3 sm:block">{note ?? ""}</span>
    <span className="text-right text-ui font-semibold tabular-nums text-ink">{amount != null ? formatMoney(amount) : "–"}</span>
  </div>;
}

function HeadshotImg({ id, name, boxClass, fontSize }: { id: number | undefined; name: string; boxClass: string; fontSize: string }) {
  const url = id != null ? playerHeadshotUrl(id) : null;
  const [failed, setFailed] = useState(false);
  if (!url || failed) {
    return <span aria-hidden="true" className={`flex shrink-0 items-center justify-center self-center rounded-full bg-inset font-bold text-ink-3 ${boxClass}`} style={{ fontSize }}>{avatarInitials(name)}</span>;
  }
  return <img src={url} alt="" loading="lazy" className={`shrink-0 self-center rounded-full bg-inset object-cover ${boxClass}`} onError={() => setFailed(true)} />;
}

function PlayerChip({ name, id, onRemove }: { name: string; id?: number; onRemove: () => void }) {
  return <span className="inline-flex items-center gap-1.5 rounded-[var(--radius-chip)] border border-line-soft bg-surface py-0.5 pl-1 pr-2 text-meta text-ink">
    <HeadshotImg id={id} name={name} boxClass="size-5" fontSize="8px" />
    {name}
    <button type="button" aria-label={`Remove ${name}`} className="text-ink-3 hover:text-ink" onClick={onRemove}><X size={12} aria-hidden="true" /></button>
  </span>;
}

function moneyText(value: unknown): string {
  return typeof value === "number" && Number.isFinite(value) ? formatMoney(value) : "–";
}

function capRoomText(value: unknown): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "–";
  return value < 0 ? `${formatMoney(Math.abs(value))} over` : formatMoney(value);
}

function seasonPayroll(season: ProjectionSeason): number {
  return typeof season.pay_after === "number" ? season.pay_after : NaN;
}

function seasonThresholdWords(season: ProjectionSeason, threshold: number | null | undefined) {
  return thresholdWords(seasonPayroll(season), threshold);
}

function seasonThresholdText(season: ProjectionSeason, threshold: number | null | undefined): string {
  return seasonThresholdWords(season, threshold)?.text ?? "–";
}

function seasonThresholdTone(season: ProjectionSeason, threshold: number | null | undefined, overTone = "text-ink"): string {
  const words = seasonThresholdWords(season, threshold);
  if (!words) return "text-ink-3";
  return words.over ? overTone : "text-ink";
}

function seasonLinesLabel(season: ProjectionSeason): string {
  return season.lines ? (season.lines_projected ? "projected lines" : "official lines") : "lines not projected";
}

function seasonLabel(season: ProjectionSeason): string {
  return typeof season.season === "string" && season.season ? season.season : "Season unavailable";
}

type ProjectionMetric = {
  label: string;
  value: (season: ProjectionSeason) => string;
  tone?: (season: ProjectionSeason) => string;
};

function QualifiedAmount({ text }: { text: string }) {
  const splitAt = text.lastIndexOf(" ");
  const qualifier = splitAt >= 0 ? text.slice(splitAt + 1) : "";
  if (qualifier !== "over" && qualifier !== "below") return <>{text}</>;
  const amount = text.slice(0, splitAt);
  return <span className="inline-flex items-baseline justify-end gap-1.5">
    <span className="font-semibold">{amount}</span>
    <span className="w-9 shrink-0 text-left lowercase font-normal text-ink-3">{qualifier}</span>
  </span>;
}

type SeasonNotice = { key: string; text: string; tone: string };
type ValidationCheckRow = { key: string; label: string; tone: "red" | "orange" | "neutral"; text: string; alert?: boolean };

function projectionSeasonNotices(season: ProjectionSeason, index: number): SeasonNotice[] {
  const label = seasonLabel(season);
  const notices: SeasonNotice[] = [];
  const hardCap = typeof season.hard_cap === "string" ? season.hard_cap : "";
  const hardCapViolation = typeof season.hard_cap_violation === "string" ? season.hard_cap_violation : "";
  if (hardCap) notices.push({ key: `${index}-hard-cap`, text: `${label}: hard-capped at the ${hardCap.replace(/_/g, " ")}`, tone: "text-orange" });
  if (hardCapViolation) notices.push({ key: `${index}-hard-cap-violation`, text: `${label}: ${hardCapViolation}`, tone: "text-red" });
  rosterIssues(season).forEach((issue, issueIndex) => notices.push({ key: `${index}-roster-${issueIndex}`, text: `${label}: ${issue}`, tone: "text-red" }));
  return notices;
}

function consolidateSeasonNotices(notices: SeasonNotice[]): SeasonNotice[] {
  const groups = new Map<string, SeasonNotice & { labels: string[] }>();
  const out: SeasonNotice[] = [];
  notices.forEach(notice => {
    const sep = notice.text.indexOf(": ");
    if (sep <= 0) {
      out.push(notice);
      return;
    }
    const label = notice.text.slice(0, sep);
    const body = notice.text.slice(sep + 2);
    const groupKey = `${notice.tone}|${body}`;
    const existing = groups.get(groupKey);
    if (existing) {
      existing.labels.push(label);
      existing.text = `${existing.labels.join(", ")}: ${body}`;
      return;
    }
    const entry: SeasonNotice & { labels: string[] } = { ...notice, labels: [label] };
    groups.set(groupKey, entry);
    out.push(entry);
  });
  return out;
}

function ScenarioProjectionMatrix({ seasons }: { seasons: ProjectionSeason[] }) {
  const metrics: ProjectionMetric[] = [
    { label: "Cap room", value: season => capRoomText(season.cap_room), tone: season => typeof season.cap_room !== "number" || !Number.isFinite(season.cap_room) ? "text-ink-3" : "text-ink"},
    { label: "Luxury tax line", value: season => seasonThresholdText(season, season.lines?.tax), tone: season => seasonThresholdTone(season, season.lines?.tax)},
    { label: "First apron", value: season => seasonThresholdText(season, season.lines?.apron1), tone: season => seasonThresholdTone(season, season.lines?.apron1, "text-orange")},
    { label: "Second apron", value: season => seasonThresholdText(season, season.lines?.apron2), tone: season => seasonThresholdTone(season, season.lines?.apron2, "text-orange")},
  ];
  return <div className="mt-3">
    <div className="overflow-x-auto overscroll-x-contain focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent-ink" role="region" aria-label="Multi-year projection" tabIndex={0}>
      <table className="w-full min-w-[640px] table-fixed border-collapse text-meta">
        <thead>
          <tr>
            <th scope="col" className="sticky left-0 z-20 w-28 border-b border-r border-line-strong bg-surface px-3 pb-2 pt-2.5 text-left align-bottom font-semibold text-ink-3">Season</th>
            <th scope="col" className="w-20 border-b border-line-strong px-2 pb-2 pt-2.5 text-right align-bottom font-semibold leading-tight text-balance text-ink-3">Payroll</th>
            {metrics.map(metric => <th key={metric.label} scope="col" className="border-b border-line-strong px-2 pb-2 pt-2.5 text-right align-bottom font-semibold leading-tight text-balance text-ink-3">{metric.label}</th>)}
            <th scope="col" className="w-16 border-b border-line-strong px-1.5 pb-2 pt-2.5 text-right align-bottom font-semibold leading-tight text-balance text-ink-3">Roster slots</th>
          </tr>
        </thead>
        <tbody>
          {seasons.map((season, seasonIndex) => {
            const hasLines = Boolean(season.lines);
            const rosterAvailable = typeof season.roster_after === "number" && Number.isFinite(season.roster_after);
            return <tr key={`${seasonLabel(season)}-${seasonIndex}`}>
              <th scope="row" className="sticky left-0 z-10 border-t border-r border-line bg-surface px-3 py-2 text-left align-middle">
                <span className="block font-head text-ui font-semibold tracking-[-0.01em] text-ink">{seasonLabel(season)}</span>
                <span className="mt-0.5 block whitespace-nowrap text-meta text-ink-3">{seasonLinesLabel(season)}</span>
              </th>
              <td className="whitespace-nowrap border-t border-line px-2 py-2 text-right align-middle font-head text-ui font-semibold tabular-nums tracking-[-0.01em] text-ink"><QualifiedAmount text={moneyText(season.pay_after)} /></td>
              {hasLines ? metrics.map(metric => {
                const tone = metric.tone?.(season) ?? "text-ink-2";
                return <td key={metric.label} className={`whitespace-nowrap border-t border-line px-2 py-2 text-right align-middle tabular-nums ${tone}`}><QualifiedAmount text={metric.value(season)} /></td>;
              }) : metrics.map(metric => <td key={metric.label} className="whitespace-nowrap border-t border-line px-2 py-2 text-right align-middle tabular-nums text-ink-3">–</td>)}
              <td className={`whitespace-nowrap border-t border-line px-1.5 py-2 text-right align-middle tabular-nums ${rosterAvailable ? "text-ink" : "text-ink-3"}`}>{rosterAvailable ? String(season.roster_after) : "–"}</td>
            </tr>;
          })}
        </tbody>
      </table>
    </div>
  </div>;
}

const HEADLINE_VERBS: Record<string, string[]> = { trade: ["trade"], signing: ["sign", "signing"], extension: ["extend", "extension"], waive: ["waive"] };

function headlineText(label: string, kind: string): string {
  let text = label.trim();
  const lower = text.toLowerCase();
  for (const verb of HEADLINE_VERBS[kind] ?? []) {
    if (lower.startsWith(`${verb} `)) {
      text = text.slice(verb.length + 1);
      break;
    }
  }
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function Headline({ text, playerIds }: { text: string; playerIds: Record<string, number> }) {
  const names = Object.keys(playerIds).filter(name => text.includes(name)).sort((a, b) => b.length - a.length);
  if (!names.length) return <>{text}</>;
  const parts: ReactNode[] = [];
  let rest = text;
  let key = 0;
  while (rest.length) {
    const hit = names.map(name => ({ name, at: rest.indexOf(name) })).filter(candidate => candidate.at >= 0).sort((a, b) => a.at - b.at)[0];
    if (!hit) {
      parts.push(rest);
      break;
    }
    if (hit.at > 0) parts.push(rest.slice(0, hit.at));
    parts.push(<span key={key++} className="inline-flex items-center gap-1.5 align-baseline">
      <HeadshotImg id={playerIds[hit.name]} name={hit.name} boxClass="size-[1.15em]" fontSize="0.42em" />
      <span style={primaryEntityTextStyle}>{hit.name}</span>
    </span>);
    rest = rest.slice(hit.at + hit.name.length);
  }
  return <>{parts}</>;
}

function tradeSides(text: string): { outgoing: string[]; incoming: string[] } | null {
  const at = text.indexOf(" for ");
  if (at <= 0 || text.indexOf(" for ", at + 1) >= 0) return null;
  const splitNames = (side: string) => side.split(", ").map(name => name.trim()).filter(Boolean);
  const outgoing = splitNames(text.slice(0, at));
  const incoming = splitNames(text.slice(at + 5));
  return outgoing.length && incoming.length ? { outgoing, incoming } : null;
}

const primaryEntityTextStyle = { letterSpacing: "0", wordSpacing: "0.22em" } as const;
const actionWordTextStyle = { wordSpacing: "0.16em" } as const;

function PlayerIdentity({ name, id }: { name: string; id?: number }) {
  return <span className="inline-flex items-center gap-2">
    <HeadshotImg id={id} name={name} boxClass="size-8" fontSize="10px" />
    <span className="whitespace-nowrap font-head text-body font-bold text-ink" style={primaryEntityTextStyle}>{name}</span>
  </span>;
}

function PlayerSide({ names, playerIds }: { names: string[]; playerIds: Record<string, number> }) {
  return <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1.5">
    {names.map(name => <PlayerIdentity key={name} name={name} id={playerIds[name]} />)}
  </span>;
}

function ScenarioEvaluationCard({ step, playerIds }: { step: SimulationStep; playerIds: Record<string, number> }) {
  const errors = stepErrors(step);
  const badge = stepBadge(step);
  const restrictions = validationRestrictions(step).filter(restriction => restriction.status !== "not triggered");
  const trade = step.trade_legality;
  const rows = tradeRows(trade);
  const issues = tradeIssues(trade);
  const tradeClean = tradeEvaluationIsClean(trade);
  const seasons = projectionSeasons(step);
  const warnings = projectionWarnings(step);
  const disclosures = projectionDisclosures(step);
  const truncatedSeasons = projectionTruncatedSeasons(step);
  const malformedSeasonRows = projectionHasMalformedSeasonRows(step);
  const moveNumber = typeof step.index === "number" && Number.isFinite(step.index) ? step.index + 1 : "?";
  const stepKind = typeof step.kind === "string" && step.kind ? step.kind : "move";
  const stepLabel = typeof step.label === "string" && step.label ? step.label : "Evaluation details unavailable";
  const evaluationDate = typeof trade?.meta?.evaluation_date === "string" ? trade.meta.evaluation_date : null;
  const tradeError = typeof trade?.error === "string" ? trade.error : null;
  const needsAttention = badge.label === "needs attention";
  const baselineOutcome = trade ? `${tradeClean ? "Legal" : "Prohibited or incomplete"} at the league baseline` : "Legality unavailable; this transaction is not fully evaluated.";
  const checks: ValidationCheckRow[] = [];
  if (tradeError) checks.push({ key: "trade-error", label: "Error", tone: "red", text: tradeError, alert: true });
  issues.forEach((issue, index) => checks.push({ key: `issue-${index}`, label: "Violation", tone: "red", text: issue, alert: true }));
  errors.forEach((error, index) => checks.push({ key: `error-${index}`, label: "Error", tone: "red", text: error, alert: true }));
  consolidateSeasonNotices(seasons.flatMap((season, index) => projectionSeasonNotices(season, index))).forEach(notice => checks.push({ key: notice.key, label: notice.key.includes("roster") ? "Roster" : "Hard cap", tone: notice.tone === "text-red" ? "red" : "orange", text: notice.text, alert: notice.tone === "text-red" && !notice.key.includes("roster") }));
  restrictions.forEach((restriction, index) => checks.push({ key: `restriction-${index}`, label: "Restriction", tone: "orange", text: `${restriction.threshold}: ${restriction.rule}` }));
  stepNotes(step).forEach((note, index) => checks.push({ key: `note-${index}`, label: "Note", tone: "neutral", text: note }));
  const uniqueChecks = checks.filter((check, index) => checks.findIndex(other => other.text === check.text && other.label === check.label) === index);
  const toneRank = (tone: ValidationCheckRow["tone"]) => tone === "red" ? 0 : tone === "orange" ? 1 : 2;
  const orderedChecks = [...uniqueChecks].sort((a, b) => toneRank(a.tone) - toneRank(b.tone));
  const visibleChecks = orderedChecks.slice(0, 4);
  const overflowChecks = orderedChecks.slice(4);
  const redCount = uniqueChecks.filter(check => check.tone === "red").length;
  const orangeCount = uniqueChecks.filter(check => check.tone === "orange").length;
  const neutralCount = uniqueChecks.length - redCount - orangeCount;
  const counts: { count: number; label: string; numeralTone: string }[] = [];
  if (redCount) counts.push({ count: redCount, label: redCount === 1 ? "violation" : "violations", numeralTone: "text-red" });
  if (orangeCount) counts.push({ count: orangeCount, label: orangeCount === 1 ? "restriction" : "restrictions", numeralTone: "text-orange" });
  if (neutralCount) counts.push({ count: neutralCount, label: neutralCount === 1 ? "note" : "notes", numeralTone: "text-ink-2" });
  const verdictLabel = needsAttention ? "Needs attention" : "Evaluated";
  const verdictTone = !needsAttention ? "text-green" : redCount ? "text-red" : "text-orange";
  const checkDot = (check: ValidationCheckRow) => check.tone === "red" ? "bg-red" : check.tone === "orange" ? "bg-orange" : "bg-ink-3";
  const checkRow = (check: ValidationCheckRow) => <li key={check.key} role={check.alert ? "alert" : undefined} className="flex gap-2 py-1.5">
    <span aria-hidden="true" className={`mt-[5px] size-1.5 shrink-0 rounded-full ${checkDot(check)}`} />
    <span className="min-w-0 text-meta leading-[1.45] text-ink-2">{check.text}</span>
  </li>;
  const headline = headlineText(stepLabel, stepKind);
  const sides = stepKind === "trade" ? tradeSides(headline) : null;
  return <article className="rounded-xl border border-line-soft bg-surface p-4">
    <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
      <h3 className="flex min-w-0 w-full flex-wrap items-center gap-x-2.5 gap-y-1.5 leading-tight text-ink">
        {sides ? <>
          <PlayerSide names={sides.outgoing} playerIds={playerIds} />
          <span className="shrink-0 text-meta font-semibold uppercase tracking-wide text-ink-3">for</span>
          <PlayerSide names={sides.incoming} playerIds={playerIds} />
        </> : <span className="min-w-0 font-head text-body font-bold tracking-tight"><Headline text={headline} playerIds={playerIds} /></span>}
        <span className="ml-auto shrink-0 self-center text-meta font-semibold uppercase tracking-wide text-ink-3">Move {moveNumber} · {stepKind}</span>
      </h3>
    </div>
    <section aria-label="Validation" className="mt-4 border-y border-line-soft py-3">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
        <div className="min-w-0">
          <p className={`flex items-center gap-2 text-ui font-semibold leading-tight ${verdictTone}`}><span aria-hidden="true" className="inline-block size-1.5 shrink-0 rounded-full bg-current" />{verdictLabel}</p>
          {(trade || step.kind === "trade") && <p className={`mt-1 text-meta font-semibold ${trade && !tradeClean ? "text-red" : trade ? "text-ink-2" : "text-ink-3"}`}>{baselineOutcome}</p>}
        </div>
        {counts.length ? <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-1">
          {counts.map(entry => <span key={entry.label} className="flex items-baseline gap-1.5 whitespace-nowrap">
            <span className={`font-head text-ui font-bold tabular-nums leading-none ${entry.numeralTone}`}>{entry.count}</span>
            <span className="text-meta font-semibold text-ink-2">{entry.label}</span>
          </span>)}
        </div> : null}
      </div>
      {uniqueChecks.length ? <>
        <ul className="mt-3 divide-y divide-line-soft border-t border-line-soft">
          {visibleChecks.map(checkRow)}
        </ul>
        {overflowChecks.length ? <details>
          <summary className="cursor-pointer list-none py-1.5 text-meta font-semibold text-ink-2 [&::-webkit-details-marker]:hidden">Show {overflowChecks.length} more</summary>
          <ul className="divide-y divide-line-soft border-y border-line-soft">
            {overflowChecks.map(checkRow)}
          </ul>
        </details> : null}
      </> : null}
    </section>
    {seasons.length ? <ScenarioProjectionMatrix seasons={seasons} /> : <p className="mt-3 text-meta text-red">Multi-year projection unavailable for this step.</p>}
    {trade && rows.length ? <details className="mt-3 border-t border-line-soft text-meta text-ink-3"><summary className="cursor-pointer py-2.5 font-bold text-ink-2">Two-team legality detail</summary><div className="pb-3">
      <p className="leading-[1.45]">Baseline check: earlier scenario moves are not included in this two-team legality result. The ordered cap validation and projection do carry them.</p>
      {evaluationDate && <p className="mt-1">Evaluation date: {evaluationDate}</p>}
      <div className="mt-2 space-y-1">
        {rows.map((row, index) => {
          const rowIssues = Array.isArray(row.issues) ? row.issues.filter(issue => typeof issue === "string") : [];
          const hardCap = typeof row.hard_cap === "string" && row.hard_cap ? ` · hard-capped at ${row.hard_cap}` : "";
          return <p key={`${row.team}-${index}`} className="text-ink-2">{row.team}: {row.matching_ok ? "salary matching passes" : "salary matching fails"}{hardCap}{rowIssues.length ? ` · ${rowIssues.join("; ")}` : ""}</p>;
        })}
      </div>
    </div></details> : null}
    {truncatedSeasons.length ? <p className="mt-2 text-meta font-bold leading-[1.45] text-orange">Projection is partial: warehouse salary coverage omits {truncatedSeasons.join(", ")}.</p> : null}
    {malformedSeasonRows ? <p role="alert" className="mt-2 text-meta font-bold leading-[1.45] text-red">The projection returned incomplete season data; this step is not fully evaluated.</p> : null}
    {warnings.map(warning => <p key={warning} className="mt-2 text-meta leading-[1.45] text-orange">{warning}</p>)}
    {disclosures.length ? <details className="mt-3 border-t border-line-soft text-meta text-ink-3"><summary className="cursor-pointer py-2.5 font-bold text-ink-2">Projection method disclosures</summary><ul className="mb-3 list-disc space-y-1 pl-4">{disclosures.map((disclosure, index) => <li key={index} className="leading-[1.45]">{disclosure}</li>)}</ul></details> : null}
  </article>;
}

function describeMove(move: ScenarioMove): string {
  if (move.kind === "extend") return `extend ${move.player ?? "player"} · ${move.years ?? 1}yr from ${formatMoney(move.first_year_amount ?? 0)}`;
  if (move.kind === "signing") return `sign ${move.player ?? "free agent"} · ${formatMoney(move.amount ?? 0)} · ${String(move.exception ?? "cap room").replace(/_/g, " ")}`;
  if (move.kind === "trade_out") return `send ${move.player ?? "player"}`;
  if (move.kind === "trade_in") return `receive ${move.player ?? "player"}`;
  if (move.kind === "waive") return `waive ${move.player ?? "player"}${move.stretch ? " · stretch provision" : ""}`;
  return `${move.kind} ${move.player ?? move.label ?? ""}`.trim();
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
  const simulationSeq = useRef(0);
  const saveSeq = useRef(0);
  const unitCount = useMemo(() => scenarioUnitCount(moves), [moves]);

  const rememberPlayer = useCallback((picked: { id: number; full_name: string }) => {
    setPlayerIds(current => current[picked.full_name] != null ? current : { ...current, [picked.full_name]: picked.id });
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
      setEvaluationDate(payload.evaluation_date ?? "");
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
    void fetchProjection(team, BASE_SEASON, []).then(result => {
      if (cancelled) return;
      const season = Array.isArray(result?.seasons) ? result.seasons.find(entry => entry && typeof entry === "object" && !Array.isArray(entry) && entry.season === BASE_SEASON) ?? result.seasons[0] : null;
      setBaseline(season && typeof season === "object" && !Array.isArray(season) ? season : null);
    });
    return () => { cancelled = true; };
  }, [hydrated, team]);

  function changeTeam(nextTeam: string) {
    setTeam(nextTeam);
    setPartner(current => realignPartnerForTeam(current, nextTeam));
  }

  function addMove() {
    setFormError(null);
    if (unitCount >= 3) {
      setFormError("This simulator evaluates at most three sequential transactions. Remove or reorder an existing move first.");
      return;
    }
    if (moveType === "trade") {
      const out = outgoing;
      const inn = incoming;
      if (!out.length || !inn.length) {
        setFormError("A trade needs at least one outgoing and one incoming player.");
        return;
      }
      if (partner === team) {
        setFormError("Choose a different partner team.");
        return;
      }
      const group = mintGroupId();
      const tradeMoves: ScenarioMove[] = [
        ...out.map(name => ({ kind: "trade_out" as const, player: name, group })),
        ...inn.map(name => ({ kind: "trade_in" as const, player: name, group })),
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
    if (!name) {
      setFormError("Enter the player's full name as shown in Dime.");
      return;
    }
    if (moveType === "waive") {
      applyMoves([...moves, { kind: "waive", player: name, stretch }]);
      setFormOpen(false);
      setPlayer("");
      return;
    }
    const dollars = Number(amount) * 1_000_000;
    const contractYears = Number(years);
    if (!Number.isFinite(dollars) || dollars <= 0 || !Number.isInteger(contractYears) || contractYears < 1 || contractYears > 5) {
      setFormError("Enter a positive salary in millions and a whole contract length from one to five years.");
      return;
    }
    const serviceYears = Number(service);
    if (moveType === "signing" && (!service.trim() || !Number.isInteger(serviceYears) || serviceYears < 0)) {
      setFormError("Enter a whole number of years of service of zero or more.");
      return;
    }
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
  const draftReady = canAdd && (moveType === "trade"
    ? outgoing.length > 0 && incoming.length > 0
    : moveType === "waive"
      ? Boolean(player)
      : Boolean(player) && Number(amount) > 0);
  const basePayroll = baseline && Number.isFinite(baseline.pay_before) ? baseline.pay_before : null;
  const baseLines = baseline?.lines ?? null;
  const baseRoster = baseline && Number.isFinite(baseline.roster_before) ? baseline.roster_before : null;
  const baseTax = basePayroll != null ? thresholdWords(basePayroll, baseLines?.tax) : null;
  const baseApron = basePayroll != null ? thresholdWords(basePayroll, baseLines?.apron1) : null;
  const disclosures = Array.isArray(simulation?.disclosures) ? simulation.disclosures.filter(disclosure => typeof disclosure === "string") : [];
  const rosterPlayers = baseline && Array.isArray(baseline.players) ? baseline.players.filter(entry => entry && Number.isFinite(entry.salary)).slice().sort((a, b) => b.salary - a.salary) : [];
  const rosterMax = rosterPlayers.length ? rosterPlayers[0].salary : 0;
  const capHolds = baseline && Array.isArray(baseline.cap_hold_details) ? baseline.cap_hold_details.filter(hold => hold && typeof hold === "object") : [];
  const deadMoneyPlayers = baseline && Array.isArray(baseline.dead_money_players) ? baseline.dead_money_players.filter(entry => entry && typeof entry === "object") : [];
  const formCollapsed = moves.length > 0 && !formOpen;
  return <div className="mx-auto w-full max-w-[1180px] px-4 py-5" style={{ wordSpacing: "0.1em" }}>
    <PageHeader title="Multi-move scenario simulator" actions={<div className="flex items-center gap-2.5 rounded-[var(--radius-chip)] border border-line-soft bg-surface py-1 pl-3 pr-1.5"><span className="flex items-center gap-1.5 text-meta text-ink-3"><span aria-hidden="true" className={`inline-block size-1.5 rounded-full ${saveState === "error" ? "bg-red" : saveState === "saving" || saveState === "saved" || objectId ? "bg-accent" : "bg-line-strong"}`} />{saveState === "saving" ? "Saving…" : saveState === "saved" || objectId && saveState !== "error" ? "Saved" : saveState === "error" ? "Save failed" : "Draft"}</span><Button variant="quiet" size="sm" onClick={makeShare} disabled={!objectId || saveState === "saving" || share.phase === "working"}>{share.phase === "working" ? "Sharing…" : "Share"}</Button></div>} />
    {loadError && <p role="alert" className="mb-3 rounded-control bg-red/10 px-3 py-2 text-meta text-red">{loadError}</p>}
    {share.phase === "ready" && <div className="mb-3"><MintedLink link={share.link} copied={share.copied} onCopy={link => copyToClipboard(link, () => setShare(current => current.phase === "ready" ? { ...current, copied: true } : current))} note="Snapshot link" /></div>}
    {share.phase === "error" && <p role="alert" className="mb-3 rounded-control bg-red/10 px-3 py-2 text-meta text-red">The share link could not be created. Your scenario is unchanged; try again.</p>}
    <div className="grid gap-4 xl:grid-cols-[420px_minmax(0,1fr)]">
      <div className="min-w-0 space-y-4">
        {moves.length ? <Panel title="Ordered moves" description={`${unitCount} of 3 transactions`}>
          <div className="space-y-2"><ScenarioMoveList moves={moves} groups={groups} labels={{ describe: describeMove }} onChange={next => applyMoves(next)} reorderable numbered /></div>
        </Panel> : null}
        {formCollapsed ? <div className="flex items-center gap-2.5 rounded-xl border border-line-soft bg-surface px-4 py-2.5">
          <TeamDot team={team} />
          <span className="text-ui font-semibold text-ink">{team}</span>
          <span className="text-meta text-ink-3">{BASE_SEASON}</span>
          {canAdd ? <Button variant="secondary" size="sm" className="ml-auto font-semibold" onClick={() => setFormOpen(true)}>Add move {unitCount + 1} of 3</Button> : <span className="ml-auto text-meta font-semibold text-ink-3">Sequence full</span>}
        </div> : null}
        <div hidden={formCollapsed}>
        <Panel title="Build the sequence">
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <label className="block"><FieldLabel><TeamDot team={team} />Team</FieldLabel><select className={scenarioFieldClass} value={team} onChange={event => changeTeam(event.target.value)}>{TEAMS.map(code => <option key={code} value={code}>{code}</option>)}</select></label>
              <label className="block"><FieldLabel>Evaluation date</FieldLabel><TextField className={scenarioFieldClass} type="date" value={evaluationDate} onChange={event => setEvaluationDate(event.target.value)} /></label>
            </div>
            <div>
              <FieldLabel>Move type</FieldLabel>
              <SegmentedControl options={MOVE_TYPES} value={moveType} onChange={setMoveType} label="Move type" labels={{ trade: "Trade", signing: "Sign", extension: "Extend", waive: "Waive" }} className="grid w-full grid-cols-2 sm:grid-cols-4 [&_button]:min-h-10 [&_button]:text-ui" />
            </div>
            {moveType === "trade" && <label className="flex items-center gap-3"><span className="flex shrink-0 items-center gap-1.5 text-ui font-semibold text-ink"><TeamDot team={partner} />Partner</span><select className={`${scenarioFieldClass} flex-1`} value={partner} onChange={event => setPartner(event.target.value)}>{TEAMS.filter(code => code !== team).map(code => <option key={code} value={code}>{code}</option>)}</select></label>}
            {moveType === "trade" && <div className="space-y-3">
              <div>
                <FieldLabel><TeamDot team={team} />Players {team} sends</FieldLabel>
                {outgoing.length ? <div className="mb-1.5 flex flex-wrap gap-1.5">{outgoing.map(name => <PlayerChip key={name} name={name} id={playerIds[name]} onRemove={() => setOutgoing(current => current.filter(item => item !== name))} />)}</div> : null}
                <div className={scenarioSearchClass}><PlayerSearch key={`scenario-outgoing-${tradeDraftReset}`} id="scenario-outgoing-search" wide placeholder="Search a player to send…" onPick={picked => { rememberPlayer(picked); setOutgoing(current => current.includes(picked.full_name) ? current : [...current, picked.full_name]); }} /></div>
              </div>
              <div>
                <FieldLabel><TeamDot team={partner} />Players {team} receives</FieldLabel>
                {incoming.length ? <div className="mb-1.5 flex flex-wrap gap-1.5">{incoming.map(name => <PlayerChip key={name} name={name} id={playerIds[name]} onRemove={() => setIncoming(current => current.filter(item => item !== name))} />)}</div> : null}
                <div className={scenarioSearchClass}><PlayerSearch key={`scenario-incoming-${tradeDraftReset}`} id="scenario-incoming-search" wide placeholder="Search a player to receive…" onPick={picked => { rememberPlayer(picked); setIncoming(current => current.includes(picked.full_name) ? current : [...current, picked.full_name]); }} /></div>
              </div>
            </div>}
            {moveType !== "trade" && <div className="space-y-3">
              <div>
                <FieldLabel>Player</FieldLabel>
                {player ? <div className="mb-1.5 flex flex-wrap gap-1.5"><PlayerChip name={player} id={playerIds[player]} onRemove={() => setPlayer("")} /></div> : null}
                {!player ? <div className={scenarioSearchClass}><PlayerSearch id="scenario-player-search" wide placeholder="Search a player…" onPick={picked => { rememberPlayer(picked); setPlayer(picked.full_name); }} /></div> : null}
              </div>
              {moveType !== "waive" && <div className="grid grid-cols-2 gap-2">
                <label className="block"><FieldLabel>{moveType === "signing" ? "Year-one salary ($M)" : "Extension year-one salary ($M)"}</FieldLabel><TextField className={scenarioFieldClass} inputMode="decimal" value={amount} onChange={event => setAmount(event.target.value)} placeholder="30.0" /></label>
                <label className="block"><FieldLabel>Years</FieldLabel><select className={scenarioFieldClass} value={years} onChange={event => setYears(event.target.value)}>{[1, 2, 3, 4, 5].map(year => <option key={year} value={year}>{year}</option>)}</select></label>
              </div>}
              {moveType === "signing" && <div className="grid grid-cols-2 gap-2">
                <label className="block"><FieldLabel>Mechanism</FieldLabel><select className={scenarioFieldClass} value={exception} onChange={event => setException(event.target.value)}>{EXCEPTIONS.map(value => <option key={value} value={value}>{value.replace(/_/g, " ")}</option>)}</select></label>
                <label className="block"><FieldLabel>Years of service</FieldLabel><TextField className={scenarioFieldClass} inputMode="numeric" value={service} onChange={event => setService(event.target.value)} /></label>
              </div>}
              {moveType === "waive" && <label className="flex items-center gap-2 text-meta font-bold text-ink-2"><input type="checkbox" checked={stretch} onChange={event => setStretch(event.target.checked)} />Use stretch provision when eligible</label>}
            </div>}
            {formError && <p role="alert" className="rounded-control bg-red/10 px-2 py-1.5 text-meta leading-[1.45] text-red">{formError}</p>}
            <div className={draftReady ? "border-t border-line-soft pt-2.5" : "pt-1"}>
              <Button variant={draftReady ? "accent" : "secondary"} size="md" className="w-full rounded-control font-semibold disabled:opacity-45" style={actionWordTextStyle} onClick={addMove} disabled={!canAdd}>{canAdd ? `Add move ${unitCount + 1} of 3` : "Sequence full - 3 of 3"}</Button>
            </div>
          </div>
        </Panel>
        </div>
        {!moves.length ? <Panel title="Baseline cap position"><div><div className="flex items-center gap-2 border-b border-line-soft pb-2.5"><TeamDot team={team} /><span className="text-ui font-semibold text-ink">{team}</span><span className="text-meta text-ink-3">{BASE_SEASON}</span><span className="ml-auto text-meta text-ink-3">Sequence <span className="font-semibold tabular-nums text-ink-2">{unitCount}/3</span></span></div><dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3"><ScenarioFact label="Roster">{baseRoster != null ? <span className="tabular-nums">{baseRoster} players</span> : <span className="tabular-nums text-ink-3">–</span>}</ScenarioFact><ScenarioFact label="Cap hit">{basePayroll != null ? <span className="tabular-nums">{formatMoney(basePayroll)}</span> : <span className="tabular-nums text-ink-3">–</span>}</ScenarioFact><ScenarioFact label="Tax line">{baseTax ? <span className="tabular-nums">{baseTax.text}</span> : <span className="tabular-nums text-ink-3">–</span>}</ScenarioFact><ScenarioFact label="Apron room">{baseApron ? <span className={`tabular-nums ${baseApron.over ? "text-orange" : ""}`}>{baseApron.text}</span> : <span className="tabular-nums text-ink-3">–</span>}</ScenarioFact></dl>{basePayroll != null && baseLines ? <PayrollScaleBar payroll={basePayroll} lines={baseLines} team={team} /> : null}</div></Panel> : null}
              </div>
      <div className="min-w-0 space-y-3">
        {simulationState === "loading" && <p role="status" className="rounded-control bg-surface px-3 py-2 text-meta text-ink-2 shadow-hairline">Recalculating…</p>}
        {simulationState === "error" && <p role="alert" className="rounded-control bg-red/10 px-3 py-2 text-meta text-red">This scenario could not be evaluated right now. Your moves are unchanged; try again shortly.</p>}
        {simulation?.ok === false && <p role="alert" className="rounded-control bg-red/10 px-3 py-2 text-meta text-red">{simulation.error ?? "Scenario simulation failed."}</p>}
        {!moves.length && (rosterPlayers.length || capHolds.length || deadMoneyPlayers.length) ? <Panel title="Payroll breakdown">
          {rosterPlayers.length ? <div>
            <PayrollHeader max={rosterMax} />
            {rosterPlayers.map(entry => <PayrollRow key={entry.player} name={entry.player} amount={entry.salary} max={rosterMax} team={team} note={entry.option === "none" || entry.option == null ? undefined : entry.option} />)}
            {capHolds.length ? <><PayrollSection label="Cap holds" />{capHolds.map(hold => <PayrollRow key={`hold-${hold.player}`} name={hold.player} amount={hold.amount} max={rosterMax} team={team} note={hold.fa_type ? String(hold.fa_type).replace(/_/g, " ") : undefined} />)}</> : null}
            {deadMoneyPlayers.length ? <><PayrollSection label="Dead money" />{deadMoneyPlayers.map(entry => <PayrollRow key={`dead-${entry.player}`} name={entry.player} amount={entry.salary} max={rosterMax} team={team} />)}</> : null}
          </div> : null}
          {!rosterPlayers.length && (capHolds.length || deadMoneyPlayers.length) ? <div>
            <PayrollHeader max={rosterMax} />
            {capHolds.length ? <><PayrollSection label="Cap holds" />{capHolds.map(hold => <PayrollRow key={`hold-${hold.player}`} name={hold.player} amount={hold.amount} max={rosterMax} team={team} note={hold.fa_type ? String(hold.fa_type).replace(/_/g, " ") : undefined} />)}</> : null}
            {deadMoneyPlayers.length ? <><PayrollSection label="Dead money" />{deadMoneyPlayers.map(entry => <PayrollRow key={`dead-${entry.player}`} name={entry.player} amount={entry.salary} max={rosterMax} team={team} />)}</> : null}
          </div> : null}
        </Panel> : null}
        {simulation?.steps.map(step => <ScenarioEvaluationCard key={`${step.index}-${step.move_indices.join(".")}`} step={step} playerIds={playerIds} />)}
        {disclosures.length ? <details className="rounded-control bg-surface px-3 py-2 text-meta text-ink-3 shadow-hairline"><summary className="cursor-pointer font-bold text-ink-2">Evaluation basis and disclosures</summary><ul className="mt-2 list-disc space-y-1 pl-4">{disclosures.map(disclosure => <li key={disclosure}>{disclosure}</li>)}</ul></details> : null}
      </div>
    </div>
  </div>;
}
