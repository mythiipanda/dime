"use client";

import { formatMoneyFixed } from "@/lib/planner";
import { teamColor } from "@/lib/team-colors";
import { ThresholdTickLabels, ThresholdTickMark, thresholdTicks } from "@/components/ds/ThresholdAxis";

export function PayrollScaleBar({ payroll, lines, team }: { payroll: number; lines: { cap: number; tax: number; apron1: number; apron2: number }; team: string }) {
  const ticks = thresholdTicks(lines).filter(tick => tick.value > 0);
  const scale = Math.max(payroll, ...ticks.map(tick => tick.value)) * 1.04;
  if (!Number.isFinite(scale) || scale <= 0) return null;
  const fill = teamColor(team) ?? "var(--accent)";
  const pos = (value: number) => Math.min(100, Math.max(0, (value / scale) * 100));
  return <div className="mt-4">
    <div className="relative h-2 bg-inset" role="img" aria-label={`Payroll ${formatMoneyFixed(payroll)} against the cap, tax and apron lines`}>
      <div className="absolute inset-y-0 left-0" style={{ width: `${pos(payroll)}%`, backgroundColor: fill }} />
      {ticks.map(tick => <ThresholdTickMark key={tick.key} color={tick.color} leftPercent={pos(tick.value)} />)}
    </div>
    <ThresholdTickLabels ticks={ticks} pos={pos} format={formatMoneyFixed} />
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
