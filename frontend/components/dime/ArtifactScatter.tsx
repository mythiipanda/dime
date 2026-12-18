"use client";

import { useMemo } from "react";
import { CartesianGrid, ReferenceLine, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis } from "recharts";
import ArtifactTable from "./ArtifactTable";
import { QuietDetails } from "@/components/ds/QuietDetails";
import { EvidenceFootnote } from "@/components/ds/EvidenceFootnote";
import { useContainerWidth } from "@/lib/hooks/use-container-width";

export type ScatterPoint = {
  label: string;
  x: number;
  y: number;
  highlight?: boolean;
  labelFew?: boolean;
  tone?: "ink" | "muted" | "accent";
};

type LabelPlacement = {
  dx: number;
  dy: number;
  anchor: "start" | "end" | "middle";
};

type LabelBox = {
  left: number;
  right: number;
  top: number;
  bottom: number;
};

type ScatterShapeRenderProps = {
  cx?: number;
  cy?: number;
  index?: number;
  payload?: ScatterPoint;
};

const chartFontSize = "var(--type-meta)";
const axisTick = { fill: "var(--ink-3)", fontSize: chartFontSize };
const tooltipStyle = { background: "var(--surface)", borderColor: "var(--line)", borderRadius: "var(--radius-card)", fontSize: chartFontSize, color: "var(--ink)", maxWidth: 240, overflowWrap: "anywhere" as const, boxShadow: "var(--shadow-overlay)" };
const axisNumberFormat = new Intl.NumberFormat("en-US", { maximumFractionDigits: 8 });
const compactAxisNumberFormat = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const tooltipNumberFormat = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });

function formatTick(value: number): string {
  if (Number.isInteger(value)) return tooltipNumberFormat.format(value);
  const rounded = Math.round(value * 10) / 10;
  return tooltipNumberFormat.format(rounded);
}

function formatAxisTick(value: number): string {
  if (!Number.isFinite(value)) return "";
  if (Math.abs(value) >= 10000) return compactAxisNumberFormat.format(value);
  if (Math.abs(value) > 0 && Math.abs(value) < 0.01) return value.toExponential(1);
  return axisNumberFormat.format(value);
}

export function fitSvgLabel(text: string, widthPx: number): string {
  const maxChars = Math.max(8, Math.floor(widthPx / 6.8));
  return text.length <= maxChars ? text : `${text.slice(0, maxChars - 1).trimEnd()}…`;
}

export function fittedLabelText(label: string, plotWidth: number): string {
  const maxChars = Math.max(8, Math.floor((plotWidth - 10) / 6.8));
  return label.length <= maxChars ? label : `${label.slice(0, maxChars - 1).trimEnd()}…`;
}

export function niceAxisTicks(min: number, max: number, count = 4): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max) || count < 2 || min >= max) return [];
  const rawStep = (max - min) / (count - 1);
  if (!Number.isFinite(rawStep) || rawStep <= 0) return [];
  const power = 10 ** Math.floor(Math.log10(rawStep));
  const error = rawStep / power;
  const factor = error >= Math.sqrt(50) ? 10 : error >= Math.sqrt(10) ? 5 : error >= Math.sqrt(2) ? 2 : 1;
  const step = factor * power;
  const first = Math.ceil(min / step - 1e-10);
  const last = Math.floor(max / step + 1e-10);
  if (last < first) return [];
  const precision = Math.min(12, Math.max(0, -Math.floor(Math.log10(step))));
  const ticks: number[] = [];
  for (let index = first; index <= last; index += 1) {
    const value = Number((index * step).toFixed(precision));
    ticks.push(Object.is(value, -0) ? 0 : value);
  }
  return ticks;
}

function paddedExtent(values: number[]): [number, number] {
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pad = span * 0.08;
  return [min - pad, max + pad];
}

function overlaps(a: LabelBox, b: LabelBox): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

function fittedLabel(x: number, y: number, label: string, placement: LabelPlacement, plotWidth: number, plotHeight: number): { box: LabelBox; placement: LabelPlacement } | null {
  const width = fittedLabelText(label, plotWidth).length * 6.8 + 6;
  const height = 19;
  if (width > plotWidth - 4) return null;
  const rawLeft = placement.anchor === "start" ? x + placement.dx : placement.anchor === "end" ? x + placement.dx - width : x - width / 2 + placement.dx;
  const left = Math.max(2, Math.min(rawLeft, plotWidth - width - 2));
  const rawTop = y + placement.dy - height + 3;
  const top = Math.max(2, Math.min(rawTop, plotHeight - height - 2));
  const dx = left - x + (placement.anchor === "end" ? width : placement.anchor === "middle" ? width / 2 : 0);
  const dy = top - y + height - 3;
  return {
    box: { left, right: left + width, top, bottom: top + height },
    placement: { ...placement, dx, dy },
  };
}

