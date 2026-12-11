import { Fragment, type CSSProperties, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { teamColor } from "@/lib/team-colors";

export type DataBarDomain = readonly [number, number];
export type DataBarTone = "ink" | "accent" | "team";
export type DataBarSize = "dense" | "emphasis";

type Geometry = {
  width: number;
  zero: number;
};

const toneClasses: Record<Exclude<DataBarTone, "team">, string> = {
  ink: "bg-ink",
  accent: "bg-accent",
};

const sizeClasses: Record<DataBarSize, string> = {
  dense: "h-1",
  emphasis: "h-4",
};

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function validDomain(domain: DataBarDomain): boolean {
  return Number.isFinite(domain[0]) && Number.isFinite(domain[1]) && domain[1] > domain[0];
}

function zeroPosition(domain: DataBarDomain): number {
  if (!validDomain(domain)) return 0;
  return clamp(((0 - domain[0]) / (domain[1] - domain[0])) * 100, 0, 100);
}

function geometryFor(value: number, domain: DataBarDomain, signed: boolean): Geometry | null {
  if (!Number.isFinite(value) || !validDomain(domain)) return null;
  const [min, max] = domain;
  const span = max - min;
  const position = (raw: number) => ((clamp(raw, min, max) - min) / span) * 100;
  const zero = position(0);
  if (signed) {
    const end = position(value);
    return { width: Math.abs(end - zero), zero };
  }
  return { width: position(value), zero };
}

export type DataBarScaleFormat = (value: number) => string;

export type DataBarMarker = {
  value: number;
  label?: string;
};

type DataBarScaleTick = {
  value: number;
  label?: boolean;
};

const compactTickFormat = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

const defaultScaleFormat: DataBarScaleFormat = (value) =>
  Math.abs(value) >= 1000 ? compactTickFormat.format(value) : value.toLocaleString("en-US", { maximumFractionDigits: 1 });

function fillColor(tone: DataBarTone, team: string | null | undefined, colorOverride?: string | null): { className: string; style?: CSSProperties } {
  if (tone === "team") {
    const color = colorOverride ?? teamColor(team);
    if (color) return { className: "", style: { backgroundColor: color } };
    return { className: toneClasses.ink };
  }
  return { className: toneClasses[tone] };
}

function positionInDomain(value: number, domain: DataBarDomain): number {
  if (!validDomain(domain) || !Number.isFinite(value)) return 0;
  return clamp(((value - domain[0]) / (domain[1] - domain[0])) * 100, 0, 100);
}

export function DataBarScale({
  domain,
  signed = false,
  format,
  unit,
  markers = [],
  showMidpoint = true,
  scaleTicks = [],
  staggerZero = false,
  showScaleLabels = true,
  className,
}: {
  domain: DataBarDomain;
  signed?: boolean;
  format?: DataBarScaleFormat;
  unit?: string;
  markers?: readonly DataBarMarker[];
  showMidpoint?: boolean;
  scaleTicks?: readonly DataBarScaleTick[];
  staggerZero?: boolean;
  showScaleLabels?: boolean;
  className?: string;
}) {
  if (!validDomain(domain)) return null;
  const scaleFormat = format ?? defaultScaleFormat;
  const zero = zeroPosition(domain);
  const zeroLabelVisible = signed && zero > 15 && zero < 85;
  const maxEndpoint = unit ? `${scaleFormat(domain[1])} ${unit}` : scaleFormat(domain[1]);
  const midValue = domain[0] + (domain[1] - domain[0]) / 2;
  const midLabelVisible =
    showMidpoint &&
    !zeroLabelVisible &&
    scaleFormat(midValue) !== scaleFormat(domain[0]) &&
    scaleFormat(midValue) !== scaleFormat(domain[1]);
  const tickPositions = showMidpoint ? [0, 25, 50, 75, 100] : [0, 100];
  const visibleMarkers = markers
    .filter((marker) => Number.isFinite(marker.value))
    .map((marker, index) => ({ marker, index, position: positionInDomain(marker.value, domain) }));
  const visibleScaleTicks = scaleTicks
    .filter((tick) => Number.isFinite(tick.value) && tick.value !== domain[0] && tick.value !== domain[1])
    .map((tick, index) => ({ tick, index, position: positionInDomain(tick.value, domain) }))
    .filter(({ position }) => position > 0 && position < 100);
  return (
    <span aria-hidden className={cn("relative flex items-start justify-between gap-2 overflow-hidden whitespace-nowrap pt-1.5 text-meta tabular-nums leading-none text-ink-3", zeroLabelVisible && staggerZero && "pb-3", className)}>
      <span className="absolute inset-x-0 top-0 h-px bg-line" />
      {tickPositions.map((position) => (
        <span key={position} className={cn("absolute top-0 h-[3px] w-px bg-line-strong", position === 0 ? null : position === 100 ? "-translate-x-full" : "-translate-x-1/2")} style={{ left: `${position}%` }} />
      ))}
      {zeroLabelVisible ? <span className="absolute top-0 h-[3px] w-px -translate-x-1/2 bg-line-strong" style={{ left: `${zero}%` }} /> : null}
      {visibleMarkers.map(({ position, index }) => (
        <span key={`marker-tick-${index}`} className="absolute top-0 h-[5px] w-[2px] -translate-x-1/2 bg-accent" style={{ left: `${position}%` }} />
      ))}
      {visibleScaleTicks.map(({ position, index }) => (
        <span key={`scale-tick-${index}`} className="absolute top-0 h-[3px] w-px -translate-x-1/2 bg-line-strong" style={{ left: `${position}%` }} />
      ))}
      {showScaleLabels ? <span className="shrink-0">{scaleFormat(domain[0])}</span> : null}
      {showScaleLabels && midLabelVisible ? <span className="absolute -translate-x-1/2" style={{ left: "50%" }}>{scaleFormat(midValue)}</span> : null}
      {showScaleLabels && zeroLabelVisible ? <span data-zero-tick className={cn("absolute -translate-x-1/2", staggerZero && "top-3")} style={{ left: `${zero}%` }}>{scaleFormat(0)}</span> : null}
      {visibleScaleTicks.map(({ tick, position, index }) => showScaleLabels && tick.label ? (
        <span
          key={`scale-label-${index}`}
          className={cn("absolute text-ink-3", position > 82 ? "-translate-x-full" : position < 12 ? null : "-translate-x-1/2")}
          style={{ left: `${position}%` }}
        >
          {scaleFormat(tick.value)}
        </span>
      ) : null)}
      {visibleMarkers.map(({ marker, position, index }) => marker.label ? (
        <span
          key={`marker-label-${index}`}
          className={cn("absolute font-bold text-ink-2", position > 82 ? "-translate-x-full" : position < 12 ? null : "-translate-x-1/2")}
          style={{ left: `${position}%` }}
        >
          {marker.label}
        </span>
      ) : null)}
      {showScaleLabels ? <span className="shrink-0">{maxEndpoint}</span> : null}
    </span>
  );
}

export function DataBar({
  value,
  domain,
  anchor = "left",
  signed = false,
  tone = "ink",
  team,
  color: colorOverride,
  size = "dense",
  label,
  labelPosition = "beside",
  showScale = false,
  scaleUnit,
  format,
  baseline,
  markers = [],
  className,
  trackClassName,
  trackless = false,
  barClassName,
  baselineClassName,
  ariaLabel,
}: {
  value: number | null | undefined;
  domain: DataBarDomain;
  anchor?: "left" | "right";
  signed?: boolean;
  tone?: DataBarTone;
  team?: string | null;
  color?: string | null;
  size?: DataBarSize;
  label?: ReactNode;
  labelPosition?: "beside" | "inside" | "hidden";
  showScale?: boolean;
  scaleUnit?: string;
  format?: DataBarScaleFormat;
  baseline?: boolean;
  markers?: readonly DataBarMarker[];
  className?: string;
  trackClassName?: string;
  trackless?: boolean;
  barClassName?: string;
  baselineClassName?: string;
  ariaLabel?: string;
}) {
  const geometry = typeof value === "number" ? geometryFor(value, domain, signed) : null;
  const color = fillColor(tone, team, colorOverride);
  const inside = labelPosition === "inside" && label != null;
  const visible = geometry != null && geometry.width > 0;
  const meterValue = ariaLabel && typeof value === "number" && Number.isFinite(value) && validDomain(domain) ? clamp(value, domain[0], domain[1]) : undefined;
  const fillStyle: CSSProperties = {
    ...color.style,
    width: visible ? `${geometry.width}%` : "0%",
    minWidth: visible ? "2px" : undefined,
  };
  if (signed && geometry) {
    if (typeof value === "number" && value < 0) fillStyle.right = `${100 - geometry.zero}%`;
    else fillStyle.left = `${geometry.zero}%`;
  } else if (anchor === "right") fillStyle.right = 0;
  else fillStyle.left = 0;
  const zero = geometry?.zero ?? zeroPosition(domain);
  const showBaseline = (baseline ?? signed) && validDomain(domain);
  const scaleVisible = showScale && validDomain(domain);
  const visibleMarkers = markers
    .filter((marker) => Number.isFinite(marker.value))
    .map((marker, index) => ({ marker, index, position: positionInDomain(marker.value, domain) }));
  const track = (
    <span
      className={cn("relative block min-w-8 flex-1 overflow-hidden", !trackless && "bg-inset", sizeClasses[size], trackClassName)}
      role={ariaLabel ? "meter" : undefined}
      aria-label={ariaLabel}
      aria-valuemin={ariaLabel && validDomain(domain) ? domain[0] : undefined}
      aria-valuemax={ariaLabel && validDomain(domain) ? domain[1] : undefined}
      aria-valuenow={meterValue}
      aria-hidden={ariaLabel ? undefined : true}
    >
      {showBaseline ? <span className={cn("absolute inset-y-0 w-px bg-line-strong", baselineClassName)} style={{ left: `${zero}%` }} /> : null}
      {visible ? <span className={cn("absolute inset-y-0", color.className, inside ? "opacity-35" : null, barClassName)} style={fillStyle} /> : null}
      {visibleMarkers.map(({ position, index }) => (
        <span key={index} className="absolute inset-y-0 w-[2px] -translate-x-1/2 bg-accent" style={{ left: `${position}%` }} />
      ))}
      {inside ? <span className="absolute inset-0 flex items-center px-2 text-meta font-bold leading-none text-ink"><span className="truncate">{label}</span></span> : null}
    </span>
  );
  return (
    <span className={cn("flex min-w-0 items-center gap-2", className)}>
      {scaleVisible ? (
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex min-w-0">{track}</span>
          <DataBarScale domain={domain} signed={signed} format={format} unit={scaleUnit} markers={markers} />
        </span>
      ) : track}
      {labelPosition === "beside" && label != null ? <span className="shrink-0 text-meta tabular-nums leading-none text-ink-2">{label}</span> : null}
    </span>
  );
}

export function DataBarLegend({
  domain,
  format,
  unit,
  tone = "ink",
  className,
}: {
  domain: DataBarDomain;
  format?: DataBarScaleFormat;
  unit?: string;
  tone?: Exclude<DataBarTone, "team">;
  className?: string;
}) {
  if (!validDomain(domain)) return null;
  const scaleFormat = format ?? defaultScaleFormat;
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-meta tabular-nums leading-none text-ink-3", className)}>
      <span aria-hidden className="relative inline-block h-1 w-8 overflow-hidden bg-inset">
        <span className={cn("absolute inset-y-0 left-0 w-3/5 opacity-60", toneClasses[tone])} />
      </span>
      <span className="whitespace-nowrap">
        {scaleFormat(domain[0])}–{scaleFormat(domain[1])}
        {unit ? ` ${unit}` : ""}
      </span>
    </span>
  );
}

