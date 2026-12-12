"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { formatMoneyCompact } from "@/lib/money";
import { restrictionStatusLabel } from "@/lib/contract-labels";
import { DataState } from "@/components/ds/DataState";
import type { CapSheetResponse, ScenarioResponse } from "@/lib/capsheet-fixture";
import { payrollPartial, thresholdStateColor, type YearTotals } from "./cap-payroll";
import {
  ThresholdPositionedLabels,
  ThresholdTickMark,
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

function PayrollNeedle({
  leftPercent,
  payroll,
  season,
}: {
  leftPercent: number;
  payroll: number;
  season: string;
}) {
  const labelRef = useRef<HTMLSpanElement>(null);
  const [shift, setShift] = useState(0);
  useLayoutEffect(() => {
    const label = labelRef.current;
    const frame = label?.parentElement;
    if (!label || !frame) return undefined;
    const compute = () => {
      const width = frame.clientWidth;
      if (width === 0) return;
      const center = (leftPercent / 100) * width;
      const half = label.offsetWidth / 2;
      const clamped = Math.min(
        Math.max(center, half + 1),
        Math.max(half + 1, width - half - 1),
      );
      setShift((current) => {
        const next = clamped - center;
        return Math.abs(current - next) < 0.5 ? current : next;
      });
    };
    compute();
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(compute);
    observer?.observe(frame);
    observer?.observe(label);
    return () => observer?.disconnect();
  }, [leftPercent]);
  return (
    <>
      <span
        ref={labelRef}
        className="absolute top-0 z-20 flex w-max flex-col whitespace-nowrap"
        style={{
          left: `${leftPercent}%`,
          transform: `translateX(calc(-50% + ${shift}px))`,
        }}
      >
        <span className="text-meta leading-4 text-ink-3">{season} payroll</span>
        <span className="ds-data-hero text-ink">
          {formatMoneyCompact(payroll)}
        </span>
      </span>
      <span
        aria-hidden="true"
        className="absolute -bottom-[5px] top-[43px] z-10 w-[3px] -translate-x-1/2 rounded-full"
        style={{ left: `${leftPercent}%`, backgroundColor: "var(--accent)" }}
      />
    </>
  );
}

function ThresholdScale({
  payroll,
  lines,
  season,
  className,
}: {
  payroll: number;
  lines: CapSheetResponse["lines"][string];
  season: string;
  className?: string;
}) {
  const ticks = thresholdTicks(lines).map((tick) => ({
    ...tick,
    color: thresholdStateColor(tick.key, tick.value, payroll),
  }));
  const { positionOf, payrollPosition } = scalePositions(payroll, ticks);
  return (
    <div className={className}>
      <div className="relative pt-12">
        <span
          aria-hidden="true"
          className="relative z-0 block h-5 border-b-2 border-line-strong"
        >
          {ticks.map((tick) => (
            <ThresholdTickMark
              key={tick.key}
              color={tick.color}
              leftPercent={positionOf(tick.value)}
            />
          ))}
        </span>
        <PayrollNeedle
          leftPercent={payrollPosition}
          payroll={payroll}
          season={lines.projected ? `Projected ${season}` : season}
        />
      </div>
      <ThresholdPositionedLabels
        className="mt-2"
        ticks={ticks}
        positionOf={positionOf}
        format={(value) => formatMoneyCompact(value)}
        spacious
        detailOf={(tick) => {
          const delta = tick.value - payroll;
          if (delta === 0) return null;
          const stateColor = thresholdStateColor(tick.key, tick.value, payroll);
          return {
            text: deltaCopy(delta),
            color:
              tick.key !== "cap" && stateColor !== "var(--ink-3)"
                ? stateColor
                : undefined,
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
      aria-label={`${sheet.team} payroll compared with cap thresholds for ${cur}`}
      className="mt-2 border-b border-line-soft pb-3 text-meta"
      style={{ paddingRight: "var(--cap-grid-gutter, 0px)" }}
    >
      {totals && lines && (
        <div>
          <ThresholdScale
            payroll={totals.payroll}
            lines={lines}
            season={cur}
            className="min-w-0"
          />
          {payrollDiverges && (
            <p className="mt-2 max-w-prose text-pretty text-meta leading-4 text-ink-3">
              Committed salary {formatMoneyCompact(totals.committed)}
              {totals.base.dead_money > 0
                ? ` including ${formatMoneyCompact(totals.base.dead_money)} dead money`
                : ""}
              {payrollAdditions.length > 0
                ? ` · ${payrollAdditions.join(" · ")}`
                : ""}
            </p>
          )}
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
          <div className="text-meta">
            <span
              className={`font-bold tracking-wide ${r.status === "active" ? "text-red" : r.status === "trigger" ? "text-ink" : "text-ink-3"}`}
            >
              {restrictionStatusLabel(r.status)}
            </span>{" "}
            <span className="text-ink-3">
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
