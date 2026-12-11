"use client";

import { Fragment, useLayoutEffect, useRef, useState } from "react";
import type { ProjectionSeason } from "@/lib/planner";
import { formatMoneyCompact } from "@/lib/money";
import { exactnessLabel } from "@/lib/contract-labels";
import type { ScenarioMove } from "@/lib/capsheet-fixture";
import { DataBarScale, type DataBarDomain } from "@/components/ds/DataBar";
import { THRESHOLD_LINES, ThresholdTickMark, thresholdTicks } from "@/components/ds/ThresholdAxis";

export const BASE_SEASON = "2026-27";

export const EXCEPTIONS = ["cap_room", "ntmle", "tmle", "bae", "room_exception", "minimum", "bird"] as const;

const EXCEPTION_LABELS: Record<string, string> = {
  cap_room: "cap room",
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
  const normalized = hardCap.replace(/_/g, " ");
  if (normalized === "first apron" || normalized === "apron 1") return "first apron";
  if (normalized === "second apron" || normalized === "apron 2") return "second apron";
  return normalized;
}

const clampPercent = (value: number) => Math.min(100, Math.max(0, value));
const SCALE_GRID_STEP = 50_000_000;

function formatPayrollScale(value: number): string {
  if (value === 0) return "$0";
  return `$${Math.round(value / 1_000_000)}M`;
}

const SUMMARY_GRID = "grid min-w-0 grid-cols-[4.8rem_minmax(0,1fr)] gap-x-4 gap-y-1 md:grid-cols-[6.5rem_minmax(0,1fr)_13rem] md:items-center";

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

function ScaleGridLines({ domain }: { domain: DataBarDomain }) {
  const span = domain[1] - domain[0];
  if (!Number.isFinite(span) || span <= 0) return null;
  const lines = scaleGridValues(domain);
  return (
    <>
      {lines.map((value) => (
        <span
          key={value}
          aria-hidden="true"
          className="absolute inset-y-0 w-px -translate-x-1/2"
          style={{ left: `${clampPercent(((value - domain[0]) / span) * 100)}%`, backgroundColor: "var(--grid-line)" }}
        />
      ))}
    </>
  );
}

function PayrollThresholdBar({ block, domain, className = "" }: { block: ProjectionSeason; domain: DataBarDomain; className?: string }) {
  const lines = block.lines;
  if (!lines) return null;
  const span = domain[1] - domain[0];
  if (!Number.isFinite(span) || span <= 0) return null;
  const pos = (value: number) => clampPercent(((value - domain[0]) / span) * 100);
  const payPos = pos(block.pay_after);
  const capPos = pos(lines.cap);
  const violation = Boolean(block.hard_cap_violation) || block.pay_after > lines.apron2;
  const overCapWidth = Math.max(0, payPos - capPos);
  const underCapWidth = payPos - overCapWidth;
  const overageColor = violation ? "var(--red)" : "var(--orange)";
  const ticks = thresholdTicks(lines);
  return (
    <div className={`col-span-2 row-start-2 min-w-0 self-center md:col-span-1 md:col-start-auto md:row-auto ${className}`}>
      <span
        className="relative block h-3 bg-inset"
        role="meter"
        aria-label={`${block.season} payroll of ${formatMoneyCompact(block.pay_after)} against the ${formatMoneyCompact(lines.cap)} salary cap, ${formatMoneyCompact(lines.tax)} tax line, ${formatMoneyCompact(lines.apron1)} first apron and ${formatMoneyCompact(lines.apron2)} second apron on a shared scale of $0 to ${formatMoneyCompact(domain[1])}`}
        aria-valuemin={domain[0]}
        aria-valuemax={domain[1]}
        aria-valuenow={Math.min(domain[1], Math.max(domain[0], block.pay_after))}
      >
        {underCapWidth > 0 && (
          <span
            className="absolute inset-y-0 left-0"
            style={{
              width: `${underCapWidth}%`,
              backgroundColor: `color-mix(in srgb, var(--ink) 70%, transparent)`,
            }}
          />
        )}
        {overCapWidth > 0 && (
          <span
            className="absolute inset-y-0"
            style={{
              left: `${capPos}%`,
              width: `${overCapWidth}%`,
              backgroundColor: `color-mix(in srgb, ${overageColor} 75%, transparent)`,
            }}
          />
        )}
        <ScaleGridLines domain={domain} />
        {ticks.map((tick) => (
          <ThresholdTickMark key={tick.key} color={tick.color} leftPercent={pos(tick.value)} />
        ))}
      </span>
    </div>
  );
}

