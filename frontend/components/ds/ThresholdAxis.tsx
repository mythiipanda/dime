"use client";

import { cn } from "@/lib/utils";

export type ThresholdKey = "cap" | "tax" | "apron1" | "apron2";

export type ThresholdLine = {
  key: ThresholdKey;
  name: string;
  fullName: string;
  color: string;
};

export const THRESHOLD_LINES: readonly ThresholdLine[] = [
  { key: "cap", name: "cap", fullName: "salary cap", color: "var(--ink-2)" },
  { key: "tax", name: "tax", fullName: "luxury tax", color: "var(--accent)" },
  { key: "apron1", name: "apron 1", fullName: "first apron", color: "var(--orange)" },
  { key: "apron2", name: "apron 2", fullName: "second apron", color: "var(--red)" },
];

export type ThresholdTick = ThresholdLine & { value: number };

export function thresholdTicks(lines: Partial<Record<ThresholdKey, number | undefined>>): ThresholdTick[] {
  return THRESHOLD_LINES.map((line) => ({ ...line, value: lines[line.key] ?? Number.NaN })).filter((tick) => Number.isFinite(tick.value));
}

export function ThresholdTickMark({ color, leftPercent }: { color: string; leftPercent: number }) {
  return (
    <span
      aria-hidden="true"
      className="absolute -inset-y-[4px] w-[2px] -translate-x-1/2"
      style={{ left: `${leftPercent}%`, backgroundColor: color, boxShadow: "0 0 0 1px var(--surface)" }}
    />
  );
}

export function thresholdColor(lineKey: ThresholdKey): string {
  return THRESHOLD_LINES.find((entry) => entry.key === lineKey)?.color ?? "var(--ink-2)";
}

export function ThresholdSwatch({ lineKey, className }: { lineKey: ThresholdKey; className?: string }) {
  return <span aria-hidden="true" className={cn("inline-block h-2.5 w-[2px] shrink-0 rounded-full", className)} style={{ backgroundColor: thresholdColor(lineKey) }} />;
}

export function ThresholdTickLabels({
  ticks,
  format,
  title,
  className,
}: {
  ticks: readonly ThresholdTick[];
  format: (value: number) => string;
  title?: string;
  className?: string;
}) {
  if (ticks.length === 0) return null;
  return (
    <span className={cn("mt-2 flex select-none flex-wrap items-center gap-x-4 gap-y-1.5", className)} title={title}>
      {[...ticks].sort((a, b) => a.value - b.value).map((tick) => (
        <span key={tick.key} className="inline-flex items-center gap-1.5 whitespace-nowrap text-meta tabular-nums leading-none">
          <span aria-hidden="true" className="h-2.5 w-[2px] shrink-0 rounded-full" style={{ backgroundColor: tick.color }} />
          <span><span className="font-semibold text-ink-2">{tick.name}</span> <span className="text-ink-3">{format(tick.value)}</span></span>
        </span>
      ))}
    </span>
  );
}
