"use client";

import { formatMoneyFixed } from "@/lib/planner";
import { teamColor } from "@/lib/team-colors";
import { thresholdTicks } from "@/components/ds/ThresholdAxis";
import { DataBar } from "@/components/ds/DataBar";

function edgeAwareTransform(percent: number): string {
  if (percent < 14) return "translateX(0)";
  if (percent > 86) return "translateX(-100%)";
  return "translateX(-50%)";
}

function scaleDomain(values: number[]): { lo: number; hi: number } {
  const rawLo = Math.min(...values);
  const rawHi = Math.max(...values);
  const span = Math.max(rawHi - rawLo, rawHi * 0.06);
  return { lo: rawLo - span * 0.1, hi: rawHi + span * 0.14 };
}

export function PayrollScaleBar({ payroll, lines, team }: { payroll: number; lines: { cap: number; tax: number; apron1: number; apron2: number }; team: string }) {
  const ticks = thresholdTicks(lines).filter(tick => tick.value > 0);
  if (!ticks.length || !Number.isFinite(payroll) || payroll <= 0) return null;
  const { lo, hi } = scaleDomain([payroll, ...ticks.map(tick => tick.value)]);
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo) return null;
  const fill = teamColor(team) ?? "var(--ink)";
  const pos = (value: number) => Math.min(100, Math.max(0, ((value - lo) / (hi - lo)) * 100));
  const payrollPos = pos(payroll);
  const ordered = [...ticks].sort((a, b) => a.value - b.value);
  return <div className="mt-5">
    <div className="relative h-[96px] select-none" role="img" aria-label={`Payroll ${formatMoneyFixed(payroll)} against the cap, tax and apron lines`}>
      <span className="absolute top-0 whitespace-nowrap text-meta leading-none" style={{ left: `${payrollPos}%`, transform: edgeAwareTransform(payrollPos) }}>
        <span className="font-semibold text-ink">payroll</span> <span className="tabular-nums text-ink-2">{formatMoneyFixed(payroll)}</span>
      </span>
      <div className="absolute left-0 right-0 top-[24px] h-[5px] rounded-full bg-inset shadow-hairline">
        <div className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${payrollPos}%`, backgroundColor: "color-mix(in srgb, var(--ink) 13%, transparent)" }} />
        {ordered.map(tick => <span key={tick.key} aria-hidden="true" className="absolute -inset-y-[3px] w-[2px] -translate-x-1/2 rounded-full" style={{ left: `${pos(tick.value)}%`, backgroundColor: tick.color, boxShadow: "0 0 0 1px var(--surface)" }} />)}
        <span aria-hidden="true" className="absolute -inset-y-[6px] w-[3px] -translate-x-1/2 rounded-full" style={{ left: `${payrollPos}%`, backgroundColor: fill, boxShadow: "0 0 0 1.5px var(--surface)" }} />
      </div>
      {ordered.map((tick, index) => {
        const tickPos = pos(tick.value);
        return <span key={tick.key} className="absolute flex flex-col gap-1 whitespace-nowrap text-meta leading-none" style={{ left: `${tickPos}%`, top: index % 2 === 0 ? "38px" : "66px", transform: edgeAwareTransform(tickPos) }}>
          <span className="flex items-center gap-1"><span className="inline-block h-2 w-[2px] rounded-full" aria-hidden="true" style={{ backgroundColor: tick.color }} /><span className="font-semibold text-ink-2">{tick.name}</span></span>
          <span className="tabular-nums text-ink-3">{formatMoneyFixed(tick.value)}</span>
        </span>;
      })}
    </div>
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
    <span className={`text-right text-ui font-semibold tabular-nums ${muted ? "text-ink-2" : "text-ink"}`}>{amount != null ? formatMoneyFixed(amount) : "–"}</span>
    <span className="text-right text-meta tabular-nums text-ink-2">{capShare(amount, cap)}</span>
  </div>;
}

export function PayrollDistribution({ players, payroll, limit = 5 }: { players: { player: string; salary: number }[]; payroll: number | null; limit?: number }) {
  if (!players.length || payroll == null || !Number.isFinite(payroll) || payroll <= 0) return null;
  const top = players.slice(0, limit);
  const rest = players.slice(limit);
  const restTotal = rest.reduce((sum, entry) => sum + entry.salary, 0);
  const rows: { key: string; name: string; amount: number; aggregate: boolean }[] = top.map(entry => ({ key: entry.player, name: entry.player, amount: entry.salary, aggregate: false }));
  if (rest.length) rows.push({ key: "rest", name: `${rest.length} more player${rest.length === 1 ? "" : "s"} · combined`, amount: restTotal, aggregate: true });
  return <ul className="space-y-2">
    {rows.map(row => <li key={row.key} className="grid grid-cols-[minmax(0,1fr)_minmax(72px,28%)_64px] items-center gap-x-3">
      <span className={`min-w-0 truncate text-meta ${row.aggregate ? "text-ink-3" : "font-medium text-ink"}`}>{row.name}</span>
      <DataBar value={row.amount} domain={[0, payroll]} tone={row.aggregate ? "ink" : "accent"} labelPosition="hidden" className={row.aggregate ? "opacity-45" : undefined} ariaLabel={`${row.name} ${formatMoneyFixed(row.amount)} of ${formatMoneyFixed(payroll)} team payroll`} />
      <span className={`shrink-0 text-right text-meta tabular-nums ${row.aggregate ? "text-ink-3" : "font-semibold text-ink"}`}>{formatMoneyFixed(row.amount)}</span>
    </li>)}
  </ul>;
}
