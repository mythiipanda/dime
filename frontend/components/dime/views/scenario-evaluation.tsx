"use client";

import type { SimulationStep } from "@/lib/scenario-simulator";
import { projectionDisclosures, projectionHasMalformedSeasonRows, projectionSeasons, projectionTruncatedSeasons, projectionWarnings, stepBadge, stepErrors, stepNotes, tradeEvaluationIsClean, tradeIssues, tradeRows, validationRestrictions } from "@/lib/scenario-step-results";
import { Headline, PlayerSide, headlineText } from "./scenario-players";
import { ScenarioProjectionMatrix, consolidateSeasonNotices, projectionSeasonNotices } from "./scenario-projection";

type ValidationCheckRow = { key: string; label: string; tone: "red" | "orange" | "neutral"; text: string; alert?: boolean };

function tradeSides(text: string): { outgoing: string[]; incoming: string[] } | null {
  const at = text.indexOf(" for ");
  if (at <= 0 || text.indexOf(" for ", at + 1) >= 0) return null;
  const splitNames = (side: string) => side.split(", ").map(name => name.trim()).filter(Boolean);
  const outgoing = splitNames(text.slice(0, at));
  const incoming = splitNames(text.slice(at + 5));
  return outgoing.length && incoming.length ? { outgoing, incoming } : null;
}

export default function ScenarioEvaluationCard({ step, playerIds }: { step: SimulationStep; playerIds: Record<string, number> }) {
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
