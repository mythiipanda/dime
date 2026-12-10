"use client";

import { moneyMillions } from "@/lib/money";
import { StatusPill } from "@/components/ds/StatusPill";
import { DataState } from "@/components/ds/DataState";
import type { CapSheetResponse, ScenarioResponse } from "@/lib/capsheet-fixture";
import { payrollPartial, type YearTotals } from "./cap-payroll";
import { THRESHOLD_LINES, ThresholdSwatch, type ThresholdKey } from "@/components/ds/ThresholdAxis";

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

function thresholdLabel(key: ThresholdDelta["key"]): string {
  const fullName = THRESHOLD_LINES.find((line) => line.key === key)?.fullName ?? key;
  return fullName.charAt(0).toUpperCase() + fullName.slice(1);
}

function deltaCopy(delta: number): string {
  if (delta === 0) return "At threshold";
  const amount = moneyMillions(Math.abs(delta));
  return delta < 0 ? `${amount} over` : `${amount} below`;
}

function ThresholdDeltaStrip({
  payroll,
  lines,
}: {
  payroll: number;
  lines: CapSheetResponse["lines"][string];
}) {
  return (
    <ol
      aria-label="Payroll compared with cap thresholds"
      className="grid min-w-0 flex-1 grid-cols-2 gap-px overflow-hidden rounded-control border border-line bg-line shadow-hairline sm:grid-cols-4"
    >
      {thresholdDeltas(lines).map((row) => {
        const delta = row.threshold - payroll;
        const breached = row.key !== "cap" && delta < 0;
        return (
          <li
            key={row.key}
            className="min-w-0 bg-surface px-3 py-2"
            aria-label={`${thresholdLabel(row.key)}: ${deltaCopy(delta)}`}
          >
            <span className="flex items-center gap-1.5 whitespace-nowrap text-meta font-semibold leading-4 text-ink-3">
              <ThresholdSwatch lineKey={row.key} />
              {thresholdLabel(row.key)}
            </span>
            <span
              className={`mt-0.5 block whitespace-nowrap text-ui font-semibold leading-5 tabular-nums ${breached ? "text-red" : "text-ink"}`}
            >
              {deltaCopy(delta)}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

export function CapOrientation({
  sheet,
  totals,
  lines,
  state,
  showStatus,
}: {
  sheet: CapSheetResponse;
  totals: YearTotals | null;
  lines: CapSheetResponse["lines"][string] | undefined;
  state: ApronState | null | undefined;
  showStatus: boolean;
}) {
  const cur = sheet.season;
  const screening = apronScreeningEstimate(sheet, totals);
  const footnote = showStatus && (!state || screening);
  return (
    <div
      role="group"
      aria-label={`${sheet.team} cap orientation for ${cur}`}
      className="mt-3 text-meta"
    >
      {totals && lines && (
        <div className="flex flex-col gap-2 lg:flex-row lg:items-stretch">
          <dl className="grid shrink-0 grid-cols-2 overflow-hidden rounded-control border border-line bg-surface shadow-hairline">
            <div className="min-w-0 border-r border-line-soft px-3 py-2">
              <dt className="whitespace-nowrap text-meta font-semibold leading-4 text-ink-3">
                {cur} payroll
              </dt>
              <dd className="mt-0.5 whitespace-nowrap font-head text-title font-bold leading-none tracking-tight tabular-nums text-ink">
                {moneyMillions(totals.payroll)}
              </dd>
            </div>
            <div className="min-w-0 px-3 py-2">
              <dt className="whitespace-nowrap text-meta font-semibold leading-4 text-ink-3">
                Committed salary
              </dt>
              <dd className="mt-1 whitespace-nowrap text-ui font-semibold leading-5 tabular-nums text-ink-2">
                {moneyMillions(totals.committed)}
              </dd>
            </div>
          </dl>
          <ThresholdDeltaStrip payroll={totals.payroll} lines={lines} />
        </div>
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
