"use client";

import { Download } from "lucide-react";

import { useEffect, useRef, useState, type RefObject } from "react";
import { Bar, BarChart, CartesianGrid, LabelList, Line, LineChart, ReferenceDot, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis, usePlotArea, useXAxisScale, type DotProps } from "recharts";
import type { ChartAnnotation, ChartMark, ChartSeriesPayload, ChartTone } from "@/lib/dime-stream";
import ArtifactTable from "./ArtifactTable";
import { QuietDetails } from "@/components/ds/QuietDetails";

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
const axisTick = { fill: "var(--ink-3)", fontSize: 12 };
const tooltipStyle = { background: "var(--surface)", borderColor: "var(--line)", borderRadius: 8, fontSize: 12, color: "var(--ink)" };

function formatChartValue(value: number | null): string | number {
  if (value === null) return "";
  return Number.isInteger(value) ? value : Math.round(value * 10) / 10;
}

function exactValueText(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return "Missing";
  return typeof value === "number" ? String(formatChartValue(value)) : value;
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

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
  const text = typeof value === "number" || typeof value === "string" ? String(value) : "";
  if (!text || barX === undefined || barY === undefined || barWidth === undefined || barHeight === undefined || plotX === undefined || plotWidth === undefined) return null;
  const obstacleXs = xScale ? marks.map(mark => xScale(mark.value)).filter((x): x is number => typeof x === "number" && Number.isFinite(x)) : [];
  const plan = planHorizontalBarValueLabel({ barX, barWidth, plotX, plotWidth, labelWidth: text.length * 6.8 + 4, obstacleXs });
  const fill = plan.inside ? "var(--surface)" : "var(--ink-2)";
  return <text x={plan.x} y={barY + barHeight / 2} textAnchor={plan.anchor} dominantBaseline="central" fontSize={12} fill={fill} stroke={plan.inside ? "none" : "var(--surface)"} strokeWidth={plan.inside ? 0 : 3} paintOrder="stroke">
    {text}
  </text>;
}

