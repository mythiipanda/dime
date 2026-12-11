"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { formatMoneyCompact } from "@/lib/money";
import { teamColor } from "@/lib/team-colors";
import { thresholdTicks } from "@/components/ds/ThresholdAxis";
import { DataBar } from "@/components/ds/DataBar";

type ScaleLabelInput = { key: string; desired: number; width: number };

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function centeredWithin(value: number, width: number, container: number): number {
  if (container <= width + 4) return container / 2;
  const inset = width / 2 + 2;
  return clamp(value, inset, container - inset);
}

function spreadCenters(labels: ScaleLabelInput[], container: number, gap = 10): Record<string, number> {
  const centers = labels.map(label => centeredWithin(label.desired, label.width, container));
  for (let pass = 0; pass < 16; pass += 1) {
    if (!labels.length) break;
    centers[0] = centeredWithin(centers[0], labels[0].width, container);
    for (let index = 1; index < labels.length; index += 1) {
      centers[index] = Math.max(centers[index], centers[index - 1] + (labels[index - 1].width + labels[index].width) / 2 + gap);
    }
    const last = labels.length - 1;
    centers[last] = centeredWithin(centers[last], labels[last].width, container);
    for (let index = last - 1; index >= 0; index -= 1) {
      centers[index] = Math.min(centers[index], centers[index + 1] - (labels[index].width + labels[index + 1].width) / 2 - gap);
    }
  }
  return Object.fromEntries(labels.map((label, index) => [label.key, centers[index]]));
}

function estimatedLabelWidth(name: string, value: string): number {
  return Math.max(name.length * 6.4, value.length * 7.2) + 8;
}

function scaleDomain(values: number[]): { lo: number; hi: number } {
  const rawLo = Math.min(...values);
  const rawHi = Math.max(...values);
  const span = Math.max(rawHi - rawLo, rawHi * 0.06);
  return { lo: rawLo - span * 0.1, hi: rawHi + span * 0.14 };
}

function useContainerWidth<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const update = () => setWidth(element.getBoundingClientRect().width);
    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