export function planScatterLabelPlacements(points: ScatterPoint[], minX: number, maxX: number, minY: number, maxY: number, plotWidth: number, plotHeight: number) {
  const cap = plotWidth < 380 ? 10 : 18;
  const xSpan = maxX - minX || 1;
  const ySpan = maxY - minY || 1;
  const positioned = points.map((point, index) => {
    const x = ((point.x - minX) / xSpan) * plotWidth;
    const y = plotHeight - ((point.y - minY) / ySpan) * plotHeight;
    const edgeScore = Math.abs((point.x - minX) / xSpan - 0.5) + Math.abs((point.y - minY) / ySpan - 0.5);
    const priority = point.highlight ? 0 : point.labelFew ? 1 : points.length <= 10 ? 2 : 3;
    return { point, index, x, y, edgeScore, priority };
  });
  const explicit = positioned.filter(entry => entry.priority < 3);
  const extremes = [...positioned].filter(entry => !explicit.includes(entry)).sort((a, b) => b.edgeScore - a.edgeScore);
  const candidates = [...explicit].sort((a, b) => a.priority - b.priority || b.edgeScore - a.edgeScore);
  for (const entry of extremes) {
    if (candidates.length >= cap) break;
    candidates.push(entry);
  }
  const directions: LabelPlacement[] = [
    { dx: 8, dy: 4, anchor: "start" },
    { dx: -8, dy: 4, anchor: "end" },
    { dx: 8, dy: -8, anchor: "start" },
    { dx: -8, dy: -8, anchor: "end" },
    { dx: 0, dy: -10, anchor: "middle" },
    { dx: 0, dy: 18, anchor: "middle" },
    { dx: 8, dy: 18, anchor: "start" },
    { dx: -8, dy: 18, anchor: "end" },
    { dx: 14, dy: -16, anchor: "start" },
    { dx: -14, dy: -16, anchor: "end" },
    { dx: 14, dy: 12, anchor: "start" },
    { dx: -14, dy: 12, anchor: "end" },
    { dx: 0, dy: -24, anchor: "middle" },
    { dx: 0, dy: 32, anchor: "middle" },
  ];
  const placements = new Map<number, LabelPlacement>();
  const boxes: LabelBox[] = [];
  for (const entry of candidates.slice(0, cap)) {
    let chosen: LabelBox | null = null;
    let chosenPlacement: LabelPlacement | null = null;
    let fallback: LabelBox | null = null;
    let fallbackPlacement: LabelPlacement | null = null;
    for (const placement of directions) {
      const fitted = fittedLabel(entry.x, entry.y, entry.point.label, placement, plotWidth, plotHeight);
      if (!fitted) continue;
      const clearOfLabels = boxes.every(existing => !overlaps(fitted.box, existing));
      const clearOfPoints = positioned.every(other => other.index === entry.index || fitted.box.left > other.x + 3 || fitted.box.right < other.x - 3 || fitted.box.top > other.y + 3 || fitted.box.bottom < other.y - 3);
      if (!clearOfLabels) continue;
      if (clearOfPoints) {
        chosen = fitted.box;
        chosenPlacement = fitted.placement;
        break;
      }
      if (!fallback) {
        fallback = fitted.box;
        fallbackPlacement = fitted.placement;
      }
    }
    const finalBox = chosen ?? fallback;
    const finalPlacement = chosenPlacement ?? fallbackPlacement;
    if (!finalBox || !finalPlacement) continue;
    placements.set(entry.index, finalPlacement);
    boxes.push(finalBox);
  }
  return placements;
}

export function scatterPointFill(tone: ScatterPoint["tone"], highlighted: boolean): string {
  return tone === "accent" ? "var(--accent-ink)" : highlighted || tone === "ink" ? "var(--ink)" : "var(--ink-3)";
}

function renderScatterPoint(props: ScatterShapeRenderProps, placements: Map<number, LabelPlacement>, plotWidth: number) {
  const point = props.payload;
  const cx = props.cx;
  const cy = props.cy;
  if (!point || cx === undefined || cy === undefined) return <g />;
  const highlighted = Boolean(point.highlight);
  const radius = highlighted ? 4.5 : 3.5;
  const fill = scatterPointFill(point.tone, highlighted);
  const placement = props.index !== undefined ? placements.get(props.index) : undefined;
  const labelText = fittedLabelText(point.label, plotWidth);
  return <g>
    <circle cx={cx} cy={cy} r={radius} fill={fill} stroke="var(--surface)" strokeWidth={1.5} opacity={highlighted ? 1 : 0.82} />
    {placement && <text x={cx + placement.dx} y={cy + placement.dy} textAnchor={placement.anchor} fontSize={chartFontSize} fontWeight={highlighted ? 700 : 400} fill="var(--ink)" stroke="var(--surface)" strokeWidth={3} paintOrder="stroke">
      {labelText}
    </text>}
  </g>;
}

function ScatterTooltip({ active, payload, xLabel, yLabel }: { active?: boolean; payload?: { payload?: ScatterPoint }[]; xLabel: string; yLabel: string }) {
  if (!active || !payload?.length) return null;
  const point = payload[0]?.payload;
  if (!point) return null;
  return <div style={{ ...tooltipStyle, border: "1px solid var(--line)", padding: "8px 10px" }}>
    <div style={{ fontWeight: 700 }}>{point.label}</div>
    <div>{xLabel}: {formatTick(point.x)}</div>
    <div>{yLabel}: {formatTick(point.y)}</div>
  </div>;
}

