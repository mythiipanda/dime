"use client";

import type { ProjectionSeason } from "@/lib/planner";
import { exactnessLabel } from "@/lib/contract-labels";
import type { ScenarioMove } from "@/lib/capsheet-fixture";
import { Info } from "lucide-react";
import { DataBarScale, type DataBarDomain } from "@/components/ds/DataBar";
import { ThresholdPositionedLabels, ThresholdTickMark, thresholdTicks } from "@/components/ds/ThresholdAxis";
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

const SUMMARY_GRID = "grid min-w-0 grid-cols-[4.8rem_minmax(0,1fr)] gap-x-4 gap-y-1.5 md:grid-cols-[6.5rem_minmax(0,1fr)_minmax(8rem,auto)] md:items-center";

type LinesShape = NonNullable<ProjectionSeason["lines"]>;

type ThresholdAnnotation = {
  key: string;
  name: string;
  value: number;
  delta: number | null;
};

function thresholdAnnotations(lines: LinesShape, priorLines: LinesShape | null): ThresholdAnnotation[] {
  const annotations: ThresholdAnnotation[] = [];
  for (const tick of thresholdTicks(lines)) {
    const value = tick.value;
    if (!Number.isFinite(value)) continue;
    const prior = priorLines?.[tick.key];
    if (priorLines != null && typeof prior === "number" && Number.isFinite(prior)) {
      const delta = value - prior;
      if (Math.abs(delta) < 500_000) continue;
      annotations.push({ key: tick.key, name: tick.name, value, delta });
    } else {
      annotations.push({ key: tick.key, name: tick.name, value, delta: null });
    }
  }
  return annotations;
}

function formatDelta(delta: number): string {
  return `${delta >= 0 ? "+" : "\u2212"}${formatMoneyTenth(Math.abs(delta))}`;
}

