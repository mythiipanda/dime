"use client";

import { moneyMillions } from "@/lib/money";
import { StatusPill } from "@/components/ds/StatusPill";
import { DataState } from "@/components/ds/DataState";
import type { CapSheetResponse, ScenarioResponse } from "@/lib/capsheet-fixture";
import { payrollPartial, type YearTotals } from "./cap-payroll";
import { THRESHOLD_LINES, thresholdColor, type ThresholdKey } from "@/components/ds/ThresholdAxis";

export type ApronState = {
  over_tax: boolean;
  over_apron1: boolean;
  over_apron2: boolean;
};

function apronScreeningEstimate(
  sheet: CapSheetResponse,
  totals: YearTotals | null,
): boolean {
  return (
    sheet.meta.ats_exact === false ||
    Boolean(sheet.meta.salary_basis) ||
    payrollPartial(totals)
  );
}

type ThresholdDelta = {
  key: ThresholdKey;
  threshold: number;
};

function thresholdDeltas(
  lines: CapSheetResponse["lines"][string],
): ThresholdDelta[] {
  return [
    { key: "cap", threshold: lines.cap },
    { key: "tax", threshold: lines.tax },
    { key: "apron1", threshold: lines.apron1 },
    { key: "apron2", threshold: lines.apron2 },
  ];
}

function thresholdName(key: ThresholdDelta["key"]): string {
  return THRESHOLD_LINES.find((line) => line.key === key)?.fullName ?? key;
}

function thresholdLabel(key: ThresholdDelta["key"]): string {
  const fullName = thresholdName(key);
  return fullName.charAt(0).toUpperCase() + fullName.slice(1);
}

function deltaCopy(delta: number): string {
  if (delta === 0) return "At threshold";
  const amount = moneyMillions(Math.abs(delta));
  return delta < 0 ? `${amount} over` : `${amount} below`;
}

function signedDeltaCopy(delta: number): string {
  if (delta === 0) return "Even";
  return `${delta < 0 ? "−" : "+"}${moneyMillions(Math.abs(delta))}`;
}

type BindingConstraint = {
  key: Exclude<ThresholdKey, "cap">;
  delta: number;
};

function bindingConstraint(
  payroll: number,
  lines: CapSheetResponse["lines"][string],
): BindingConstraint {
  const rows = (["tax", "apron1", "apron2"] as const).map((key) => ({
    key,
    delta: lines[key] - payroll,
  }));
  for (const key of ["apron2", "apron1", "tax"] as const) {
    const row = rows.find((entry) => entry.key === key);
    if (row && row.delta <= 0) return row;
  }
  return rows.reduce((closest, row) =>
    row.delta < closest.delta ? row : closest,
  );
}

function bindingStatusCopy(binding: BindingConstraint): string {
  const name = thresholdName(binding.key);
  if (binding.delta === 0) return `At the ${name}`;
  const amount = moneyMillions(Math.abs(binding.delta));
  return `${binding.delta < 0 ? "Over" : "Under"} the ${name} by ${amount}`;
}

function bindingStatusColor(binding: BindingConstraint): string | undefined {
  if (binding.delta > 0) return undefined;
  return binding.key === "tax" ? "var(--orange)" : thresholdColor(binding.key);
}

function payrollAdditionParts(
  totals: YearTotals,
  includePending: boolean,
): string[] {
  const parts: string[] = [];
  if (totals.base.cap_holds > 0) {
    parts.push(`+${moneyMillions(totals.base.cap_holds)} cap holds`);
  }
  if (totals.base.incomplete_roster_charges > 0) {
    parts.push(
      `+${moneyMillions(totals.base.incomplete_roster_charges)} roster charges`,
    );
  }
  if (includePending && totals.pending > 0) {
    parts.push(`+${moneyMillions(totals.pending)} team options`);
  }
  return parts;
}

function ThresholdDeltaCells({
  payroll,
  lines,
  bindingKey,
}: {
  payroll: number;
  lines: CapSheetResponse["lines"][string];
  bindingKey: ThresholdKey;
}) {
  return (
    <>
      {thresholdDeltas(lines).map((row) => {
        const delta = row.threshold - payroll;
        const breached = row.key !== "cap" && delta < 0;
        const binding = row.key === bindingKey;
        const reference = row.key === "cap";
        const color = thresholdColor(row.key);
        return (
          <div
            key={row.key}
            className={`min-w-0 px-3 py-2 ${binding ? "bg-inset" : "bg-surface"}`}
            aria-label={`${thresholdLabel(row.key)}: ${deltaCopy(delta)}`}
            title={deltaCopy(delta)}
          >
            <dt className={`whitespace-nowrap text-meta leading-4 ${reference ? "font-medium text-ink-3" : "font-semibold text-ink-3"}`}>
              {thresholdLabel(row.key)}
            </dt>
            <dd
              className={`mt-0.5 block whitespace-nowrap leading-5 tabular-nums ${
                reference
                  ? "text-meta font-medium text-ink-3"
                  : binding
                    ? "text-ui font-bold text-ink"
                    : "text-ui font-semibold text-ink"
              }`}
              style={breached ? { color } : undefined}
            >
              <span aria-hidden="true">{signedDeltaCopy(delta)}</span>
              <span className="sr-only">{deltaCopy(delta)}</span>
            </dd>
          </div>
        );
      })}
    </>
  );
}

