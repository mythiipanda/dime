"use client";

import { useLayoutEffect, useRef, useState } from "react";
import type { ProjectionSeason } from "@/lib/planner";
import { formatMoneyCompact } from "@/lib/money";
import { exactnessNote } from "@/lib/contract-labels";
import type { ScenarioMove } from "@/lib/capsheet-fixture";
import { DataBarScale, type DataBarDomain } from "@/components/ds/DataBar";
import { THRESHOLD_LINES, ThresholdPositionedLabels, thresholdTicks, type ThresholdKey as PayrollThresholdKey } from "@/components/ds/ThresholdAxis";

export const BASE_SEASON = "2026-27";

export function formatSeasonLabel(season: string, compact = false): string {
  const match = season.match(/^(\d{4})-(\d{2})$/);
  if (!match) return season;
  const start = compact ? match[1].slice(2) : match[1];
  return `${start}\u2013${match[2]}`;
}

export const EXCEPTIONS = ["cap_room", "ntmle", "tmle", "bae", "room_exception", "minimum", "bird"] as const;

const EXCEPTION_LABELS: Record<string, string> = {
  cap_room: "cap room",
  mle: "MLE",
  ntmle: "non-taxpayer MLE",
  tmle: "taxpayer MLE",
  bae: "bi-annual exception",
  room_exception: "room exception",
  minimum: "minimum exception",
  bird: "Bird rights",
};

export function exceptionLabel(exception: string): string {
  return EXCEPTION_LABELS[exception] ?? exception.replace(/_/g, " ");
}

function hardCapLabel(hardCap: string): string {
  const normalized = hardCap.replace(/_/g, " ").trim();
  const lower = normalized.toLowerCase();
  if (lower.includes("first apron") || lower.includes("apron 1") || lower.includes("ntmle") || lower.includes("bae") || lower === "mle apron") return "first apron";
  if (lower.includes("second apron") || lower.includes("apron 2") || lower.includes("tmle")) return "second apron";
  return normalized;
}

const clampPercent = (value: number) => Math.min(100, Math.max(0, value));

function formatMillionsCompact(value: number): string {
  return `$${(value / 1_000_000).toFixed(1)}M`;
}
const SCALE_GRID_STEP = 50_000_000;

function formatPayrollScale(value: number): string {
  if (value === 0) return "$0";
  return `$${Math.round(value / 1_000_000)}M`;
}

function numberLineTicks(lines: ProjectionSeason["lines"]) {
  return thresholdTicks(lines ?? {});
}

function PayrollEndpointMark({ leftPercent }: { leftPercent: number }) {
  return (
    <span
      aria-hidden="true"
      className="absolute top-1/2 h-[11px] w-[3px] -translate-x-1/2 -translate-y-1/2 rounded-none bg-ink"
      style={{ left: `${leftPercent}%` }}
    />
  );
}

function PayrollMagnitudeTrack({ leftPercent }: { leftPercent: number }) {
  if (leftPercent <= 0) return null;
  return (
    <span
      aria-hidden="true"
      className="absolute left-0 top-1/2 h-[7px] -translate-y-1/2 bg-ink/75"
      style={{ width: `${leftPercent}%` }}
    />
  );
}

function NumberLineBaseline() {
  return (
    <span
      aria-hidden="true"
      className="absolute inset-x-0 top-1/2 h-[7px] -translate-y-1/2 bg-ink/10"
    />
  );
}

function PayrollThresholdTick({ color, leftPercent }: { color: string; leftPercent: number }) {
  return (
    <span
      aria-hidden="true"
      className="absolute top-1/2 h-[13px] w-[2px] -translate-x-1/2 -translate-y-1/2 outline outline-1 outline-surface"
      style={{ left: `${leftPercent}%`, backgroundColor: color }}
    />
  );
}

const SUMMARY_GRID = "grid min-w-0 grid-cols-[4.8rem_minmax(0,1fr)] gap-x-4 gap-y-1 md:grid-cols-[6.5rem_minmax(0,1fr)_14rem] md:items-start";

function scaleGridValues(domain: DataBarDomain): number[] {
  const span = domain[1] - domain[0];
  if (!Number.isFinite(span) || span <= 0) return [];
  const lines: number[] = [];
  for (let value = Math.floor(domain[0] / SCALE_GRID_STEP) * SCALE_GRID_STEP + SCALE_GRID_STEP; value < domain[1]; value += SCALE_GRID_STEP) {
    lines.push(value);
  }
  return lines;
}

function useMeasuredWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return undefined;
    const update = () => setWidth(node.getBoundingClientRect().width);
    update();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(node);
    window.addEventListener("resize", update);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", update);
    };
  }, []);
  return [ref, width] as const;
}

function payrollScaleTicks(domain: DataBarDomain, width: number): { value: number; label: boolean }[] {
  const span = domain[1] - domain[0];
  const values = scaleGridValues(domain);
  const effectiveWidth = width > 0 ? width : 640;
  const labelStep = [SCALE_GRID_STEP, SCALE_GRID_STEP * 2, SCALE_GRID_STEP * 4].find((step) => ((step / span) * effectiveWidth) >= 56) ?? Number.POSITIVE_INFINITY;
  return values.map((value) => {
    const x = ((value - domain[0]) / span) * effectiveWidth;
    const clearOfEndpoints = x > 50 && effectiveWidth - x > 82;
    return { value, label: value % labelStep === 0 && clearOfEndpoints };
  });
}

function decisionThresholdKey(block: ProjectionSeason, lines: NonNullable<ProjectionSeason["lines"]>): PayrollThresholdKey {
  const ordered: PayrollThresholdKey[] = ["cap", "tax", "apron1", "apron2"];
  return ordered.find((key) => block.pay_after <= lines[key]) ?? "apron2";
}

function PayrollThresholdBar({ block, domain, className = "" }: { block: ProjectionSeason; domain: DataBarDomain; className?: string }) {
  const lines = block.lines;
  if (!lines) return null;
  const span = domain[1] - domain[0];
  if (!Number.isFinite(span) || span <= 0) return null;
  const pos = (value: number) => clampPercent(((value - domain[0]) / span) * 100);
  const payPos = pos(block.pay_after);
  const ticks = numberLineTicks(lines);
  const decisionKey = decisionThresholdKey(block, lines);
  const decisionTicks = ticks.filter((tick) => tick.key === decisionKey);
  return (
    <div className={`col-span-2 row-start-2 min-w-0 md:col-span-1 md:col-start-auto md:row-auto ${className}`}>
      <span
        className="relative mt-1 block h-4"
        role="meter"
        aria-label={`${block.season} payroll of ${formatMoneyCompact(block.pay_after)} against the ${formatMoneyCompact(lines.cap)} salary cap, ${formatMoneyCompact(lines.tax)} tax line, ${formatMoneyCompact(lines.apron1)} first apron and ${formatMoneyCompact(lines.apron2)} second apron on a shared scale of $0 to ${formatMoneyCompact(domain[1])}`}
        aria-valuemin={domain[0]}
        aria-valuemax={domain[1]}
        aria-valuenow={Math.min(domain[1], Math.max(domain[0], block.pay_after))}
      >
        <NumberLineBaseline />
        <PayrollMagnitudeTrack leftPercent={payPos} />
        <PayrollEndpointMark leftPercent={payPos} />
        {ticks.map((tick) => (
          <PayrollThresholdTick key={tick.key} color={tick.color} leftPercent={pos(tick.value)} />
        ))}
      </span>
      <ThresholdPositionedLabels className="mt-0" ticks={decisionTicks} positionOf={pos} format={formatMillionsCompact} quiet overflow="drop" />
    </div>
  );
}

function PayrollContinuationRail({ block, domain, className = "" }: { block: ProjectionSeason; domain: DataBarDomain; className?: string }) {
  const span = domain[1] - domain[0];
  if (!Number.isFinite(span) || span <= 0) return null;
  const payPos = clampPercent(((block.pay_after - domain[0]) / span) * 100);
  return (
    <div className={`col-span-2 row-start-2 flex min-w-0 flex-col md:col-span-1 md:col-start-auto md:row-auto ${className}`}>
      <span
        className="relative mt-1 block h-4"
        role="meter"
        aria-label={`${block.season} payroll of ${formatMoneyCompact(block.pay_after)} on a shared scale of $0 to ${formatMoneyCompact(domain[1])}. Salary cap, luxury tax and apron amounts are unavailable for this season`}
        aria-valuemin={domain[0]}
        aria-valuemax={domain[1]}
        aria-valuenow={Math.min(domain[1], Math.max(domain[0], block.pay_after))}
      >
        <NumberLineBaseline />
        <PayrollMagnitudeTrack leftPercent={payPos} />
        <PayrollEndpointMark leftPercent={payPos} />
      </span>
    </div>
  );
}

