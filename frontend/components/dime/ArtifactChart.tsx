"use client";

import { Download } from "lucide-react";
import { useId, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from "react";

import { Bar, BarChart, CartesianGrid, LabelList, Line, LineChart, ReferenceDot, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis, usePlotArea, useXAxisScale, type DotItemDotProps, type DotProps } from "recharts";
import type { ChartAnnotation, ChartMark, ChartSeriesPayload, ChartTone, HistogramBinPayload } from "@/lib/dime-stream";
import ArtifactTable from "./ArtifactTable";
import { Button } from "@/components/ds/Button";
import { QuietDetails } from "@/components/ds/QuietDetails";
import { EvidenceFootnote } from "@/components/ds/EvidenceFootnote";
import { SegmentedControl } from "@/components/ds/SegmentedControl";
import { useContainerWidth } from "@/lib/hooks/use-container-width";
import { formatHistogramAdaptive, histogramEstimateDecimalPlaces } from "@/lib/histogram-format";

export type ChartSeries = ChartSeriesPayload;

type ChartDatum = {
  label: string;
  [key: string]: string | number | boolean | null;
};

type LabelRenderProps = {
  x?: unknown;
  y?: unknown;
  value?: unknown;
  index?: number;
};

type LabelViewBox = {
  x?: unknown;
  y?: unknown;
  width?: unknown;
  height?: unknown;
};

type BarValueLabelProps = {
  value?: unknown;
  viewBox?: LabelViewBox;
  marks?: ChartMark[];
};

type HorizontalBarLabelPlan = {
  x: number;
  anchor: "start" | "end";
  inside: boolean;
};

type PercentileShapeProps = {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  payload?: ChartDatum;
  background?: {
    x?: number | null;
    y?: number | null;
    width?: number;
    height?: number;
  };
};

const toneColor: Record<ChartTone, string> = { ink: "var(--ink)", muted: "var(--ink-3)", accent: "var(--accent-ink)", good: "var(--green)", warn: "var(--orange)" };
const chartFontSize = "var(--type-meta)";
const axisTick = { fill: "var(--ink-3)", fontSize: chartFontSize };
const seriesLineDashes = [undefined, "4 3", "2 2", "8 3 2 3"] as const;

export function seriesLineDash(index: number): string | undefined { return seriesLineDashes[index % seriesLineDashes.length]; }
const tooltipStyle = { background: "var(--surface)", borderColor: "var(--line)", borderRadius: "var(--radius-card)", fontSize: chartFontSize, color: "var(--ink)", maxWidth: 240, overflowWrap: "anywhere" as const, boxShadow: "var(--shadow-overlay)" };
const compactAxisNumberFormat = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const standardAxisNumberFormat = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const exactNumberFormat = new Intl.NumberFormat("en-US", { maximumFractionDigits: 20 });

export function formatArtifactAxisTick(value: number): string { const magnitude = Math.abs(value); return !Number.isFinite(value) ? "" : magnitude >= 10000 ? compactAxisNumberFormat.format(value) : magnitude > 0 && magnitude < 0.01 ? value.toExponential(1) : standardAxisNumberFormat.format(value); }

export function artifactChartExportSurface(container: HTMLElement | null): SVGElement | null {
  return container?.querySelector<SVGElement>("svg.recharts-surface") ?? null;
}

function formatChartValue(value: number | null): string | number {
  if (value === null) return "";
  return Number.isInteger(value) ? value : Math.round(value * 10) / 10;
}

function exactValueText(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return "Missing";
  return typeof value === "number" ? String(formatChartValue(value)) : value;
}

function formatArtifactTooltipValue(value: unknown): string {
  return typeof value === "number" && Number.isFinite(value) ? exactNumberFormat.format(value) : typeof value === "string" ? value : "";
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function niceLineStep(roughStep: number): number {
  const magnitude = 10 ** Math.floor(Math.log10(roughStep));
  const normalized = roughStep / magnitude;
  return normalized <= 1 ? magnitude : normalized <= 2 ? magnitude * 2 : normalized <= 5 ? magnitude * 5 : magnitude * 10;
}

function cleanScaleValue(value: number): number {
  return Math.round(value * 100000) / 100000;
}

export function planPaddedLineScale(values: number[]): { domain: [number, number]; ticks: number[] } | null {
  if (!values.length) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min;
  if (span === 0) {
    const step = Math.max(Math.abs(min) * 0.1, 1);
    const domain: [number, number] = [cleanScaleValue(min - step), cleanScaleValue(max + step)];
    return { domain, ticks: [domain[0], cleanScaleValue(min), domain[1]] };
  }
  const padding = Math.max(span * 0.12, 0.2);
  const step = niceLineStep(span / 4);
  const paddedLower = min >= 0 ? Math.max(0, min - padding) : min - padding;
  const lower = Math.floor(paddedLower / step) * step;
  const upper = Math.ceil((max + padding) / step) * step;
  const ticks: number[] = [];
  for (let value = lower; value <= upper + step / 1000; value += step) {
    ticks.push(cleanScaleValue(value));
  }
  return { domain: [cleanScaleValue(lower), cleanScaleValue(upper)], ticks };
}

function planZeroBaselineLineScale(values: number[]): { domain: [number, number]; ticks: number[] } | null {
  if (!values.length) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min;
  if (span === 0) {
    const step = Math.max(Math.abs(min) * 0.1, 1);
    const domain: [number, number] = [cleanScaleValue(min - step), cleanScaleValue(max + step)];
    return { domain, ticks: [domain[0], cleanScaleValue(min), domain[1]] };
  }
  const padding = Math.max(span * 0.12, 0.2);
  const lower = min - padding;
  const upper = max + padding;
  const step = niceLineStep((upper - lower) / 4);
  const first = Math.ceil(lower / step) * step;
  const ticks: number[] = [];
  for (let value = first; value <= upper + step / 1000; value += step) {
    ticks.push(cleanScaleValue(value));
  }
  return { domain: [cleanScaleValue(lower), cleanScaleValue(upper)], ticks };
}

export function lineDotsVisible(count: number, labelValues?: boolean): boolean { return count <= 12 || labelValues === true; }

export function rollingAverageValues(values: (number | null)[], window: number): (number | null)[] {
  if (!Number.isInteger(window) || window < 2) return values.map(() => null);
  return values.map((_, index) => {
    if (index + 1 < window) return null;
    const slice = values.slice(index - window + 1, index + 1);
    if (slice.some(value => typeof value !== "number")) return null;
    return (slice as number[]).reduce((sum, value) => sum + value, 0) / window;
  });
}

export function planHorizontalBarValueLabel({ barX, barWidth, plotX, plotWidth, labelWidth, obstacleXs, marginAllowance = 48 }: {
  barX: number;
  barWidth: number;
  plotX: number;
  plotWidth: number;
  labelWidth: number;
  obstacleXs: number[];
  marginAllowance?: number;
}): HorizontalBarLabelPlan {
  const gap = 6;
  const clearance = 4;
  const inset = 7;
  const barRight = barX + barWidth;
  const plotRight = plotX + plotWidth;
  const obstacles = obstacleXs.filter(x => Number.isFinite(x) && x > barRight + 1).sort((a, b) => a - b);
  const obstacle = obstacles[0];
  const plotLimit = plotRight + marginAllowance;
  const beforeObstacleLimit = Math.min(plotLimit, (obstacle ?? Number.POSITIVE_INFINITY) - clearance);
  const outsideX = barRight + gap;
  if (outsideX + labelWidth <= beforeObstacleLimit) return { x: outsideX, anchor: "start", inside: false };
  if (barWidth >= labelWidth + inset * 2) return { x: barRight - inset, anchor: "end", inside: true };
  if (obstacle !== undefined) {
    const afterObstacleX = obstacle + clearance;
    const nextObstacle = obstacles[1];
    const afterObstacleLimit = Math.min(plotLimit, (nextObstacle ?? Number.POSITIVE_INFINITY) - clearance);
    if (afterObstacleX + labelWidth <= afterObstacleLimit) return { x: afterObstacleX, anchor: "start", inside: false };
  }
  return { x: beforeObstacleLimit, anchor: "end", inside: false };
}

function BarValueLabel({ value, viewBox, marks = [] }: BarValueLabelProps) {
  const xScale = useXAxisScale();
  const plotArea = usePlotArea();
  const barX = finiteNumber(viewBox?.x);
  const barY = finiteNumber(viewBox?.y);
  const barWidth = finiteNumber(viewBox?.width);
  const barHeight = finiteNumber(viewBox?.height);
  const plotX = finiteNumber(plotArea?.x);
  const plotWidth = finiteNumber(plotArea?.width);
  const text = typeof value === "number" ? exactNumberFormat.format(value) : typeof value === "string" ? value : "";
  if (!text || barX === undefined || barY === undefined || barWidth === undefined || barHeight === undefined || plotX === undefined || plotWidth === undefined) return null;
  const obstacleXs = xScale ? marks.map(mark => xScale(mark.value)).filter((x): x is number => typeof x === "number" && Number.isFinite(x)) : [];
  const plan = planHorizontalBarValueLabel({ barX, barWidth, plotX, plotWidth, labelWidth: text.length * 6.8 + 4, obstacleXs });
  const fill = plan.inside ? "var(--surface)" : "var(--ink-2)";
  return <text x={plan.x} y={barY + barHeight / 2} textAnchor={plan.anchor} dominantBaseline="central" fontSize={chartFontSize} fill={fill} stroke={plan.inside ? "none" : "var(--surface)"} strokeWidth={plan.inside ? 0 : 3} paintOrder="stroke">
    {text}
  </text>;
}

function wrapAxisLabel(label: string, maxChars = 15, maxLines = 3): string[] {
  const words = label.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const chunks: string[] = [];
    let rest = word;
    while (rest.length > maxChars) {
      chunks.push(rest.slice(0, maxChars));
      rest = rest.slice(maxChars);
    }
    if (rest) chunks.push(rest);
    for (const chunk of chunks) {
      if (!current) {
        current = chunk;
      } else if (`${current} ${chunk}`.length <= maxChars) {
        current = `${current} ${chunk}`;
      } else {
        lines.push(current);
        current = chunk;
      }
    }
  }
  if (current) lines.push(current);
  return lines.length ? lines.slice(0, maxLines) : [label];
}

export function ellipsizedWrappedLabel(label: string, maxChars: number, maxLines: number): string[] {
  const lines = wrapAxisLabel(label, maxChars, maxLines);
  if (label.split(/\s+/).filter(Boolean).join(" ").length <= lines.join(" ").length || !lines.length) return lines;
  const last = lines[lines.length - 1];
  lines[lines.length - 1] = `${last.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
  return lines;
}

function renderBarCategoryTick(width: number) {
  return function BarCategoryTick({ x = 0, y = 0, payload }: { x?: string | number; y?: string | number; payload?: { value?: string } }) {
    const maxChars = Math.max(8, Math.floor(width / 7));
    const lines = ellipsizedWrappedLabel(String(payload?.value ?? ""), maxChars, 2);
    return <g transform={`translate(${Number(x)},${Number(y)})`}><text x={0} y={0} textAnchor="end" fill="var(--ink)" fontSize={chartFontSize}>{lines.map((line, index) => <tspan key={index} x={0} dy={index === 0 ? 4 - (lines.length - 1) * 7 : 14}>{line}</tspan>)}</text></g>;
  };
}

function PercentileTick({ x = 0, y = 0, payload, maxChars = 15 }: { x?: number; y?: number; payload?: { value?: string }; maxChars?: number }) {
  const lines = wrapAxisLabel(String(payload?.value ?? ""), maxChars);
  return <g transform={`translate(${x},${y})`}>
    <text x={0} y={0} textAnchor="end" fill="var(--ink)" fontSize={chartFontSize}>
      {lines.map((line, index) => <tspan key={index} x={0} dy={index === 0 ? 4 - (lines.length - 1) * 7 : 14}>{line}</tspan>)}
    </text>
  </g>;
}

function splitTrailingValue(text: string): { label: string; value: string | null } {
  const match = text.match(/^(.*?)(-?\d+(?:\.\d+)?%?)$/);
  if (!match) return { label: text, value: null };
  return { label: match[1], value: match[2] };
}

function renderZeroBarValueLabel(text: string) {
  return function ZeroBarValueLabel(props: DotProps) {
    const cx = finiteNumber(props.cx);
    const cy = finiteNumber(props.cy);
    return cx === undefined || cy === undefined ? <g /> : <text x={cx + 6} y={cy} textAnchor="start" dominantBaseline="central" fontSize={chartFontSize} fill="var(--ink-2)" stroke="var(--surface)" strokeWidth={3} paintOrder="stroke" pointerEvents="none">{text}</text>;
  };
}

function renderAnnotationMarker(text?: string, containerWidth = 640, placement: "middle" | "end" = "middle", color = "var(--ink)", metadata = false) {
  const parts = metadata && text ? splitTrailingValue(text) : null;
  return function AnnotationMarker(props: DotProps) {
    const cx = finiteNumber(props.cx);
    const cy = finiteNumber(props.cy);
    if (cx === undefined || cy === undefined) return <g />;
    const labelWidth = text ? text.length * 6.4 : 0;
    const plotLeft = 52;
    const plotRight = containerWidth - 8;
    const halfLabel = labelWidth / 2;
    let textAnchor: "start" | "middle" | "end" = "middle";
    let labelX = cx;
    let labelY = cy < 24 ? cy + 18 : cy - 16;
    if (text && placement === "end" && cx + 9 + labelWidth <= containerWidth - 2) {
      textAnchor = "start";
      labelX = cx + 9;
      labelY = cy - 12;
    } else if (text && cx - halfLabel < plotLeft) {
      textAnchor = "start";
      labelX = Math.min(cx + 9, Math.max(plotLeft, plotRight - labelWidth));
    } else if (text && cx + halfLabel > plotRight) {
      textAnchor = "end";
      labelX = Math.max(cx - 9, Math.min(plotRight, plotLeft + labelWidth));
    }
    const quietPoint = metadata && text;
    return <g pointerEvents="none">
      {quietPoint ? null : <circle cx={cx} cy={cy} r={text ? 4 : 5} fill={color} stroke="var(--surface)" strokeWidth={1.5} />}
      {text ? <text x={labelX} y={labelY} textAnchor={textAnchor} dominantBaseline="central" fontSize={chartFontSize} fontWeight={metadata ? 400 : 600} fill={metadata ? "var(--ink-3)" : "var(--ink-2)"} stroke="var(--surface)" strokeWidth={3.5} paintOrder="stroke">
        {metadata && parts?.value ? <>
          {parts.label ? <tspan>{parts.label}</tspan> : null}
          <tspan fontWeight={400} fill="var(--ink-2)">{parts.value}</tspan>
        </> : text}
      </text> : null}
    </g>;
  };
}

function renderObservationDots(rows: ChartDatum[], seriesKey: string, color: string, activeIndex?: number, onPointClick?: (index: number) => void) {
  return function ObservationDot(props: DotItemDotProps) {
    const cx = finiteNumber(props.cx);
    const cy = finiteNumber(props.cy);
    const index = props.index;
    if (index === undefined || cx === undefined || cy === undefined) return <g />;
    if (typeof rows[index]?.[seriesKey] !== "number") return <g />;
    const isActive = index === activeIndex;
    const radius = isActive ? 5 : 3.6;
    const fill = isActive ? "var(--accent-ink)" : color;
    const label = String(rows[index]?.label ?? "");
    if (!onPointClick) {
      return <g>
        {isActive ? <circle cx={cx} cy={cy} r={radius + 4} fill="none" stroke="var(--accent-ink)" strokeOpacity={0.42} strokeWidth={1.8} /> : null}
        <circle cx={cx} cy={cy} r={radius} fill={fill} stroke="var(--surface)" strokeWidth={isActive ? 2.2 : 1.6} />
      </g>;
    }
    const activate = () => onPointClick(index);
    return <g
      className="artifact-chart-point"
      data-point-index={index}
      role="button"
      aria-label={`${label}: select season`}
      aria-pressed={isActive}
      tabIndex={0}
      focusable="true"
      style={{ cursor: "pointer", outline: "none" }}
      onClick={activate}
      onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); activate(); } }}
    >
      <circle cx={cx} cy={cy} r={12} fill="transparent" pointerEvents="all" />
      <circle className="artifact-chart-point-focus" cx={cx} cy={cy} r={radius + 7} fill="none" stroke="var(--accent-ink)" strokeWidth={2} opacity={0} />
      {isActive ? <circle cx={cx} cy={cy} r={radius + 4} fill="none" stroke="var(--accent-ink)" strokeOpacity={0.42} strokeWidth={1.8} /> : null}
      <circle cx={cx} cy={cy} r={radius} fill={fill} stroke="var(--surface)" strokeWidth={isActive ? 2.2 : 1.6} />
    </g>;
  };
}

export function renderPercentileBar(props: PercentileShapeProps, marks: ChartMark[], seriesKey: string) {
  const background = props.background;
  const x = props.x ?? 0;
  const y = props.y ?? 0;
  const width = Math.max(0, props.width ?? 0);
  const height = Math.max(0, props.height ?? 0);
  if (!background || background.x === null || background.x === undefined || !background.width || !height) return <g />;
  const payload = props.payload;
  const raw = payload?.[`${seriesKey}Raw`];
  const isMissing = raw === null || raw === undefined;
  const exact = payload?.[`${seriesKey}Exact`];
  const plotX = background.x;
  const plotWidth = background.width;
  const plotRight = plotX + plotWidth;
  const barWidth = isMissing ? 0 : Math.max(width, raw === 0 ? 2 : 0);
  const centerY = y + height / 2;
  const labelText = exactValueText((exact === null || exact === undefined || exact === "") && typeof raw === "number" ? raw : (exact as string | number | null | undefined));
  const estimatedLabelWidth = labelText.length * 6.8 + 4;
  const renderedWidth = Math.min(barWidth, plotWidth);
  const outsideEnd = !isMissing && x + renderedWidth + 10 + estimatedLabelWidth <= plotRight - 2;
  const trackH = 4;
  const trackY = centerY - trackH / 2;
  const tucked = !isMissing && !outsideEnd;
  const labelX = isMissing
    ? plotX + 32
    : outsideEnd
      ? x + renderedWidth + 10
      : x + renderedWidth - 8;
  const labelY = tucked ? trackY - 8 : centerY;
  const labelAnchor = tucked ? "end" : "start";
  const labelFill = isMissing ? "var(--ink-3)" : "var(--ink)";
  const valueX = isMissing ? plotX : x + renderedWidth;
  return <g>
    <rect x={plotX} y={trackY} width={plotWidth} height={trackH} fill="var(--field)" />
    {marks.filter(mark => mark.value >= 0 && mark.value <= 100).map((mark, index) => {
      const markX = plotX + plotWidth * (mark.value / 100);
      return <line key={index} x1={markX} x2={markX} y1={trackY - 4} y2={trackY + trackH + 4} stroke="var(--ink-3)" strokeWidth={1} strokeDasharray="2 3" />;
    })}
    {isMissing
      ? <line x1={plotX + 4} x2={plotX + 24} y1={centerY} y2={centerY} stroke="var(--ink-3)" strokeWidth={1.5} strokeDasharray="3 3" />
      : <>
          <rect x={x} y={trackY} width={renderedWidth} height={trackH} fill="var(--ink)" />
          <circle cx={Math.max(x + 5, Math.min(valueX, plotRight - 5))} cy={centerY} r={5} fill="var(--ink)" stroke="var(--surface)" strokeWidth={1.5} />
        </>}
    <text x={labelX} y={labelY} textAnchor={labelAnchor} dominantBaseline="central" fontSize={chartFontSize} fontWeight={isMissing ? 400 : 700} fill={labelFill} stroke="var(--surface)" strokeWidth={3} paintOrder="stroke">
      {labelText}
    </text>
  </g>;
}

function PercentileTooltip({ active, payload, label }: { active?: boolean; payload?: { payload?: ChartDatum }[]; label?: string }) {
  if (!active || !payload?.length) return null;
  const row = payload[0]?.payload;
  if (!row) return null;
  const missing = row.series0Raw === null || row.series0Raw === undefined;
  return <div style={{ ...tooltipStyle, border: "1px solid var(--line)", padding: "8px 10px" }}>
    <div style={{ fontWeight: 700 }}>{label}</div>
    <div>{missing ? "Missing" : `${exactValueText(row.series0Exact as string | number | null | undefined)} · percentile ${formatChartValue(row.series0Raw as number | null)}`}</div>
  </div>;
}

function endValueLabel(rows: ChartDatum[], seriesKey: string, color: string, seriesIndex: number, seriesName: string, multiSeries: boolean) {
  let lastIndex = -1;
  rows.forEach((row, index) => {
    if (typeof row[seriesKey] === "number") lastIndex = index;
  });
  return function EndValueLabel(props: LabelRenderProps) {
    if (lastIndex < 0 || props.index !== lastIndex) return null;
    const value = rows[lastIndex]?.[seriesKey];
    if (typeof value !== "number") return null;
    const text = multiSeries ? `${seriesName} ${formatChartValue(value)}` : formatChartValue(value);
    return <text x={Number(props.x ?? 0) + 6} y={Number(props.y ?? 0) - 8 + seriesIndex * 16} fontSize={chartFontSize} fontWeight={700} fill={color}>
      {text}
    </text>;
  };
}

type InlineReferenceLabelProps = {
  viewBox?: { x?: number; y?: number; width?: number };
};

function renderInlineReferenceLabel(text: string, dy: number, metadata = false) {
  return function InlineReferenceLabel({ viewBox }: InlineReferenceLabelProps) {
    if (!viewBox || typeof viewBox.x !== "number" || typeof viewBox.y !== "number" || typeof viewBox.width !== "number") return null;
    const x = viewBox.x + viewBox.width - 4;
    return <text x={x} y={viewBox.y + dy} textAnchor="end" dominantBaseline="central" fontSize={chartFontSize} fontWeight={metadata ? 400 : 500} fill={metadata ? "var(--ink-3)" : "var(--ink-2)"} stroke="var(--surface)" strokeWidth={3} paintOrder="stroke">
      {text}
    </text>;
  };
}

function seriesBandsNearEnd(seriesValues: (number | null)[][], count: number, xStartFrac: number, valueY: (value: number) => number): [number, number][] {
  const bands: [number, number][] = [];
  if (count < 2) return bands;
  for (const values of seriesValues) {
    for (let i = 0; i < count - 1; i += 1) {
      const v0 = values[i];
      const v1 = values[i + 1];
      if (typeof v0 !== "number" || typeof v1 !== "number") continue;
      const x0 = i / (count - 1);
      const x1 = (i + 1) / (count - 1);
      const lo = Math.max(x0, xStartFrac);
      const hi = Math.min(x1, 1);
      if (hi < lo || x1 <= x0) continue;
      const ya = valueY(v0 + ((v1 - v0) * (lo - x0)) / (x1 - x0));
      const yb = valueY(v0 + ((v1 - v0) * (hi - x0)) / (x1 - x0));
      bands.push([Math.min(ya, yb) - 2, Math.max(ya, yb) + 2]);
    }
  }
  return bands;
}

function labelBandClearance(center: number, halfHeight: number, bands: [number, number][]): number {
  let best = Infinity;
  const bandLo = center - halfHeight;
  const bandHi = center + halfHeight;
  for (const [lo, hi] of bands) {
    const overlap = Math.min(bandHi, hi) - Math.max(bandLo, lo);
    if (overlap > 0) return -overlap;
    best = Math.min(best, Math.max(lo - bandHi, bandLo - hi, 0));
  }
  return best;
}

function spreadMarkLabelOffsets(marks: ChartMark[], lineYDomain: [number, number] | null, plotTop: number, plotHeight: number, plotWidth: number, seriesValues: (number | null)[][] = [], count = 0): number[] {
  const offsets = marks.map(() => -12);
  if (!lineYDomain || !marks.length) return offsets;
  const [domainMin, domainMax] = lineYDomain;
  const span = Math.max(domainMax - domainMin, 1e-9);
  const valueY = (value: number) => plotTop + ((domainMax - value) / span) * plotHeight;
  const lineYs = marks.map((mark) => valueY(mark.value));
  const top = plotTop + 8;
  const bottom = Math.max(top, plotTop + plotHeight - 8);
  const clampCenter = (y: number) => Math.min(bottom, Math.max(top, y));
  const widthPx = Math.max(plotWidth, 1);
  const halfLabel = 7;
  const baseGap = 12;
  const centers = marks.map((mark, index) => {
    const lineY = lineYs[index];
    const labelWidth = (mark.label?.length ?? 0) * 6.4 + 10;
    const xStartFrac = Math.min(1, Math.max(0, (widthPx - 4 - labelWidth) / widthPx) - 10 / widthPx);
    const bands = seriesBandsNearEnd(seriesValues, count, xStartFrac, valueY);
    if (!bands.length) return clampCenter(lineY - baseGap);
    let bestCenter = clampCenter(lineY - baseGap);
    let bestScore = -Infinity;
    for (const gap of [baseGap, baseGap + 6, baseGap + 12, baseGap + 20]) {
      for (const side of [-1, 1]) {
        const center = clampCenter(lineY + side * gap);
        const clampPenalty = Math.abs(center - (lineY + side * gap)) * 2;
        const clearance = labelBandClearance(center, halfLabel, bands);
        const score = (clearance < 0 ? clearance : Math.min(clearance, 8)) - clampPenalty - gap * 0.05 - (side === 1 ? 0.5 : 0);
        if (score > bestScore) {
          bestScore = score;
          bestCenter = center;
        }
      }
    }
    return bestCenter;
  });
  const order = centers.map((y, index) => ({ y, index })).sort((a, b) => a.y - b.y);
  const minGap = 18;
  for (let k = 1; k < order.length; k += 1) {
    order[k].y = Math.max(order[k].y, order[k - 1].y + minGap);
  }
  if (order.length) {
    const last = order.length - 1;
    order[last].y = Math.min(order[last].y, bottom);
    for (let k = last - 1; k >= 0; k -= 1) {
      order[k].y = Math.min(order[k].y, order[k + 1].y - minGap);
    }
    if (order[0].y < top) {
      order[0].y = top;
      for (let k = 1; k < order.length; k += 1) {
        order[k].y = Math.max(order[k].y, order[k - 1].y + minGap);
      }
    }
  }
  order.forEach((entry) => {
    offsets[entry.index] = entry.y - lineYs[entry.index];
  });
  return offsets;
}

function formatHistogramEdge(value: number): string {
  const clean = Object.is(value, -0) ? 0 : value;
  return clean.toLocaleString("en-US", { maximumSignificantDigits: 12 });
}

function histogramBinLabel(bin: HistogramBinPayload): string {
  return `${formatHistogramEdge(bin.start)}–${formatHistogramEdge(bin.end)}`;
}

function histogramCountText(count: number | null): string {
  return count === null ? "count missing" : `${count.toLocaleString("en-US")} observation${count === 1 ? "" : "s"}`;
}

function fitSvgLabel(text: string, widthPx: number): string {
  const maxChars = Math.max(8, Math.floor(widthPx / 6.8));
  return text.length <= maxChars ? text : `${text.slice(0, maxChars - 1).trimEnd()}…`;
}

function weightedHistogramQuantile(bins: HistogramBinPayload[], quantile: number): number | null {
  const total = bins.reduce((sum, bin) => sum + (typeof bin.count === "number" ? bin.count : 0), 0);
  if (total <= 0) return null;
  const target = total * quantile;
  let cumulative = 0;
  for (const bin of bins) {
    const count = typeof bin.count === "number" ? bin.count : 0;
    if (count === 0) continue;
    const next = cumulative + count;
    if (target <= next) {
      const fraction = Math.min(1, Math.max(0, (target - cumulative) / count));
      return bin.start + (bin.end - bin.start) * fraction;
    }
    cumulative = next;
  }
  return bins[bins.length - 1].end;
}

function joinHistogramLabels(labels: string[]): string {
  if (labels.length <= 2) return labels.join(" and ");
  return `${labels.slice(0, -1).join(", ")}, and ${labels[labels.length - 1]}`;
}

export function summarizeHistogram(inputBins: HistogramBinPayload[]): string {
  const bins = [...inputBins].sort((a, b) => a.start - b.start || a.end - b.end);
  const populated = bins.filter(bin => typeof bin.count === "number" && bin.count > 0);
  if (!populated.length) return "No populated bins are available.";
  const total = bins.reduce((sum, bin) => sum + (typeof bin.count === "number" ? bin.count : 0), 0);
  const midpoint = (bin: HistogramBinPayload) => (bin.start + bin.end) / 2;
  const weightedMean = populated.reduce((sum, bin) => sum + midpoint(bin) * (bin.count ?? 0), 0) / total;
  const median = weightedHistogramQuantile(bins, 0.5);
  const q1 = weightedHistogramQuantile(bins, 0.25);
  const q3 = weightedHistogramQuantile(bins, 0.75);
  const highestCount = Math.max(...populated.map(bin => bin.count ?? 0));
  const modalBins = populated.filter(bin => bin.count === highestCount);
  const iqr = q1 !== null && q3 !== null ? q3 - q1 : 0;
  const variance = populated.reduce((sum, bin) => sum + ((midpoint(bin) - weightedMean) ** 2) * (bin.count ?? 0), 0) / total;
  const thirdMoment = populated.reduce((sum, bin) => sum + ((midpoint(bin) - weightedMean) ** 3) * (bin.count ?? 0), 0) / total;
  const momentSkew = variance > 0 ? thirdMoment / (variance ** 1.5) : 0;
  const quantileSkew = q1 !== null && q3 !== null && median !== null && iqr > 0 ? (q3 + q1 - 2 * median) / iqr : 0;
  const missing = bins.filter(bin => bin.count === null).length;
  const skewEvidence = missing === 0 && populated.length >= 3 && Math.abs(momentSkew) >= 0.25 && Math.abs(quantileSkew) >= 0.15 && Math.sign(momentSkew) === Math.sign(quantileSkew);
  const shape = skewEvidence ? momentSkew > 0 ? "right-skewed" : "left-skewed" : null;
  const lowFence = q1 !== null ? q1 - 1.5 * iqr : null;
  const highFence = q3 !== null ? q3 + 1.5 * iqr : null;
  const outlierBins = lowFence === null || highFence === null ? [] : populated.filter(bin => bin.end < lowFence || bin.start > highFence);
  const places = histogramEstimateDecimalPlaces(bins);
  const peakText = modalBins.length === 1
    ? `the highest-frequency bin is ${histogramBinLabel(modalBins[0])} with ${histogramCountText(modalBins[0].count)}`
    : `the highest-frequency bins are ${joinHistogramLabels(modalBins.map(histogramBinLabel))}, tied with ${histogramCountText(highestCount)} each`;
  const pieces = shape ? [`Distribution is ${shape}`, peakText] : [peakText];
  if (q1 !== null && q3 !== null) pieces.push(`the middle half of available observations falls roughly from ${formatHistogramAdaptive(q1, places)} to ${formatHistogramAdaptive(q3, places)}`);
  pieces.push(`populated bins span ${formatHistogramEdge(populated[0].start)} to ${formatHistogramEdge(populated[populated.length - 1].end)}`);
  pieces.push(outlierBins.length ? `${outlierBins.length} populated tail bin${outlierBins.length === 1 ? "" : "s"} ${outlierBins.length === 1 ? "falls" : "fall"} outside the typical range` : "no populated tail bins stand outside the typical range");
  if (missing) pieces.push(`${missing} bin${missing === 1 ? "" : "s"} ${missing === 1 ? "is" : "are"} missing and shown as ${missing === 1 ? "a gap" : "gaps"}, not zero`);
  const text = pieces.join("; ");
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
}

function histogramAxis(maxCount: number): { upper: number; ticks: number[] } {
  const step = niceLineStep(Math.max(maxCount / 3, 1));
  const upper = Math.max(step, Math.ceil(maxCount / step) * step);
  const ticks: number[] = [];
  for (let value = 0; value <= upper + step / 1000; value += step) ticks.push(cleanScaleValue(value));
  return { upper, ticks };
}

export function ArtifactHistogram({ bins, height = 240, footnote, unit, xLabel, yLabel, subtitle, title = "Histogram", flush = false }: {
  bins: HistogramBinPayload[];
  height?: number;
  footnote?: string;
  unit?: string;
  xLabel?: string;
  yLabel?: string;
  subtitle?: string;
  title?: string;
  flush?: boolean;
}) {
  const ordered = [...bins].sort((a, b) => a.start - b.start || a.end - b.end);
  const [view, setView] = useState<"chart" | "table">("chart");
  const modalIndex = ordered.reduce((best, bin, index) => typeof bin.count === "number" && bin.count > (ordered[best]?.count ?? -Infinity) ? index : best, 0);
  const [activeBin, setActiveBin] = useState(modalIndex);
  const activeIndex = Math.min(Math.max(activeBin, 0), Math.max(ordered.length - 1, 0));
  const [containerRef, containerWidth] = useContainerWidth<HTMLDivElement>(280);
  const readoutId = useId();
  const histogramId = readoutId.replace(/:/g, "");
  const width = Math.max(containerWidth, 280);
  const margin = { top: 12, right: 10, bottom: 46, left: 44 };
  const plotWidth = Math.max(width - margin.left - margin.right, 1);
  const plotHeight = Math.max(height - margin.top - margin.bottom, 1);
  const minEdge = ordered[0]?.start ?? 0;
  const maxEdge = ordered[ordered.length - 1]?.end ?? 1;
  const span = Math.max(maxEdge - minEdge, 1e-9);
  const xScale = (value: number) => margin.left + ((value - minEdge) / span) * plotWidth;
  const maxCount = Math.max(0, ...ordered.map(bin => typeof bin.count === "number" ? bin.count : 0));
  const axis = histogramAxis(maxCount);
  const yScale = (value: number) => margin.top + (1 - value / axis.upper) * plotHeight;
  const baselineY = yScale(0);
  const missingCount = ordered.filter(bin => bin.count === null).length;
  const summary = summarizeHistogram(ordered);
  const active = ordered[activeIndex];
  const activeText = active ? `Bin ${histogramBinLabel(active)}: ${histogramCountText(active.count)}` : "";
  const edgeCount = ordered.length + 1;
  const edgeLabelTarget = Math.min(width < 480 ? 4 : 6, edgeCount);
  const edgeLabelIndexes = new Set(Array.from({ length: edgeLabelTarget }, (_, index) => Math.round(index * (edgeCount - 1) / Math.max(edgeLabelTarget - 1, 1))));
  const moveFocus = (event: ReactKeyboardEvent<SVGSVGElement>) => {
    if (!ordered.length) return;
    const moves: Record<string, number> = { ArrowLeft: activeIndex - 1, ArrowRight: activeIndex + 1, Home: 0, End: ordered.length - 1 };
    const next = moves[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setActiveBin(Math.min(Math.max(next, 0), ordered.length - 1));
  };
  const tableColumns = [
    { key: "bin", label: xLabel ?? "Bin", sortable: false },
    { key: "count", label: yLabel ?? "Count", numeric: true },
  ];
  const tableRows = ordered.map(bin => [histogramBinLabel(bin), bin.count]);
  const xAxisLabel = xLabel ?? "Bin edge";
  const fittedXAxisLabel = fitSvgLabel(xAxisLabel, plotWidth);

  return <figure className={flush ? "min-w-0" : "min-w-0 p-3"} aria-label={title}>
    {subtitle && <p className="mb-2 break-words text-meta text-ink-3">{subtitle}</p>}
    <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-meta text-ink-2">
      {unit ? <span className="text-ink-3">{unit}</span> : null}
      <SegmentedControl className="ml-auto" options={["chart", "table"]} labels={{ chart: "Chart", table: "Table" }} value={view} onChange={setView} label={`${title} view`} />
    </div>
    <div ref={containerRef} className="min-w-0">
      {view === "chart" ? <>
      {yLabel ? <p className="mb-1 text-meta text-ink-3">{yLabel}</p> : null}
      <svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`} role="listbox" aria-roledescription="histogram" aria-orientation="horizontal" aria-activedescendant={active ? `${histogramId}-bin-${activeIndex}` : undefined} tabIndex={0} aria-label={`${title}. ${summary} Use left and right arrow keys to move across bins.`} aria-describedby={readoutId} className="block rounded-control outline-none focus-visible:outline-2 focus-visible:outline-accent-ink" onKeyDown={moveFocus}>
        {axis.ticks.map(tick => {
          const y = yScale(tick);
          return <g key={tick}>
            <line x1={margin.left} x2={width - margin.right} y1={y} y2={y} stroke={tick === 0 ? "var(--line-strong)" : "var(--line-soft)"} strokeWidth={tick === 0 ? 1.2 : 1} />
            <text x={margin.left - 7} y={y} textAnchor="end" dominantBaseline="central" fontSize={chartFontSize} fill="var(--ink-3)" style={{ fontVariantNumeric: "tabular-nums" }}>{formatChartValue(tick)}</text>
          </g>;
        })}
        {ordered.map((bin, index) => {
          const x = xScale(bin.start);
          const barWidth = Math.max(xScale(bin.end) - x, 1);
          const count = typeof bin.count === "number" ? bin.count : null;
          const y = count === null ? baselineY : yScale(count);
          const barHeight = count === null ? 0 : Math.max(baselineY - y, 0);
          const label = `Bin ${histogramBinLabel(bin)}: ${histogramCountText(count)}`;
          return <g key={`${bin.start}-${bin.end}`} id={`${histogramId}-bin-${index}`} role="option" aria-selected={index === activeIndex} aria-label={label} onClick={() => setActiveBin(index)} onMouseEnter={() => setActiveBin(index)}>
            <title>{label}</title>
            <rect x={x} y={margin.top} width={barWidth} height={plotHeight} fill="transparent" pointerEvents="all" />
            {count !== null && count > 0 ? <rect x={x} y={y} width={barWidth} height={barHeight} fill={index === activeIndex ? "var(--accent-ink)" : "var(--ink)"} stroke="var(--surface)" strokeWidth={0.5} /> : null}
            {count === 0 ? <line x1={x + 1} x2={x + barWidth - 1} y1={baselineY - 1} y2={baselineY - 1} stroke={index === activeIndex ? "var(--accent-ink)" : "var(--ink-3)"} strokeWidth={index === activeIndex ? 2.5 : 1.5} /> : null}
            {count === null ? <line x1={x + 3} x2={x + barWidth - 3} y1={baselineY - 2} y2={baselineY - 2} stroke={index === activeIndex ? "var(--accent-ink)" : "var(--ink-3)"} strokeWidth={index === activeIndex ? 2.5 : 1.5} strokeDasharray="3 3" /> : null}
          </g>;
        })}
        {ordered.concat([{ start: maxEdge, end: maxEdge, count: null }]).map((bin, index) => {
          const edge = index < ordered.length ? bin.start : maxEdge;
          if (!edgeLabelIndexes.has(index)) return null;
          const x = xScale(edge);
          const anchor = index === 0 ? "start" : index === edgeCount - 1 ? "end" : "middle";
          return <text key={`edge-${index}`} x={x} y={baselineY + 16} textAnchor={anchor} fontSize={chartFontSize} fill="var(--ink-3)" style={{ fontVariantNumeric: "tabular-nums" }}>{formatHistogramEdge(edge)}</text>;
        })}
        <text x={margin.left + plotWidth / 2} y={height - 7} textAnchor="middle" fontSize={chartFontSize} fill="var(--ink-3)">
          {fittedXAxisLabel}
          {fittedXAxisLabel !== xAxisLabel ? <title>{xAxisLabel}</title> : null}
        </text>
      </svg>
      <p id={readoutId} className="mt-2 break-words text-meta tabular-nums leading-relaxed text-ink-2" aria-live="polite">{activeText}</p>
    </> : <ArtifactTable title={`${title} data`} columns={tableColumns} rows={tableRows} numericBars={false} />}
    </div>
    <div className="mt-2">
      {missingCount > 0 && view === "chart" ? <p className="mt-1 break-words text-meta leading-relaxed text-ink-3">Missing bins stay open as gaps and are not zero-filled.</p> : null}
      {footnote ? <EvidenceFootnote text={footnote} /> : null}
    </div>
  </figure>;
}

