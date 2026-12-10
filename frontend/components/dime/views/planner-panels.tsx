"use client";

import type { ReactNode } from "react";
import { playerHeadshotUrl, teamColor } from "@/lib/team-colors";
import { playerInitials } from "@/lib/player-initials";
import { formatMoney, type ProjectionSeason } from "@/lib/planner";
import { exactnessLabel } from "@/lib/contract-labels";
import type { ScenarioMove } from "@/lib/capsheet-fixture";
import { DataBarScale, type DataBarDomain } from "@/components/ds/DataBar";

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

export function PlayerIdentity({ name, team, playerIds }: { name: string; team: string; playerIds: Record<string, number> }) {
  const headshot = playerHeadshotUrl(playerIds[name.trim().toLowerCase()]);
  const color = teamColor(team);
  return (
    <span className="flex min-w-0 items-center gap-2">
      <span
        className="relative flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-full bg-surface-2 shadow-hairline"
        style={color ? { backgroundColor: `color-mix(in srgb, ${color} 20%, var(--surface-2))` } : undefined}
        aria-hidden="true"
      >
        <span className="font-bold tracking-[0.02em] text-ink-2" style={{ fontSize: "10px" }}>{playerInitials(name)}</span>
        {headshot ? (
          <img
            src={headshot}
            alt=""
            loading="lazy"
            width={28}
            height={28}
            className="absolute inset-0 h-full w-full rounded-full object-cover object-top"
            onError={(e) => {
              (e.target as HTMLImageElement).style.display = "none";
            }}
          />
        ) : null}
      </span>
      <span className="min-w-0 truncate">{name}</span>
    </span>
  );
}

const clampPercent = (value: number) => Math.min(100, Math.max(0, value));

const LINE_TICKS = [
  { key: "cap" as const, name: "cap", color: "var(--ink-2)" },
  { key: "tax" as const, name: "tax", color: "var(--accent)" },
  { key: "apron1" as const, name: "apron 1", color: "var(--orange)" },
  { key: "apron2" as const, name: "apron 2", color: "var(--red)" },
];

const SUMMARY_GRID = "grid min-w-0 gap-x-5 gap-y-2 md:grid-cols-[minmax(10rem,13rem)_minmax(0,1fr)]";

type LinesShape = NonNullable<ProjectionSeason["lines"]>;

type ThresholdAnnotation = {
  key: string;
  name: string;
  value: number;
  delta: number | null;
};

function thresholdAnnotations(lines: LinesShape, priorLines: LinesShape | null): ThresholdAnnotation[] {
  const annotations: ThresholdAnnotation[] = [];
  for (const tick of LINE_TICKS) {
    const value = lines[tick.key];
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
  return `${delta >= 0 ? "+" : "\u2212"}${formatMoney(Math.abs(delta))}`;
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
  const ticks = LINE_TICKS.map((tick) => ({ ...tick, value: lines[tick.key] })).filter((tick) => Number.isFinite(tick.value));
  const annotations = thresholdAnnotations(lines, priorLines);
  return (
    <div className={`flex min-w-0 flex-col self-center ${className}`}>
      <span
        className="relative block h-3 bg-inset"
        role="meter"
        aria-label={`${block.season} payroll of ${formatMoney(block.pay_after)} against the ${formatMoney(lines.cap)} salary cap, ${formatMoney(lines.tax)} tax line, ${formatMoney(lines.apron1)} first apron and ${formatMoney(lines.apron2)} second apron on a shared scale of $0 to ${formatMoney(domain[1])}`}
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
          <span
            key={tick.key}
            className="absolute -inset-y-[4px] w-[2px] -translate-x-1/2"
            style={{ left: `${pos(tick.value)}%`, backgroundColor: tick.color, boxShadow: "0 0 0 1px var(--surface)" }}
          />
        ))}
        {payPos > 0 && payPos < 100 && (
          <span className="absolute inset-y-0 w-px bg-ink" style={{ left: `${payPos}%` }} aria-hidden="true" />
        )}
      </span>
      {annotations.length > 0 && (
        <p className="mt-2 min-h-[11px] text-meta tabular-nums leading-none text-ink-3">
          {annotations.map((annotation, index) => (
            <span key={annotation.key}>
              {index > 0 ? <span aria-hidden="true" className="text-ink-3/60">{" · "}</span> : null}
              {annotation.name} <span className="font-semibold text-ink-2">{formatMoney(annotation.value)}</span>
              {annotation.delta != null ? <span> ({formatDelta(annotation.delta)})</span> : null}
            </span>
          ))}
        </p>
      )}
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
        aria-label={`${block.season} payroll of ${formatMoney(block.pay_after)} on a shared scale of $0 to ${formatMoney(domain[1])}; cap, tax and apron lines are not yet projected for this season`}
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

function SeasonIdentityLine({ season, status, children }: { season: string; status: string | null; children?: ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3">
      <h2 className="flex min-w-0 items-baseline gap-2 whitespace-nowrap font-head text-body font-bold tracking-tight text-ink">
        {season}
        {status ? <span className="text-meta font-semibold tracking-[0.01em] text-ink-3">{status}</span> : null}
      </h2>
      {children ?? <span />}
    </div>
  );
}