function SeasonIdentityLine({ season }: { season: string }) {
  return (
    <span className="flex min-w-0 flex-col justify-start">
      <span className="whitespace-nowrap text-ui font-bold leading-5 text-ink">{formatSeasonLabel(season)}</span>
    </span>
  );
}

function PayrollHeroLine({ value, status, tone = "text-ink-3", children }: { value: number; status?: string | null; tone?: string; children?: React.ReactNode }) {
  return (
    <div className="col-start-2 row-start-1 flex min-w-0 flex-col items-end justify-self-end leading-5 md:col-start-auto md:row-auto md:justify-self-auto md:text-right">
      <div className="flex min-w-0 flex-col items-end md:grid md:w-full md:grid-cols-[minmax(0,1fr)_4.9rem] md:items-center md:gap-x-3">
        <span className={`order-2 whitespace-nowrap text-meta font-semibold md:order-1 md:min-w-0 md:self-center ${status ? tone : "hidden md:block"}`}>{status ?? ""}</span>
        <span className="ds-data-lg order-1 whitespace-nowrap text-ink md:order-2 md:text-right">{formatMoneyCompact(value)}</span>
      </div>
      {children}
    </div>
  );
}

function SeasonConstraintChips({ block }: { block: ProjectionSeason }) {
  return (
    <div className="mt-1 flex max-w-full flex-wrap justify-end gap-1">
      {block.hard_cap && <span className="rounded bg-surface-2 px-2 py-0 text-meta font-bold text-ink-2">hard-capped at the {hardCapLabel(block.hard_cap)}</span>}
      {(block.exception_usage ?? []).map((ex) => (
        <span key={ex} className="rounded bg-surface-2 px-2 py-0 text-meta font-bold text-ink-2">
          {exceptionLabel(ex)}
        </span>
      ))}
      {(block.trade_exceptions ?? []).map((tpe, i) => (
        <span key={`tpe-${i}`} title={tpe.note} className={`rounded px-2 py-0 text-meta font-bold ${tpe.status === "active" ? "bg-surface-2 text-ink-2" : "bg-surface-2/50 text-ink-3 line-through"}`}>
          TPE {formatMoneyCompact(tpe.amount)}{exactnessNote(tpe.exactness) ? `, ${exactnessNote(tpe.exactness)}` : ""}
        </span>
      ))}
    </div>
  );
}

function BeyondCoverageSummary({ block, domain, separator }: { block: ProjectionSeason; domain: DataBarDomain; separator?: boolean }) {
  return (
    <div className={separator ? "border-t border-line/70" : ""}>
      <div className={`${SUMMARY_GRID} py-1`}>
        <SeasonIdentityLine season={block.season} />
        <PayrollContinuationRail block={block} domain={domain} />
        <PayrollHeroLine value={block.pay_after} />
      </div>
    </div>
  );
}

function payrollStatus(block: ProjectionSeason): { text: string; tone: string } | null {
  const lines = block.lines;
  if (!lines) return null;
  const key = decisionThresholdKey(block, lines);
  const amount = lines[key];
  const difference = amount - block.pay_after;
  const threshold = key === "cap" ? "cap" : key === "tax" ? "tax" : key === "apron1" ? "apron 1" : "apron 2";
  const violation = Boolean(block.hard_cap_violation) || block.pay_after > lines.apron2;
  if (difference === 0) return { text: `at ${threshold}`, tone: violation ? "text-red" : "text-ink-3" };
  const direction = difference > 0 ? "below" : "over";
  return { text: `${formatMoneyCompact(Math.abs(difference))} ${direction} ${threshold}`, tone: violation ? "text-red" : "text-ink-3" };
}

function ThresholdLineKey() {
  return (
    <div aria-label="Threshold key" className="flex flex-wrap gap-x-3 gap-y-1 text-meta leading-4 text-ink-2">
      {THRESHOLD_LINES.map((line) => (
        <span key={line.key} className="inline-flex items-center gap-2 whitespace-nowrap">
          <span aria-hidden="true" className="h-[11px] w-[3px]" style={{ backgroundColor: line.color }} />
          <span>{line.name}</span>
        </span>
      ))}
    </div>
  );
}

