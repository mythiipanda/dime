"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { formatMoneyCompact } from "@/lib/money";
import { restrictionStatusLabel } from "@/lib/contract-labels";
import { DataState } from "@/components/ds/DataState";
import type { CapSheetResponse, ScenarioResponse } from "@/lib/capsheet-fixture";
import { type YearTotals } from "./cap-payroll";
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
  return delta < 0 ? `${amount} over` : amount;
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

function PayrollNeedle({
  leftPercent,
  payroll,
  caption,
}: {
  leftPercent: number;
  payroll: number;
  caption: string;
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
        className="absolute top-0 z-20 flex w-max flex-col items-center whitespace-nowrap"
        style={{
          left: `${leftPercent}%`,
          transform: `translateX(calc(-50% + ${shift}px))`,
        }}
      >
        <span className="ds-data-hero text-ink">
          {formatMoneyCompact(payroll)}
        </span>
        <span className="mt-0.5 text-meta leading-3 text-ink-3">{caption}</span>
      </span>
      <span
        aria-hidden="true"
        className="absolute -bottom-[4px] top-[40px] z-10 w-1 -translate-x-1/2 rounded-full"
        style={{ left: `${leftPercent}%`, backgroundColor: "var(--accent)" }}
      />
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
  return { text: deltaCopy(margin), color };
}

function ThresholdScale({
  payroll,
  lines,
  state,
  season,
  className,
}: {
  payroll: number;
  lines: CapSheetResponse["lines"][string];
  state: ApronState | null | undefined;
  season: string;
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
      <div className="relative pt-11">
        <span
          aria-hidden="true"
          className="relative z-0 block h-4 border-b-2 border-line-strong"
        >
          {ticks.map((tick) => (
            <ThresholdTickMark
              key={tick.key}
              color={tick.color}
              leftPercent={positionOf(tick.value)}
              hairline
            />
          ))}
        </span>
        <PayrollNeedle
          leftPercent={payrollPosition}
          payroll={payroll}
          caption={`Payroll estimate · ${season}`}
        />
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
  return (
    <div
      role="group"
      aria-label={`${sheet.team} payroll compared with cap thresholds for ${cur}`}
      className="text-meta"
    >
      {totals && lines && (
        <div>
          <ThresholdScale
            payroll={totals.payroll}
            lines={lines}
            state={state}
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
        const risk = thresholdMarginState(key, payroll, threshold);
        const riskColor =
          marginAgrees && (risk === "breached" || risk === "threatened")
            ? thresholdStateColor(risk)
            : over
              ? "var(--red)"
              : undefined;
        return (
          <div
            key={key}
            className="flex items-baseline justify-between gap-3"
          >
            <span className="text-ink-2">{label}</span>
            <span
              className={`whitespace-nowrap ds-data-sm ${riskColor ? "" : "text-ink"}`}
              style={riskColor ? { color: riskColor } : undefined}
            >
              {detail}
              {margin != null && margin > 0 && marginAgrees ? (
                <span className="sr-only"> room</span>
              ) : null}
            </span>
          </div>
        );
      })}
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
            <div className="flex items-baseline justify-between gap-3 border-b border-line pb-1">
              <h2 className={`min-w-0 font-head text-lg font-bold leading-6 tracking-tight ${anyOver ? "text-red" : "text-ink"}`}>
                {verdict}
                {scenario && !anyOver && restrictions.length === 0
                  ? " · no restrictions active"
                  : ""}
              </h2>
              <span className="shrink-0 text-meta leading-4 text-ink-3">Room</span>
            </div>
          )}
          <ApronDetailRows state={state} lines={lines} payroll={payroll} />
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
