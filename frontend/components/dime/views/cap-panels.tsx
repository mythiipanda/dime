"use client";

import { formatMoneyCompact } from "@/lib/money";
import { StatusPill } from "@/components/ds/StatusPill";
import { DataState } from "@/components/ds/DataState";
import type { CapSheetResponse, ScenarioResponse } from "@/lib/capsheet-fixture";
import { payrollPartial, type YearTotals } from "./cap-payroll";
import {
  ThresholdPositionedLabels,
  thresholdColor,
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
  if (delta === 0) return "at threshold";
  const amount = formatMoneyCompact(Math.abs(delta));
  return delta < 0 ? `${amount} over` : `${amount} room`;
}

function thresholdDetail(
  tick: ThresholdTick,
  payroll: number,
): { text: string; color?: string } {
  const delta = tick.value - payroll;
  const breached = tick.key !== "cap" && delta < 0;
  return {
    text: deltaCopy(delta),
    color: breached ? thresholdColor(tick.key) : undefined,
  };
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
  const pad = span * 0.07;
  const positionOf = (value: number) =>
    ((value - low + pad) / (span + pad * 2)) * 100;
  return { positionOf, payrollPosition: positionOf(payroll) };
}

const ZONE_TINT: Record<string, string> = {
  tax: "var(--accent-tint)",
  apron1: "var(--orange-tint)",
  apron2: "var(--red-tint)",
};

function zoneSegments(
  ticks: readonly ThresholdTick[],
  positionOf: (value: number) => number,
): { key: string; left: number; width: number; color: string }[] {
  const ordered = [...ticks].sort((a, b) => a.value - b.value);
  const segments: { key: string; left: number; width: number; color: string }[] = [];
  for (let index = 0; index < ordered.length; index++) {
    const tick = ordered[index];
    const tint = ZONE_TINT[tick.key];
    if (!tint) continue;
    const left = positionOf(tick.value);
    const next = ordered[index + 1];
    const end = next ? positionOf(next.value) : 100;
    if (end - left < 0.5) continue;
    segments.push({ key: tick.key, left, width: end - left, color: tint });
  }
  return segments;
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
  const zones = zoneSegments(ticks, positionOf);
  return (
    <div className={className}>
      <span aria-hidden="true" className="relative block h-4">
        <span
          className="absolute bottom-0 -translate-x-1/2 whitespace-nowrap text-meta font-semibold tabular-nums leading-none text-ink"
          style={{
            left: `clamp(28px, ${payrollPosition}%, calc(100% - 28px))`,
          }}
        >
          {formatMoneyCompact(payroll)}
        </span>
      </span>
      <span aria-hidden="true" className="relative mt-1.5 block h-2.5 rounded-sm border border-line bg-inset">
        <span className="absolute inset-0 overflow-hidden rounded-sm opacity-60">
          {zones.map((zone) => (
            <span
              key={zone.key}
              className="absolute bottom-0 top-0"
              style={{
                left: `${zone.left}%`,
                width: `${zone.width}%`,
                backgroundColor: zone.color,
              }}
            />
          ))}
        </span>
        {ticks.map((tick) => (
          <span
            key={tick.key}
            className="absolute inset-y-0 w-px -translate-x-1/2"
            style={{
              left: `${positionOf(tick.value)}%`,
              backgroundColor: tick.color,
            }}
          />
        ))}
        <span
          className="absolute -inset-y-[5px] w-[5px] -translate-x-1/2 rounded-full"
          style={{
            left: `${payrollPosition}%`,
            backgroundColor: "var(--ink)",
            boxShadow: "0 0 0 1.5px var(--surface)",
          }}
        />
      </span>
      <ThresholdPositionedLabels
        className="mt-1.5"
        quiet
        ticks={ticks}
        positionOf={positionOf}
        format={formatMoneyCompact}
        detailOf={(tick) => thresholdDetail(tick, payroll)}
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