function PayrollContinuationRail({ block, domain, className = "" }: { block: ProjectionSeason; domain: DataBarDomain; className?: string }) {
  const span = domain[1] - domain[0];
  if (!Number.isFinite(span) || span <= 0) return null;
  const payPos = clampPercent(((block.pay_after - domain[0]) / span) * 100);
  return (
    <div className={`col-span-2 row-start-2 flex min-w-0 flex-col self-center md:col-span-1 md:col-start-auto md:row-auto ${className}`}>
      <span
        className="relative block h-3 bg-inset"
        role="meter"
        aria-label={`${block.season} payroll of ${formatMoneyCompact(block.pay_after)} on a shared scale of $0 to ${formatMoneyCompact(domain[1])}. Salary cap, luxury tax and apron amounts are unavailable for this season`}
        aria-valuemin={domain[0]}
        aria-valuemax={domain[1]}
        aria-valuenow={Math.min(domain[1], Math.max(domain[0], block.pay_after))}
      >
        {payPos > 0 && (
          <span
            className="absolute inset-y-0 left-0"
            style={{
              width: `${payPos}%`,
              backgroundColor: "color-mix(in srgb, var(--ink) 70%, transparent)",
            }}
          />
        )}
        <ScaleGridLines domain={domain} />
      </span>
    </div>
  );
}

function SeasonIdentityLine({ season }: { season: string }) {
  return <span className="whitespace-nowrap text-ui font-bold leading-5 text-ink">{season}</span>;
}

function PayrollHeroLine({ value, status, tone = "text-ink-3" }: { value: number; status?: string | null; tone?: string }) {
  return (
    <div className="col-start-2 row-start-1 min-w-0 self-center justify-self-end leading-5 md:col-start-auto md:row-auto md:justify-self-auto md:text-right">
      <span className="whitespace-nowrap text-ui font-bold tabular-nums text-ink">{formatMoneyCompact(value)}</span>
      {status ? <span className={`ml-2 whitespace-nowrap text-meta font-semibold ${tone}`}>{status}</span> : null}
    </div>
  );
}

function BeyondCoverageSummary({ block, domain, separator }: { block: ProjectionSeason; domain: DataBarDomain; separator?: boolean }) {
  return (
    <div className={separator ? "border-t border-line/70" : ""}>
      <div className={`${SUMMARY_GRID} py-1.5`}>
        <SeasonIdentityLine season={block.season} />
        <PayrollContinuationRail block={block} domain={domain} />
        <PayrollHeroLine value={block.pay_after} />
      </div>
    </div>
  );
}

function CoverageGroupHeader({ title, separator = false }: { title: string; separator?: boolean }) {
  return (
    <div className={`pb-0.5 pt-1.5 ${separator ? "border-t border-line/70" : ""}`}>
      <h3 className="text-meta font-semibold leading-4 text-ink-3">{title}</h3>
    </div>
  );
}

function coverageNote(hasProjected: boolean, hasBeyond: boolean): string | null {
  if (hasProjected && hasBeyond) return "Cap, tax and apron figures are estimated for projected seasons and unavailable for payroll-only seasons.";
  if (hasProjected) return "Cap, tax and apron figures are estimated for projected seasons.";
  if (hasBeyond) return "Cap, tax and apron figures are unavailable for payroll-only seasons.";
  return null;
}

function SeasonSummary({ block, domain, separator }: { block: ProjectionSeason; domain: DataBarDomain; separator?: boolean }) {
  const over = (block.cap_room ?? 0) < 0;
  const violation = Boolean(block.hard_cap_violation) || (block.lines != null && block.pay_after > block.lines.apron2);
  const capStatus = block.cap_room == null ? null : over ? `${formatMoneyCompact(Math.abs(block.cap_room))} over cap` : `${formatMoneyCompact(block.cap_room)} room`;
  const capStatusTone = violation ? "text-red" : over ? "text-orange" : "text-ink-3";
  const hasConstraintDetails = Boolean(block.hard_cap) || (block.exception_usage ?? []).length > 0 || (block.trade_exceptions ?? []).length > 0;
  return (
    <div className={separator ? "border-t border-line/70" : ""}>
      <div className={`${SUMMARY_GRID} py-1.5`}>
        <SeasonIdentityLine season={block.season} />
        {block.lines ? <PayrollThresholdBar block={block} domain={domain} /> : <span />}
        <PayrollHeroLine value={block.pay_after} status={capStatus} tone={capStatusTone} />
      </div>
      {hasConstraintDetails && (
        <div className="flex flex-wrap gap-1 pb-1.5 md:pl-[7.5rem]">
          {block.hard_cap && <span className="rounded bg-orange-tint px-1.5 py-0.5 text-meta font-bold text-orange">hard-capped at the {hardCapLabel(block.hard_cap)}</span>}
          {(block.exception_usage ?? []).map((ex) => (
            <span key={ex} className="rounded bg-surface-2 px-1.5 py-0.5 text-meta font-bold text-ink-2">
              {exceptionLabel(ex)}
            </span>
          ))}
          {(block.trade_exceptions ?? []).map((tpe, i) => (
            <span key={`tpe-${i}`} title={tpe.note} className={`rounded px-1.5 py-0.5 text-meta font-bold ${tpe.status === "active" ? "bg-surface-2 text-ink-2" : "bg-surface-2/50 text-ink-3 line-through"}`}>
              TPE {formatMoneyCompact(tpe.amount)} · {exactnessLabel(tpe.exactness)}
            </span>
          ))}
        </div>
      )}
      {block.hard_cap_violation && <p className="pb-1.5 text-meta leading-[1.5] text-red md:pl-[7.5rem]">{block.hard_cap_violation}</p>}
      {(block.ordering_notes ?? []).map((note, i) => (
        <p key={i} className="pb-1.5 text-meta leading-[1.5] text-orange md:pl-[7.5rem]">
          {note}
        </p>
      ))}
    </div>
  );
}

