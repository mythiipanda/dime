"use client";

import type { CSSProperties } from "react";
import { formatMoneyCompact } from "@/lib/money";
import { teamColor } from "@/lib/team-colors";
import { thresholdTicks, ThresholdTickLabels } from "@/components/ds/ThresholdAxis";
import { DataBar } from "@/components/ds/DataBar";

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function scaleLabelStyle(position: number): CSSProperties {
  return { left: `${clamp(position, 9, 91)}%`, transform: "translateX(-50%)" };
}

function distanceDomain(payroll: number, tax: number): { lo: number; hi: number } {
  const gap = Math.abs(tax - payroll);
  const padding = Math.max(2_500_000, gap * 0.5);
  return { lo: Math.min(payroll, tax) - padding, hi: Math.max(payroll, tax) + padding };
}

export function PayrollScaleBar({ payroll, lines, team }: { payroll: number; lines: { cap: number; tax: number; apron1: number; apron2: number }; team: string }) {
  const ticks = thresholdTicks(lines).filter(tick => tick.value > 0);
  const taxTick = ticks.find(tick => tick.key === "tax");
  if (!ticks.length || !taxTick || !Number.isFinite(payroll) || payroll <= 0) return null;
  const { lo, hi } = distanceDomain(payroll, taxTick.value);
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo) return null;
  const fill = teamColor(team) ?? "var(--ink)";
  const pos = (value: number) => clamp(((value - lo) / (hi - lo)) * 100, 0, 100);
  const payrollPos = pos(payroll);
  const taxPos = pos(taxTick.value);
  const ordered = [...ticks].sort((a, b) => a.value - b.value);
  const visibleTicks = ordered.filter(tick => tick.value >= lo && tick.value <= hi);
  const margin = taxTick.value - payroll;
  const over = margin < 0;
  const scaleLeft = Math.min(payrollPos, taxPos);
  const scaleWidth = Math.abs(taxPos - payrollPos);
  const ariaLabel = Math.abs(margin) < 1 ? "Payroll is at the luxury tax line" : `Payroll is ${formatMoneyCompact(Math.abs(margin))} ${over ? "over" : "below"} the luxury tax line`;
  return <div className="mt-5">
    <div className="mb-2 text-meta font-semibold text-ink-2">Distance to tax</div>
    <div className="relative h-[54px] select-none" role="img" aria-label={ariaLabel}>
      <span className="absolute top-0 whitespace-nowrap text-meta font-semibold leading-none text-ink" style={scaleLabelStyle(payrollPos)}>payroll</span>
      <div className="absolute left-0 right-0 top-[22px] h-[5px] rounded-full bg-inset shadow-hairline">
        <span aria-hidden="true" className="absolute inset-y-0 rounded-full" style={{ left: `${scaleLeft}%`, width: `${scaleWidth}%`, backgroundColor: over ? "var(--orange)" : "var(--accent)", opacity: 0.18 }} />
        {visibleTicks.map(tick => <span key={tick.key} aria-hidden="true" className="absolute top-1/2 h-[9px] w-[2px] -translate-x-1/2 -translate-y-1/2 rounded-full" style={{ left: `${pos(tick.value)}%`, backgroundColor: tick.color, boxShadow: "0 0 0 1px var(--surface)" }} />)}
        <span aria-hidden="true" className="absolute -top-[4px] -bottom-[4px] w-[3px] -translate-x-1/2 rounded-full" style={{ left: `${payrollPos}%`, backgroundColor: fill, boxShadow: "0 0 0 1.5px var(--surface)" }} />
      </div>
      <span className="absolute top-[35px] whitespace-nowrap text-meta font-semibold leading-none text-ink-2" style={scaleLabelStyle(taxPos)}>tax</span>
    </div>
    <ThresholdTickLabels ticks={ordered} format={formatMoneyCompact} title="Cap, tax and apron lines" className="mt-1.5 gap-x-3.5" />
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
    <ul className="grid w-full max-w-[32rem] grid-cols-[minmax(4.5rem,8rem)_minmax(4rem,1fr)_max-content] items-center gap-x-2.5 gap-y-2 sm:grid-cols-[minmax(5rem,9.5rem)_minmax(7rem,1fr)_max-content] sm:gap-x-3">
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
