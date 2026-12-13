"use client";

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";

export type ThresholdKey = "cap" | "tax" | "apron1" | "apron2";

type ThresholdLine = {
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

export type ThresholdTick = ThresholdLine & { value: number; muted?: boolean };

export function thresholdTicks(lines: Partial<Record<ThresholdKey, number | undefined>>): ThresholdTick[] {
  return THRESHOLD_LINES.map((line) => ({ ...line, value: lines[line.key] ?? Number.NaN })).filter((tick) => Number.isFinite(tick.value));
}

export function ThresholdTickMark({
  color,
  leftPercent,
  hairline = false,
  short = false,
}: {
  color: string;
  leftPercent: number;
  hairline?: boolean;
  short?: boolean;
}) {
  return (
    <span
      aria-hidden="true"
      className={hairline
        ? short
          ? "absolute top-1/2 h-[10px] w-px -translate-x-1/2 -translate-y-1/2 rounded-full opacity-90"
          : "absolute bottom-[-3px] top-[7px] w-px -translate-x-1/2 rounded-full opacity-80"
        : "absolute -inset-y-[5px] w-[3px] -translate-x-1/2 rounded-full"}
      style={{ left: `${leftPercent}%`, backgroundColor: color, boxShadow: hairline ? undefined : "0 0 0 1px var(--surface)" }}
    />
  );
}

type PositionedLayout = Record<string, { shift: number; row: number; hidden?: boolean; labelWidth?: number }>;

const ROW_STEP = 15;
const ROW_GAP = 8;

function sameLayout(a: PositionedLayout, b: PositionedLayout): boolean {
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  return aKeys.every((key) => a[key].shift === b[key]?.shift && a[key].row === b[key]?.row && Boolean(a[key].hidden) === Boolean(b[key]?.hidden) && a[key].labelWidth === b[key]?.labelWidth);
}

type LabelItem = { key: string; width: number; center: number; clamped: number };

function resolveDropLayout(items: LabelItem[], width: number, next: PositionedLayout) {
  let pool = items;
  const hiddenKeys = new Set<string>();
  for (;;) {
    let end = Number.NEGATIVE_INFINITY;
    const centers = new Map<string, number>();
    for (const item of pool) {
      const half = item.width / 2;
      const resolved = Math.max(item.clamped, end + ROW_GAP + half);
      centers.set(item.key, resolved);
      end = resolved + half;
    }
    const last = pool[pool.length - 1];
    if (!last) break;
    const overflowPx = end - (width - 1);
    if (overflowPx > 0) {
      const first = pool[0];
      const firstLeft = (centers.get(first.key) ?? first.center) - first.width / 2;
      const shiftLeft = Math.min(overflowPx, Math.max(0, firstLeft - 1));
      if (shiftLeft > 0) {
        for (const item of pool) centers.set(item.key, (centers.get(item.key) ?? item.center) - shiftLeft);
        end -= shiftLeft;
      }
    }
    if (end <= width + 0.5 || pool.length === 1) {
      for (const item of pool) {
        next[item.key] = { shift: (centers.get(item.key) ?? item.center) - item.center, row: 0, labelWidth: item.width };
      }
      for (const key of hiddenKeys) next[key] = { shift: 0, row: 0, hidden: true };
      break;
    }
    hiddenKeys.add(last.key);
    pool = pool.slice(0, -1);
  }
}

function resolveStaggerLayout(items: LabelItem[], width: number, next: PositionedLayout) {
  const rowItems: LabelItem[][] = [];
  items.forEach((item, index) => {
    const row = index % 2;
    rowItems[row] = rowItems[row] ?? [];
    rowItems[row].push(item);
  });
  rowItems.forEach((rowLabels, row) => {
    const centers = new Map<string, number>();
    let end = Number.NEGATIVE_INFINITY;
    for (const item of rowLabels) {
      const half = item.width / 2;
      const resolved = Math.max(item.clamped, end + ROW_GAP + half);
      centers.set(item.key, resolved);
      end = resolved + half;
    }
    const overflow = end - (width - 1);
    if (overflow > 0 && rowLabels.length > 0) {
      const first = rowLabels[0];
      const firstLeft = (centers.get(first.key) ?? first.center) - first.width / 2;
      const shiftLeft = Math.min(overflow, Math.max(0, firstLeft - 1));
      if (shiftLeft > 0) {
        for (const item of rowLabels) centers.set(item.key, (centers.get(item.key) ?? item.center) - shiftLeft);
      }
    }
    for (const item of rowLabels) {
      next[item.key] = { shift: (centers.get(item.key) ?? item.center) - item.center, row, labelWidth: item.width };
    }
  });
}

function resolveRowsLayout(items: LabelItem[], width: number, next: PositionedLayout) {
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
    next[item.key] = { shift: resolved - item.center, row, labelWidth: item.width };
  }
}

export type ThresholdTickDetail = { text: string; color?: string } | null;

