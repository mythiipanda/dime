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

export function apronScreeningEstimate(
  sheet: CapSheetResponse,
  totals: YearTotals | null,
): boolean {
  return (
    sheet.meta.ats_exact === false ||
    Boolean(sheet.meta.salary_basis) ||
    payrollPartial(totals)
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
  const fmtDelta = (v: number) => `${v >= 0 ? "+" : "−"}${moneyMillions(Math.abs(v))}`;
  return (
    <div className="mt-5 overflow-hidden rounded-[var(--radius-card)] border border-line-soft bg-line">
      {totals && lines && (() => {
        const capRoomVal = lines.cap - totals.payroll;
        const a1 = lines.apron1 - totals.payroll;
        const a2 = lines.apron2 - totals.payroll;
        const stats: { label: string; value: string; delta?: number }[] = [
          { label: `${cur} payroll`, value: moneyMillions(totals.payroll) },
          { label: "Cap room", value: fmtDelta(capRoomVal), delta: capRoomVal },
          { label: "1st-apron room", value: fmtDelta(a1), delta: a1 },
          { label: "2nd-apron room", value: fmtDelta(a2), delta: a2 },
        ];
        return (
          <dl aria-label={`${sheet.team} cap orientation for ${cur}`} className="grid grid-cols-2 gap-px sm:grid-cols-4">
            {stats.map((stat) => {
              const over = stat.delta != null && stat.delta < 0;
              return (
                <div
                  key={stat.label}
                  className={`min-w-0 px-4 py-3 ${over ? "bg-red/10" : "bg-surface"}`}
                >
                  <dt className={`text-meta font-bold uppercase tracking-wide ${over ? "text-red" : "text-ink-3"}`}>
                    {stat.label}
                  </dt>
                  <dd className={`mt-0.5 font-head text-xl font-bold leading-none tabular-nums ${over ? "text-red" : "text-ink"}`}>
                    {stat.value}
                    {over && (
                      <span className="ml-2 align-middle text-meta font-bold uppercase tracking-wide">
                        over
                      </span>
                    )}
                  </dd>
                </div>
              );
            })}
          </dl>
        );
      })()}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-line-soft bg-surface px-4 py-2 text-meta">
      {showStatus &&
        (state ? (
          <>
            <span className="flex items-center gap-1.5">
              <span className="text-ink-2">Tax</span>
              <StatusPill tone={state.over_tax ? "red" : "neutral"}>
                {state.over_tax ? "over" : "under"}
              </StatusPill>
            </span>
            {apronScreeningEstimate(sheet, totals) && (
              <span className="text-ink-3">
                Screening estimate from the salary ledger; not a
                final CBA legality determination.
              </span>
            )}
          </>
        ) : (
          <DataState
            tone="absent"
            label="Apron state unavailable."
          />
        ))}
      </div>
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
