"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { ProjectionSeason } from "@/lib/planner";
import { formatMoneyCompact } from "@/lib/money";
import { exactnessLabel } from "@/lib/contract-labels";
import type { ScenarioMove } from "@/lib/capsheet-fixture";
import { Info } from "lucide-react";
import { DataBarScale, type DataBarDomain } from "@/components/ds/DataBar";
import { THRESHOLD_LINES, ThresholdTickMark, thresholdTicks, type ThresholdTick } from "@/components/ds/ThresholdAxis";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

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

const SUMMARY_GRID = "grid min-w-0 grid-cols-[4.8rem_minmax(0,1fr)] gap-x-4 gap-y-1.5 md:grid-cols-[6.5rem_minmax(0,1fr)_13rem] md:items-center";

type LinesShape = NonNullable<ProjectionSeason["lines"]>;

type ThresholdAnnotation = {
  key: string;
  fullName: string;
  color: string;
  value: number;
  delta: number | null;
};

function thresholdAnnotations(lines: LinesShape, priorLines: LinesShape | null): ThresholdAnnotation[] {
  const annotations: ThresholdAnnotation[] = [];
  for (const tick of thresholdTicks(lines)) {
    const value = tick.value;
    if (!Number.isFinite(value)) continue;
    const prior = priorLines?.[tick.key];
    const rawDelta = priorLines != null && typeof prior === "number" && Number.isFinite(prior) ? value - prior : null;
    const delta = rawDelta != null && Math.abs(rawDelta) >= 500_000 ? rawDelta : null;
    annotations.push({ key: tick.key, fullName: tick.fullName, color: tick.color, value, delta });
  }
  return annotations;
}

function formatDelta(delta: number): string {
  return `${delta >= 0 ? "+" : "\u2212"}${formatMoneyCompact(Math.abs(delta))}`;
}

function decisionTick(ticks: readonly ThresholdTick[], payroll: number): ThresholdTick | null {
  const ordered = [...ticks].sort((a, b) => a.value - b.value);
  return ordered.find((tick) => payroll <= tick.value) ?? ordered[ordered.length - 1] ?? null;
}

