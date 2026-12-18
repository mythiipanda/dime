"use client";

import { useLayoutEffect, useRef, useState } from "react";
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
} from "@/components/ds/ThresholdAxis";

export type ApronState = {
  over_tax: boolean;
  over_apron1: boolean;
  over_apron2: boolean;
};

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
  const pad = span * 0.04;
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
      className="absolute inset-y-0 z-10 w-[7px] -translate-x-1/2 outline outline-1 outline-surface"
      style={{
        left: `${leftPercent}%`,
        backgroundColor: "var(--accent)",
      }}
    />
  );
}

function PositionedTag({
  percent,
  text,
  color = "var(--accent-ink)",
  className = "text-meta font-semibold",
}: {
  percent: number;
  text: string;
  color?: string;
  className?: string;
}) {
  const stripRef = useRef<HTMLSpanElement>(null);
  const tagRef = useRef<HTMLSpanElement>(null);
  const [shift, setShift] = useState(0);
  useLayoutEffect(() => {
    const compute = () => {
      const strip = stripRef.current;
      const tag = tagRef.current;
      if (!strip || !tag) return;
      const width = strip.clientWidth;
      const tagWidth = tag.offsetWidth;
      if (width <= 0 || tagWidth <= 0) return;
      const center = (percent / 100) * width;
      const half = tagWidth / 2 + 1;
      const clamped = Math.min(
        Math.max(center, half),
        Math.max(half, width - half),
      );
      setShift((current) => {
        const next = clamped - center;
        return Math.abs(next - current) < 0.5 ? current : next;
      });
    };
    compute();
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(compute);
    if (stripRef.current) observer?.observe(stripRef.current);
    if (tagRef.current) observer?.observe(tagRef.current);
    return () => observer?.disconnect();
  }, [percent, text]);
  return (
    <span ref={stripRef} className="relative block h-4 select-none">
      <span
        ref={tagRef}
        className={`absolute whitespace-nowrap tabular-nums leading-none ${className}`}
        style={{
          left: `${percent}%`,
          transform: `translateX(calc(-50% + ${shift}px))`,
          color,
        }}
      >
        {text}
      </span>
    </span>
  );
}

function zoneBandFill(toKey: string, beyondLast: boolean): string {
  if (beyondLast) {
    if (toKey === "apron2") {
      return "color-mix(in srgb, var(--red) 40%, transparent)";
    }
    if (toKey === "apron1") {
      return "color-mix(in srgb, var(--orange) 46%, transparent)";
    }
    if (toKey === "tax") {
      return "color-mix(in srgb, var(--orange) 20%, transparent)";
    }
    return "color-mix(in srgb, var(--ink) 14%, transparent)";
  }
  if (toKey === "apron2") {
    return "color-mix(in srgb, var(--orange) 46%, transparent)";
  }
  if (toKey === "apron1") {
    return "color-mix(in srgb, var(--orange) 20%, transparent)";
  }
  return "color-mix(in srgb, var(--ink) 14%, transparent)";
}

