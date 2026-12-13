"use client";

import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { formatMoneyCompact } from "@/lib/money";
import { liftTeamColor, teamColor } from "@/lib/team-colors";
import { thresholdTicks, ThresholdPositionedLabels, type ThresholdTick } from "@/components/ds/ThresholdAxis";
import { DataBar } from "@/components/ds/DataBar";

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function useElementWidth<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return undefined;
    const measure = () => setWidth(element.offsetWidth);
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(element);
    return () => observer?.disconnect();
  }, []);
  return [ref, width] as const;
}

function sentenceTickName(name: string): string {
  return name.charAt(0).toUpperCase() + name.slice(1);
}

function landmarkDomain(payroll: number, ticks: readonly ThresholdTick[]): { lo: number; hi: number } {
  const lo = Math.min(...ticks.map(tick => tick.value), payroll);
  const hi = Math.max(...ticks.map(tick => tick.value), payroll);
  const padding = Math.max((hi - lo) * 0.05, 1_500_000);
  return { lo: lo - padding, hi: hi + padding };
}

function nearestThreshold(payroll: number, ticks: readonly ThresholdTick[]): { tick: ThresholdTick; margin: number } | null {
  const nearest = [...ticks].sort((a, b) => Math.abs(a.value - payroll) - Math.abs(b.value - payroll))[0];
  return nearest ? { tick: nearest, margin: nearest.value - payroll } : null;
}

function thresholdMarginText(margin: number, tick: ThresholdTick): string {
  const referent = tick.key === "cap" || tick.key === "tax" ? `the ${tick.name}` : tick.name;
  if (Math.abs(margin) < 1) return `at ${referent}`;
  return `${formatMoneyCompact(Math.abs(margin))} ${margin < 0 ? "over" : "below"} ${referent}`;
}

function payrollAriaLabel(payroll: number, nearest: { tick: ThresholdTick; margin: number } | null): string {
  const payrollText = `Payroll is ${formatMoneyCompact(payroll)}`;
  if (!nearest) return payrollText;
  if (Math.abs(nearest.margin) < 1) return `${payrollText}, at the ${nearest.tick.fullName}`;
  return `${payrollText}, ${formatMoneyCompact(Math.abs(nearest.margin))} ${nearest.margin < 0 ? "over" : "below"} the ${nearest.tick.fullName}`;
}

function zoneTint(startKey: string): string {
  if (startKey === "cap") return "color-mix(in srgb, var(--accent) 16%, transparent)";
  if (startKey === "tax") return "color-mix(in srgb, var(--orange) 18%, transparent)";
  if (startKey === "apron1") return "color-mix(in srgb, var(--red) 16%, transparent)";
  if (startKey === "apron2") return "color-mix(in srgb, var(--red) 28%, transparent)";
  return "transparent";
}

function zoneSegments(ordered: readonly ThresholdTick[], lo: number, hi: number, pos: (value: number) => number) {
  const points = [{ key: "start", value: lo }, ...ordered, { key: "end", value: hi }];
  return points.slice(1).map((point, index) => {
    const start = points[index];
    const left = pos(start.value);
    const width = Math.max(0, pos(point.value) - left);
    return { key: `${start.key}-${point.key}`, left, width, color: zoneTint(start.key) };
  }).filter(segment => segment.width > 0.05);
}

