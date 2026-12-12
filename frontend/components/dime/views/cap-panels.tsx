"use client";

import { formatMoneyCompact } from "@/lib/money";
import { DataState } from "@/components/ds/DataState";
import type { CapSheetResponse, ScenarioResponse } from "@/lib/capsheet-fixture";
import { payrollPartial, type YearTotals } from "./cap-payroll";
import {
  ThresholdPositionedLabels,
  thresholdTicks,
  type ThresholdTick,
} from "@/components/ds/ThresholdAxis";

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

function deltaCopy(delta: number): string {
  const amount = formatMoneyCompact(Math.abs(delta));
  return delta < 0 ? `${amount} over` : `${amount} room`;
}

function payrollAdditionParts(
  totals: YearTotals,
  includePending: boolean,
): string[] {
  const parts: string[] = [];
  if (totals.base.cap_holds > 0) {
    parts.push(`+${formatMoneyCompact(totals.base.cap_holds)} cap holds`);
  }
  if (totals.base.incomplete_roster_charges > 0) {
    parts.push(
      `+${formatMoneyCompact(totals.base.incomplete_roster_charges)} roster charges`,
    );
  }
  if (includePending && totals.pending > 0) {
    parts.push(`+${formatMoneyCompact(totals.pending)} team options`);
  }
  return parts;
}

function scalePositions(
  payroll: number,
  ticks: readonly ThresholdTick[],
): { positionOf: (value: number) => number; payrollPosition: number } {
  const values = [...ticks.map((tick) => tick.value), payroll];
  const low = Math.min(...values);
  const high = Math.max(...values);
  const span = Math.max(high - low, 1);
  const pad = span * 0.025;
  const positionOf = (value: number) =>
    ((value - low + pad) / (span + pad * 2)) * 100;
  return { positionOf, payrollPosition: positionOf(payroll) };
}

function zoneBands(
  ticks: readonly ThresholdTick[],
  positionOf: (value: number) => number,
): { key: string; from: number; to: number; color: string }[] {
  const ordered = [...ticks].sort((a, b) => a.value - b.value);
  const bands: { key: string; from: number; to: number; color: string }[] = [];
  for (let index = 0; index < ordered.length; index += 1) {
    const tick = ordered[index];
    if (tick.key === "cap") continue;
    const next = ordered[index + 1];
    bands.push({
      key: tick.key,
      from: positionOf(tick.value),
      to: next ? positionOf(next.value) : 100,
      color: tick.color,
    });
  }
  return bands;
}

function PayrollNeedle({ leftPercent }: { leftPercent: number }) {
  return (
    <span
      aria-hidden="true"
      className="absolute bottom-0 top-[-3px] w-[2px] -translate-x-1/2"
      style={{ left: `${leftPercent}%`, backgroundColor: "var(--ink)" }}
    >
      <span
        className="absolute -top-[5px] left-1/2 -translate-x-1/2 border-x-[4px] border-t-[5px] border-x-transparent"
        style={{ borderTopColor: "var(--ink)" }}
      />
    </span>
  );
}

