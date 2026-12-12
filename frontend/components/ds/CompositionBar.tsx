import type { CSSProperties, ReactNode } from "react";
import { cn } from "@/lib/utils";

export type CompositionSegment = {
  key: string;
  label: string;
  shortLabel?: string;
  value: number;
};

const tonalWeights = [46, 24, 38, 18, 34, 15, 29, 12];
const tickPositions = [0, 25, 50, 75, 100];

function segmentTint(color: string | null | undefined, index: number): string {
  const weight = tonalWeights[index % tonalWeights.length];
  if (color) return `color-mix(in srgb, ${color} ${weight}%, var(--material-inset))`;
  return `color-mix(in srgb, var(--ink) ${Math.max(8, weight - 10)}%, var(--material-inset))`;
}

function shareLabel(value: number, total: number): string {
  return `${((value / total) * 100).toFixed(1)}%`;
}

export function CompositionBar({
  segments,
  color,
  label,
  caption,
  showScale = true,
  showLegend = true,
  inlineLabelClassName,
  className,
}: {
  segments: readonly CompositionSegment[];
  color?: string | null;
  label: string;
  caption?: ReactNode;
  showScale?: boolean;
  showLegend?: boolean;
  inlineLabelClassName?: string;
  className?: string;
}) {
  const usable = segments
    .map((segment, index) => ({ ...segment, index }))
    .filter(segment => Number.isFinite(segment.value) && segment.value > 0);
  const total = usable.reduce((sum, segment) => sum + segment.value, 0);
  if (!usable.length || total <= 0) return null;
  const described = usable.map(segment => `${segment.label} ${shareLabel(segment.value, total)}`).join(", ");
  let cursor = 0;
  const placed = usable.map(segment => {
    const width = (segment.value / total) * 100;
    const left = cursor;
    cursor += width;
    return { ...segment, width, left };
  });
  return (
    <figure className={cn("min-w-0", className)}>
      {caption ? <figcaption className="mb-2">{caption}</figcaption> : null}
      <div className="relative h-8 overflow-hidden bg-material-inset" role="img" aria-label={`${label}: ${described}`}>
        {placed.map(segment => {
          const style: CSSProperties = {
            width: `${segment.width}%`,
            left: `${segment.left}%`,
            backgroundColor: segmentTint(color, segment.index),
            boxShadow: "inset -1px 0 0 var(--material-panel)",
          };
          return (
            <span key={segment.key} className="absolute inset-y-0" style={style}>
              {segment.width >= 11 ? <span className={cn("flex h-full items-center overflow-hidden px-1.5 text-ui font-bold leading-none text-ink", inlineLabelClassName)}><span className="truncate">{segment.shortLabel ?? segment.label}</span></span> : null}
            </span>
          );
        })}
        {tickPositions.slice(1, -1).map(position => (
          <span key={position} aria-hidden className="absolute inset-y-0 w-px -translate-x-1/2 bg-material-line-strong opacity-60" style={{ left: `${position}%` }} />
        ))}
      </div>
      {showScale ? (
        <div aria-hidden className="relative mt-1 h-4 text-meta tabular-nums leading-none text-ink-3">
          {tickPositions.map(position => (
            <span key={position} className={cn("absolute top-0", position === 0 ? "" : position === 100 ? "-translate-x-full" : "-translate-x-1/2")} style={{ left: `${position}%` }}>{position}%</span>
          ))}
        </div>
      ) : null}
      {showLegend ? (
        <ol className="mt-2 flex flex-wrap gap-x-3 gap-y-1.5 text-ui leading-none text-ink-2">
          {placed.map(segment => (
            <li key={segment.key} className="inline-flex min-w-0 items-center gap-1.5">
              <span aria-hidden className="inline-block size-2.5 shrink-0" style={{ backgroundColor: segmentTint(color, segment.index), boxShadow: "0 0 0 1px var(--material-line)" }} />
              <span className="whitespace-nowrap">{segment.label}</span>
              <span className="tabular-nums text-ink-3">{shareLabel(segment.value, total)}</span>
            </li>
          ))}
        </ol>
      ) : null}
    </figure>
  );
}