export function SeasonSummaries({ covered, beyond, domain }: { covered: ProjectionSeason[]; beyond: ProjectionSeason[]; domain: DataBarDomain }) {
  const [scaleRef, scaleWidth] = useMeasuredWidth();
  const coveredGroups: string[] = covered.map((block) => (block.lines_projected ? "Projected" : "Published"));
  const groupNames = new Set(coveredGroups);
  if (beyond.length > 0) groupNames.add("Payroll only");
  const showGroupLabels = groupNames.size > 1;
  const note = coverageNote(coveredGroups.includes("Projected"), beyond.length > 0);
  return (
    <div className="mt-3 rounded-control bg-surface px-3 py-2 shadow-hairline">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="text-ui font-bold text-ink">Multi-season payroll</h2>
        {note && <p className="min-w-0 basis-full text-meta leading-[1.45] text-ink-3 sm:flex-1 sm:basis-auto sm:text-right">{note}</p>}
      </div>
      <div className="mt-1 flex min-w-0 flex-col">
        {covered.map((block, index) => {
          const group = coveredGroups[index];
          const groupStart = showGroupLabels && (index === 0 || coveredGroups[index - 1] !== group);
          return (
            <Fragment key={block.season}>
              {groupStart && <CoverageGroupHeader title={group} separator={index > 0} />}
              <SeasonSummary block={block} domain={domain} separator={index > 0 && !groupStart} />
            </Fragment>
          );
        })}
        {beyond.length > 0 && showGroupLabels && <CoverageGroupHeader title="Payroll only" separator={covered.length > 0} />}
        {beyond.map((block, index) => (
          <BeyondCoverageSummary key={block.season} block={block} domain={domain} separator={index > 0 || (!showGroupLabels && covered.length > 0)} />
        ))}
      </div>
      {(covered.length > 0 || beyond.length > 0) && (
        <div className="mt-1 border-t border-line/70 pt-1.5">
          {covered.length > 0 && (
            <div className="grid min-w-0 grid-cols-[4.8rem_minmax(0,1fr)] gap-x-4 gap-y-1 md:grid-cols-[6.5rem_minmax(0,1fr)_13rem] md:items-center">
              <div ref={scaleRef} className="col-span-2 min-w-0 self-start md:col-span-1 md:col-start-2 md:row-start-1">
                <DataBarScale domain={domain} format={formatPayrollScale} showMidpoint={false} scaleTicks={payrollScaleTicks(domain, scaleWidth)} className="w-full [&>span]:text-ink-2" />
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-meta text-ink-2">
                  {THRESHOLD_LINES.map((line) => (
                    <span key={line.key} className="flex items-center gap-1.5">
                      <span className="h-3 w-[3px] shrink-0 rounded-full" style={{ backgroundColor: line.color, boxShadow: "0 0 0 1px var(--surface)" }} aria-hidden="true" />
                      {line.name}
                    </span>
                  ))}
                </div>
              </div>
              <div className="col-span-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-meta text-ink-2 md:col-span-1 md:col-start-3 md:row-start-1 md:justify-end">
                <span className="flex items-center gap-1.5">
                  <span className="h-2 w-2.5 shrink-0" style={{ backgroundColor: "color-mix(in srgb, var(--ink) 70%, transparent)" }} aria-hidden="true" />
                  payroll
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-2 w-2.5 shrink-0" style={{ backgroundColor: "color-mix(in srgb, var(--orange) 75%, transparent)" }} aria-hidden="true" />
                  over cap
                </span>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function moveLabel(move: ScenarioMove): string {
  if (move.label) return move.label;
  if (move.kind === "waive") return `Waive ${move.player ?? ""}${move.stretch ? " (stretch)" : ""}`.trim();
  if (move.kind === "option_decision") return `${move.exercise ? "Exercise" : "Decline"} option · ${move.player ?? ""}`;
  if (move.kind === "extend") return `Extend ${move.player ?? ""} · ${move.years ?? 1}yr`;
  if (move.kind === "renounce") return `Renounce ${move.player ?? ""} · cap hold released`;
  if (move.kind === "signing") return `Sign ${move.player ?? move.label ?? "free agent"}`;
  if (move.kind === "trade_out") return `Trade out ${move.player ?? ""}`;
  if (move.kind === "trade_in") return `Trade in ${move.player ?? ""}`;
  return move.kind;
}
