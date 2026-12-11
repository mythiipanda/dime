"use client";

import type { ReactNode } from "react";
import type { ProjectionSeason } from "@/lib/planner";
import { formatMoneyCompact } from "@/lib/money";
import { exactnessLabel } from "@/lib/contract-labels";
import type { ScenarioMove } from "@/lib/capsheet-fixture";
import { Info } from "lucide-react";
import { DataBarScale, type DataBarDomain } from "@/components/ds/DataBar";
import { THRESHOLD_LINES, ThresholdTickMark, thresholdTicks } from "@/components/ds/ThresholdAxis";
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
const SCALE_GRID_STEP = 50_000_000;

const SUMMARY_GRID = "grid min-w-0 grid-cols-[4.8rem_minmax(0,1fr)] gap-x-4 gap-y-1.5 md:grid-cols-[6.5rem_minmax(0,1fr)_13rem] md:items-center";

function scaleGridValues(domain: DataBarDomain): number[] {
  const span = domain[1] - domain[0];
  if (!Number.isFinite(span) || span <= 0) return [];
  const lines: number[] = [];
  for (let value = Math.floor(domain[0] / SCALE_GRID_STEP) * SCALE_GRID_STEP + SCALE_GRID_STEP; value < domain[1]; value += SCALE_GRID_STEP) {
    lines.push(value);
  }
  return lines;
}

function payrollScaleTicks(domain: DataBarDomain): { value: number; label: boolean }[] {
  const span = domain[1] - domain[0];
  const values = scaleGridValues(domain);
  const labelled = values.find((value) => {
    const position = (value - domain[0]) / span;
    return value % (SCALE_GRID_STEP * 2) === 0 && position > 0.12 && position < 0.82;
  });
  return values.map((value) => ({ value, label: value === labelled }));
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
    <div className={`min-w-0 self-center ${className}`}>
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

function SeasonSummary({ block, domain, separator }: { block: ProjectionSeason; domain: DataBarDomain; separator?: boolean }) {
  const over = (block.cap_room ?? 0) < 0;
  const violation = Boolean(block.hard_cap_violation) || (block.lines != null && block.pay_after > block.lines.apron2);
  const capStatus = block.cap_room == null ? null : over ? `${formatMoneyCompact(Math.abs(block.cap_room))} over cap` : `${formatMoneyCompact(block.cap_room)} room`;
  const capStatusTone = violation ? "text-red" : over ? "text-orange" : "text-ink-3";
  const hasConstraintDetails = Boolean(block.hard_cap) || (block.exception_usage ?? []).length > 0 || (block.trade_exceptions ?? []).length > 0;
  return (
    <div className={separator ? "border-t border-line/70" : ""}>
      <div className={`${SUMMARY_GRID} py-2`}>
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
  const projectedSeasons = covered.filter((block) => block.lines_projected).map((block) => block.season);
  const hasFigureNotes = projectedSeasons.length > 0;
  return (
    <div className="mt-3 rounded-control bg-surface px-3 py-2 shadow-hairline">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
        <h2 className="text-ui font-bold text-ink">Multi-season payroll</h2>
      </div>
      <div className="mt-1 flex min-w-0 flex-col">
        {covered.map((block, index) => (
          <SeasonSummary key={block.season} block={block} domain={domain} separator={index > 0} />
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
              <div className="col-start-2 min-w-0 self-start md:row-start-1">
                <DataBarScale domain={domain} format={formatMoneyCompact} showMidpoint={false} scaleTicks={payrollScaleTicks(domain)} className="w-full [&>span]:text-ink-2" />
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-meta text-ink-2">
                  {THRESHOLD_LINES.map((line) => (
                    <span key={line.key} className="flex items-center gap-1.5">
                      <span className="h-2.5 w-[2px] shrink-0" style={{ backgroundColor: line.color }} aria-hidden="true" />
                      {line.name}
                    </span>
                  ))}
                </div>
              </div>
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
