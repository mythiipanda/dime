import type { ReactNode } from "react";
import type { CheckState, ScenarioSnapshot } from "./trade-types";

type VerdictBannerProps = {
  check: CheckState;
  verdictDrift: boolean | null;
  snapshot: ScenarioSnapshot | null;
  currentVerdict: boolean | null;
};

function ApronWarning({
  team,
  apron2,
  hardCap,
}: {
  team: string;
  apron2: boolean;
  hardCap?: string | null;
}) {
  return (
    <span className="inline-flex items-center rounded-control bg-orange-tint px-1.5 py-0.5 text-meta font-semibold leading-tight text-orange">
      {hardCap
        ? `${team} hard-capped at the ${hardCap}`
        : `${team} over ${apron2 ? "apron 2" : "apron 1"}`}
    </span>
  );
}

function verdictClass(legal: boolean | null) {
  const base = "font-head text-body font-bold leading-tight tracking-tight";
  if (legal === null) return `${base} text-ink`;
  return legal ? `${base} text-green` : `${base} text-red`;
}

function splitDisclaimer(text: string): { lead: string; rest: string } {
  const boundary = text.indexOf(". ");
  if (boundary < 0) return { lead: text, rest: "" };
  return { lead: text.slice(0, boundary + 1), rest: text.slice(boundary + 2) };
}

function splitSentences(text: string): string[] {
  return text.split(/(?<=\.)\s+/).filter(Boolean);
}

function EvaluationBody({
  verdict,
  legal,
  constraints,
  issues,
  disclaimer,
  salaryDate,
}: {
  verdict: string;
  legal: boolean | null;
  constraints: ReactNode;
  issues: string[];
  disclaimer?: string;
  salaryDate?: string;
}) {
  const parts = disclaimer ? splitDisclaimer(disclaimer) : null;
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
        <div className={verdictClass(legal)}>{verdict}</div>
        {salaryDate && (
          <div className="ml-auto text-meta text-ink-3">
            salaries as of {salaryDate.slice(0, 10)}
          </div>
        )}
      </div>
      {(constraints || parts) && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {constraints}
          {parts && (
            <div className="text-meta font-semibold leading-snug text-ink-2">
              {parts.lead}
            </div>
          )}
        </div>
      )}
      {parts?.rest && (
        <div className="flex flex-col gap-0.5">
          {splitSentences(parts.rest).map((sentence, index, all) => (
            <div
              key={index}
              className={
                index === all.length - 1 && all.length > 1
                  ? "text-meta font-medium leading-snug text-ink-2"
                  : "text-meta leading-snug text-ink-3"
              }
            >
              {sentence}
            </div>
          ))}
        </div>
      )}
      {issues.length > 0 && (
        <div className="space-y-0.5 text-meta leading-snug text-ink-2">
          {issues.map((issue, index) => (
            <div key={index}>{issue}</div>
          ))}
        </div>
      )}
    </div>
  );
}

export function VerdictBanner({
  check,
  verdictDrift,
  snapshot,
  currentVerdict,
}: VerdictBannerProps) {
  return (
    <div
      className={
        check.state === "idle"
          ? "px-1"
          : "rounded-card border border-line bg-surface px-2.5 py-1.5 shadow-hairline max-md:sticky max-md:top-2 max-md:z-20 max-md:max-h-36 max-md:overflow-y-auto max-md:overscroll-contain"
      }
      aria-live="polite"
      role="region"
      aria-label="Trade salary evaluation"
      tabIndex={0}
    >
      {check.state === "idle" && (
        <div className="text-meta text-ink-3">No salary in motion</div>
      )}
      {check.state === "loading" && (
        <div className="text-meta text-ink-3">
          Checking salary match and apron rules…
        </div>
      )}
      {check.state === "error" && (
        <div className="text-meta text-red" role="alert">
          {check.error}
        </div>
      )}
      {check.state === "ok" && (
        <EvaluationBody
          verdict={check.rows.legal ? "Legal trade" : "Not legal"}
          legal={check.rows.legal}
          issues={check.rows.issues}
          disclaimer={check.rows.disclaimer}
          salaryDate={check.rows.salary_date}
          constraints={
            check.rows.team_a.over_apron1 || check.rows.team_b.over_apron1 ? (
              <>
                {check.rows.team_a.over_apron1 && (
                  <ApronWarning
                    team={check.rows.team_a.team}
                    apron2={check.rows.team_a.over_apron2}
                  />
                )}
                {check.rows.team_b.over_apron1 && (
                  <ApronWarning
                    team={check.rows.team_b.team}
                    apron2={check.rows.team_b.over_apron2}
                  />
                )}
              </>
            ) : null
          }
        />
      )}
      {check.state === "ok-legs" && (
        <EvaluationBody
          verdict={
            check.legal === null
              ? "Matching cannot be fully determined"
              : check.legal
                ? "Matching passes for every team"
                : "Matching fails for at least one team"
          }
          legal={check.legal}
          issues={check.issues}
          disclaimer={check.disclaimer}
          salaryDate={check.salary_date}
          constraints={
            check.rows.some(
              (row) => row.over_apron1 || row.over_apron2 || row.hard_cap,
            ) ? (
              <>
                {check.rows
                  .filter(
                    (row) => row.over_apron1 || row.over_apron2 || row.hard_cap,
                  )
                  .map((row) => (
                    <ApronWarning
                      key={row.team}
                      team={row.team}
                      apron2={row.over_apron2 === true}
                      hardCap={row.hard_cap}
                    />
                  ))}
              </>
            ) : null
          }
        />
      )}
      {verdictDrift && snapshot && (
        <div
          className="mt-1 rounded-lg border border-line px-2 py-1 text-meta text-ink-2"
          role="status"
        >
          Verdict changed since this scenario was pinned: was{" "}
          {snapshot.verdict ? "legal" : "not legal"}, now{" "}
          {currentVerdict ? "legal" : "not legal"} on current salaries.
        </div>
      )}
    </div>
  );
}