function ZoneBands({
  ticks,
  positionOf,
}: {
  ticks: readonly ThresholdTick[];
  positionOf: (value: number) => number;
}) {
  const ordered = [...ticks].sort((a, b) => a.value - b.value);
  const bands: { key: string; left: number; width: number; fill: string }[] = [];
  for (let index = 0; index < ordered.length - 1; index += 1) {
    const from = positionOf(ordered[index].value);
    const to = positionOf(ordered[index + 1].value);
    bands.push({
      key: `${ordered[index].key}-${ordered[index + 1].key}`,
      left: from,
      width: to - from,
      fill: zoneBandFill(ordered[index + 1].key, false),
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
        fill: zoneBandFill(last.key, true),
      });
    }
  }
  return (
    <>
      {bands.map((band) => (
        <span
          key={band.key}
          aria-hidden="true"
          className="absolute inset-y-0"
          style={{
            left: `${band.left}%`,
            width: `${band.width}%`,
            backgroundColor: band.fill,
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

function scaleTickColor(
  tick: ThresholdTick,
  payroll: number,
  state: ApronState | null | undefined,
  headlineKey: string | null | undefined,
): string {
  const presentation = thresholdPresentationState(tick, payroll, state);
  if (!headlineKey || tick.key === headlineKey) {
    if (tick.key === headlineKey && presentation === "clear") return "var(--ink)";
    return thresholdStateColor(presentation);
  }
  return "color-mix(in srgb, var(--ink-3) 64%, transparent)";
}

function GapMeasure({
  payrollPercent,
  thresholdPercent,
  color,
}: {
  payrollPercent: number;
  thresholdPercent: number;
  color: string;
}) {
  const left = Math.min(payrollPercent, thresholdPercent);
  const width = Math.abs(thresholdPercent - payrollPercent);
  if (width < 0.05) return null;
  return (
    <span
      aria-hidden="true"
      className="absolute top-1/2 h-[14px] -translate-y-1/2"
      style={{
        left: `${left}%`,
        width: `${width}%`,
        backgroundColor: `color-mix(in srgb, ${color} 34%, transparent)`,
      }}
    />
  );
}

function ThresholdScale({
  payroll,
  lines,
  state,
  headlineKey,
  className,
}: {
  payroll: number;
  lines: CapSheetResponse["lines"][string];
  state: ApronState | null | undefined;
  headlineKey?: string | null;
  className?: string;
}) {
  const ticks = thresholdTicks(lines).map((tick) => ({
    ...tick,
    name: tick.fullName.charAt(0).toUpperCase() + tick.fullName.slice(1),
    color: scaleTickColor(tick, payroll, state, headlineKey),
    muted: headlineKey != null && tick.key !== headlineKey,
  }));
  const { positionOf, payrollPosition } = scalePositions(payroll, ticks);
  const bindingTick = headlineKey
    ? ticks.find((tick) => tick.key === headlineKey)
    : undefined;
  const bindingPosition = bindingTick ? positionOf(bindingTick.value) : null;
  const margin = bindingTick ? bindingTick.value - payroll : null;
  const marginDirection = margin != null && margin < 0 ? "over" : "room";
  const marginColor =
    margin == null
      ? "var(--accent-ink)"
      : margin < 0
        ? "var(--red)"
        : margin < THREAT_ZONE
          ? "var(--orange)"
          : "var(--accent-ink)";
  const marginText =
    margin == null
      ? null
      : margin === 0
        ? "At the line"
        : `${formatMoneyCompact(Math.abs(margin))} ${marginDirection}`;
  return (
    <div className={className}>
      <div className="relative mt-3">
        <span aria-hidden="true">
          <PositionedTag
            percent={payrollPosition}
            text={formatMoneyCompact(payroll)}
            color="var(--accent-ink)"
            className="text-ui font-bold"
          />
        </span>
        <span aria-hidden="true" className="relative z-0 mt-1 block h-8">
          <span className="absolute inset-x-0 top-1/2 h-[14px] -translate-y-1/2 overflow-hidden bg-field">
            <ZoneBands ticks={ticks} positionOf={positionOf} />
          </span>
          {bindingPosition != null && (
            <GapMeasure
              payrollPercent={payrollPosition}
              thresholdPercent={bindingPosition}
              color={marginColor}
            />
          )}
          {ticks.map((tick) => (
            <ThresholdTickMark
              key={tick.key}
              color={tick.color}
              leftPercent={positionOf(tick.value)}
              hairline
              short
            />
          ))}
          <PayrollNeedle leftPercent={payrollPosition} />
        </span>
        {bindingPosition != null && marginText && (
          <div className="mt-0.5">
            <PositionedTag
              percent={(payrollPosition + bindingPosition) / 2}
              text={marginText}
              color={marginColor}
              className="text-ui font-semibold"
            />
          </div>
        )}
      </div>
      <ThresholdPositionedLabels
        className="mt-1"
        ticks={ticks}
        positionOf={positionOf}
        format={(value) => formatMoneyCompact(value)}
        spacious
      />
    </div>
  );
}

type OrientationLead = {
  verdict: string;
  bindingKey: string;
  over: boolean;
  note: string | null;
};

function orientationLead(
  state: ApronState | null | undefined,
  lines: CapSheetResponse["lines"][string] | undefined,
  payroll: number,
): OrientationLead | null {
  if (!state) return null;
  let verdict: string;
  let bindingKey: string;
  if (state.over_apron2) {
    verdict = "Over the second apron";
    bindingKey = "apron2";
  } else if (state.over_apron1) {
    verdict = "Over the first apron";
    bindingKey = "apron1";
  } else if (state.over_tax) {
    verdict = "Over the tax";
    bindingKey = "tax";
  } else {
    verdict = "Under tax";
    bindingKey = "tax";
  }
  const over = bindingKey !== "tax" || state.over_tax;
  const line = lines?.[bindingKey as keyof CapSheetResponse["lines"][string]];
  let note: string | null = null;
  if (typeof line === "number" && Number.isFinite(line - payroll)) {
    const delta = line - payroll;
    if (over && delta > 0) {
      note = "Exact apron team salary is over the line. The estimate is below it.";
    } else if (!over && delta < 0) {
      note = "Exact apron team salary is under the line. The estimate is above it.";
    }
  }
  return { verdict, bindingKey, over, note };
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
  const partial = payrollPartial(totals);
  const exactApronSalary = sheet.meta.ats_exact === true && !partial;
  const payrollLabel = exactApronSalary
    ? "Apron team salary"
    : partial
      ? "Payroll floor"
      : "Payroll estimate";
  const lead = totals
    ? orientationLead(state, lines, totals.payroll)
    : null;
  const partialTitle = partial
    ? "Incomplete or unknown salary components make this total a floor, not exact apron team salary"
    : undefined;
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
          {lead ? (
            <div>
              <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
                <span className="font-head text-title font-bold leading-[1.15] tracking-tight tabular-nums text-ink">
                  {formatMoneyCompact(totals.payroll)}
                </span>
                <span
                  className={`font-head text-title font-bold leading-[1.15] tracking-tight ${lead.over ? "text-red" : "text-ink"}`}
                >
                  {lead.verdict}
                </span>
              </div>
              <p
                className="mt-1 flex flex-wrap items-baseline gap-x-2 text-meta leading-4 text-ink-2"
                title={partialTitle}
              >
                <span>{payrollLabel}</span>
                <span className="text-ink-3">{" "}{cur}</span>
              </p>
              {lead.note && (
                <p className="mt-1 max-w-prose text-pretty text-meta leading-4 text-ink-3">
                  {lead.note}
                </p>
              )}
            </div>
          ) : (
            <div className="flex min-w-0 flex-wrap items-baseline gap-x-3">
              <span className="font-head text-title font-bold leading-none tracking-tight tabular-nums text-ink">
                {formatMoneyCompact(totals.payroll)}
              </span>
              <span className="inline-flex flex-wrap items-baseline gap-x-2 text-meta leading-4" title={partialTitle}>
                <span className="text-ink-2">{payrollLabel}</span>
                <span className="text-ink-3">{" "}{cur}</span>
              </span>
            </div>
          )}
          {lines ? (
            <ThresholdScale
              payroll={totals.payroll}
              lines={lines}
              state={state}
              headlineKey={lead?.bindingKey}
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
                ? `, ${payrollAdditions.join(", ")}`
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
