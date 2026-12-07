import type { CheckState, ScenarioSnapshot } from "./trade-types";

type VerdictBannerProps = {
  check: CheckState;
  verdictDrift: boolean | null;
  snapshot: ScenarioSnapshot | null;
  currentVerdict: boolean | null;
};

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
          : "rounded-card border border-line bg-surface px-3 py-2 shadow-hairline max-md:sticky max-md:top-2 max-md:z-20 max-md:max-h-36 max-md:overflow-y-auto max-md:overscroll-contain"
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
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-meta">
          <span
            className={`text-body font-bold ${check.rows.legal ? "text-green" : "text-red"}`}
          >
            {check.rows.legal ? "Legal trade" : "Not legal"}
          </span>
          {check.rows.issues.map((issue, index) => (
            <span key={index} className="text-ink-2">
              {issue}
            </span>
          ))}
          <span className="ml-auto text-ink-3">
            {check.rows.disclaimer}
            {check.rows.salary_date
              ? ` · salaries as of ${check.rows.salary_date.slice(0, 10)}`
              : ""}
          </span>
        </div>
      )}
      {check.state === "ok-legs" && (
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-meta">
          <span
            className={`text-body font-bold ${check.legal === null ? "text-ink" : check.legal ? "text-green" : "text-red"}`}
          >
            {check.legal === null
              ? "Matching cannot be fully determined"
              : check.legal
                ? "Matching passes for every team"
                : "Matching fails for at least one team"}
          </span>
          {check.issues.map((issue, index) => (
            <span key={index} className="text-ink-2">
              {issue}
            </span>
          ))}
          {(check.disclaimer || check.salary_date) && (
            <span className="ml-auto text-ink-3">
              {check.disclaimer ?? ""}
              {check.salary_date
                ? ` · salaries as of ${check.salary_date.slice(0, 10)}`
                : ""}
            </span>
          )}
        </div>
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