function ThresholdScale({
  payroll,
  lines,
  className,
}: {
  payroll: number;
  lines: CapSheetResponse["lines"][string];
  className?: string;
}) {
  const ticks = thresholdTicks(lines);
  const { positionOf, payrollPosition } = scalePositions(payroll, ticks);
  const bands = zoneBands(ticks, positionOf);
  return (
    <div className={className}>
      <span
        aria-hidden="true"
        className="relative mt-2 block h-3 border-b-2 border-line-strong"
      >
        {bands.map((band) => (
          <span
            key={band.key}
            className="absolute inset-y-0"
            style={{
              left: `${band.from}%`,
              width: `${band.to - band.from}%`,
              backgroundColor: `color-mix(in srgb, ${band.color} 11%, transparent)`,
            }}
          />
        ))}
        {ticks.map((tick) => (
          <span
            key={tick.key}
            className="absolute inset-y-0 w-[2px] -translate-x-1/2"
            style={{
              left: `${positionOf(tick.value)}%`,
              backgroundColor: tick.color,
            }}
          />
        ))}
        <PayrollNeedle leftPercent={payrollPosition} />
      </span>
      <ThresholdPositionedLabels
        className="mt-1.5"
        ticks={ticks}
        positionOf={positionOf}
        format={(value) => formatMoneyCompact(value)}
        detailOf={(tick) => {
          const delta = tick.value - payroll;
          if (delta === 0) return null;
          return {
            text: deltaCopy(delta),
            color: delta < 0 && tick.key !== "cap" ? "var(--red)" : undefined,
          };
        }}
      />
    </div>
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
  const payrollDiverges =
    totals != null && totals.payroll - totals.committed >= 1;
  const payrollAdditions =
    totals && payrollDiverges
      ? payrollAdditionParts(totals, includePending)
      : [];
  return (
    <div
      role="group"
      aria-label={`${sheet.team} cap orientation for ${cur}`}
      className="mt-2 border-b border-line-soft pb-3 text-meta"
      style={{ paddingRight: "var(--cap-grid-gutter, 0px)" }}
    >
      {totals && lines && (
        <div
          aria-label="Payroll compared with cap thresholds"
          className="flex flex-wrap items-center gap-x-8 gap-y-2"
        >
          <div className="shrink-0">
            <span className="block whitespace-nowrap text-meta leading-4 text-ink-3">
              {cur} payroll
            </span>
            <span className="mt-1 block whitespace-nowrap font-head text-[1.5rem] font-bold leading-none tabular-nums text-ink">
              {formatMoneyCompact(totals.payroll)}
            </span>
            {payrollDiverges && (
              <span className="mt-1.5 block max-w-60 text-pretty text-meta leading-4 text-ink-3">
                Committed salary {formatMoneyCompact(totals.committed)}
                {totals.base.dead_money > 0
                  ? ` including ${formatMoneyCompact(totals.base.dead_money)} dead money`
                  : ""}
                {payrollAdditions.length > 0
                  ? ` · ${payrollAdditions.join(" · ")}`
                  : ""}
              </span>
            )}
          </div>
          <ThresholdScale
            payroll={totals.payroll}
            lines={lines}
            className="min-w-64 flex-1"
          />
        </div>
      )}
      {showStatus && !state && (
        <DataState
          tone="absent"
          label="Apron state unavailable."
          className="mt-1"
        />
      )}
    </div>
  );
}

function ApronDetailRows({
  state,
  lines,
  payroll,
}: {
  state: ApronState;
  lines: CapSheetResponse["lines"][string] | undefined;
  payroll: number | null;
}) {
  const rows = [
    ["tax", "Tax", state.over_tax],
    ["apron1", "First apron", state.over_apron1],
    ["apron2", "Second apron", state.over_apron2],
  ] as const;
  return (
    <div className="space-y-1.5 text-meta">
      {rows.map(([key, label, over]) => {
        const threshold = lines?.[key];
        const margin =
          threshold != null && payroll != null ? threshold - payroll : null;
        const marginAgrees =
          margin != null && (margin === 0 || over === (margin < 0));
        const detail =
          margin == null || !marginAgrees
            ? over
              ? "over"
              : "under"
            : margin === 0
              ? "at the line"
              : deltaCopy(margin);
        return (
          <div
            key={key}
            className="flex items-baseline justify-between gap-3"
          >
            <span className="text-ink-2">{label}</span>
            <span className={`whitespace-nowrap tabular-nums ${over ? "text-red" : "text-ink-2"}`}>
              {detail}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function RestrictionList({
  restrictions,
}: {
  restrictions: NonNullable<ScenarioResponse["restrictions"]>;
}) {
  return (
    <div className="space-y-2">
      {restrictions.map((r, i) => (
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
  );
}

export function PayrollTaxBySeason({
  sheet,
  seasons,
  yearTotals,
}: {
  sheet: CapSheetResponse;
  seasons: string[];
  yearTotals: (season: string) => YearTotals | null;
}) {
  const rows = seasons.flatMap((season) => {
    const totals = yearTotals(season);
    const tax = sheet.lines[season]?.tax;
    if (!totals || tax == null) return [];
    return [{ season, delta: tax - totals.payroll }];
  });
  if (rows.length === 0) return null;
  return (
    <div className="space-y-1.5 text-meta">
      {rows.map((row) => (
        <div
          key={row.season}
          className="flex items-baseline justify-between gap-3"
        >
          <span className="text-ink-2">{row.season}</span>
          <span
            className={`whitespace-nowrap tabular-nums ${
              row.delta < 0 ? "text-red" : "text-ink-2"
            }`}
          >
            {row.delta === 0 ? "at the line" : deltaCopy(row.delta)}
          </span>
        </div>
      ))}
    </div>
  );
}

export function CapStatusPanel({
  sheet,
  totals,
  state,
  scenario,
}: {
  sheet: CapSheetResponse;
  totals: YearTotals | null;
  state: ApronState | null | undefined;
  scenario: ScenarioResponse | null;
}) {
  const restrictions = scenario?.restrictions ?? [];
  const errors = scenario?.errors ?? [];
  const anyOver = !!state && (state.over_tax || state.over_apron1 || state.over_apron2);
  const verdict = !state
    ? null
    : state.over_apron2
      ? "Over the second apron"
      : state.over_apron1
        ? "Over the first apron"
        : state.over_tax
          ? "Over the tax"
          : "Under tax and both aprons";
  const screening = state != null && apronScreeningEstimate(sheet, totals);
  const evaluationSeason = scenario?.season ?? sheet.season;
  const lines = sheet.lines[evaluationSeason];
  const payroll = scenario?.pay_after ?? totals?.payroll ?? null;
  return (
    <section aria-label="Cap status">
      {!state ? (
        <DataState
          tone="absent"
          label="Apron state unavailable."
        />
      ) : (
        <div className="space-y-2">
          {verdict && (
            <h2 className={`font-head text-xl font-bold leading-7 tracking-tight ${anyOver ? "text-red" : "text-ink"}`}>
              {verdict}
              {scenario && !anyOver && restrictions.length === 0
                ? " · no restrictions active"
                : ""}
            </h2>
          )}
          {scenario && (
            <ApronDetailRows state={state} lines={lines} payroll={payroll} />
          )}
          {restrictions.length > 0 && (
            <div className="border-t border-line-soft pt-2">
              <RestrictionList restrictions={restrictions} />
            </div>
          )}
          {screening && (
            <p className="border-t border-line-soft pt-2 text-meta leading-5 text-ink-3">
              Screening estimate from the salary ledger; not a final
              CBA legality determination.
            </p>
          )}
        </div>
      )}
      {errors.length > 0 && (
        <div className="mt-2 pt-2">
          {errors.map((err, i) => (
            <p key={i} className="text-meta text-red">
              {typeof err === "string"
                ? err
                : `Move ${err.move ?? i}: ${err.error ?? "Move unavailable"}`}
            </p>
          ))}
        </div>
      )}
    </section>
  );
}
