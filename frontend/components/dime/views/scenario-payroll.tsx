"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { formatMoneyCompact } from "@/lib/money";
import { teamColor } from "@/lib/team-colors";
import { thresholdTicks, ThresholdPositionedLabels, type ThresholdTick } from "@/components/ds/ThresholdAxis";
import { DataBar } from "@/components/ds/DataBar";

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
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

function EdgeClampedPayrollLabel({ payroll, position }: { payroll: number; position: number }) {
  const containerRef = useRef<HTMLSpanElement>(null);
  const labelRef = useRef<HTMLSpanElement>(null);
  const [shift, setShift] = useState(0);
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;
    const compute = () => {
      const width = container.clientWidth;
      const labelWidth = labelRef.current?.offsetWidth ?? 0;
      if (!width || !labelWidth) return;
      const center = (position / 100) * width;
      const half = labelWidth / 2;
      const clamped = Math.min(Math.max(center, half + 2), Math.max(half + 2, width - half - 2));
      const next = clamped - center;
      setShift(current => Math.abs(current - next) < 0.5 ? current : next);
    };
    compute();
    let cancelled = false;
    void document.fonts?.ready.then(() => { if (!cancelled) compute(); });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(compute);
    observer?.observe(container);
    return () => {
      cancelled = true;
      observer?.disconnect();
    };
  }, [position, payroll]);
  return <span ref={containerRef} data-payroll-scale-label aria-hidden="true" className="relative mb-1 block h-5 select-none">
    <span ref={labelRef} className="absolute bottom-0 inline-flex max-w-full items-baseline gap-1.5 whitespace-nowrap text-meta leading-none" style={{ left: `${position}%`, transform: `translateX(calc(-50% + ${shift}px))` }}>
      <span className="font-semibold text-ink">Payroll</span>
      <span className="font-semibold tabular-nums text-ink-2">{formatMoneyCompact(payroll)}</span>
    </span>
  </span>;
}

export function PayrollScaleBar({ payroll, lines, team }: { payroll: number; lines: { cap: number; tax: number; apron1: number; apron2: number }; team: string }) {
  const ticks = thresholdTicks(lines).filter(tick => tick.value > 0);
  const taxTick = ticks.find(tick => tick.key === "tax");
  if (!ticks.length || !taxTick || !Number.isFinite(payroll) || payroll <= 0) return null;
  const { lo, hi } = landmarkDomain(payroll, ticks);
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo) return null;
  const fill = teamColor(team) ?? "var(--ink)";
  const pos = (value: number) => clamp(((value - lo) / (hi - lo)) * 100, 0, 100);
  const payrollPos = pos(payroll);
  const ordered = [...ticks].sort((a, b) => a.value - b.value);
  const margin = taxTick.value - payroll;
  const over = margin < 0;
  const labelledTicks = ordered.map(tick => ({ ...tick, name: sentenceTickName(tick.name) }));
  const ariaLabel = Math.abs(margin) < 1 ? "Payroll is at the luxury tax line" : `Payroll is ${formatMoneyCompact(Math.abs(margin))} ${over ? "over" : "below"} the luxury tax line`;
  return <div className="mt-5">
    <EdgeClampedPayrollLabel payroll={payroll} position={payrollPos} />
    <div className="relative h-[20px] select-none" role="img" aria-label={ariaLabel}>
      <div className="absolute left-0 right-0 top-[8px] h-[4px] rounded-full bg-line">
        {ordered.map(tick => <span key={tick.key} aria-hidden="true" className="absolute top-1/2 h-[9px] w-px -translate-x-1/2 -translate-y-1/2 rounded-full opacity-75" style={{ left: `${pos(tick.value)}%`, backgroundColor: tick.color }} />)}
        <span aria-hidden="true" className="absolute top-1/2 size-[13px] -translate-x-1/2 -translate-y-1/2 rounded-full border-2" style={{ left: `${payrollPos}%`, backgroundColor: fill, borderColor: "var(--surface)", boxShadow: "0 1px 2px rgb(0 0 0 / 0.2)" }} />
      </div>
    </div>
    <ThresholdPositionedLabels ticks={labelledTicks} positionOf={pos} format={formatMoneyCompact} title="Cap, tax and apron lines" className="mt-0.5" />
  </div>;
}

const payrollGrid = "grid grid-cols-[minmax(0,1fr)_84px_60px] items-baseline gap-x-3";

function capShare(amount: number | null, cap: number | null): string {
  if (amount == null || cap == null || !Number.isFinite(cap) || cap <= 0) return "–";
  return `${((amount / cap) * 100).toFixed(1)}%`;
}

export function PayrollHeader() {
  return <div className={`${payrollGrid} border-b border-line pb-1.5`} aria-hidden="true">
    <span className="text-meta font-semibold uppercase tracking-wide text-ink-3">Player</span>
    <span className="text-right text-meta font-semibold uppercase tracking-wide text-ink-3">Salary</span>
    <span className="text-right text-meta font-semibold uppercase tracking-wide text-ink-3">Cap %</span>
  </div>;
}

export function PayrollSection({ label }: { label: string }) {
  return <div className="border-b border-line-soft pb-1 pt-2.5"><span className="text-meta font-semibold uppercase tracking-wide text-ink-3">{label}</span></div>;
}

export function PayrollRow({ name, amount, cap, note, muted = false }: { name: string; amount: number | null; cap: number | null; note?: string; muted?: boolean }) {
  return <div className={`${payrollGrid} border-b border-line-soft py-[7px] last:border-b-0`}>
    <span className="flex min-w-0 flex-col justify-center text-meta text-ink"><span className={`max-w-full truncate ${muted ? "text-ink-2" : ""}`}>{name}</span>{note ? <span className="truncate text-meta leading-snug text-ink-3">{note}</span> : null}</span>
    <span className={`text-right text-ui font-semibold tabular-nums ${muted ? "text-ink-2" : "text-ink"}`}>{amount != null ? formatMoneyCompact(amount) : "–"}</span>
    <span className="text-right text-meta tabular-nums text-ink-2">{capShare(amount, cap)}</span>
  </div>;
}

export function PayrollDistribution({ players, payroll, limit = 5 }: { players: { player: string; salary: number }[]; payroll: number | null; limit?: number }) {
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
    <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
      <h3 className="text-ui font-semibold text-ink">Payroll concentration</h3>
      <span className="text-meta text-ink-3">team payroll before moves</span>
    </div>
    <ul className="grid w-full grid-cols-[minmax(4.5rem,8rem)_minmax(4rem,1fr)_max-content] items-center gap-x-2.5 gap-y-2 sm:grid-cols-[minmax(5rem,9.5rem)_minmax(7rem,1fr)_max-content] sm:gap-x-3">
      {rows.map(row => {
        const share = (row.amount / payroll) * 100;
        const money = formatMoneyCompact(row.amount);
        return <li key={row.key} className="contents">
          <span className={`min-w-0 truncate text-meta ${row.aggregate ? "text-ink-3" : "font-medium text-ink"}`}>{row.name}</span>
          <DataBar value={row.amount} domain={[0, scaleEndAmount]} tone={row.aggregate ? "ink" : "accent"} labelPosition="hidden" className="w-full min-w-0" trackClassName="h-1.5 bg-inset shadow-hairline" ariaLabel={`${row.name} ${share.toFixed(1)} percent of team payroll, ${money} of ${formatMoneyCompact(payroll)}`} />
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