export function ThresholdPositionedLabels({
  ticks,
  positionOf,
  format,
  title,
  className,
  detailOf,
  quiet = false,
  spacious = false,
  overflow = "rows",
  showNames = true,
  showLeaders = false,
}: {
  ticks: readonly ThresholdTick[];
  positionOf: (value: number) => number;
  format: (value: number) => string;
  title?: string;
  className?: string;
  detailOf?: (tick: ThresholdTick) => ThresholdTickDetail;
  quiet?: boolean;
  spacious?: boolean;
  overflow?: "rows" | "drop" | "stagger";
  showNames?: boolean;
  showLeaders?: boolean;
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
        const items = ordered.map((tick, index) => {
          const measured = labelRefs.current.get(tick.key)?.offsetWidth ?? 0;
          const center = (positionOf(tick.value) / 100) * width;
          let clamped = Math.min(Math.max(center, measured / 2 + 1), Math.max(measured / 2 + 1, width - measured / 2 - 1));
          if (ordered.length > 1 && index === 0 && center - measured / 2 < 1) {
            clamped = center + measured / 2;
          } else if (ordered.length > 1 && index === ordered.length - 1 && center + measured / 2 > width - 1) {
            clamped = center - measured / 2;
          }
          return { key: tick.key, width: measured, center, clamped };
        });
        if (overflow === "drop") {
          resolveDropLayout(items, width, next);
        } else if (overflow === "stagger") {
          resolveStaggerLayout(items, width, next);
        } else {
          resolveRowsLayout(items, width, next);
        }
      }
      setLayout((current) => (sameLayout(current, next) ? current : next));
    };
    compute();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(compute);
    observer?.observe(container);
    for (const label of labelRefs.current.values()) observer?.observe(label);
    return () => observer?.disconnect();
  }, [ordered, positionOf, spacious, overflow, showNames]);

  if (ordered.length === 0) return null;
  const visibleEntries = Object.values(layout).filter((entry) => !entry.hidden);
  const rows = Math.max(0, ...visibleEntries.map((entry) => entry.row));
  const allHidden = visibleEntries.length === 0 && Object.keys(layout).length > 0;
  const step = (detailOf ? ROW_STEP + 13 : ROW_STEP) + (spacious ? 6 : 0);
  return (
    <span ref={containerRef} className={cn("relative block select-none", className)} style={{ height: allHidden ? 0 : `${rows * step + step + 5}px` }} title={title}>
      {showLeaders && ordered.map((tick) => {
        const entry = layout[tick.key] ?? { shift: 0, row: 0 };
        if (entry.hidden || entry.row === 0) return null;
        const edgeDistance = Math.max(0, Math.abs(entry.shift) - (entry.labelWidth ?? 0) / 2 + 2);
        const endX = edgeDistance === 0 ? 0 : Math.sign(entry.shift) * edgeDistance;
        const endY = entry.row * step + 2;
        const length = Math.hypot(endX, endY);
        const angle = Math.atan2(endY, endX) * 180 / Math.PI;
        return (
          <span
            key={`${tick.key}-leader`}
            aria-hidden="true"
            className="absolute h-px origin-left"
            style={{
              left: `${positionOf(tick.value)}%`,
              top: "1px",
              width: `${length}px`,
              transform: `rotate(${angle}deg)`,
              backgroundColor: `color-mix(in srgb, ${tick.color} 38%, transparent)`,
            }}
          />
        );
      })}
      {ordered.map((tick) => {
        const entry = layout[tick.key] ?? { shift: 0, row: 0 };
        const detail = detailOf?.(tick) ?? null;
        if (entry.hidden) return null;
        return (
          <span
            key={tick.key}
            ref={(node) => {
              if (node) labelRefs.current.set(tick.key, node);
            }}
            className={`absolute whitespace-nowrap tabular-nums leading-none ${spacious ? "text-ui" : "text-meta"} ${detailOf ? "flex flex-col items-center gap-1 text-center" : "inline-flex items-baseline gap-1"}`}
            style={{
              left: `${positionOf(tick.value)}%`,
              top: `${entry.row * step + 5}px`,
              transform: `translateX(calc(-50% + ${entry.shift}px))`,
            }}
          >
            {showNames ? (
              <span className="inline-flex items-baseline gap-1 whitespace-nowrap">
                <span className="font-semibold" style={{ color: tick.color }}>{tick.name}</span> <span className={quiet || tick.muted ? "text-ink-3" : "text-ink-2"}>{format(tick.value)}</span>
              </span>
            ) : (
              <span className="whitespace-nowrap font-semibold" style={{ color: tick.color }}>{format(tick.value)}</span>
            )}
            {detail && (
              <span
                className={detail.color ? "text-meta" : "text-meta text-ink-3"}
                style={detail.color ? { color: detail.color } : undefined}
              >
                {detail.text}
              </span>
            )}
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
