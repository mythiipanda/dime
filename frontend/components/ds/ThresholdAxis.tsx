"use client";

import { useLayoutEffect, useMemo, useRef, useState } from "react";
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

type PositionedLayout = Record<string, { shift: number; row: number }>;

const ROW_STEP = 15;
const ROW_GAP = 8;

function sameLayout(a: PositionedLayout, b: PositionedLayout): boolean {
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  return aKeys.every((key) => a[key].shift === b[key]?.shift && a[key].row === b[key]?.row);
}

export function ThresholdPositionedLabels({
  ticks,
  positionOf,
  format,
  title,
  className,
}: {
  ticks: readonly ThresholdTick[];
  positionOf: (value: number) => number;
  format: (value: number) => string;
  title?: string;
  className?: string;
}) {
  const containerRef = useRef<HTMLSpanElement>(null);
  const labelRefs = useRef(new Map<string, HTMLSpanElement>());
  const [layout, setLayout] = useState<PositionedLayout>({});
  const ordered = useMemo(() => [...ticks].sort((a, b) => a.value - b.value), [ticks]);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;
    const compute = () => {
      const width = container.clientWidth;
      const next: PositionedLayout = {};
      if (width > 0) {
        const items = ordered.map((tick) => {
          const measured = labelRefs.current.get(tick.key)?.offsetWidth ?? 0;
          const center = (positionOf(tick.value) / 100) * width;
          const clamped = Math.min(Math.max(center, measured / 2 + 1), Math.max(measured / 2 + 1, width - measured / 2 - 1));
          return { key: tick.key, width: measured, center, clamped };
        });
        const rowEnds: number[] = [];
        for (const item of items) {
          let row = 0;
          let resolved = item.clamped;
          for (;;) {
            const end = rowEnds[row];
            if (end == null || resolved - item.width / 2 >= end + ROW_GAP) break;
            resolved = end + ROW_GAP + item.width / 2;
            if (resolved + item.width / 2 > width + 0.5) {
              row += 1;
              resolved = item.clamped;
              continue;
            }
            break;
          }
          rowEnds[row] = resolved + item.width / 2;
          next[item.key] = { shift: resolved - item.center, row };
        }
      }
      setLayout((current) => (sameLayout(current, next) ? current : next));
    };
    compute();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(compute);
    observer?.observe(container);
    return () => observer?.disconnect();
  }, [ordered, positionOf]);

  if (ordered.length === 0) return null;
  const rows = Math.max(0, ...Object.values(layout).map((entry) => entry.row));
  return (
    <span ref={containerRef} className={cn("relative block select-none", className)} style={{ height: `${rows * ROW_STEP + ROW_STEP + 5}px` }} title={title}>
      {ordered.map((tick) => {
        const entry = layout[tick.key] ?? { shift: 0, row: 0 };
        return (
          <span
            key={tick.key}
            ref={(node) => {
              if (node) labelRefs.current.set(tick.key, node);
              else labelRefs.current.delete(tick.key);
            }}
            className="absolute inline-flex items-baseline gap-1 whitespace-nowrap text-meta tabular-nums leading-none"
            style={{
              left: `${positionOf(tick.value)}%`,
              top: `${entry.row * ROW_STEP + 5}px`,
              transform: `translateX(calc(-50% + ${entry.shift}px))`,
            }}
          >
            <span className="font-semibold text-ink-2">{tick.name}</span> <span className="text-ink-3">{format(tick.value)}</span>
          </span>
        );
      })}
    </span>
  );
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
