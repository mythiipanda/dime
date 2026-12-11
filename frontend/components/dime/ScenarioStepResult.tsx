"use client";

import type { ProjectionSeason } from "@/lib/planner";
import { formatMoneyCompact } from "@/lib/money";
import { projectionDisclosures, projectionHasMalformedSeasonRows, projectionSeasons, projectionTruncatedSeasons, projectionWarnings, rosterIssues, stepBadge, stepErrors, stepNotes, tradeEvaluationIsClean, tradeIssues, tradeRows, validationRestrictions } from "@/lib/scenario-step-results";
import { thresholdDelta, type SimulationStep } from "@/lib/scenario-simulator";

function moneyText(value: unknown): string {
  return typeof value === "number" && Number.isFinite(value) ? formatMoneyCompact(value) : "unavailable";
}

function deltaText(value: number | null): string {
  if (value == null || !Number.isFinite(value)) return "unavailable";
  return value >= 0 ? `${formatMoneyCompact(value)} below` : `${formatMoneyCompact(Math.abs(value))} over`;
}

function capRoomText(value: unknown): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "unavailable";
  return value < 0 ? `${formatMoneyCompact(Math.abs(value))} over` : formatMoneyCompact(value);
}

function SeasonLedger({ season }: { season: ProjectionSeason }) {
  const lines = season.lines;
  const payroll = typeof season.pay_after === "number" ? season.pay_after : NaN;
  const lineDelta = (threshold: number | null | undefined) => deltaText(thresholdDelta(payroll, threshold));
  const lineTone = (threshold: number | null | undefined) => {
    const delta = thresholdDelta(payroll, threshold);
    return delta != null && delta < 0 ? "text-red" : "text-ink";
  };
  const seasonLabel = typeof season.season === "string" && season.season ? season.season : "Season unavailable";
  const linesLabel = lines ? (season.lines_projected ? "projected lines" : "official lines") : "lines unavailable";
  const hardCap = typeof season.hard_cap === "string" ? season.hard_cap : "";
  const hardCapViolation = typeof season.hard_cap_violation === "string" ? season.hard_cap_violation : "";
  return <div className="border-y border-line-soft py-3">
    <div className="flex items-baseline justify-between gap-2">
      <p className="text-meta font-semibold uppercase tracking-[0.07em] text-ink-3">{seasonLabel}</p>
      <p className="text-meta text-ink-3">{linesLabel}</p>
    </div>
    <dl className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-2">
      <dt className="self-end text-meta font-semibold uppercase tracking-[0.06em] text-ink-3">Payroll</dt><dd className="text-right font-head text-[15px] font-semibold tabular-nums tracking-[-0.01em] text-ink">{moneyText(season.pay_after)}</dd>
      <dt className="self-end text-meta font-semibold uppercase tracking-[0.06em] text-ink-3">Cap room</dt><dd className={`text-right font-head text-[15px] font-semibold tabular-nums tracking-[-0.01em] ${typeof season.cap_room === "number" && season.cap_room < 0 ? "text-red" : "text-ink"}`}>{capRoomText(season.cap_room)}</dd>
      <dt className="self-end text-meta font-semibold uppercase tracking-[0.06em] text-ink-3">Luxury tax line</dt><dd className={`text-right font-head text-[15px] font-semibold tabular-nums tracking-[-0.01em] ${lineTone(lines?.tax)}`}>{lineDelta(lines?.tax)}</dd>
      <dt className="self-end text-meta font-semibold uppercase tracking-[0.06em] text-ink-3">First apron</dt><dd className={`text-right font-head text-[15px] font-semibold tabular-nums tracking-[-0.01em] ${lineTone(lines?.apron1)}`}>{lineDelta(lines?.apron1)}</dd>
      <dt className="self-end text-meta font-semibold uppercase tracking-[0.06em] text-ink-3">Second apron</dt><dd className={`text-right font-head text-[15px] font-semibold tabular-nums tracking-[-0.01em] ${lineTone(lines?.apron2)}`}>{lineDelta(lines?.apron2)}</dd>
      <dt className="self-end text-meta font-semibold uppercase tracking-[0.06em] text-ink-3">Roster slots</dt><dd className="text-right font-head text-[15px] font-semibold tabular-nums tracking-[-0.01em] text-ink">{typeof season.roster_after === "number" && Number.isFinite(season.roster_after) ? season.roster_after : "unavailable"}</dd>
    </dl>
    {hardCap && <p className="mt-2 text-meta font-semibold text-orange">Hard-capped at the {hardCap.replace(/_/g, " ")}</p>}
    {hardCapViolation && <p className="mt-1 text-meta leading-[1.45] text-red">{hardCapViolation}</p>}
    {rosterIssues(season).map(issue => <p key={issue} className="mt-1 text-meta leading-[1.45] text-red">{issue}</p>)}
  </div>;
}