function PayrollHeroLine({ value }: { value: number }) {
  return (
    <p className="mt-1 flex items-baseline gap-1.5">
      <span className="text-meta font-semibold text-ink-3">payroll</span>
      <span className="font-head text-body font-bold tracking-tight tabular-nums text-ink">{formatMoney(value)}</span>
    </p>
  );
}

function BeyondCoverageSummary({ block, domain, separator }: { block: ProjectionSeason; domain: DataBarDomain; separator?: boolean }) {
  return (
    <div className={`${SUMMARY_GRID} ${separator ? "border-t border-line/70 pt-3" : ""}`} title={block.coverage_disclosure}>
      <div className="min-w-0">
        <SeasonIdentityLine season={block.season} status="beyond coverage" />
        <PayrollHeroLine value={block.pay_after} />
      </div>
      <PayrollContinuationRail block={block} domain={domain} />
    </div>
  );
}

function SeasonSummary({ block, domain, separator, priorLines }: { block: ProjectionSeason; domain: DataBarDomain; separator?: boolean; priorLines: LinesShape | null }) {
  const over = (block.cap_room ?? 0) < 0;
  const violation = Boolean(block.hard_cap_violation) || (block.lines != null && block.pay_after > block.lines.apron2);
  return (
    <div className={`${SUMMARY_GRID} ${separator ? "border-t border-line/70 pt-3" : ""}`}>
      <div className="min-w-0">
        <SeasonIdentityLine season={block.season} status={block.lines_projected ? "projected" : null}>
          <span className={`whitespace-nowrap justify-self-end text-meta font-semibold ${violation ? "text-red" : over ? "text-orange" : "text-ink-3"}`}>
            {over ? `${formatMoney(Math.abs(block.cap_room ?? 0))} over the cap` : `${formatMoney(block.cap_room ?? 0)} room`}
          </span>
        </SeasonIdentityLine>
        <PayrollHeroLine value={block.pay_after} />
        {(block.hard_cap || (block.exception_usage ?? []).length > 0 || (block.trade_exceptions ?? []).length > 0) && (
          <div className="mt-1.5 flex flex-wrap gap-1">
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
        {block.hard_cap_violation && <p className="mt-1.5 text-meta leading-[1.5] text-red">{block.hard_cap_violation}</p>}
        {(block.ordering_notes ?? []).map((note, i) => (
          <p key={i} className="mt-1.5 text-meta leading-[1.5] text-orange">
            {note}
          </p>
        ))}
      </div>
      <PayrollThresholdBar block={block} domain={domain} priorLines={priorLines} className="mt-1 md:mt-0" />
    </div>
  );
}

export function SeasonSummaries({ covered, beyond, domain }: { covered: ProjectionSeason[]; beyond: ProjectionSeason[]; domain: DataBarDomain }) {
  return (
    <div className="mt-4 rounded-control bg-surface px-4 py-3 shadow-hairline">
      <div className="flex min-w-0 flex-col gap-3">
        {covered.map((block, index) => (
          <SeasonSummary key={block.season} block={block} domain={domain} separator={index > 0} priorLines={index > 0 ? covered[index - 1]?.lines ?? null : null} />
        ))}
        {beyond.length > 0 && (
          <p className={`text-meta leading-[1.5] text-ink-3 ${covered.length > 0 ? "border-t border-line/70 pt-2" : ""}`}>
            Cap, tax, and apron lines are not yet projected for {beyond.length > 1 ? "these seasons" : "this season"}. Payroll below still reflects your moves on the shared scale.
          </p>
        )}
        {beyond.map((block, index) => (
          <BeyondCoverageSummary key={block.season} block={block} domain={domain} separator={index > 0} />
        ))}
        {covered.length > 0 && (
          <div className={`${SUMMARY_GRID} border-t border-line/70 pt-2`}>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-meta text-ink-2 md:flex-col md:items-start md:gap-y-1.5">
              <span className="flex items-center gap-1.5 font-semibold uppercase tracking-[0.04em]">
                <span className="h-2.5 w-3 shrink-0" style={{ backgroundColor: "color-mix(in srgb, var(--ink) 70%, transparent)" }} aria-hidden="true" />
                payroll
              </span>
              <span className="flex items-center gap-1.5 font-semibold uppercase tracking-[0.04em]">
                <span className="h-2.5 w-3 shrink-0" style={{ backgroundColor: "color-mix(in srgb, var(--orange) 75%, transparent)" }} aria-hidden="true" />
                over the cap
              </span>
              {LINE_TICKS.map((tick) => (
                <span key={tick.key} className="flex items-center gap-1.5 font-semibold uppercase tracking-[0.04em]">
                  <span className="h-2.5 w-[2px] shrink-0" style={{ backgroundColor: tick.color }} aria-hidden="true" />
                  {tick.name}
                </span>
              ))}
            </div>
            <DataBarScale domain={domain} format={formatMoney} className="min-w-0 self-start [&>span]:text-ink-2" />
          </div>
        )}
      </div>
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
