"use client";

import { formatMoneyCompact } from "@/lib/money";
import { restrictionStatusLabel } from "@/lib/contract-labels";
import { DataState } from "@/components/ds/DataState";
import type { CapSheetResponse, ScenarioResponse } from "@/lib/capsheet-fixture";
import { payrollPartial, type YearTotals } from "./cap-payroll";
import {
  ThresholdPositionedLabels,
  ThresholdTickMark,
  thresholdTicks,
  type ThresholdTick,
  type ThresholdTickDetail,
} from "@/components/ds/ThresholdAxis";

export type ApronState = {
  over_tax: boolean;
  over_apron1: boolean;
  over_apron2: boolean;
};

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

export type ThresholdMarginState = "reference" | "clear" | "threatened" | "breached";

const THREAT_ZONE = 10_000_000;

function thresholdMarginState(
  line: string,
  payroll: number | null | undefined,
  threshold: number | null | undefined,
): ThresholdMarginState {
  if (line === "cap" || payroll == null || threshold == null) return "reference";
  const margin = threshold - payroll;
  if (margin < 0) return "breached";
  if (margin < THREAT_ZONE) return "threatened";
  return "clear";
}

export function thresholdStateColor(state: ThresholdMarginState): string {
  if (state === "breached") return "var(--red)";
  if (state === "threatened") return "var(--orange)";
  if (state === "reference") return "var(--ink-2)";
  return "var(--ink-3)";
}

function PayrollNeedle({ leftPercent }: { leftPercent: number }) {
  return (
    <span
      aria-hidden="true"
      className="absolute -inset-y-[3px] z-10 w-[3px] -translate-x-1/2 rounded-full"
      style={{
        left: `${leftPercent}%`,
        backgroundColor: "var(--accent)",
        boxShadow: "0 0 0 1px var(--surface)",
      }}
    />
  );
}

function PayrollNeedleLabel({
  leftPercent,
  payroll,
}: {
  leftPercent: number;
  payroll: number;
}) {
  return (
    <span
      aria-hidden="true"
      className="absolute -top-0.5 z-10 -translate-x-1/2 whitespace-nowrap text-meta font-bold leading-3 text-accent-ink"
      style={{
        left: `min(max(${leftPercent}%, 2.5rem), calc(100% - 2.5rem))`,
        fontVariantNumeric: "tabular-nums lining-nums",
      }}
    >
      {formatMoneyCompact(payroll)}
    </span>
  );
}

function ZoneBands({
  ticks,
  positionOf,
}: {
  ticks: readonly ThresholdTick[];
  positionOf: (value: number) => number;
}) {
  const ordered = [...ticks].sort((a, b) => a.value - b.value);
  const alphas = [14, 22, 30, 38];
  const bands: { key: string; left: number; width: number; alpha: number }[] = [];
  for (let index = 0; index < ordered.length - 1; index += 1) {
    const from = positionOf(ordered[index].value);
    const to = positionOf(ordered[index + 1].value);
    bands.push({
      key: `${ordered[index].key}-${ordered[index + 1].key}`,
      left: from,
      width: to - from,
      alpha: alphas[Math.min(index, alphas.length - 1)],
    });
  }
  const last = ordered[ordered.length - 1];
  if (last) {
    const from = positionOf(last.value);
    if (from < 100) {
      bands.push({
        key: `beyond-${last.key}`,
        left: from,
        width: 100 - from,
        alpha: alphas[alphas.length - 1],
      });
    }
  }
  return (
    <>
      {bands.map((band) => (
        <span
          key={band.key}
          aria-hidden="true"
          className="absolute bottom-0 h-[5px]"
          style={{
            left: `${band.left}%`,
            width: `${band.width}%`,
            backgroundColor: `color-mix(in srgb, var(--ink-3) ${band.alpha}%, transparent)`,
          }}
        />
      ))}
    </>
  );
}

function stateOver(
  key: string,
  state: ApronState | null | undefined,
): boolean | null {
  if (!state) return null;
  if (key === "tax") return state.over_tax;
  if (key === "apron1") return state.over_apron1;
  if (key === "apron2") return state.over_apron2;
  return null;
}

export function thresholdPresentationState(
  tick: { key: string; value: number | undefined },
  payroll: number | null | undefined,
  state: ApronState | null | undefined,
): ThresholdMarginState {
  const over = stateOver(tick.key, state);
  if (over === true) return "breached";
  const estimate = thresholdMarginState(tick.key, payroll, tick.value);
  if (over === false && estimate === "breached") return "clear";
  return estimate;
}