function formatMoneyTenth(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `$${(value / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `$${(value / 1_000).toFixed(0)}K`;
  return `$${value}`;
}

function activeConstraintKey(block: ProjectionSeason, ticks: ReturnType<typeof thresholdTicks>): string {
  const hardCap = block.hard_cap ? hardCapLabel(block.hard_cap) : "";
  if (hardCap === "first apron") return "apron1";
  if (hardCap === "second apron") return "apron2";
  const crossed = ticks.filter((tick) => block.pay_after >= tick.value);
  return crossed.length > 0 ? crossed[crossed.length - 1].key : "cap";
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
  const annotations = thresholdAnnotations(lines, priorLines);
  const activeKey = activeConstraintKey(block, ticks);
  const labelTicks = ticks.filter((tick) => tick.key === "cap" || tick.key === activeKey);
  return (
    <div className={`flex min-w-0 flex-col self-center ${className}`}>
      <span
        className="relative block h-3 bg-inset"
        role="meter"
        aria-label={`${block.season} payroll of ${formatMoneyTenth(block.pay_after)} against the ${formatMoneyTenth(lines.cap)} salary cap, ${formatMoneyTenth(lines.tax)} tax line, ${formatMoneyTenth(lines.apron1)} first apron and ${formatMoneyTenth(lines.apron2)} second apron on a shared scale of $0 to ${formatMoneyTenth(domain[1])}`}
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
        {ticks.map((tick) =>
          tick.key === "cap" || tick.key === activeKey ? <ThresholdTickMark key={tick.key} color={tick.color} leftPercent={pos(tick.value)} /> : null,
        )}
        {payPos > 0 && payPos < 100 && (
          <span className="absolute inset-y-0 w-px bg-ink" style={{ left: `${payPos}%` }} aria-hidden="true" />
        )}
      </span>
      <ThresholdPositionedLabels
        ticks={labelTicks}
        positionOf={pos}
        format={formatMoneyTenth}
        className="mt-0.5"
        title={annotations
          .map((annotation) => `${annotation.name} ${formatMoneyTenth(annotation.value)}${annotation.delta != null ? ` (${formatDelta(annotation.delta)} vs prior season)` : ""}`)
          .join(" · ")}
      />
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
        aria-label={`${block.season} payroll of ${formatMoneyTenth(block.pay_after)} on a shared scale of $0 to ${formatMoneyTenth(domain[1])}; cap, tax and apron lines are not yet projected for this season`}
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

function SeasonIdentityLine({ season, status }: { season: string; status: string | null }) {
  return (
    <div className="flex min-w-0 flex-col leading-4 md:flex-row md:items-baseline md:gap-1.5 md:leading-5">
      <span className="whitespace-nowrap text-ui font-bold text-ink">{season}</span>
      {status ? <span className="whitespace-nowrap text-meta text-ink-3">{status}</span> : null}
    </div>
  );
}

function PayrollHeroLine({ value, status, tone = "text-ink-3" }: { value: number; status?: string | null; tone?: string }) {
  return (
    <div className="col-span-2 min-w-0 leading-5 md:col-span-1 md:text-right">
      <span className="whitespace-nowrap text-ui font-bold tabular-nums text-ink">{formatMoneyTenth(value)}</span>
      {status ? <span className={`ml-2 whitespace-nowrap text-meta font-semibold ${tone}`}>{status}</span> : null}
    </div>
  );
}

function BeyondCoverageSummary({ block, domain, separator }: { block: ProjectionSeason; domain: DataBarDomain; separator?: boolean }) {
  return (
    <div className={separator ? "border-t border-line/70" : ""}>
      <div className={`${SUMMARY_GRID} py-1.5`}>
        <SeasonIdentityLine season={block.season} status={null} />
        <PayrollContinuationRail block={block} domain={domain} />
        <PayrollHeroLine value={block.pay_after} />
      </div>
    </div>
  );
}

function CoverageGapNote({ lastCoveredSeason }: { lastCoveredSeason: string | null }) {
  return (
    <div className="border-t border-line/70 py-2 text-meta leading-[1.5] text-ink-3">
      <span>
        {lastCoveredSeason
          ? `Cap, tax and apron lines aren’t available beyond ${lastCoveredSeason} — the seasons below show payroll only.`
          : "Cap, tax and apron lines aren’t available for these seasons — payroll only."}
      </span>{" "}
      <Popover>
        <PopoverTrigger
          aria-label="About missing cap, tax and apron lines"
          className="inline-flex h-4 w-4 translate-y-[2px] items-center justify-center rounded-full text-ink-3 transition-colors hover:bg-surface-2 hover:text-ink-2 focus-visible:outline-2 focus-visible:outline-accent"
        >
          <Info width={12} height={12} strokeWidth={2.2} aria-hidden="true" />
        </PopoverTrigger>
        <PopoverContent side="top" align="start" className="w-80 text-meta leading-[1.55]">
          <p className="text-ink-2">
            Payroll figures for these seasons are still complete. What’s missing are the league-set lines — the salary cap, luxury tax and the two aprons — so the bars can’t place payroll against them and over-cap or apron status isn’t determined.
          </p>
        </PopoverContent>
      </Popover>
    </div>
  );
}

function SeasonSummary({ block, domain, separator, priorLines }: { block: ProjectionSeason; domain: DataBarDomain; separator?: boolean; priorLines: LinesShape | null }) {
  const over = (block.cap_room ?? 0) < 0;
  const violation = Boolean(block.hard_cap_violation) || (block.lines != null && block.pay_after > block.lines.apron2);
  const capStatus = block.cap_room == null ? null : over ? `${formatMoneyTenth(Math.abs(block.cap_room))} over cap` : `${formatMoneyTenth(block.cap_room)} room`;
  const capStatusTone = violation ? "text-red" : over ? "text-orange" : "text-ink-3";
  const hasConstraintDetails = Boolean(block.hard_cap) || (block.exception_usage ?? []).length > 0 || (block.trade_exceptions ?? []).length > 0;
  return (
    <div className={separator ? "border-t border-line/70" : ""}>
      <div className={`${SUMMARY_GRID} py-1.5`}>
        <SeasonIdentityLine season={block.season} status={block.lines_projected ? "projected lines" : null} />
        <PayrollThresholdBar block={block} domain={domain} priorLines={priorLines} />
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
              TPE ${(tpe.amount / 1_000_000).toFixed(1)}M · {exactnessLabel(tpe.exactness)}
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
  return (
    <div className="mt-3 rounded-control bg-surface px-3 py-2 shadow-hairline">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-ui font-bold text-ink">Multi-season payroll</h2>
      </div>
      <div className="mt-1 flex min-w-0 flex-col">
        {covered.map((block, index) => (
          <SeasonSummary key={block.season} block={block} domain={domain} separator={index > 0} priorLines={index > 0 ? covered[index - 1]?.lines ?? null : null} />
        ))}
        {beyond.length > 0 && <CoverageGapNote lastCoveredSeason={covered.length > 0 ? covered[covered.length - 1].season : null} />}
        {beyond.map((block, index) => (
          <BeyondCoverageSummary key={block.season} block={block} domain={domain} separator={index > 0} />
        ))}
      </div>
      {covered.length > 0 && (
        <div className="mt-1 grid min-w-0 gap-x-4 gap-y-1 border-t border-line/70 pt-1.5 md:grid-cols-[6.5rem_minmax(0,1fr)_minmax(8rem,auto)] md:items-center">
          <DataBarScale domain={domain} format={formatMoneyTenth} showMidpoint={false} className="min-w-0 self-start md:col-start-2 md:row-start-1 [&>span]:text-ink-2" />
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-meta text-ink-2 md:col-start-3 md:row-start-1 md:justify-end">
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
