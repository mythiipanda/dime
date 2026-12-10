"use client";

import { moneyMillions } from "@/lib/money";
import { StatusPill } from "@/components/ds/StatusPill";
import { DataState } from "@/components/ds/DataState";
import type { CapSheetResponse, ScenarioResponse } from "@/lib/capsheet-fixture";
import { payrollPartial, type YearTotals } from "./cap-payroll";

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
  key: "cap" | "tax" | "apron1" | "apron2";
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

function roomCopy(delta: number): string {
  if (delta === 0) return "at threshold";
  const amount = moneyMillions(Math.abs(delta));
  return delta < 0 ? `over by ${amount}` : `under by ${amount}`;
}

function shortThresholdLabel(key: ThresholdDelta["key"]): string {
  return key === "cap"
    ? "Cap"
    : key === "tax"
      ? "Tax"
      : key === "apron1"
        ? "First apron"
        : "Second apron";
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
      className="flex flex-wrap items-baseline gap-x-3 gap-y-1"
    >
      {thresholdDeltas(lines).map((row) => {
        const delta = row.threshold - payroll;
        const breached = row.key !== "cap" && delta < 0;
        return (
          <li key={row.key} className="flex items-baseline gap-1 whitespace-nowrap">
            <span className="text-ink-3">{shortThresholdLabel(row.key)}</span>
            <span
              className={`tabular-nums ${breached ? "font-bold text-red" : "font-medium text-ink-2"}`}
            >
              {roomCopy(delta)}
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
      className="mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-meta"
    >
      {totals && lines && (
        <>
          <span className="flex flex-wrap items-baseline gap-x-2">
            <span className="whitespace-nowrap font-bold uppercase tracking-wide text-ink-3">
              {cur} payroll estimate
            </span>
            <strong className="font-head text-ui font-bold tabular-nums text-ink">
              {moneyMillions(totals.payroll)}
            </strong>
            <span className="whitespace-nowrap tabular-nums text-ink-3">
              {moneyMillions(totals.committed)} committed
            </span>
          </span>
          <ThresholdDeltaStrip payroll={totals.payroll} lines={lines} />
        </>
      )}
      {footnote && (
        <span className="basis-full leading-4">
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