function useContainerWidth(): [RefObject<HTMLElement | null>, number] {
  const ref = useRef<HTMLElement | null>(null);
  const [width, setWidth] = useState(640);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const measure = () => setWidth(Math.max(220, node.clientWidth || 640));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

function wrapAxisLabel(label: string, maxChars = 15): string[] {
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
  return lines.length ? lines.slice(0, 3) : [label];
}

function PercentileTick({ x = 0, y = 0, payload, maxChars = 15 }: { x?: number; y?: number; payload?: { value?: string }; maxChars?: number }) {
  const lines = wrapAxisLabel(String(payload?.value ?? ""), maxChars);
  return <g transform={`translate(${x},${y})`}>
    <text x={0} y={0} textAnchor="end" fill="var(--ink)" fontSize={12}>
      {lines.map((line, index) => <tspan key={index} x={0} dy={index === 0 ? 4 - (lines.length - 1) * 6 : 12}>{line}</tspan>)}
    </text>
  </g>;
}

function renderAnnotationCallout(text: string, containerWidth: number, chartHeight: number, horizontal = false) {
  const compact = containerWidth < 430;
  const lines = wrapAxisLabel(text, compact ? 15 : horizontal ? 30 : 21);
  const boxWidth = Math.max(...lines.map(line => line.length), 8) * 6.7 + 18;
  const boxHeight = lines.length * 13 + 10;
  return function AnnotationCallout(props: DotProps) {
    if (compact) return <g />;
    const cx = finiteNumber(props.cx);
    const cy = finiteNumber(props.cy);
    if (cx === undefined || cy === undefined) return <g />;
    if (horizontal && cx + 42 + boxWidth <= containerWidth - 4) {
      const boxX = cx + 42;
      const centerY = Math.max(boxHeight / 2 + 4, Math.min(cy, chartHeight - boxHeight / 2 - 4));
      const boxY = centerY - boxHeight / 2;
      return <g pointerEvents="none">
        <rect x={boxX} y={boxY} width={boxWidth} height={boxHeight} rx={8} fill="var(--surface)" stroke="var(--line-strong)" strokeWidth={1} opacity={0.96} />
        <text x={boxX + 9} y={boxY + 13} textAnchor="start" fontSize={12} fill="var(--ink)">
          {lines.map((line, index) => <tspan key={index} x={boxX + 9} dy={index === 0 ? 0 : 13}>{line}</tspan>)}
        </text>
        <circle cx={cx} cy={cy} r={4.5} fill="var(--accent-ink)" stroke="var(--surface)" strokeWidth={1.5} />
      </g>;
    }
    const above = cy > boxHeight + 14;
    const centerX = Math.max(boxWidth / 2 + 5, Math.min(cx, containerWidth - boxWidth / 2 - 5));
    const rawY = above ? cy - 10 - boxHeight : cy + 10;
    const boxY = Math.max(4, Math.min(rawY, chartHeight - boxHeight - 4));
    const edgeY = above ? boxY + boxHeight : boxY;
    return <g pointerEvents="none">
      <line x1={cx} y1={cy + (above ? -5 : 5)} x2={centerX} y2={edgeY} stroke="var(--ink-3)" strokeWidth={1} />
      <rect x={centerX - boxWidth / 2} y={boxY} width={boxWidth} height={boxHeight} rx={8} fill="var(--surface)" stroke="var(--line-strong)" strokeWidth={1} opacity={0.96} />
      <text x={centerX} y={boxY + 13} textAnchor="middle" fontSize={12} fill="var(--ink)">
        {lines.map((line, index) => <tspan key={index} x={centerX} dy={index === 0 ? 0 : 13}>{line}</tspan>)}
      </text>
      <circle cx={cx} cy={cy} r={4.5} fill="var(--accent-ink)" stroke="var(--surface)" strokeWidth={1.5} />
    </g>;
  };
}

function renderPercentileBar(props: PercentileShapeProps, marks: ChartMark[], seriesKey: string) {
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
  const labelText = exactValueText(exact as string | number | null | undefined);
  const estimatedLabelWidth = labelText.length * 6.8 + 4;
  const renderedWidth = Math.min(barWidth, plotWidth);
  const insideBar = false;
  const outsideEnd = !isMissing && x + renderedWidth + 10 + estimatedLabelWidth <= plotRight - 2;
  const labelX = isMissing
    ? plotX + 32
    : outsideEnd
      ? x + renderedWidth + 10
      : x + renderedWidth - 8;
  const labelY = centerY;
  const labelAnchor = !outsideEnd && !isMissing ? "end" : "start";
  const labelFill = isMissing ? "var(--ink-3)" : insideBar ? "var(--surface)" : "var(--ink)";
  const trackH = 4;
  const trackY = centerY - trackH / 2;
  const valueX = isMissing ? plotX : x + renderedWidth;
  return <g>
    <rect x={plotX} y={trackY} width={plotWidth} height={trackH} rx={trackH / 2} fill="var(--field)" />
    {marks.filter(mark => mark.value >= 0 && mark.value <= 100).map((mark, index) => {
      const markX = plotX + plotWidth * (mark.value / 100);
      return <line key={index} x1={markX} x2={markX} y1={trackY - 4} y2={trackY + trackH + 4} stroke="var(--ink-3)" strokeWidth={1} strokeDasharray="2 3" />;
    })}
    {isMissing
      ? <line x1={plotX + 4} x2={plotX + 24} y1={centerY} y2={centerY} stroke="var(--ink-3)" strokeWidth={1.5} strokeDasharray="3 3" />
      : <>
          <rect x={x} y={trackY} width={renderedWidth} height={trackH} rx={trackH / 2} fill="var(--accent-ink)" />
          <circle cx={Math.max(x + 5, Math.min(valueX, plotRight - 5))} cy={centerY} r={5} fill="var(--accent-ink)" stroke="var(--surface)" strokeWidth={1.5} />
        </>}
    <text x={labelX} y={labelY} textAnchor={labelAnchor} dominantBaseline="central" fontSize={12} fontWeight={isMissing ? 400 : 700} fill={labelFill} stroke={insideBar ? "none" : "var(--surface)"} strokeWidth={insideBar ? 0 : 3} paintOrder="stroke">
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
    return <text x={Number(props.x ?? 0) + 6} y={Number(props.y ?? 0) - 8 + seriesIndex * 14} fontSize={12} fontWeight={700} fill={color}>
      {text}
    </text>;
  };
}