export function CapOrientation({
  sheet,
  totals,
  lines,
  state,
  showStatus,
  includePending,
}: {
  sheet: CapSheetResponse;
  totals: YearTotals | null;
  lines: CapSheetResponse["lines"][string] | undefined;
  state: ApronState | null | undefined;
  showStatus: boolean;
  includePending: boolean;
}) {
  const cur = sheet.season;
  const screening = apronScreeningEstimate(sheet, totals);
  const footnote = showStatus && (!state || screening);
  const payrollDiverges =
    totals != null && totals.payroll - totals.committed >= 1;
  const payrollAdditions =
    totals && payrollDiverges
      ? payrollAdditionParts(totals, includePending)
      : [];
  const binding = totals && lines ? bindingConstraint(totals.payroll, lines) : null;
  const bindingColor = binding ? bindingStatusColor(binding) : undefined;
  return (
    <div
      role="group"
      aria-label={`${sheet.team} cap orientation for ${cur}`}
      className="mt-3 text-meta"
    >
      {totals && lines && binding && (
        <p
          className="mb-1 whitespace-nowrap text-ui font-bold leading-5 text-ink"
          style={bindingColor ? { color: bindingColor } : undefined}
        >
          {bindingStatusCopy(binding)}
        </p>
      )}
      {totals && lines && (
        <dl
          aria-label="Payroll compared with cap thresholds"
          className="grid grid-cols-2 gap-px overflow-hidden rounded-control border border-line bg-line xl:grid-cols-[minmax(0,1.25fr)_repeat(4,minmax(0,1fr))]"
        >
          <div className="col-span-2 min-w-0 bg-surface px-3 py-2 xl:col-span-1">
            <dt className="whitespace-nowrap text-meta font-semibold leading-4 text-ink-3">
              {cur} payroll
            </dt>
            <dd className="mt-0.5 whitespace-nowrap font-head text-title font-bold leading-none tracking-tight tabular-nums text-ink">
              {moneyMillions(totals.payroll)}
            </dd>
            {payrollDiverges && (
              <dd className="mt-1 text-pretty text-meta leading-4 text-ink-3">
                Committed salary {moneyMillions(totals.committed)}
                {totals.base.dead_money > 0
                  ? ` including ${moneyMillions(totals.base.dead_money)} dead money`
                  : ""}
                {payrollAdditions.length > 0
                  ? ` · ${payrollAdditions.join(" · ")}`
                  : ""}
              </dd>
            )}
          </div>
          {binding && (
            <ThresholdDeltaCells
              payroll={totals.payroll}
              lines={lines}
              bindingKey={binding.key}
            />
          )}
        </dl>
      )}
      {footnote && (
        <span className="mt-1 block leading-4">
          {state ? (
            <span className="text-ink-3">
              Screening estimate from the salary ledger; not a final CBA
              legality determination.
            </span>
          ) : (
            <DataState
              tone="absent"
              label="Apron state unavailable."
            />
          )}
        </span>
      )}
    </div>
  );
}

export function ApronStatePanel({
  sheet,
  totals,
  state,
}: {
  sheet: CapSheetResponse;
  totals: YearTotals | null;
  state: ApronState | null | undefined;
}) {
  return (
    <section className="rounded-[var(--radius-card)] border border-line-soft bg-surface px-4 py-3">
      <h2 className="font-head text-body font-bold text-ink">
        Apron state
      </h2>
      {state ? (
        <div className="mt-2 space-y-1 text-meta">
          {apronScreeningEstimate(sheet, totals) && (
            <p className="pb-1 text-meta leading-5 text-ink-3">
              Screening estimate from the salary ledger; not a final
              CBA legality determination.
            </p>
          )}
          {(
            [
              ["Tax", state.over_tax],
              ["First apron", state.over_apron1],
              ["Second apron", state.over_apron2],
            ] as const
          ).map(([label, over]) => (
            <div
              key={label}
              className="flex items-baseline justify-between gap-3"
            >
              <span className="text-ink-2">{label}</span>
              <StatusPill tone={over ? "red" : "neutral"}>
                {over ? "over" : "under"}
              </StatusPill>
            </div>
          ))}
        </div>
      ) : (
        <DataState
          tone="absent"
          label="Apron state unavailable."
          className="mt-2"
        />
      )}
    </section>
  );
}

export function RestrictionsPanel({
  scenario,
}: {
  scenario: ScenarioResponse | null;
}) {
  return (
    <section className="rounded-[var(--radius-card)] border border-line-soft bg-surface px-4 py-3">
      {scenario?.restrictions?.length ? (
        <>
          <h2 className="font-head text-body font-bold text-ink">
            Restrictions
          </h2>
          <div className="mt-2 space-y-2">
            {scenario.restrictions.map((r, i) => (
              <div key={i}>
                <div className="flex items-baseline gap-1.5">
                  <span
                    className={`text-meta font-bold tracking-wide ${r.status === "active" ? "text-red" : r.status === "trigger" ? "text-ink" : "text-ink-3"}`}
                  >
                    {r.status}
                  </span>
                  <span className="text-meta text-ink-3">
                    {r.threshold}
                  </span>
                </div>
                <p className="mt-0.5 text-meta leading-5 text-ink-2">
                  {r.rule}
                </p>
              </div>
            ))}
          </div>
        </>
      ) : (
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="font-head text-body font-bold text-ink">
            Restrictions
          </h2>
          <span className="text-meta text-ink-3">none active</span>
        </div>
      )}
      {scenario?.errors?.length ? (
        <div className="mt-2 pt-2">
          {scenario.errors.map((err, i) => (
            <p key={i} className="text-meta text-red">
              {typeof err === "string"
                ? err
                : `Move ${err.move ?? i}: ${err.error ?? "Move unavailable"}`}
            </p>
          ))}
        </div>
      ) : null}
    </section>
  );
}
