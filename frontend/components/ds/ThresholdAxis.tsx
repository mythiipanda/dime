"use client";

import { useLayoutEffect, useRef, useState } from "react";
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

const LABEL_ROW_HEIGHT = 13;
const LABEL_MIN_CONTAINER_PX = 300;
const LABEL_CHAR_PX = 7.8;

export type PlacedThresholdLabel = {
  key: string;
  name: string;
  color: string;
  value: number;
  leftPercent: number;
  row: number;
  align: "start" | "center" | "end";
};

function estimateLabelHalfPercent(text: string, containerPx: number): number {
  return ((text.length * LABEL_CHAR_PX) / 2 / Math.max(containerPx, 1)) * 100;
}

function placeThresholdLabels(
  ticks: readonly ThresholdTick[],
  pos: (value: number) => number,
  format: (value: number) => string,
  containerPx: number = LABEL_MIN_CONTAINER_PX,
): PlacedThresholdLabel[] {
  const rows: { leftPercent: number; extendLeft: number; extendRight: number }[][] = [[]];
  const placed: PlacedThresholdLabel[] = [];
  const ordered = [...ticks].sort((a, b) => pos(a.value) - pos(b.value));
  for (const tick of ordered) {
    const leftPercent = pos(tick.value);
    const halfPercent = estimateLabelHalfPercent(`${tick.name} ${format(tick.value)}`, containerPx);
    const align = leftPercent - halfPercent < 0 ? "start" : leftPercent + halfPercent > 100 ? "end" : "center";
    const extendLeft = align === "end" ? halfPercent * 2 : halfPercent;
    const extendRight = align === "start" ? halfPercent * 2 : halfPercent;
    const clearOf = (taken: { leftPercent: number; extendLeft: number; extendRight: number }) =>
      taken.leftPercent < leftPercent
        ? leftPercent - taken.leftPercent >= taken.extendRight + extendLeft
        : taken.leftPercent - leftPercent >= extendRight + taken.extendLeft;
    let row = rows.findIndex((candidate) => candidate.every(clearOf));
    if (row === -1) {
      rows.push([]);
      row = rows.length - 1;
    }
    rows[row].push({ leftPercent, extendLeft, extendRight });
    placed.push({ key: tick.key, name: tick.name, color: tick.color, value: tick.value, leftPercent, row, align });
  }
  return placed;
}

function thresholdLabelRowHeight(rowCount: number): number {
  return rowCount * LABEL_ROW_HEIGHT;
}

export function ThresholdTickLabels({
  ticks,
  pos,
  format,
  title,
  className,
}: {
  ticks: readonly ThresholdTick[];
  pos: (value: number) => number;
  format: (value: number) => string;
  title?: string;
  className?: string;
}) {
  const hostRef = useRef<HTMLSpanElement | null>(null);
  const [containerPx, setContainerPx] = useState(LABEL_MIN_CONTAINER_PX);
  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const width = host.getBoundingClientRect().width;
      if (width > 0) setContainerPx((current) => (Math.abs(current - width) > 1 ? width : current));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    return () => observer.disconnect();
  }, []);
  const placed = placeThresholdLabels(ticks, pos, format, containerPx);
  if (placed.length === 0) return null;
  const maxRow = placed.reduce((max, label) => Math.max(max, label.row), 0);
  return (
    <span ref={hostRef} className={cn("relative mt-1.5 block select-none", className)} style={{ height: `${thresholdLabelRowHeight(maxRow + 1)}px` }} title={title}>
      {placed.map((label) => (
        <span
          key={label.key}
          className="absolute whitespace-nowrap text-meta tabular-nums leading-none"
          style={{
            left: `${label.leftPercent}%`,
            top: `${label.row * LABEL_ROW_HEIGHT}px`,
            transform: label.align === "center" ? "translateX(-50%)" : label.align === "end" ? "translateX(-100%)" : "none",
          }}
        >
          <span className="font-semibold" style={{ color: label.color }}>
            {label.name}
          </span>{" "}
          <span className="text-ink-2">{format(label.value)}</span>
        </span>
      ))}
    </span>
  );
}
