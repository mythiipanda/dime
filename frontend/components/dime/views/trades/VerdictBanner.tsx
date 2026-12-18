import type { ReactNode } from "react";
import { CaretDownIcon } from "@phosphor-icons/react/dist/ssr/CaretDown";
import type { CheckState, ScenarioSnapshot } from "./trade-types";
import { money } from "./trade-utils";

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
  legal,
}: {
  team: string;
  apron2: boolean;
  hardCap?: string | null;
  legal: boolean | null;
}) {
  const alert = hardCap != null || legal !== true;
  if (!alert) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-control px-2 py-0.5 text-ui font-medium leading-tight text-orange ring-1 ring-inset ring-orange/25">
        <span className="size-1.5 rounded-full bg-orange" aria-hidden="true" />
        {`${team} over ${apron2 ? "apron 2" : "apron 1"}`}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-control bg-orange-tint px-2 py-0.5 text-ui font-bold leading-tight text-orange ring-1 ring-inset ring-orange/30">
      {hardCap
        ? `${team} hard-capped at the ${hardCap}`
        : `${team} over ${apron2 ? "apron 2" : "apron 1"}`}
    </span>
  );
}

function BlockerRow({
  team,
  apron2,
  hardCap,
}: {
  team: string;
  apron2: boolean;
  hardCap?: string | null;
}) {
  return (
    <div className="flex items-center gap-2 text-ui leading-tight">
      <span className="size-1.5 shrink-0 rounded-full bg-orange" aria-hidden="true" />
      <span className="font-semibold text-ink">{team}</span>
      <span className="font-medium text-orange">
        {hardCap
          ? `hard-capped at the ${hardCap}`
          : `over the ${apron2 ? "second" : "first"} apron`}
      </span>
    </div>
  );
}

function verdictClass(legal: boolean | null) {
  const base = "font-head text-title font-bold leading-tight tracking-tight";
  if (legal === null) return `${base} text-ink`;
  return legal ? `${base} text-green` : `${base} text-red`;
}

function evaluationFramework(check: CheckState) {
  const lines = check.capLines;
  const target = lines
    ? [
        `cap ${money(lines.cap / 1_000_000)}`,
        `tax ${money(lines.tax / 1_000_000)}`,
        `apron 1 ${money(lines.apron1 / 1_000_000)}`,
        `apron 2 ${money(lines.apron2 / 1_000_000)}`,
      ].join(" · ")
    : "cap, tax and apron lines";
  const projected = lines && check.capLinesProjected ? " · projected lines" : "";
  return `Above apron 1 matching is dollar-for-dollar; above apron 2 aggregation is disallowed. Payroll context: ${target}${projected}.`;
}