function scaleRoomDetail(
  tick: ThresholdTick,
  payroll: number,
): ThresholdTickDetail {
  const margin = tick.value - payroll;
  if (!Number.isFinite(margin)) return null;
  if (margin === 0) return { text: "at the line" };
  const risk = thresholdMarginState(tick.key, payroll, tick.value);
  const color =
    risk === "breached" || risk === "threatened"
      ? thresholdStateColor(risk)
      : undefined;
  const text = deltaCopy(margin);
  return {
    text: risk === "threatened" ? `only ${text}` : text,
    color,
  };
}

function ThresholdScale({
  payroll,
  lines,
  state,
  className,
}: {
  payroll: number;
  lines: CapSheetResponse["lines"][string];
  state: ApronState | null | undefined;
  className?: string;
}) {
  const ticks = thresholdTicks(lines).map((tick) => ({
    ...tick,
    color: thresholdStateColor(
      thresholdPresentationState(tick, payroll, state),
    ),
  }));
  const { positionOf, payrollPosition } = scalePositions(payroll, ticks);
  return (
    <div className={className}>
      <div className="relative mt-3 pt-4">
        <PayrollNeedleLabel leftPercent={payrollPosition} payroll={payroll} />
        <span
          aria-hidden="true"
          className="relative z-0 block h-4 border-b-2 border-line-strong"
        >
          <ZoneBands ticks={ticks} positionOf={positionOf} />
          {ticks.map((tick) => (
            <ThresholdTickMark
              key={tick.key}
              color={tick.color}
              leftPercent={positionOf(tick.value)}
              hairline
            />
          ))}
          <PayrollNeedle leftPercent={payrollPosition} />
        </span>
      </div>
      <ThresholdPositionedLabels
        className="mt-2"
        ticks={ticks}
        positionOf={positionOf}
        format={(value) => formatMoneyCompact(value)}
        detailOf={(tick) => scaleRoomDetail(tick, payroll)}
        spacious
      />
    </div>
  );
}

function apronVerdict(state: ApronState | null | undefined): string | null {
  if (!state) return null;
  if (state.over_apron2) return "Over the second apron";
  if (state.over_apron1) return "Over the first apron";
  if (state.over_tax) return "Over the tax";
  return "Under tax and both aprons";
}

export function CapOrientation({
  sheet,
  totals,
  lines,
  state,
  showStatus,
  includePending,
  season,
}: {
  sheet: CapSheetResponse;
  totals: YearTotals | null;
  lines: CapSheetResponse["lines"][string] | undefined;
  state: ApronState | null | undefined;
  showStatus: boolean;
  includePending: boolean;
  season?: string;
}) {
  const cur = season ?? sheet.season;
  const payrollDiverges =
    totals != null && totals.payroll - totals.committed >= 1;
  const payrollAdditions =
    totals && payrollDiverges
      ? payrollAdditionParts(totals, includePending)
      : [];
  const verdict = apronVerdict(state);
  const anyOver =
    !!state && (state.over_tax || state.over_apron1 || state.over_apron2);
  const partial = payrollPartial(totals);
  return (
    <div
      role="group"
      aria-label={lines
        ? `${sheet.team} payroll compared with cap thresholds for ${cur}`
        : `${sheet.team} payroll estimate for ${cur}`}
      className="text-meta"
    >
      {totals && (
        <div>
          <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-1.5">
            <div className="flex min-w-0 flex-wrap items-baseline gap-x-3">
              <span className="font-head text-title font-bold leading-none tracking-tight tabular-nums text-ink">
                {formatMoneyCompact(totals.payroll)}
              </span>
              <span
                className="text-meta leading-4 text-ink-3"
                title={
                  partial
                    ? "Incomplete or unknown salary components make this total a floor, not exact apron team salary"
                    : undefined
                }
              >
                Payroll estimate
                {partial ? " (partial)" : ""} · {cur}
              </span>
            </div>
            {verdict && (
              <span
                className={`text-ui font-bold leading-5 ${anyOver ? "text-red" : "text-ink-2"}`}
              >
                {verdict}
              </span>
            )}
          </div>
          {lines ? (
            <ThresholdScale
              payroll={totals.payroll}
              lines={lines}
              state={state}
              className="min-w-0"
            />
          ) : (
            <DataState
              tone="absent"
              label={showStatus && !state
                ? "Cap thresholds and apron state unavailable."
                : "Cap thresholds unavailable."}
              className="mt-3"
            />
          )}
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
      {showStatus && !state && lines && (
        <DataState
          tone="absent"
          label="Apron state unavailable."
          className="mt-1"
        />
      )}
    </div>
  );
}

export function RestrictionList({
  restrictions,
}: {
  restrictions: NonNullable<ScenarioResponse["restrictions"]>;
}) {
  return (
    <div className="grid gap-x-6 gap-y-3 sm:grid-cols-2 xl:grid-cols-3">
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
