"use client";

import type { SimulationStep } from "@/lib/scenario-simulator";
import { projectedRoster, type reviewStep } from "@/lib/scenario-step-results";
import { Headline, PlayerSide, headlineText } from "./scenario-players";
import { ScenarioProjectionMatrix } from "./scenario-projection";

function tradeSides(text: string): { outgoing: string[]; incoming: string[] } | null {
  const at = text.indexOf(" for ");
  if (at <= 0 || text.indexOf(" for ", at + 1) >= 0) return null;
  const splitNames = (side: string) => side.split(", ").map(name => name.trim()).filter(Boolean);
  const outgoing = splitNames(text.slice(0, at));
  const incoming = splitNames(text.slice(at + 5));
  return outgoing.length && incoming.length ? { outgoing, incoming } : null;
}

export default function ScenarioEvaluationCard({ step, playerIds, review }: {
  step: SimulationStep; playerIds: Record<string, number>; review: ReturnType<typeof reviewStep>;
}) {
  const { rows, seasons, issues, possible, notes, restrictions, triggers, disclosures, truncated } = review;
  const hasOpenRoster = seasons.slice(1).some(projectedRoster);
  const trade = step.trade_legality;
  const date = trade?.meta?.evaluation_date;
  const moveNumber = typeof step.index === "number" && Number.isFinite(step.index) ? step.index + 1 : "?";
  const stepKind = typeof step.kind === "string" && step.kind ? step.kind : "move";
  const move = stepKind.charAt(0).toUpperCase() + stepKind.slice(1);
  const stepLabel = typeof step.label === "string" && step.label ? step.label : "Evaluation details unavailable";
  const tone = review.status === "Blocked" ? "text-red" : review.status === "Evaluated" ? "text-green"
    : review.status === "Projection only" ? "text-ink-2" : "text-orange";
  const headline = headlineText(stepLabel, stepKind);
  const sides = stepKind === "trade" ? tradeSides(headline) : null;
  return <article className="rounded-card border border-line-soft bg-surface p-4">
    <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
      <h3 className="flex min-w-0 w-full flex-wrap items-center gap-x-3 gap-y-1 leading-tight text-ink">
        {sides ? <>
          <PlayerSide names={sides.outgoing} playerIds={playerIds} />
          <span className="shrink-0 text-meta font-semibold text-ink-3">for</span>
          <PlayerSide names={sides.incoming} playerIds={playerIds} />
        </> : <span className="min-w-0 font-head text-body font-bold tracking-tight"><Headline text={headline} playerIds={playerIds} /></span>}
        <span className="ml-auto shrink-0 self-center text-meta font-medium text-ink-3">{moveNumber} · {move}</span>
      </h3>
    </div>
    <section aria-label="Validation" className="mt-4 border-y border-line-soft py-3">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <p className={`flex items-center gap-2 text-ui font-semibold ${tone}`}>
          <span aria-hidden="true" className="size-2 rounded-full bg-current" />{review.status}
        </p>
        {step.kind === "trade" && review.status !== "Unresolved" && <p className="text-meta text-ink-2">
          {review.tradeClean ? "Legal at the league baseline" : review.tradeBlocked
            ? "Baseline trade check failed" : "Baseline trade check incomplete"}
        </p>}
      </div>
      {review.status === "Projection only" && <p className="mt-2 text-ui text-ink-2">The extension starts after the current contract. Only future payroll changes.</p>}
      {[...issues, ...possible].map(issue =>
        <p key={issue} className="mt-2 text-ui text-ink [overflow-wrap:anywhere]">{issue}</p>)}
      {review.incomplete && <p role="alert" className="mt-2 text-ui text-orange">Incomplete season data. Check the missing values below.</p>}
      {!!truncated.length && <p className="mt-2 text-ui text-orange">Salary data unavailable for {truncated.join(", ")}.</p>}
    </section>
    {seasons.length ? <ScenarioProjectionMatrix seasons={seasons} />
      : <p className="mt-3 text-ui text-ink-2">Multi-year projection unavailable for this move.</p>}
    {review.capNotes.map(note => <p key={note} className="mt-3 text-meta font-medium text-ink-2">{note}</p>)}
    {hasOpenRoster && <p className="mt-3 text-meta text-ink-2">Future roster counts include only contracts on file.</p>}
    {trade && !!rows.length && <details className="mt-3 border-t border-line-soft text-meta text-ink-2">
      <summary className="cursor-pointer py-3 font-medium text-ink">Salary matching by team</summary>
      <p>Earlier scenario moves are not included in this trade check. The payroll projection includes them.</p>
      {typeof date === "string" && date && <p className="mt-1">Checked on {date}</p>}
      {rows.map(row => {
        const matching = row.matching_ok === true ? "passes" : row.matching_ok === false ? "fails" : "unresolved";
        const hardCap = row.hard_cap && row.hard_cap !== "none" ? `, hard-capped at ${row.hard_cap}` : "";
        return <p key={row.team} className="mt-2">{row.team}: salary matching {matching}{hardCap}
          {Array.isArray(row.issues) && row.issues.length > 0 && `, ${row.issues.join(". ")}`}</p>;
      })}
    </details>}
    {[
      { title: "Active restrictions", lines: restrictions.map(r => `${r.threshold}: ${r.rule}`) },
      { title: "Conditional rules", lines: triggers.map(r => `${r.threshold}: ${r.rule}`) },
      { title: "Projection notes", lines: [...notes, ...disclosures] },
    ].map(({ title, lines }) => lines.length > 0 && <details key={title} className="mt-3 border-t border-line-soft text-meta">
      <summary className="cursor-pointer py-3 font-medium text-ink">{title}</summary>
      <ul className="grid list-disc gap-2 pl-4 text-ink-2">{lines.map((line, i) => <li key={i}>{line}</li>)}</ul>
    </details>)}
  </article>;
}
