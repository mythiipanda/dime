"use client";

import { DataBar, DataBarScale } from "@/components/ds/DataBar";
import { formatMoney } from "@/lib/planner";
import { teamColor } from "@/lib/team-colors";

export function PayrollScaleBar({ payroll, lines, team }: { payroll: number; lines: { cap: number; tax: number; apron1: number; apron2: number }; team: string }) {
  const markers = [
    { label: "Cap", value: lines.cap },
    { label: "Tax", value: lines.tax },
    { label: "Apron 1", value: lines.apron1 },
    { label: "Apron 2", value: lines.apron2 },
  ].filter(marker => Number.isFinite(marker.value) && marker.value > 0);
  const scale = Math.max(payroll, ...markers.map(marker => marker.value)) * 1.04;
  if (!Number.isFinite(scale) || scale <= 0) return null;
  const fill = teamColor(team) ?? "var(--accent)";
  const positioned = markers.map(marker => ({ ...marker, pct: (marker.value / scale) * 100 })).sort((a, b) => a.pct - b.pct);
  return <div className="mt-4">
    <div className="relative h-2 bg-inset" role="img" aria-label={`Payroll ${formatMoney(payroll)} against the cap, tax and apron lines`}>
      <div className="absolute inset-y-0 left-0" style={{ width: `${Math.min(100, (payroll / scale) * 100)}%`, backgroundColor: fill }} />
      {positioned.map(marker => <span key={marker.label} aria-hidden="true" className="absolute top-[-4px] bottom-[-4px] w-px bg-ink-2" style={{ left: `${marker.pct}%` }} />)}
    </div>
    <div className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-2">
      {positioned.map(marker => <div key={marker.label} className="flex items-center gap-1.5 whitespace-nowrap">
        <span aria-hidden="true" className="h-2.5 w-px shrink-0 bg-ink-3" />
        <span className="text-meta font-semibold uppercase tracking-wide text-ink-3">{marker.label}</span>
        <span className="text-meta font-semibold tabular-nums text-ink">{formatMoney(marker.value)}</span>
      </div>)}
    </div>
  </div>;
}

const payrollGrid = "grid grid-cols-[minmax(0,1fr)_72px] items-center gap-x-3 sm:grid-cols-[minmax(0,190px)_minmax(0,1fr)_56px_76px]";

export function PayrollHeader({ max }: { max: number }) {
  return <>
    <div className={`${payrollGrid} border-b border-line pb-1.5`} aria-hidden="true">
      <span className="text-meta font-semibold uppercase tracking-wide text-ink-3">Player</span>
      <span className="hidden sm:block" />
      <span className="hidden text-right text-meta font-semibold uppercase tracking-wide text-ink-3 sm:block">Option</span>
      <span className="text-right text-meta font-semibold uppercase tracking-wide text-ink-3">Salary</span>
    </div>
    <div className="hidden grid-cols-[minmax(0,190px)_minmax(0,1fr)_56px_76px] items-center gap-x-3 border-b border-line-soft pb-1 sm:grid" aria-hidden="true">
      <span />
      <DataBarScale domain={[0, max > 0 ? max : 1]} format={formatMoney} className="min-w-0" />
      <span />
      <span />
    </div>
  </>;
}

export function PayrollSection({ label }: { label: string }) {
  return <div className="border-b border-line-soft pb-1 pt-2.5"><span className="text-meta font-semibold uppercase tracking-wide text-ink-3">{label}</span></div>;
}

export function PayrollRow({ name, amount, max, team, note }: { name: string; amount: number | null; max: number; team: string; note?: string }) {
  return <div className={`${payrollGrid} border-b border-line-soft py-[7px] last:border-b-0`}>
    <span className="flex min-w-0 items-baseline gap-1.5 text-meta text-ink"><span className="truncate">{name}</span>{note ? <span className="shrink-0 text-meta font-semibold uppercase tracking-wide text-ink-3 sm:hidden">{note}</span> : null}</span>
    {amount != null ? <DataBar value={amount} domain={[0, max > 0 ? max : 1]} tone="ink" team={team} size="dense" className="hidden min-w-0 self-center sm:flex" trackClassName="h-[5px] bg-transparent ring-1 ring-line-soft/40" ariaLabel={`${name} salary ${formatMoney(amount)}`} /> : <span className="hidden sm:block" aria-hidden="true" />}
    <span className="hidden truncate text-right text-meta font-semibold uppercase tracking-wide text-ink-3 sm:block">{note ?? ""}</span>
    <span className="text-right text-ui font-semibold tabular-nums text-ink">{amount != null ? formatMoney(amount) : "–"}</span>
  </div>;
}