function ThresholdDetailRows({ annotations }: { annotations: ThresholdAnnotation[] }) {
  return (
    <div className="space-y-2">
      {annotations.map((annotation) => (
        <div key={annotation.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-5">
          <span className="flex min-w-0 items-center gap-1.5 text-ink-2">
            <span aria-hidden="true" className="h-2.5 w-[2px] shrink-0 rounded-full" style={{ backgroundColor: annotation.color }} />
            <span className="truncate">{annotation.fullName}</span>
          </span>
          <span className="whitespace-nowrap text-right tabular-nums text-ink">
            {formatMoneyCompact(annotation.value)}
            {annotation.delta != null && <span className="block text-meta text-ink-3">{formatDelta(annotation.delta)} vs prior season</span>}
          </span>
        </div>
      ))}
    </div>
  );
}

function ThresholdFocusLabel({ season, tick, leftPercent, annotations }: { season: string; tick: ThresholdTick; leftPercent: number; annotations: ThresholdAnnotation[] }) {
  const containerRef = useRef<HTMLSpanElement>(null);
  const labelRef = useRef<HTMLButtonElement>(null);
  const [shift, setShift] = useState(0);
  useLayoutEffect(() => {
    const container = containerRef.current;
    const label = labelRef.current;
    if (!container || !label) return undefined;
    const compute = () => {
      const width = container.clientWidth;
      const measured = label.offsetWidth;
      if (width <= 0 || measured <= 0) return;
      const center = (leftPercent / 100) * width;
      const minCenter = measured / 2 + 1;
      const maxCenter = Math.max(minCenter, width - measured / 2 - 1);
      const clamped = Math.min(Math.max(center, minCenter), maxCenter);
      const next = clamped - center;
      setShift((current) => (Math.abs(current - next) < 0.5 ? current : next));
    };
    compute();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(compute);
    observer?.observe(container);
    return () => observer?.disconnect();
  }, [leftPercent, tick]);
  return (
    <span ref={containerRef} className="relative mt-1 block h-6 select-none">
      <Popover>
        <PopoverTrigger
          ref={labelRef}
          aria-label={`${tick.fullName} details for ${season}`}
          className="absolute top-0 inline-flex h-6 items-center gap-1 whitespace-nowrap rounded px-1 text-meta tabular-nums leading-none text-ink-2 transition-colors hover:bg-surface-2 hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
          style={{ left: `${leftPercent}%`, transform: `translateX(calc(-50% + ${shift}px))` }}
        >
          <span className="font-semibold">{tick.name}</span>
          <span className="text-ink-3">{formatMoneyCompact(tick.value)}</span>
        </PopoverTrigger>
        <PopoverContent side="bottom" align={leftPercent > 72 ? "end" : "center"} className="w-80 text-meta leading-[1.45]">
          <ThresholdDetailRows annotations={annotations} />
        </PopoverContent>
      </Popover>
    </span>
  );
}

function PayrollThresholdBar({ block, domain, priorLines, className = "" }: { block: ProjectionSeason; domain: DataBarDomain; priorLines: LinesShape | null; className?: string }) {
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
  const focusTick = decisionTick(ticks, block.pay_after);
  const annotations = thresholdAnnotations(lines, priorLines);
  return (
    <div className={`flex min-w-0 flex-col self-center ${className}`}>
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
        {ticks.map((tick) => (
          <ThresholdTickMark key={tick.key} color={tick.color} leftPercent={pos(tick.value)} />
        ))}
        {payPos > 0 && payPos < 100 && (
          <span className="absolute inset-y-0 w-px bg-ink" style={{ left: `${payPos}%` }} aria-hidden="true" />
        )}
      </span>
      {focusTick && <ThresholdFocusLabel season={block.season} tick={focusTick} leftPercent={pos(focusTick.value)} annotations={annotations} />}
    </div>
  );
}

function PayrollContinuationRail({ block, domain, className = "" }: { block: ProjectionSeason; domain: DataBarDomain; className?: string }) {
  const span = domain[1] - domain[0];
  if (!Number.isFinite(span) || span <= 0) return null;
  const payPos = clampPercent(((block.pay_after - domain[0]) / span) * 100);
  return (
    <div className={`flex min-w-0 flex-col self-center ${className}`}>
      <span
        className="relative block h-3 bg-inset"
        role="meter"
        aria-label={`${block.season} payroll of ${formatMoneyCompact(block.pay_after)} on a shared scale of $0 to ${formatMoneyCompact(domain[1])}; cap, tax and apron lines are not yet projected for this season`}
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
        {payPos > 0 && payPos < 100 && <span className="absolute inset-y-0 w-px bg-ink" style={{ left: `${payPos}%` }} aria-hidden="true" />}
      </span>
    </div>
  );
}

function SeasonIdentityLine({ season }: { season: string }) {
  return <span className="whitespace-nowrap text-ui font-bold leading-5 text-ink">{season}</span>;
}

function PayrollHeroLine({ value, status, tone = "text-ink-3" }: { value: number; status?: string | null; tone?: string }) {
  return (
    <div className="col-span-2 min-w-0 self-center leading-5 md:col-span-1 md:text-right">
      <span className="whitespace-nowrap text-ui font-bold tabular-nums text-ink">{formatMoneyCompact(value)}</span>
      {status ? <span className={`ml-2 whitespace-nowrap text-meta font-semibold ${tone}`}>{status}</span> : null}
    </div>
  );
}

function BeyondCoverageSummary({ block, domain, separator }: { block: ProjectionSeason; domain: DataBarDomain; separator?: boolean }) {
  return (
    <div className={separator ? "border-t border-line/70" : ""}>
      <div className={`${SUMMARY_GRID} py-2`}>
        <SeasonIdentityLine season={block.season} />
        <PayrollContinuationRail block={block} domain={domain} />
        <PayrollHeroLine value={block.pay_after} />
      </div>
    </div>
  );
}

function InlineInfoNote({ label, ariaLabel, children }: { label: string; ariaLabel: string; children: ReactNode }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1 text-meta leading-[1.4] text-ink-3">
      <span>{label}</span>
      <Popover>
        <PopoverTrigger
          aria-label={ariaLabel}
          className="-my-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-ink-3 transition-colors hover:bg-surface-2 hover:text-ink-2 focus-visible:outline-2 focus-visible:outline-accent"
        >
          <Info width={12} height={12} strokeWidth={2.2} aria-hidden="true" />
        </PopoverTrigger>
        <PopoverContent side="bottom" align="end" className="w-80 text-meta leading-[1.55]">
          <div className="text-ink-2">{children}</div>
        </PopoverContent>
      </Popover>
    </span>
  );
}

function CoverageGapHeader({ lastCoveredSeason }: { lastCoveredSeason: string | null }) {
  return (
    <div className="flex min-w-0 items-center gap-1">
      <h3 className="text-ui font-semibold text-ink">{lastCoveredSeason ? `Payroll only after ${lastCoveredSeason}` : "Payroll only"}</h3>
      <Popover>
        <PopoverTrigger
          aria-label="About missing cap, tax and apron figures"
          className="-my-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-ink-3 transition-colors hover:bg-surface-2 hover:text-ink-2 focus-visible:outline-2 focus-visible:outline-accent"
        >
          <Info width={12} height={12} strokeWidth={2.2} aria-hidden="true" />
        </PopoverTrigger>
        <PopoverContent side="bottom" align="start" className="w-80 text-meta leading-[1.55]">
          <p className="text-ink-2">
            Payroll figures for these seasons are still complete. The league has not published the salary cap, luxury tax or apron figures, so the bars can’t compare payroll against those lines or determine over-cap and apron status.
          </p>
        </PopoverContent>
      </Popover>
    </div>
  );
}