export function PayrollScaleBar({ payroll, lines, team }: { payroll: number; lines: { cap: number; tax: number; apron1: number; apron2: number }; team: string }) {
  const [scaleFrameRef, scaleWidth] = useElementWidth<HTMLDivElement>();
  const [calloutRef, calloutWidth] = useElementWidth<HTMLSpanElement>();
  const ticks = thresholdTicks(lines).filter(tick => tick.value > 0);
  if (!ticks.length || !Number.isFinite(payroll) || payroll <= 0) return null;
  const { lo, hi } = landmarkDomain(payroll, ticks);
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo) return null;
  const fill = teamColor(team);
  const pos = (value: number) => clamp(((value - lo) / (hi - lo)) * 100, 0, 100);
  const payrollPos = pos(payroll);
  const ordered = [...ticks].sort((a, b) => a.value - b.value);
  const nearest = nearestThreshold(payroll, ordered);
  const nearestText = nearest ? thresholdMarginText(nearest.margin, nearest.tick) : "";
  const ariaLabel = payrollAriaLabel(payroll, nearest);
  const desiredCenter = scaleWidth > 0 ? (payrollPos / 100) * scaleWidth : 0;
  const halfCallout = calloutWidth / 2;
  const maxCenter = Math.max(halfCallout, scaleWidth - halfCallout);
  const clampedCenter = clamp(desiredCenter, halfCallout, maxCenter);
  const measuredCallout = scaleWidth > 0 && calloutWidth > 0;
  const marginStyle: CSSProperties = measuredCallout ? { left: `${clampedCenter}px`, transform: "translateX(-50%)" } : { left: `${payrollPos}%`, transform: "translateX(-50%)" };
  const connectorOffset = measuredCallout ? desiredCenter - clampedCenter : 0;
  const needleStyle = {
    left: `${payrollPos}%`,
    "--payroll-needle": fill ?? "var(--ink)",
    "--payroll-needle-dark": fill ? liftTeamColor(fill) : "var(--ink)",
    boxShadow: "0 0 0 1px var(--surface), 0 0 0 2px color-mix(in srgb, var(--ink) 22%, transparent)",
  } as CSSProperties;
  const segments = zoneSegments(ordered, lo, hi, pos);
  return <div className="mt-1.5">
    <div ref={scaleFrameRef} className="relative pt-[54px]">
      <span ref={calloutRef} aria-hidden="true" data-payroll-margin className="absolute top-0 flex max-w-full flex-col items-center whitespace-nowrap pb-3.5 leading-none" style={marginStyle}>
        <span className="flex max-w-full items-baseline gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1.5 shadow-hairline">
          <span className="text-ui font-semibold tabular-nums text-ink">{formatMoneyCompact(payroll)}</span>
          {nearestText ? <span className="text-meta font-medium tabular-nums text-ink-2">{nearestText}</span> : null}
        </span>
        <span className="absolute bottom-0 h-3.5 w-px -translate-x-1/2 bg-ink-3/50" style={{ left: `calc(50% + ${connectorOffset}px)` }} />
      </span>
      <div className="relative h-[22px] select-none" role="img" aria-label={ariaLabel}>
        <div className="absolute inset-x-0 top-1/2 h-2.5 -translate-y-1/2 overflow-hidden rounded-full bg-line-soft shadow-hairline">
          {segments.map(segment => <span key={segment.key} aria-hidden="true" className="absolute inset-y-0" style={{ left: `${segment.left}%`, width: `${segment.width}%`, backgroundColor: segment.color }} />)}
        </div>
        {ordered.map(tick => <span key={tick.key} aria-hidden="true" className="absolute top-1/2 h-[13px] w-[3px] -translate-x-1/2 -translate-y-1/2 rounded-full" style={{ left: `${pos(tick.value)}%`, backgroundColor: tick.color, boxShadow: "0 0 0 1px var(--surface)" }} />)}
        <span aria-hidden="true" data-payroll-needle className="absolute inset-y-0 w-[5px] -translate-x-1/2 rounded-full bg-[var(--payroll-needle)] dark:bg-[var(--payroll-needle-dark)]" style={needleStyle} />
      </div>
    </div>
    <ThresholdPositionedLabels className="mt-1.5" ticks={ordered.map(tick => ({ ...tick, name: sentenceTickName(tick.name) }))} positionOf={pos} format={formatMoneyCompact} spacious />
  </div>;
}

const payrollGrid = "grid grid-cols-[minmax(0,1fr)_84px_60px] items-baseline gap-x-3";

function capShare(amount: number | null, cap: number | null): string {
  if (amount == null || cap == null || !Number.isFinite(cap) || cap <= 0) return "–";
  return `${((amount / cap) * 100).toFixed(1)}%`;
}

export function PayrollHeader() {
  return <div className={`${payrollGrid} border-b border-line pb-1.5`} aria-hidden="true">
    <span className="text-meta font-semibold text-ink-3">Player</span>
    <span className="text-right text-meta font-semibold text-ink-3">Salary</span>
    <span className="text-right text-meta font-semibold text-ink-3">Cap %</span>
  </div>;
}

