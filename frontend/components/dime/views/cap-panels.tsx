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

function NeedleTag({
  percent,
  text,
}: {
  percent: number;
  text: string;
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
        className="absolute whitespace-nowrap text-meta font-semibold tabular-nums leading-none text-accent-ink"
        style={{
          left: `${percent}%`,
          transform: `translateX(calc(-50% + ${shift}px))`,
        }}
      >
        {text}
      </span>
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
  over: boolean | null,
): ThresholdTickDetail {
  const margin = tick.value - payroll;
  if (!Number.isFinite(margin)) return null;
  if (margin === 0) return { text: "at the line" };
  const conflicts =
    over != null && (over ? margin > 0 : margin < 0);
  const risk = thresholdMarginState(tick.key, payroll, tick.value);
  const color =
    !conflicts && (risk === "breached" || risk === "threatened")
      ? thresholdStateColor(risk)
      : undefined;
  const text = deltaCopy(margin);
  return {
    text: risk === "threatened" && !conflicts ? `only ${text}` : text,
    color,
  };
}

function ThresholdScale({
  payroll,
  lines,
  state,
  headlineKey,
  partial,
  className,
}: {
  payroll: number;
  lines: CapSheetResponse["lines"][string];
  state: ApronState | null | undefined;
  headlineKey?: string | null;
  partial?: boolean;
  className?: string;
}) {
  const ticks = thresholdTicks(lines).map((tick) => ({
    ...tick,
    name: tick.fullName.charAt(0).toUpperCase() + tick.fullName.slice(1),
    color: thresholdStateColor(
      thresholdPresentationState(tick, payroll, state),
    ),
  }));
  const { positionOf, payrollPosition } = scalePositions(payroll, ticks);
  return (
    <div className={className}>
      <div className="relative mt-4">
        <NeedleTag
          percent={payrollPosition}
          text={`Payroll ${formatMoneyCompact(payroll)}${partial ? " (partial)" : ""}`}
        />
        <span
          aria-hidden="true"
          className="relative z-0 mt-1 block h-4 border-b-2 border-line-strong"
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
        detailOf={(tick) =>
          tick.key === headlineKey
            ? null
            : scaleRoomDetail(tick, payroll, stateOver(tick.key, state))
        }
        spacious
      />
    </div>
  );
}

type OrientationLead = {
  verdict: string;
  margin: string | null;
  bindingKey: string | null;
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
  let margin: string | null = null;
  let note: string | null = null;
  if (typeof line === "number" && Number.isFinite(line - payroll)) {
    const delta = line - payroll;
    const amount = formatMoneyCompact(Math.abs(delta));
    if (over && delta < 0) margin = `by ${amount}`;
    if (!over && delta > 0) margin = `${amount} of room`;
    if (over && delta > 0) {
      note = `Verdict reflects exact apron team salary — the floor estimate sits ${amount} under the line.`;
    } else if (!over && delta < 0) {
      note = `Verdict reflects exact apron team salary — the estimate sits ${amount} over the line.`;
    }
  }
  return { verdict, margin, bindingKey: margin ? bindingKey : null, over, note };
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
  const lead = totals ? orientationLead(state, lines, totals.payroll) : null;
  const partial = payrollPartial(totals);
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
              <div
                className={`font-head text-title font-bold leading-[1.15] tracking-tight ${lead.over ? "text-red" : "text-ink"}`}
              >
                {lead.verdict}
                {lead.margin ? (lead.over ? ` ${lead.margin}` : ` — ${lead.margin}`) : ""}
              </div>
              <p
                className="mt-1 text-meta leading-4 text-ink-3"
                title={partialTitle}
              >
                Payroll estimate
                {partial && !lines ? " (partial)" : ""} · {cur}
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
              <span className="text-meta leading-4 text-ink-3" title={partialTitle}>
                Payroll estimate
                {partial ? " (partial)" : ""} · {cur}
              </span>
            </div>
          )}
          {lines ? (
            <ThresholdScale
              payroll={totals.payroll}
              lines={lines}
              state={state}
              headlineKey={lead?.bindingKey}
              partial={partial}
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