export default function ArtifactChart({ series, height = 220, footnote, unit, xLabels, xLabel, yLabel, subtitle, variant = "line", marks, annotations, labelValues, title = "Trend chart" }: {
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
}) {
  const count = Math.max(0, ...series.map(s => s.values.length));
  const percentile = variant === "percentile";
  const [containerRef, containerWidth] = useContainerWidth();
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
  const lineLabelMargin = variant === "line" && legendInEndLabels ? Math.max(42, longestEndLabel * 6.9 + 14) : 42;
  const rows = variant === "bar"
    ? data.map((row, i) => (numbered ? { ...row, label: `${i + 1}. ${row.label}` } : row))
    : data;
  const barHeight = Math.max(height, count * 34 + 48);
  const maxPercentileLines = percentile ? Math.max(1, ...rows.map(row => wrapAxisLabel(row.label, percentileLabelChars).length)) : 1;
  const percentileRowHeight = 34 + (maxPercentileLines - 1) * 12;
  const percentileHeight = Math.max(height, count * percentileRowHeight + 54);
  const chartHeight = percentile ? percentileHeight : variant === "bar" ? barHeight : height;
  const annotationRows = (annotations ?? []).filter(a => a.index >= 0 && a.index < count);
  const annotationValue = (index: number) => {
    for (const s of series) {
      const value = s.values[index];
      if (typeof value === "number") return value;
    }
    return undefined;
  };
  const missingCount = series.reduce((total, s) => total + s.values.filter(value => value === null).length, 0);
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
    const svg = containerRef.current?.querySelector("svg");
    if (!svg) return;
    const clone = svg.cloneNode(true) as SVGElement;
    const box = svg.getBoundingClientRect();
    clone.setAttribute("width", String(box.width));
    clone.setAttribute("height", String(box.height));
    for (const [name, value] of Object.entries({ ink: "--ink", ink2: "--ink-2", accent: "--accent-ink", surface: "--surface", line: "--line", warn: "--warn", good: "--good" })) {
      const resolved = getComputedStyle(containerRef.current!).getPropertyValue(value).trim();
      if (resolved) clone.style.setProperty(value, resolved);
    }
    const xml = new XMLSerializer().serializeToString(clone);
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = box.width * 2;
      canvas.height = box.height * 2;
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

  const horizontalAnnotationMargin = annotationRows.length && containerWidth >= 430 ? Math.min(210, Math.max(120, containerWidth * 0.28)) : 56;

  return <figure ref={containerRef} className="min-w-0 p-4" aria-label={title}>
    <div className="flex items-start justify-end"><button type="button" className="icon-button -mt-1" aria-label={`Download ${title || "chart"} as PNG`} title="Download PNG" onClick={exportPng}><Download size={14} aria-hidden="true" /></button></div>
    {subtitle && <p className="mb-2 break-words text-meta text-ink-3">{subtitle}</p>}
    <figcaption className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-meta text-ink-2">
      {!legendInEndLabels && series.map((s, i) => <span key={i} className="inline-flex min-w-0 items-center gap-2 break-words"><span aria-hidden="true" className="w-4 shrink-0 border-t-2" style={{ borderColor: toneColor[s.tone ?? (i === 0 ? "ink" : "muted")], borderTopStyle: i % 2 ? "dashed" : "solid" }} />{s.name}{s.unit ? <span className="text-ink-3">({s.unit})</span> : null}</span>)}
      {series.map((s, i) => rollingValues[i] && s.rollingAverageWindow ? <span key={`rolling-legend-${i}`} className="inline-flex min-w-0 items-center gap-2 break-words text-ink-2"><span aria-hidden="true" className="w-4 shrink-0 border-t-[3px]" style={{ borderColor: toneColor[s.tone ?? (i === 0 ? "ink" : "muted")] }} />{s.name} rolling average ({s.rollingAverageWindow})</span> : null)}
      {!series.some(s => s.unit) && unit ? <span className="text-ink-3">{unit}</span> : null}
      {(marks ?? []).map((m, i) => <span key={`mark-legend-${i}`} className="inline-flex min-w-0 items-center gap-2 break-words text-ink-3"><span aria-hidden="true" className="w-4 shrink-0 border-t-2 border-dashed" style={{ borderColor: "var(--ink-3)" }} />{m.label}</span>)}
    </figcaption>
    {yLabel && <p className="mb-1 text-meta text-ink-3">{yLabel}</p>}
    <ResponsiveContainer width="100%" height={chartHeight} minWidth={0} initialDimension={{ width: 640, height: chartHeight }}>
      {percentile
        ? <BarChart data={rows} layout="vertical" margin={{ top: 8, right: horizontalAnnotationMargin, bottom: 22, left: 0 }} accessibilityLayer>
            <XAxis type="number" domain={[0, 100]} ticks={[0, 50, 100]} tick={axisTick} tickLine={false} axisLine={{ stroke: "var(--line-strong)" }} />
            <YAxis type="category" dataKey="label" width={percentileAxisWidth} interval={0} tick={<PercentileTick maxChars={percentileLabelChars} />} tickLine={false} axisLine={false} />
            <Tooltip content={<PercentileTooltip />} isAnimationActive={false} />
            <Bar dataKey="series0" name={series[0]?.name ?? "Percentile"} barSize={16} isAnimationActive={false} shape={(props) => renderPercentileBar(props, marks ?? [], "series0")} />
            {annotationRows.map((a, i) => {
              const value = annotationValue(a.index);
              const label = rows[a.index]?.label;
              return value === undefined || label === undefined ? null : <ReferenceDot key={`annotation-${i}`} x={value} y={label} shape={renderAnnotationCallout(a.text, containerWidth, chartHeight, true)} />;
            })}
          </BarChart>
        : variant === "bar"
          ? <BarChart data={rows} layout="vertical" margin={{ top: 8, right: horizontalAnnotationMargin, bottom: 8, left: 0 }} accessibilityLayer>
              <CartesianGrid horizontal={false} stroke="var(--line-soft)" />
              <XAxis type="number" domain={[0, "auto"]} tick={axisTick} tickLine={false} axisLine={{ stroke: "var(--line-strong)" }} label={xLabel ? { value: xLabel, position: "insideBottom", offset: -4, fill: "var(--ink-3)", fontSize: 12 } : undefined} />
              <YAxis type="category" dataKey="label" width={numbered ? 150 : 132} tick={{ fill: "var(--ink)", fontSize: 12 }} tickLine={false} axisLine={false} />
              <Tooltip contentStyle={tooltipStyle} isAnimationActive={false} />
              {(marks ?? []).map((m, i) => <ReferenceLine key={`mark-${i}`} x={m.value} stroke="var(--ink-3)" strokeDasharray="4 3" />)}
              {series.map((s, i) => <Bar key={i} dataKey={`series${i}`} name={s.name} fill={toneColor[s.tone ?? (i === 0 ? "ink" : "muted")]} isAnimationActive={false}>
                {labelValues && <LabelList dataKey={`series${i}`} position="right" content={<BarValueLabel marks={marks ?? []} />} />}
              </Bar>)}
              {annotationRows.map((a, i) => {
                const value = annotationValue(a.index);
                const label = rows[a.index]?.label;
                return value === undefined || label === undefined ? null : <ReferenceDot key={`annotation-${i}`} x={value} y={label} shape={renderAnnotationCallout(a.text, containerWidth, chartHeight, true)} />;
              })}
            </BarChart>
          : <LineChart data={rows} margin={{ top: 8, right: lineLabelMargin, bottom: xLabel ? 16 : 8, left: 0 }} accessibilityLayer>
              <CartesianGrid vertical={false} stroke="var(--line-soft)" />
              <XAxis dataKey="label" tick={axisTick} tickLine={false} axisLine={{ stroke: "var(--line-strong)" }} minTickGap={24} label={xLabel ? { value: xLabel, position: "insideBottom", offset: -8, fill: "var(--ink-3)", fontSize: 12 } : undefined} />
              <YAxis tick={axisTick} tickLine={false} axisLine={false} width={48} tickCount={4} domain={["auto", "auto"]} />
              <Tooltip contentStyle={tooltipStyle} isAnimationActive={false} />
              {(marks ?? []).map((m, i) => <ReferenceLine key={`mark-${i}`} y={m.value} stroke="var(--ink-3)" strokeDasharray="4 3" />)}
              {series.map((s, i) => {
                const color = toneColor[s.tone ?? (i === 0 ? "ink" : "muted")];
                const smoothed = Boolean(rollingValues[i]);
                return <Line key={i} type="linear" dataKey={`series${i}`} name={s.name} stroke={color} strokeWidth={smoothed ? 1.4 : 2} strokeOpacity={smoothed ? 0.42 : 1} strokeDasharray={i % 2 ? "4 3" : undefined} dot={count <= 12 || labelValues} connectNulls={false} isAnimationActive={false}>
                  {labelValues
                    ? <LabelList dataKey={`series${i}`} position="top" style={{ fill: "var(--ink-2)", fontSize: 12 }} />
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
                return value === undefined || label === undefined ? null : <ReferenceDot key={`annotation-${i}`} x={label} y={value} shape={renderAnnotationCallout(a.text, containerWidth, chartHeight)} />;
              })}
            </LineChart>}
    </ResponsiveContainer>
    {percentile && <p className="mt-1 break-words text-meta text-ink-3">{xLabel ?? "Percentile"}</p>}
    {annotationRows.length > 0 && <ul className="mt-2 space-y-1">
      {annotationRows.map((a, i) => <li key={i} className="flex items-start gap-2 break-words text-meta text-ink-2"><span aria-hidden="true" className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-md" style={{ background: "var(--accent-ink)" }} /><span><span className="font-bold text-ink">{String(data[a.index]?.label ?? "")}:</span> {a.text}</span></li>)}
    </ul>}
    {missingCount > 0 && <p className="mt-2 break-words text-meta leading-relaxed text-ink-3">Missing observations stay open and are not interpolated.</p>}
    {footnote && <p className="mt-2 break-words text-meta leading-relaxed text-ink-3">{footnote}</p>}
    <QuietDetails label="View chart data">
      <ArtifactTable title={`${title} data`} columns={dataColumns} rows={dataRows} />
    </QuietDetails>
  </figure>;
}