export default function ArtifactScatter({
  xLabel,
  yLabel,
  points,
  height = 240,
  xMid,
  yMid,
  footnote,
  title = "Scatter plot",
}: {
  xLabel: string;
  yLabel: string;
  points: ScatterPoint[];
  height?: number;
  xMid?: number;
  yMid?: number;
  footnote?: string;
  title?: string;
}) {
  const [containerRef, containerWidth] = useContainerWidth();
  const domain = useMemo(() => {
    if (!points.length) return { minX: 0, maxX: 1, minY: 0, maxY: 1 };
    const xs = points.map(point => point.x);
    const ys = points.map(point => point.y);
    if (xMid !== undefined) xs.push(xMid);
    if (yMid !== undefined) ys.push(yMid);
    const [minX, maxX] = paddedExtent(xs);
    const [minY, maxY] = paddedExtent(ys);
    return { minX, maxX, minY, maxY };
  }, [points, xMid, yMid]);
  const plotWidth = Math.max(80, containerWidth - 102);
  const plotHeight = Math.max(150, height - 48);
  const axisTicks = useMemo(() => ({
    x: niceAxisTicks(domain.minX, domain.maxX, 4),
    y: niceAxisTicks(domain.minY, domain.maxY, 4),
  }), [domain.minX, domain.maxX, domain.minY, domain.maxY]);
  const placements = useMemo(
    () => planScatterLabelPlacements(points, domain.minX, domain.maxX, domain.minY, domain.maxY, plotWidth, plotHeight),
    [points, domain.minX, domain.maxX, domain.minY, domain.maxY, plotWidth, plotHeight],
  );
  const hiddenLabels = Math.max(0, points.length - placements.size);
  if (!points.length) return <div ref={containerRef} className="min-w-0 px-3 py-2">
    <p className="py-8 text-center text-meta text-ink-3" role="status">No plotted points are available.</p>
    {footnote && <EvidenceFootnote text={footnote} />}
  </div>;
  return <div ref={containerRef} className="min-w-0 px-3 py-2">
    {points.some(point => point.highlight) && <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-2 text-meta text-ink-2">
      <span className="inline-flex items-center gap-2"><span aria-hidden="true" className="h-2 w-2" style={{ background: "var(--ink)" }} />Highlighted</span>
      <span className="inline-flex items-center gap-2 text-ink-3"><span aria-hidden="true" className="h-2 w-2" style={{ background: "var(--ink-3)" }} />Other points</span>
    </div>}
    <p className="mb-1 text-meta text-ink-3">{yLabel}</p>
    <ResponsiveContainer width="100%" height={height} minWidth={0} initialDimension={{ width: 640, height }}>
      <ScatterChart margin={{ top: 8, right: 18, bottom: 30, left: 4 }} accessibilityLayer>
        <CartesianGrid vertical={false} stroke="var(--line-soft)" />
        <XAxis type="number" dataKey="x" domain={[domain.minX, domain.maxX]} ticks={axisTicks.x} tickFormatter={formatAxisTick} tick={axisTick} tickLine={false} axisLine={{ stroke: "var(--line-strong)" }} label={{ value: fitSvgLabel(xLabel, plotWidth), position: "insideBottom", offset: -18, fill: "var(--ink-2)", fontSize: chartFontSize }} />
        <YAxis type="number" dataKey="y" domain={[domain.minY, domain.maxY]} ticks={axisTicks.y} tickFormatter={formatAxisTick} tick={axisTick} tickLine={false} axisLine={{ stroke: "var(--line-strong)" }} width={Math.min(64, Math.max(44, ...axisTicks.y.map(tick => formatAxisTick(tick).length * 7 + 10)))} />
        <Tooltip content={<ScatterTooltip xLabel={xLabel} yLabel={yLabel} />} cursor={{ stroke: "var(--line-strong)", strokeDasharray: "3 3" }} isAnimationActive={false} />
        {xMid !== undefined && <ReferenceLine x={xMid} stroke="var(--ink-3)" strokeWidth={1.25} strokeDasharray="4 3" />}
        {yMid !== undefined && <ReferenceLine y={yMid} stroke="var(--ink-3)" strokeWidth={1.25} strokeDasharray="4 3" />}
        <Scatter data={points} isAnimationActive={false} shape={(props) => renderScatterPoint(props, placements, plotWidth)} />
      </ScatterChart>
    </ResponsiveContainer>
    {hiddenLabels > 0 && <p className="mt-2 break-words text-meta leading-relaxed text-ink-3">Showing {placements.size} of {points.length} labels. Inspect points or open chart data for the full set.</p>}
    {footnote && <EvidenceFootnote text={footnote} />}
    <QuietDetails label="Chart data">
      <ArtifactTable title={`${title} data`} columns={[{ key: "label", label: "Label" }, { key: "x", label: xLabel, numeric: true }, { key: "y", label: yLabel, numeric: true }]} rows={points.map(point => [point.label, point.x, point.y])} />
    </QuietDetails>
  </div>;
}