export type DataBarComparisonSeries = {
  value: number | null | undefined;
  label: ReactNode;
  valueLabel?: ReactNode;
  tone?: DataBarTone;
  team?: string | null;
};

export function DataBarComparison({
  series,
  domain,
  signed = false,
  anchor = "left",
  size = "dense",
  className,
}: {
  series: readonly [DataBarComparisonSeries, DataBarComparisonSeries];
  domain: DataBarDomain;
  signed?: boolean;
  anchor?: "left" | "right";
  size?: DataBarSize;
  className?: string;
}) {
  return (
    <span className={cn("grid min-w-0 grid-cols-[minmax(2.5rem,7rem)_minmax(0,1fr)_max-content] items-center gap-x-2 gap-y-1.5", className)}>
      {series.map((entry, index) => {
        const tone = entry.tone ?? (index === 0 ? "accent" : entry.team ? "team" : "ink");
        return (
          <Fragment key={index}>
            <span className="min-w-0 truncate text-meta leading-none text-ink-2">{entry.label}</span>
            <DataBar value={entry.value} domain={domain} signed={signed} anchor={anchor} size={size} tone={tone} team={entry.team} className="w-full" labelPosition="hidden" />
            <span className="text-meta tabular-nums leading-none text-ink">{entry.valueLabel ?? (typeof entry.value === "number" ? entry.value : "-")}</span>
          </Fragment>
        );
      })}
    </span>
  );
}