function EvaluationBody({
  verdict,
  legal,
  constraints,
  issues,
  disclaimer,
  salaryDate,
  framework,
}: {
  verdict: string;
  legal: boolean | null;
  constraints: ReactNode;
  issues: string[];
  disclaimer?: string;
  salaryDate?: string;
  framework: string;
}) {
  const failure = legal === false;
  const indeterminate = legal === null;
  const inlineIssues = failure || indeterminate ? issues : [];
  const detailIssues = failure || indeterminate ? [] : issues;
  const hasDetails = detailIssues.length > 0 || Boolean(disclaimer) || Boolean(framework);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
        <div className={verdictClass(legal)}>{verdict}</div>
        {!indeterminate && constraints}
        {salaryDate && (
          <div className="ml-auto text-meta text-ink-3">
            salaries as of {salaryDate.slice(0, 10)}
          </div>
        )}
      </div>
      {indeterminate && constraints && (
        <div className="flex flex-col gap-1 pt-0.5">{constraints}</div>
      )}
      {inlineIssues.length > 0 && (
        <div className="space-y-0.5 text-meta font-medium leading-snug text-ink-2">
          {inlineIssues.map((issue, index) => (
            <div key={index}>{issue}</div>
          ))}
        </div>
      )}
      {hasDetails && (
        <details className="group">
          <summary className="-mx-1 flex w-fit cursor-pointer list-none items-center gap-1 rounded-control px-1 py-0 text-meta font-medium text-ink-3 transition-colors duration-100 hover:bg-hover-2 hover:text-ink-2 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent [&::-webkit-details-marker]:hidden">
            <CaretDownIcon
              width={14}
              height={14}
              aria-hidden="true"
              className="-rotate-90 transition-transform duration-150 group-open:rotate-0"
            />
            {detailIssues.length > 0 ? "Caveats & method" : "Method"}
          </summary>
          {detailIssues.length > 0 && (
            <div className="mt-0.5 space-y-0.5 pl-4 text-meta font-medium leading-snug text-ink-2">
              {detailIssues.map((issue, index) => (
                <div key={index}>{issue}</div>
              ))}
            </div>
          )}
          <div className="mt-0.5 text-balance pl-4 text-meta leading-snug text-ink-3">
            {framework}
          </div>
          {disclaimer && (
            <div className="mt-0.5 text-balance pl-4 text-meta leading-snug text-ink-3">
              {disclaimer}
            </div>
          )}
        </details>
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
  if (check.state === "idle") return null;
  return (
    <div
      className={
        check.state === "ok" || check.state === "ok-legs"
          ? "border-b border-material-line px-5 py-3 max-md:sticky max-md:top-2 max-md:z-20 max-md:max-h-36 max-md:overflow-y-auto max-md:overscroll-contain sm:px-7"
          : "px-5 py-2 max-md:sticky max-md:top-2 max-md:z-20 sm:px-7"
      }
      aria-live="polite"
      role="region"
      aria-label="Trade salary evaluation"
      tabIndex={0}
    >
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
          verdict={
            check.rows.legal === null
              ? "Legality cannot be fully determined"
              : check.rows.legal
                ? "Legal trade"
                : "Not legal"
          }
          legal={check.rows.legal}
          issues={[
            ...check.rows.issues,
            ...(check.rows.possible_issues ?? []),
          ]}
          disclaimer={check.rows.disclaimer}
          salaryDate={check.rows.salary_date}
          framework={evaluationFramework(check)}
          constraints={
            check.rows.team_a.over_apron1 || check.rows.team_b.over_apron1 ? (
              <>
                {check.rows.team_a.over_apron1 &&
                  (check.rows.legal === null ? (
                    <BlockerRow
                      team={check.rows.team_a.team}
                      apron2={check.rows.team_a.over_apron2 === true}
                    />
                  ) : (
                    <ApronWarning
                      team={check.rows.team_a.team}
                      apron2={check.rows.team_a.over_apron2 === true}
                      legal={check.rows.legal}
                    />
                  ))}
                {check.rows.team_b.over_apron1 &&
                  (check.rows.legal === null ? (
                    <BlockerRow
                      team={check.rows.team_b.team}
                      apron2={check.rows.team_b.over_apron2 === true}
                    />
                  ) : (
                    <ApronWarning
                      team={check.rows.team_b.team}
                      apron2={check.rows.team_b.over_apron2 === true}
                      legal={check.rows.legal}
                    />
                  ))}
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
          framework={evaluationFramework(check)}
          constraints={
            check.rows.some(
              (row) => row.over_apron1 || row.over_apron2 || row.hard_cap,
            ) ? (
              <>
                {check.rows
                  .filter(
                    (row) => row.over_apron1 || row.over_apron2 || row.hard_cap,
                  )
                  .map((row) =>
                    check.legal === null ? (
                      <BlockerRow
                        key={row.team}
                        team={row.team}
                        apron2={row.over_apron2 === true}
                        hardCap={row.hard_cap}
                      />
                    ) : (
                      <ApronWarning
                        key={row.team}
                        team={row.team}
                        apron2={row.over_apron2 === true}
                        hardCap={row.hard_cap}
                        legal={check.legal}
                      />
                    ),
                  )}
              </>
            ) : null
          }
        />
      )}
      {verdictDrift && snapshot && (
        <div
          className="mt-1 rounded-control border border-line px-2 py-1 text-meta text-ink-2"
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
