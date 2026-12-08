import type { CheckState, ScenarioSnapshot } from "./trade-types";

type VerdictBannerProps = {
  check: CheckState;
  verdictDrift: boolean | null;
  snapshot: ScenarioSnapshot | null;
  currentVerdict: boolean | null;
};

function ApronChip({
  team,
  apron2,
  hardCap,
}: {
  team: string;
  apron2: boolean;
  hardCap?: string | null;
}) {
  if (hardCap)
    return (
      <span className="rounded-control border border-red/40 bg-red-tint px-2 py-1 text-ui font-bold text-red">
        {team} hard-capped at the {hardCap}
      </span>
    );
  return (
    <span
      className={`rounded-control border px-2 py-1 text-ui font-bold ${
        apron2
          ? "border-red/40 bg-red-tint text-red"
          : "border-orange/40 bg-orange-tint text-orange"
      }`}
    >
      {team} over {apron2 ? "apron 2" : "apron 1"}
    </span>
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
        <div>
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-meta">
          {check.rows.team_a.over_apron1 && (
            <ApronChip
              team={check.rows.team_a.team}
              apron2={check.rows.team_a.over_apron2}
            />
          )}
          {check.rows.team_b.over_apron1 && (
            <ApronChip
              team={check.rows.team_b.team}
              apron2={check.rows.team_b.over_apron2}
            />
          )}
          <span
            className={
              check.rows.legal
                ? "text-meta font-semibold text-green"
                : "font-head text-title font-bold leading-none tracking-tight text-red"
            }
          >
            {check.rows.legal ? "Legal trade" : "Not legal"}
          </span>
          {check.rows.issues.map((issue, index) => (
            <span key={index} className="text-ink-2">
              {issue}
            </span>
          ))}
        </div>
        {(check.rows.disclaimer || check.rows.salary_date) && (
          <div className="mt-1.5 border-t border-line pt-1.5 text-meta leading-relaxed text-ink-3">
            {check.rows.disclaimer}
            {check.rows.salary_date
              ? ` · salaries as of ${check.rows.salary_date.slice(0, 10)}`
              : ""}
          </div>
        )}
        </div>
      )}
      {check.state === "ok-legs" && (
        <div>
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-meta">
          {check.rows
            .filter((row) => row.over_apron1 || row.over_apron2 || row.hard_cap)
            .map((row) => (
              <ApronChip
                key={row.team}
                team={row.team}
                apron2={row.over_apron2 === true}
                hardCap={row.hard_cap}
              />
            ))}
          <span
            className={
              check.legal === null
                ? "text-ui font-semibold text-ink"
                : check.legal
                  ? "text-meta font-semibold text-green"
                  : "font-head text-title font-bold leading-none tracking-tight text-red"
            }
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
        </div>
        {(check.disclaimer || check.salary_date) && (
          <div className="mt-1.5 border-t border-line pt-1.5 text-meta leading-relaxed text-ink-3">
            {check.disclaimer ?? ""}
            {check.salary_date
              ? ` · salaries as of ${check.salary_date.slice(0, 10)}`
              : ""}
          </div>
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