export default function ScenarioStepResult({ step }: { step: SimulationStep }) {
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
  return <article className="rounded-xl border border-line-soft bg-surface p-4">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div>
        <p className="text-meta font-semibold uppercase tracking-[0.07em] text-ink-3">Move {moveNumber} · {stepKind}</p>
        <h3 className="mt-1 font-head text-[15px] font-semibold tracking-[-0.01em] text-ink">{stepLabel}</h3>
      </div>
      <span className={`rounded px-2 py-1 text-meta font-bold ${badge.className}`}>{badge.label}</span>
    </div>
    {stepNotes(step).map(note => <p key={note} className="mt-2 text-meta leading-[1.45] text-ink-3">{note}</p>)}
    {errors.map(error => <p key={error} role="alert" className="mt-2 rounded-lg bg-red/10 px-2 py-1.5 text-meta leading-[1.45] text-red">{error}</p>)}
    {restrictions.map(restriction => <p key={`${restriction.threshold}-${restriction.rule}`} className="mt-2 text-meta leading-[1.45] text-orange">{restriction.threshold}: {restriction.rule}</p>)}
    {(trade || step.kind === "trade") && <div className="mt-3 rounded-lg bg-inset p-2">
      <p className="text-meta font-bold text-ink-2">Two-team trade legality</p>
      {!trade && <p className="mt-1 text-meta text-red">Trade legality is unavailable for this transaction, so the move is not fully evaluated.</p>}
      {trade && <>
        <p className={`mt-1 text-meta font-bold ${tradeClean ? "text-green" : "text-red"}`}>Trade evaluator: {tradeClean ? "legal at the league baseline" : "prohibited or incomplete at the league baseline"}</p>
        <p className="mt-1 text-meta leading-[1.45] text-ink-3">Baseline check: earlier scenario moves are not included in this two-team legality result. The ordered cap validation and projection above do carry them.</p>
        {evaluationDate && <p className="mt-1 text-meta text-ink-3">Evaluation date: {evaluationDate}</p>}
        {tradeError && <p className="mt-1 text-meta text-red">{tradeError}</p>}
        {issues.map(issue => <p key={issue} className="mt-1 text-meta leading-[1.45] text-red">{issue}</p>)}
        <div className="mt-1 space-y-1">
          {rows.map((row, index) => {
            const rowIssues = Array.isArray(row.issues) ? row.issues.filter(issue => typeof issue === "string") : [];
            const hardCap = typeof row.hard_cap === "string" && row.hard_cap ? ` · hard-capped at ${row.hard_cap}` : "";
            return <p key={`${row.team}-${index}`} className="text-meta text-ink-2">{row.team}: {row.matching_ok ? "salary matching passes" : "salary matching fails"}{hardCap}{rowIssues.length ? ` · ${rowIssues.join("; ")}` : ""}</p>;
          })}
        </div>
      </>}
    </div>}
    {seasons.length ? <div className="mt-3 grid gap-2 lg:grid-cols-3">{seasons.map((season, index) => <SeasonLedger key={`${typeof season.season === "string" ? season.season : "season"}-${index}`} season={season} />)}</div> : <p className="mt-3 text-meta text-red">Multi-year projection unavailable for this step.</p>}
    {truncatedSeasons.length ? <p className="mt-2 text-meta font-bold leading-[1.45] text-orange">Projection is partial: warehouse salary coverage omits {truncatedSeasons.join(", ")}.</p> : null}
    {malformedSeasonRows ? <p role="alert" className="mt-2 text-meta font-bold leading-[1.45] text-red">Projection response contains malformed season rows; this step is not fully evaluated.</p> : null}
    {warnings.map(warning => <p key={warning} className="mt-2 text-meta leading-[1.45] text-orange">{warning}</p>)}
    {disclosures.length ? <details className="mt-3 rounded-lg bg-inset px-3 text-meta text-ink-3 shadow-hairline"><summary className="cursor-pointer py-3.5 font-bold text-ink-2">Projection method disclosures</summary><ul className="mb-3 list-disc space-y-1 pl-4">{disclosures.map((disclosure, index) => <li key={index} className="leading-[1.45]">{disclosure}</li>)}</ul></details> : null}
  </article>;
}