export function PayrollScaleBar({ payroll, lines, team }: { payroll: number; lines: { cap: number; tax: number; apron1: number; apron2: number }; team: string }) {
  const [frameRef, frameWidth] = useContainerWidth<HTMLDivElement>();
  const labelRefs = useRef(new Map<string, HTMLElement>());
  const [labelWidths, setLabelWidths] = useState<Record<string, number>>({});
  useLayoutEffect(() => {
    const next: Record<string, number> = {};
    labelRefs.current.forEach((element, key) => {
      if (element.offsetWidth > 0) next[key] = element.offsetWidth;
    });
    setLabelWidths(current => {
      const keys = new Set([...Object.keys(current), ...Object.keys(next)]);
      for (const key of keys) if (current[key] !== next[key]) return next;
      return current;
    });
  });
  const ticks = thresholdTicks(lines).filter(tick => tick.value > 0);
  if (!ticks.length || !Number.isFinite(payroll) || payroll <= 0) return null;
  const { lo, hi } = scaleDomain([payroll, ...ticks.map(tick => tick.value)]);
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo) return null;
  const fill = teamColor(team) ?? "var(--ink)";
  const layoutWidth = frameWidth || 640;
  const pos = (value: number) => Math.min(100, Math.max(0, ((value - lo) / (hi - lo)) * 100));
  const payrollPos = pos(payroll);
  const ordered = [...ticks].sort((a, b) => a.value - b.value);
  const spread = spreadCenters(ordered.map(tick => {
    const value = formatMoneyCompact(tick.value);
    return { key: tick.key, desired: (pos(tick.value) / 100) * layoutWidth, width: labelWidths[`threshold:${tick.key}`] ?? estimatedLabelWidth(tick.name, value) };
  }), layoutWidth);
  const payrollText = formatMoneyCompact(payroll);
  const payrollWidth = labelWidths.payroll ?? payrollText.length * 7.2 + 54;
  const payrollCenter = centeredWithin((payrollPos / 100) * layoutWidth, payrollWidth, layoutWidth);
  const pct = (x: number) => (x / layoutWidth) * 100;
  return <div className="mt-4">
    <div ref={frameRef} className="relative h-[72px] select-none" role="img" aria-label={`Payroll ${payrollText} against the cap, tax and apron lines`}>
      <span ref={element => {
        if (element) labelRefs.current.set("payroll", element);
        else labelRefs.current.delete("payroll");
      }} className="absolute top-0 whitespace-nowrap text-meta leading-none" style={{ left: `${pct(payrollCenter)}%`, transform: "translateX(-50%)" }}>
        <span className="font-semibold text-ink">payroll</span> <span className="tabular-nums text-ink-2">{payrollText}</span>
      </span>
      <svg aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full overflow-visible" viewBox="0 0 100 72" preserveAspectRatio="none">
        <line x1={payrollPos} y1="15" x2={pct(payrollCenter)} y2="24" stroke={fill} strokeWidth="1.25" strokeLinecap="round" vectorEffect="non-scaling-stroke" opacity="0.8" />
        {ordered.map(tick => <line key={tick.key} x1={pos(tick.value)} y1="34" x2={pct(spread[tick.key] ?? 0)} y2="43" stroke={tick.color} strokeWidth="1" strokeLinecap="round" vectorEffect="non-scaling-stroke" opacity="0.62" />)}
      </svg>
      <div className="absolute left-0 right-0 top-[28px] h-[5px] rounded-full bg-inset shadow-hairline">
        {ordered.map(tick => <span key={tick.key} aria-hidden="true" className="absolute top-1/2 -bottom-[4px] w-[2px] -translate-x-1/2 rounded-full" style={{ left: `${pos(tick.value)}%`, backgroundColor: tick.color, boxShadow: "0 0 0 1px var(--surface)" }} />)}
        <span aria-hidden="true" className="absolute -top-[5px] -bottom-[5px] w-[3px] -translate-x-1/2 rounded-full" style={{ left: `${payrollPos}%`, backgroundColor: fill, boxShadow: "0 0 0 1.5px var(--surface)" }} />
      </div>
      {ordered.map(tick => {
        const value = formatMoneyCompact(tick.value);
        const key = `threshold:${tick.key}`;
        return <span key={tick.key} ref={element => {
          if (element) labelRefs.current.set(key, element);
          else labelRefs.current.delete(key);
        }} className="absolute top-[44px] flex flex-col gap-1 whitespace-nowrap text-meta leading-none" style={{ left: `${pct(spread[tick.key] ?? 0)}%`, transform: "translateX(-50%)" }}>
          <span className="font-semibold text-ink-2">{tick.name}</span>
          <span className="tabular-nums text-ink-3">{value}</span>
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
  if (rest.length) rows.push({ key: "rest", name: `${rest.length} more player${rest.length === 1 ? "" : "s"} · combined`, amount: restTotal, aggregate: true });
  return <section aria-label="Payroll concentration">
    <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
      <h3 className="text-ui font-semibold text-ink">Payroll concentration</h3>
      <span className="text-meta text-ink-3">share of team payroll, before moves</span>
    </div>
    <ul className="space-y-2">
      {rows.map(row => <li key={row.key} className="grid grid-cols-[minmax(0,12.5rem)_minmax(48px,1fr)_4.25rem] items-center gap-x-3">
        <span className={`min-w-0 truncate text-meta ${row.aggregate ? "text-ink-3" : "font-medium text-ink"}`}>{row.name}</span>
        <DataBar value={row.amount} domain={[0, payroll]} tone={row.aggregate ? "ink" : "accent"} labelPosition="hidden" className={row.aggregate ? "opacity-45" : undefined} ariaLabel={`${row.name} ${formatMoneyCompact(row.amount)} of ${formatMoneyCompact(payroll)} team payroll`} />
        <span className={`shrink-0 text-right text-meta tabular-nums ${row.aggregate ? "text-ink-3" : "font-semibold text-ink"}`}>{formatMoneyCompact(row.amount)}</span>
      </li>)}
    </ul>
  </section>;
}