function SeasonSummary({ block, domain, separator }: { block: ProjectionSeason; domain: DataBarDomain; separator?: boolean }) {
  const status = payrollStatus(block);
  const hasConstraintDetails = Boolean(block.hard_cap) || (block.exception_usage ?? []).length > 0 || (block.trade_exceptions ?? []).length > 0;
  return (
    <div className={separator ? "border-t border-line/70" : ""}>
      <div className={`${SUMMARY_GRID} py-1`}>
        <SeasonIdentityLine season={block.season} />
        {block.lines ? <PayrollThresholdBar block={block} domain={domain} /> : <span />}
        <PayrollHeroLine value={block.pay_after} status={status?.text} tone={status?.tone}>
          {hasConstraintDetails ? <SeasonConstraintChips block={block} /> : null}
        </PayrollHeroLine>
      </div>
      {(block.hard_cap_violation || !!block.ordering_notes?.length) && <div className={SUMMARY_GRID}>
        <div className="col-span-full grid gap-1 pb-1 text-meta md:col-start-2">
          {block.hard_cap_violation && <p className="text-red">{block.hard_cap_violation}</p>}
          {block.ordering_notes?.map((note, i) => <p key={i} className="text-orange">{note}</p>)}
        </div>
      </div>}
    </div>
  );
}

export function SeasonSummaries({ covered, beyond, domain }: { covered: ProjectionSeason[]; beyond: ProjectionSeason[]; domain: DataBarDomain }) {
  const [scaleRef, scaleWidth] = useMeasuredWidth();
  const hasProjected = covered.some((block) => block.lines_projected);
  const provenance = hasProjected ? "projected figures are estimates" : null;
  return (
    <section aria-labelledby="multi-season-payroll-title">
      <h2 id="multi-season-payroll-title" className="font-head text-xl font-semibold tracking-tight text-ink">Multi-season payroll</h2>
      <div className="mt-1 flex min-w-0 flex-col">
        {covered.map((block, index) => (
          <SeasonSummary key={block.season} block={block} domain={domain} separator={index > 0} />
        ))}
        {beyond.map((block, index) => (
          <BeyondCoverageSummary key={block.season} block={block} domain={domain} separator={index > 0 || covered.length > 0} />
        ))}
      </div>
      {beyond.length > 0 && (
        <div className={SUMMARY_GRID}>
          <p className="col-span-full mt-1 text-meta text-ink-3 md:col-start-2">
            Cap, tax and apron lines for {beyond.length === 1 ? "this season" : "these seasons"} are not yet published.
          </p>
        </div>
      )}
      {covered.length > 0 && (
        <div className="mt-1 border-t border-line/70 pt-1">
          <div className="grid min-w-0 grid-cols-[4.8rem_minmax(0,1fr)] gap-x-4 gap-y-1 md:grid-cols-[6.5rem_minmax(0,1fr)_14rem] md:items-center">
            <div ref={scaleRef} className="col-span-2 min-w-0 self-start md:col-span-1 md:col-start-2 md:row-start-1">
              <DataBarScale domain={domain} format={formatPayrollScale} showMidpoint={false} scaleTicks={payrollScaleTicks(domain, scaleWidth)} className="w-full [&>span]:text-ink-2" />
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                <ThresholdLineKey />
                {provenance && <div className="ml-auto text-meta leading-4 text-ink-3">{provenance}</div>}
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

export function moveLabel(move: ScenarioMove): string {
  if (move.label) return move.label;
  if (move.kind === "waive") return `Waive ${move.player ?? ""}${move.stretch ? " (stretch)" : ""}`.trim();
  if (move.kind === "option_decision") return `${move.exercise ? "Exercise" : "Decline"} option, ${move.player ?? ""}`;
  if (move.kind === "extend") return `Extend ${move.player ?? ""}, ${move.years ?? 1}yr`;
  if (move.kind === "renounce") return `Renounce ${move.player ?? ""}, cap hold released`;
  if (move.kind === "signing") return `Sign ${move.player ?? move.label ?? "free agent"}`;
  if (move.kind === "trade_out") return `Trade out ${move.player ?? ""}`;
  if (move.kind === "trade_in") return `Trade in ${move.player ?? ""}`;
  return move.kind;
}