export function PayrollSection({ label }: { label: string }) {
  return <div className="border-b border-line-soft pb-1 pt-2.5"><span className="text-meta font-semibold text-ink-3">{label}</span></div>;
}

export function PayrollRow({ name, amount, cap, note, muted = false }: { name: string; amount: number | null; cap: number | null; note?: string; muted?: boolean }) {
  return <div className={`${payrollGrid} border-b border-line-soft py-[7px] last:border-b-0`}>
    <span className="flex min-w-0 flex-col justify-center text-meta text-ink"><span className={`max-w-full truncate ${muted ? "text-ink-2" : ""}`}>{name}</span>{note ? <span className="truncate text-meta leading-snug text-ink-3">{note}</span> : null}</span>
    <span className={`text-right text-ui font-semibold tabular-nums ${muted ? "text-ink-2" : "text-ink"}`}>{amount != null ? formatMoneyCompact(amount) : "–"}</span>
    <span className="text-right text-meta tabular-nums text-ink-2">{capShare(amount, cap)}</span>
  </div>;
}

export function PayrollDistribution({ players, payroll, limit = 5, showHeading = true }: { players: { player: string; salary: number }[]; payroll: number | null; limit?: number; showHeading?: boolean }) {
  if (!players.length || payroll == null || !Number.isFinite(payroll) || payroll <= 0) return null;
  const top = players.slice(0, limit);
  const rest = players.slice(limit);
  const restTotal = rest.reduce((sum, entry) => sum + entry.salary, 0);
  const rows: { key: string; name: string; amount: number; aggregate: boolean }[] = top.map(entry => ({ key: entry.player, name: entry.player, amount: entry.salary, aggregate: false }));
  if (rest.length) rows.push({ key: "rest", name: `${rest.length} other player${rest.length === 1 ? "" : "s"}`, amount: restTotal, aggregate: true });
  const largestShare = Math.max(...rows.map(row => (row.amount / payroll) * 100));
  const scaleEnd = Math.min(100, Math.max(20, Math.ceil(largestShare / 5) * 5));
  const scaleEndAmount = payroll * (scaleEnd / 100);
  return <section aria-label="Payroll concentration">
    {showHeading ? <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
      <h3 className="text-ui font-semibold text-ink">Payroll concentration</h3>
      <span className="text-meta text-ink-3">team payroll before moves</span>
    </div> : null}
    <ul className="grid w-full grid-cols-[minmax(4.5rem,8rem)_minmax(4rem,1fr)_max-content] items-center gap-x-2.5 gap-y-2 sm:grid-cols-[minmax(5rem,9.5rem)_minmax(7rem,1fr)_max-content] sm:gap-x-3">
      {rows.map(row => {
        const share = (row.amount / payroll) * 100;
        const money = formatMoneyCompact(row.amount);
        return <li key={row.key} className="contents">
          <span className={`min-w-0 truncate text-meta ${row.aggregate ? "text-ink-3" : "font-medium text-ink"}`}>{row.name}</span>
          <DataBar value={row.amount} domain={[0, scaleEndAmount]} tone="ink" barClassName={row.aggregate ? "opacity-30" : undefined} labelPosition="hidden" className="w-full min-w-0" trackClassName="h-1.5 bg-inset shadow-hairline" ariaLabel={`${row.name} ${share.toFixed(1)} percent of team payroll, ${money} of ${formatMoneyCompact(payroll)}`} />
          <span className="grid shrink-0 justify-items-end gap-0.5 whitespace-nowrap leading-none">
            <span className={`text-meta tabular-nums ${row.aggregate ? "text-ink-3" : "font-semibold text-ink"}`}>{share.toFixed(1)}%</span>
            <span className="text-meta tabular-nums text-ink-3">{money}</span>
          </span>
        </li>;
      })}
      <li aria-hidden="true" className="contents">
        <span />
        <span className="flex justify-between pt-1 text-meta tabular-nums leading-none text-ink-3"><span>0%</span><span>{scaleEnd}%</span></span>
        <span className="pt-1 text-meta leading-none text-ink-3">of payroll</span>
      </li>
    </ul>
  </section>;
}