export default function ArtifactChart({ series, height = 220, footnote, unit, xLabels, xLabel, yLabel, subtitle, variant = "line", marks, annotations, labelValues, title = "Trend chart", exportable = true, hideLegend = false, inlineMarkLabels = false, anchoredAnnotations = false, includeZeroY = false, fitYDomain = false, activeIndex, onPointClick, includeDataTable = true, flush = false, metadataLabels = false }: {
  series: ChartSeries[];
  height?: number;
  footnote?: string;
  unit?: string;
  xLabels?: string[];
  xLabel?: string;
  yLabel?: string;
  subtitle?: string;
  variant?: "line" | "bar" | "percentile";
  marks?: ChartMark[];
  annotations?: ChartAnnotation[];
  labelValues?: boolean;
  title?: string;
  exportable?: boolean;
  hideLegend?: boolean;
  inlineMarkLabels?: boolean;
  anchoredAnnotations?: boolean;
  includeZeroY?: boolean;
  fitYDomain?: boolean;
  activeIndex?: number;
  onPointClick?: (index: number) => void;
  includeDataTable?: boolean;
  flush?: boolean;
  metadataLabels?: boolean;
}) {
  const count = Math.max(0, ...series.map(s => s.values.length));
  const percentile = variant === "percentile";
  const [containerRef, containerWidth] = useContainerWidth<HTMLElement>(220);
  const compactPercentile = percentile && containerWidth < 420;
  const percentileLabelChars = compactPercentile ? 11 : 15;
  const percentileAxisWidth = compactPercentile ? 82 : 112;
  const rollingValues = series.map(s => variant === "line" && s.rollingAverageWindow ? rollingAverageValues(s.values, s.rollingAverageWindow) : null);
  const data: ChartDatum[] = Array.from({ length: count }, (_, i) => {
    const row: ChartDatum = { label: xLabels?.[i] || `Observation ${i + 1}` };
    series.forEach((s, j) => {
      const key = `series${j}`;
      const value = s.values[i] ?? null;
      row[key] = percentile && value === null ? 0 : value;
      row[`${key}Raw`] = value;
      row[`${key}Exact`] = s.valueLabels?.[i] ?? null;
      if (rollingValues[j]) row[`rolling${j}`] = rollingValues[j]?.[i] ?? null;
    });
    return row;
  });
  const numbered = variant === "bar" && count > 8;
  const multiLineSeries = variant === "line" && series.length > 1;
  const longestEndLabel = multiLineSeries
    ? Math.max(...series.map((s, i) => {
        const values = s.values.filter((v): v is number => typeof v === "number");
        const last = values[values.length - 1];
        return s.name.length + 1 + (typeof last === "number" ? String(formatChartValue(last)).length : 0);
      }), 0)
    : 0;
  const legendInEndLabels = multiLineSeries && series.length <= 4 && !labelValues && containerWidth >= 520;
  const denseLegend = !legendInEndLabels && !hideLegend && series.length > 4 && containerWidth < 520;
  const lineInlineMarkLabels = variant === "line" && inlineMarkLabels && !legendInEndLabels;
  const endLabelMargin = legendInEndLabels ? Math.max(42, longestEndLabel * 6.9 + 14) : 20;
  const lineLabelMargin = variant === "line" ? endLabelMargin : 42;
  const rows = variant === "bar"
    ? data.map((row, i) => (numbered ? { ...row, label: `${i + 1}. ${row.label}` } : row))
    : data;
  const longestXLabelChars = Math.max(0, ...data.map(row => String(row.label).length));
  const numericValues = series.flatMap(s => s.values.filter((value): value is number => typeof value === "number"));
  const lineYExtremes = numericValues.length ? [Math.min(...numericValues), Math.max(...numericValues), ...(marks ?? []).map(mark => mark.value)] : [0];
  const lineYAxisWidth = Math.min(64, Math.max(48, ...lineYExtremes.map(value => formatArtifactAxisTick(value).length * 7 + 10)));
  const linePlotWidth = containerWidth - lineYAxisWidth - lineLabelMargin - 16;
  const allLineTicksFit = count > 0 && count * (longestXLabelChars * 6.8 + 8) <= linePlotWidth;
  const barHeight = Math.max(height, count * 34 + 48);
  const maxPercentileLines = percentile ? Math.max(1, ...rows.map(row => wrapAxisLabel(row.label, percentileLabelChars).length)) : 1;
  const percentileRowHeight = 34 + (maxPercentileLines - 1) * 14;
  const percentileHeight = Math.max(height, count * percentileRowHeight + 54);
  const chartHeight = percentile ? percentileHeight : variant === "bar" ? barHeight : height;
  const horizontalAnnotationMargin = 56;
  const annotationRows = (annotations ?? []).filter(a => a.index >= 0 && a.index < count);
  const scaleValues = fitYDomain
    ? [...numericValues, ...(marks ?? []).map(mark => mark.value)]
    : includeZeroY
      ? [...numericValues, 0, ...(marks ?? []).map(mark => mark.value)]
      : null;
  const hasZeroBaselineMark = variant === "line" && (marks ?? []).some((mark) => mark.value === 0);
  const lineYScale = scaleValues ? (hasZeroBaselineMark ? planZeroBaselineLineScale(scaleValues) : planPaddedLineScale(scaleValues)) : null;
  const lineYTicks = (() => {
    if (!lineYScale || !lineInlineMarkLabels) return lineYScale?.ticks;
    const markValues = (marks ?? []).map(mark => mark.value);
    if (!markValues.length) return lineYScale.ticks;
    const filtered = lineYScale.ticks.filter(tick => tick === 0 || !markValues.some(value => Math.abs(value - tick) < 1e-9));
    return filtered.length ? filtered : lineYScale.ticks;
  })();
  const lineYDomain = lineYScale?.domain ?? null;
  const lineMarginTop = anchoredAnnotations ? 24 : 8;
  const lineMarginBottom = xLabel ? 16 : 8;
  const lineXAxisHeight = 30;
  const markLabelOffsets = lineInlineMarkLabels
    ? spreadMarkLabelOffsets(marks ?? [], lineYDomain, lineMarginTop, Math.max(chartHeight - lineMarginTop - lineMarginBottom - lineXAxisHeight, 1), Math.max(linePlotWidth, 1), series.map(s => s.values), count)
    : (marks ?? []).map(() => 0);
  const marksLabeledInChart = (variant === "line" && lineInlineMarkLabels) || (variant !== "line" && inlineMarkLabels);
  const lastLineDataIndex = rows.reduce((last, row, index) => (series.some((_, j) => typeof row[`series${j}`] === "number") ? index : last), -1);
  const annotationValue = (index: number) => {
    for (const s of series) {
      const value = s.values[index];
      if (typeof value === "number") return value;
    }
    return undefined;
  };
  const missingCount = series.reduce((total, s) => total + s.values.filter(value => value === null).length, 0);
  const hasNumericValues = numericValues.length > 0;
  const compactBarAxis = variant === "bar" && containerWidth < 420;
  const barCategoryWidth = numbered ? (compactBarAxis ? 112 : 150) : (compactBarAxis ? 104 : 132);
  const fittedXAxisLabel = xLabel ? fitSvgLabel(xLabel, variant === "bar" ? Math.max(containerWidth - barCategoryWidth - horizontalAnnotationMargin - 12, 80) : Math.max(linePlotWidth, 80)) : undefined;
  const dataColumns = percentile
    ? [
        { key: "label", label: "Metric" },
        { key: "series0", label: `${series[0]?.name ?? "Player"} percentile`, numeric: true },
        { key: "series0Exact", label: "Exact value" },
      ]
    : [{ key: "label", label: "Observation" }, ...series.flatMap((s, i) => {
        const base = [{ key: `series${i}`, label: `${s.name}${s.unit ? ` (${s.unit})` : unit ? ` (${unit})` : ""}`, numeric: true }];
        return rollingValues[i] && s.rollingAverageWindow
          ? [...base, { key: `rolling${i}`, label: `${s.name} rolling average (${s.rollingAverageWindow})`, numeric: true }]
          : base;
      })];
  const dataRows = percentile
    ? data.map(row => [row.label, row.series0Raw as number | null, exactValueText(row.series0Exact as string | number | null | undefined)])
    : data.map(row => [String(row.label), ...series.flatMap((_, i) => rollingValues[i] ? [row[`series${i}Raw`] as number | null, row[`rolling${i}`] as number | null] : [row[`series${i}Raw`] as number | null])]);
  const exportPng = () => {
    const svg = artifactChartExportSurface(containerRef.current);
    if (!svg) return;
    const clone = svg.cloneNode(true) as SVGElement;
    const box = svg.getBoundingClientRect();
    const content = (svg as unknown as SVGGraphicsElement).getBBox();
    const contentRight = content.x + content.width;
    const contentBottom = content.y + content.height;
    const exportPadding = 16;
    const x0 = Math.min(0, content.x) - (content.x < 0 ? exportPadding : 0);
    const y0 = Math.min(0, content.y) - (content.y < 0 ? exportPadding : 0);
    const x1 = Math.max(box.width, contentRight) + (contentRight > box.width ? exportPadding : 0);
    const y1 = Math.max(box.height, contentBottom) + (contentBottom > box.height ? exportPadding : 0);
    const exportWidth = Math.max(1, x1 - x0);
    const exportHeight = Math.max(1, y1 - y0);
    clone.setAttribute("width", String(exportWidth));
    clone.setAttribute("height", String(exportHeight));
    clone.setAttribute("viewBox", `${x0} ${y0} ${exportWidth} ${exportHeight}`);
    const computed = getComputedStyle(containerRef.current!);
    for (const value of ["--ink", "--ink-2", "--ink-3", "--surface", "--line", "--line-soft", "--line-strong", "--field", "--green", "--orange", "--accent-ink", "--type-meta"]) {
      const resolved = computed.getPropertyValue(value).trim();
      if (resolved) clone.style.setProperty(value, resolved);
    }
    clone.style.fontFamily = computed.fontFamily;
    clone.style.fontFeatureSettings = computed.fontFeatureSettings;
    clone.style.letterSpacing = computed.letterSpacing;
    clone.style.wordSpacing = computed.wordSpacing;
    const xml = new XMLSerializer().serializeToString(clone);
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = exportWidth * 2;
      canvas.height = exportHeight * 2;
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = getComputedStyle(containerRef.current!).getPropertyValue("--surface").trim() || "#000";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const link = document.createElement("a");
      link.href = canvas.toDataURL("image/png");
      link.download = `${(title || "chart").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}.png`;
      document.body.appendChild(link);
      link.click();
      link.remove();
    };
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(xml);
  };

  const selectPointFromEvent = (event: ReactMouseEvent<HTMLElement>) => {
    if (!onPointClick) return;
    const target = event.target;
    if (!(target instanceof Element) || target.closest(".artifact-chart-point") || target.closest("button, summary, a, input, select, textarea")) return;
    let nearestIndex: number | undefined;
    let nearestDistance = 18;
    containerRef.current?.querySelectorAll<SVGGElement>(".artifact-chart-point[data-point-index]").forEach((point) => {
      const circle = point.querySelector("circle");
      const rect = circle?.getBoundingClientRect();
      const index = Number(point.getAttribute("data-point-index"));
      if (!rect || !Number.isInteger(index)) return;
      const distance = Math.hypot(event.clientX - (rect.left + rect.width / 2), event.clientY - (rect.top + rect.height / 2));
      if (distance <= nearestDistance) {
        nearestDistance = distance;
        nearestIndex = index;
      }
    });
    if (nearestIndex !== undefined) onPointClick(nearestIndex);
  };

  const captionHasContent = exportable
    || (!legendInEndLabels && !hideLegend && series.length > 0)
    || series.some((s, i) => rollingValues[i] && s.rollingAverageWindow)
    || (!series.some(s => s.unit) && Boolean(unit))
    || (!marksLabeledInChart && (marks ?? []).length > 0);

  const evidenceHasContent = includeDataTable || missingCount > 0 || Boolean(footnote);

  return <figure ref={containerRef} className={flush ? "min-w-0" : "min-w-0 p-3"} aria-label={title} onClick={onPointClick ? selectPointFromEvent : undefined}>
    <style>{`.artifact-chart-point:focus-visible .artifact-chart-point-focus { opacity: 1; } .artifact-chart-point:hover .artifact-chart-point-focus { opacity: 0.45; }`}</style>
    {subtitle && <p className="mb-2 break-words text-meta text-ink-3">{subtitle}</p>}
    {captionHasContent && <figcaption className={denseLegend ? "mb-3 grid grid-cols-2 items-center gap-x-3 gap-y-1.5 text-meta text-ink-2" : "mb-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-meta text-ink-2"}>
      {!legendInEndLabels && !hideLegend && series.map((s, i) => <span key={i} className="inline-flex min-w-0 items-center gap-2"><span aria-hidden="true" className="w-4 shrink-0">{variant === "line" ? <svg width="16" height="4" className="block"><line x1="0" x2="16" y1="2" y2="2" stroke={toneColor[s.tone ?? (i === 0 ? "ink" : "muted")]} strokeWidth="2" strokeDasharray={seriesLineDash(i)} /></svg> : <svg width="12" height="10" className="mx-auto block"><rect width="12" height="10" fill={toneColor[s.tone ?? (i === 0 ? "ink" : "muted")]} /></svg>}</span><span className={denseLegend ? "min-w-0 truncate" : "min-w-0 break-words"} title={denseLegend ? s.name : undefined}>{s.name}</span>{s.unit ? <span className="shrink-0 text-ink-3">({s.unit})</span> : null}</span>)}
      {series.map((s, i) => rollingValues[i] && s.rollingAverageWindow ? <span key={`rolling-legend-${i}`} className={`${denseLegend ? "col-span-2 " : ""}inline-flex min-w-0 items-center gap-2 break-words text-ink-2`}><span aria-hidden="true" className="w-4 shrink-0 border-t-[3px]" style={{ borderColor: toneColor[s.tone ?? (i === 0 ? "ink" : "muted")] }} />{s.name} rolling average ({s.rollingAverageWindow})</span> : null)}
      {!series.some(s => s.unit) && unit ? <span className="text-ink-3">{unit}</span> : null}
      {!marksLabeledInChart && (marks ?? []).map((m, i) => <span key={`mark-legend-${i}`} className={`${denseLegend ? "col-span-2 " : ""}inline-flex min-w-0 items-center gap-2 break-words text-ink-3`}><span aria-hidden="true" className="w-4 shrink-0 border-t-2" style={{ borderColor: "var(--ink-3)", borderTopStyle: "dashed" }} />{m.label}</span>)}
      {exportable && <Button size="icon" variant="quiet" className={denseLegend ? "col-span-2 -my-1.5 justify-self-end" : "-my-1.5 ml-auto"} aria-label={`Download ${title || "chart"} as PNG`} title="Download PNG" onClick={exportPng}><Download size={14} aria-hidden="true" /></Button>}
    </figcaption>}
    {yLabel && <p className="mb-1 text-meta text-ink-3">{yLabel}</p>}
    {!hasNumericValues ? <div className="flex min-h-36 items-center justify-center px-3 py-8 text-center text-meta text-ink-3" role="status">
      <p className="max-w-56">No numeric observations are available to plot.</p>
    </div> : <ResponsiveContainer width="100%" height={chartHeight} minWidth={0} initialDimension={{ width: 640, height: chartHeight }}>
      {percentile
        ? <BarChart data={rows} layout="vertical" margin={{ top: 8, right: horizontalAnnotationMargin, bottom: 22, left: 0 }} accessibilityLayer>
            <XAxis type="number" domain={[0, 100]} ticks={[0, 50, 100]} tick={axisTick} tickLine={false} axisLine={{ stroke: "var(--line-strong)" }} />
            <YAxis type="category" dataKey="label" width={percentileAxisWidth} interval={0} tick={<PercentileTick maxChars={percentileLabelChars} />} tickLine={false} axisLine={false} />
            <Tooltip content={<PercentileTooltip />} isAnimationActive={false} />
            <Bar dataKey="series0" name={series[0]?.name ?? "Percentile"} barSize={16} isAnimationActive={false} shape={(props) => renderPercentileBar(props, marks ?? [], "series0")} />
            {annotationRows.map((a, i) => {
              const value = annotationValue(a.index);
              const label = rows[a.index]?.label;
              return value === undefined || label === undefined ? null : <ReferenceDot key={`annotation-${i}`} x={value} y={label} shape={renderAnnotationMarker(anchoredAnnotations ? a.text : undefined, containerWidth)} />;
            })}
          </BarChart>
        : variant === "bar"
          ? <BarChart data={rows} layout="vertical" margin={{ top: 8, right: horizontalAnnotationMargin, bottom: 8, left: 0 }} accessibilityLayer>
              <CartesianGrid horizontal={false} stroke="var(--line-soft)" />
              <XAxis type="number" domain={[0, "auto"]} tickCount={compactBarAxis ? 4 : 5} tickFormatter={formatArtifactAxisTick} tick={axisTick} tickLine={false} axisLine={{ stroke: "var(--line-strong)" }} label={xLabel ? { value: fittedXAxisLabel, position: "insideBottom", offset: -4, fill: "var(--ink-3)", fontSize: chartFontSize } : undefined} />
              <YAxis type="category" dataKey="label" width={barCategoryWidth} tick={renderBarCategoryTick(barCategoryWidth)} tickLine={false} axisLine={false} />
              <Tooltip contentStyle={tooltipStyle} formatter={(value) => formatArtifactTooltipValue(value)} isAnimationActive={false} />
              {(marks ?? []).map((m, i) => <ReferenceLine key={`mark-${i}`} x={m.value} stroke={inlineMarkLabels ? "var(--ink-2)" : "var(--ink-3)"} strokeWidth={inlineMarkLabels ? 1.5 : undefined} strokeDasharray={inlineMarkLabels ? "2 3" : "4 3"} label={inlineMarkLabels ? { value: m.label, position: "insideTopRight", fill: "var(--ink-2)", fontSize: chartFontSize } : undefined} />)}
              {series.map((s, i) => <Bar key={i} dataKey={`series${i}`} name={s.name} fill={toneColor[s.tone ?? (i === 0 ? "ink" : "muted")]} isAnimationActive={false}>
                {labelValues && <LabelList dataKey={`series${i}`} position="right" content={<BarValueLabel marks={marks ?? []} />} />}
              </Bar>)}
              {labelValues && series.length === 1 ? rows.map((row, rowIndex) => {
                const value = row.series0Raw;
                return value === 0 ? <ReferenceDot key={`zero-label-${rowIndex}`} x={0} y={String(row.label)} shape={renderZeroBarValueLabel(exactNumberFormat.format(value))} /> : null;
              }) : null}
              {annotationRows.map((a, i) => {
                const value = annotationValue(a.index);
                const label = rows[a.index]?.label;
                return value === undefined || label === undefined ? null : <ReferenceDot key={`annotation-${i}`} x={value} y={label} shape={renderAnnotationMarker(anchoredAnnotations ? a.text : undefined, containerWidth)} />;
              })}
            </BarChart>
          : <LineChart data={rows} margin={{ top: anchoredAnnotations ? 24 : 8, right: lineLabelMargin, bottom: xLabel ? 16 : 8, left: 0 }} accessibilityLayer onClick={onPointClick ? (state) => {
              const rawIndex = state.activeTooltipIndex ?? state.activeIndex;
              const index = typeof rawIndex === "number" ? rawIndex : typeof rawIndex === "string" && /^\d+$/.test(rawIndex) ? Number(rawIndex) : undefined;
              if (index !== undefined && index >= 0 && index < count) onPointClick(index);
            } : undefined}>
              <CartesianGrid vertical={false} stroke="var(--line-soft)" />
              <XAxis dataKey="label" tick={axisTick} tickLine={false} axisLine={{ stroke: "var(--line-strong)" }} interval={allLineTicksFit ? 0 : undefined} minTickGap={8} label={xLabel ? { value: fittedXAxisLabel, position: "insideBottom", offset: -8, fill: "var(--ink-3)", fontSize: chartFontSize } : undefined} />
              <YAxis tick={axisTick} tickFormatter={formatArtifactAxisTick} tickLine={false} axisLine={false} width={lineYAxisWidth} tickCount={4} interval={lineYDomain ? 0 : undefined} ticks={lineYTicks} domain={lineYDomain ?? (includeZeroY ? [(dataMin: number) => Math.min(0, dataMin), (dataMax: number) => Math.max(0, dataMax)] : ["auto", "auto"])} />
              <Tooltip contentStyle={tooltipStyle} formatter={(value) => formatArtifactTooltipValue(value)} isAnimationActive={false} />
              {(marks ?? []).map((m, i) => <ReferenceLine key={`mark-${i}`} y={m.value} stroke="var(--ink-3)" strokeOpacity={0.45} strokeWidth={1} strokeDasharray="2 4" label={lineInlineMarkLabels ? renderInlineReferenceLabel(m.label, markLabelOffsets[i] ?? 0, metadataLabels) : undefined} />)}
              {series.map((s, i) => {
                const color = toneColor[s.tone ?? (i === 0 ? "ink" : "muted")];
                const smoothed = Boolean(rollingValues[i]);
                return <Line key={i} type="linear" dataKey={`series${i}`} name={s.name} stroke={color} strokeWidth={smoothed ? 1.4 : 2.25} strokeOpacity={smoothed ? 0.42 : 1} strokeDasharray={seriesLineDash(i)} dot={(anchoredAnnotations || onPointClick) ? renderObservationDots(rows, `series${i}`, color, activeIndex, onPointClick) : lineDotsVisible(count, labelValues)} connectNulls={false} isAnimationActive={false}>
                  {labelValues
                    ? <LabelList dataKey={`series${i}`} position="top" style={{ fill: "var(--ink-2)", fontSize: chartFontSize }} />
                    : legendInEndLabels ? <LabelList dataKey={`series${i}`} content={endValueLabel(rows, `series${i}`, color, i, s.name, series.length > 1)} /> : null}
                </Line>;
              })}
              {series.map((s, i) => {
                if (!rollingValues[i] || !s.rollingAverageWindow) return null;
                const color = toneColor[s.tone ?? (i === 0 ? "ink" : "muted")];
                return <Line key={`rolling-${i}`} type="linear" dataKey={`rolling${i}`} name={`${s.name} rolling average (${s.rollingAverageWindow})`} stroke={color} strokeWidth={2.8} dot={false} connectNulls={false} isAnimationActive={false} />;
              })}
              {annotationRows.map((a, i) => {
                const value = annotationValue(a.index);
                const label = rows[a.index]?.label;
                const placement = a.index === lastLineDataIndex ? "end" : "middle";
                return value === undefined || label === undefined ? null : <ReferenceDot key={`annotation-${i}`} x={label} y={value} shape={renderAnnotationMarker(anchoredAnnotations ? a.text : undefined, containerWidth, placement, onPointClick ? toneColor[series[0]?.tone ?? "ink"] : "var(--ink)", metadataLabels)} />;
              })}
            </LineChart>}
    </ResponsiveContainer>}
    {percentile && <p className="mt-1 break-words text-meta text-ink-3">{xLabel ?? "Percentile"}</p>}
    {!anchoredAnnotations && annotationRows.length > 0 && <ul className="mt-2 space-y-1">
      {annotationRows.map((a, i) => <li key={i} className="flex items-start gap-2 break-words text-meta text-ink-2"><span aria-hidden="true" className="mt-1.5 h-1.5 w-1.5 shrink-0" style={{ background: "var(--ink-2)" }} /><span><span className="font-bold text-ink">{String(data[a.index]?.label ?? "")}:</span> {a.text}</span></li>)}
    </ul>}
    {evidenceHasContent && <div className={includeDataTable ? "mt-3 border-t border-line/60 pt-1" : "mt-2"}>
      {missingCount > 0 && <p className="mt-1 break-words text-meta leading-relaxed text-ink-3">Missing observations stay open and are not interpolated.</p>}
      {footnote && <EvidenceFootnote text={footnote} />}
      {includeDataTable && <QuietDetails className="mt-0" label="Chart data">
        <ArtifactTable title={`${title} data`} columns={dataColumns} rows={dataRows} />
      </QuietDetails>}
    </div>}
  </figure>;
}