function ProjectedLinesNote({ seasons }: { seasons: string[] }) {
  if (seasons.length === 0) return null;
  const seasonList = new Intl.ListFormat("en", { style: "short", type: "conjunction" }).format(seasons);
  return (
    <InlineInfoNote label="Projected cap, tax and aprons" ariaLabel="About projected cap, tax and apron figures">
      <p>
        The league has not set final salary cap, luxury tax or apron figures for {seasonList}. Those amounts are forward estimates; payroll still reflects the scenario.
      </p>
    </InlineInfoNote>
  );
}

function SeasonSummary({ block, domain, separator, priorLines }: { block: ProjectionSeason; domain: DataBarDomain; separator?: boolean; priorLines: LinesShape | null }) {
  const over = (block.cap_room ?? 0) < 0;
  const violation = Boolean(block.hard_cap_violation) || (block.lines != null && block.pay_after > block.lines.apron2);
  const capStatus = block.cap_room == null ? null : over ? `${formatMoneyCompact(Math.abs(block.cap_room))} over cap` : `${formatMoneyCompact(block.cap_room)} room`;
  const capStatusTone = violation ? "text-red" : over ? "text-orange" : "text-ink-3";
  const hasConstraintDetails = Boolean(block.hard_cap) || (block.exception_usage ?? []).length > 0 || (block.trade_exceptions ?? []).length > 0;
  return (
    <div className={separator ? "border-t border-line/70" : ""}>
      <div className={`${SUMMARY_GRID} py-2`}>
        <SeasonIdentityLine season={block.season} />
        {block.lines ? <PayrollThresholdBar block={block} domain={domain} priorLines={priorLines} /> : <span />}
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

function ThresholdLegend() {
  return (
    <div aria-label="Cap, tax and apron legend" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-meta leading-none text-ink-3">
      {THRESHOLD_LINES.map((line) => (
        <span key={line.key} className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <span aria-hidden="true" className="h-2.5 w-[2px] shrink-0 rounded-full" style={{ backgroundColor: line.color }} />
          {line.name}
        </span>
      ))}
    </div>
  );
}

export function SeasonSummaries({ covered, beyond, domain }: { covered: ProjectionSeason[]; beyond: ProjectionSeason[]; domain: DataBarDomain }) {
  const projectedSeasons = covered.filter((block) => block.lines_projected).map((block) => block.season);
  const hasFigureNotes = projectedSeasons.length > 0;
  return (
    <div className="mt-3 rounded-control bg-surface px-3 py-2 shadow-hairline">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
        <h2 className="text-ui font-bold text-ink">Multi-season payroll</h2>
        {covered.length > 0 && <ThresholdLegend />}
      </div>
      <div className="mt-1 flex min-w-0 flex-col">
        {covered.map((block, index) => (
          <SeasonSummary key={block.season} block={block} domain={domain} separator={index > 0} priorLines={index > 0 ? covered[index - 1]?.lines ?? null : null} />
        ))}
        {beyond.length > 0 && (
          <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 pb-0.5 pt-1.5 ${covered.length > 0 ? "border-t border-line-strong/60" : ""}`}>
            <CoverageGapHeader lastCoveredSeason={covered.length > 0 ? covered[covered.length - 1].season : null} />
          </div>
        )}
        {beyond.map((block, index) => (
          <BeyondCoverageSummary key={block.season} block={block} domain={domain} separator={index > 0} />
        ))}
      </div>
      {(covered.length > 0 || beyond.length > 0) && (
        <div className="mt-1 border-t border-line/70 pt-1.5">
          {covered.length > 0 && (
            <div className="grid min-w-0 grid-cols-[4.8rem_minmax(0,1fr)] gap-x-4 gap-y-1 md:grid-cols-[6.5rem_minmax(0,1fr)_13rem] md:items-center">
              <DataBarScale domain={domain} format={formatMoneyCompact} showMidpoint={false} className="col-start-2 min-w-0 self-start md:row-start-1 [&>span]:text-ink-2" />
              <div className="col-start-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-meta text-ink-2 md:col-start-3 md:row-start-1 md:justify-end">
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
          {hasFigureNotes && (
            <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 ${covered.length > 0 ? "mt-1" : ""}`}>
              <ProjectedLinesNote seasons={projectedSeasons} />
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
