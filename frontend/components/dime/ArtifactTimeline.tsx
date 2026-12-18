"use client";

import { useMemo } from "react";
import ArtifactTable from "./ArtifactTable";
import { QuietDetails } from "@/components/ds/QuietDetails";
import { EvidenceFootnote } from "@/components/ds/EvidenceFootnote";
import { useContainerWidth } from "@/lib/hooks/use-container-width";

export type TimelineEvent = {
  date: string;
  label: string;
  value?: number;
  valueLabel?: string;
  detail?: string;
  highlight?: boolean;
};

type PositionedEvent = TimelineEvent & {
  index: number;
  time: number;
  x: number;
  y: number;
};

type LabelPlacement = {
  event: PositionedEvent;
  laneY: number;
  anchor: "start" | "middle" | "end";
  textX: number;
  width: number;
  labelText: string;
  metricText: string;
};

const chartFontSize = "var(--type-meta)";
const monthFormat = new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" });
const monthYearFormat = new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
const dayFormat = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

function utcTime(date: string): number {
  return Date.parse(`${date}T00:00:00Z`);
}

function utcDate(time: number): Date {
  return new Date(time);
}

function formatMetric(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function eventMetric(event: TimelineEvent): string {
  if (event.valueLabel) return event.valueLabel;
  return event.value === undefined ? "" : formatMetric(event.value);
}

function buildDateTicks(minTime: number, maxTime: number, width: number): { time: number; label: string }[] {
  const dayMs = 86400000;
  const spanDays = Math.max(1, Math.round((maxTime - minTime) / dayMs));
  const target = width < 420 ? 3 : 5;
  if (spanDays > 540) {
    const startYear = utcDate(minTime).getUTCFullYear();
    const endYear = utcDate(maxTime).getUTCFullYear();
    const step = Math.max(1, Math.ceil((endYear - startYear + 1) / target));
    const ticks: { time: number; label: string }[] = [];
    for (let year = startYear; year <= endYear; year += step) {
      ticks.push({ time: Date.UTC(year, 0, 1), label: String(year) });
    }
    return ticks.filter(tick => tick.time >= minTime - dayMs * 45 && tick.time <= maxTime + dayMs * 45);
  }
  const monthStep = Math.max(1, Math.ceil(spanDays / 30 / Math.max(1, target - 1)));
  const start = utcDate(minTime);
  const first = Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1);
  const ticks: { time: number; label: string }[] = [];
  for (let time = first, i = 0; time <= maxTime + dayMs * 45 && i < 24; i += monthStep) {
    const d = utcDate(time);
    const sameYear = utcDate(minTime).getUTCFullYear() === utcDate(maxTime).getUTCFullYear();
    ticks.push({ time, label: sameYear && spanDays < 370 ? monthFormat.format(d) : monthYearFormat.format(d) });
    time = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + monthStep, 1);
  }
  return ticks;
}

function labelTextWidth(text: string): number {
  return text.length * 6.6 + 12;
}

function fitSvgText(text: string, width: number): string {
  const capacity = Math.max(4, Math.floor((width - 12) / 6.6));
  return text.length <= capacity ? text : `${text.slice(0, capacity - 1).trimEnd()}…`;
}

function chooseLabelEvents(events: PositionedEvent[], cap: number): PositionedEvent[] {
  if (events.length <= cap) return events;
  const chosen: PositionedEvent[] = [];
  const push = (event: PositionedEvent | undefined) => {
    if (event && !chosen.includes(event) && chosen.length < cap) chosen.push(event);
  };
  for (const event of events.filter(item => item.highlight)) push(event);
  push(events[0]);
  push(events[events.length - 1]);
  const valued = events.filter(event => event.value !== undefined);
  if (valued.length) {
    push(valued.reduce((best, event) => (event.value ?? -Infinity) > (best.value ?? -Infinity) ? event : best));
    push(valued.reduce((best, event) => (event.value ?? Infinity) < (best.value ?? Infinity) ? event : best));
  }
  for (const event of events) push(event);
  return chosen;
}

function planLabels(events: PositionedEvent[], width: number, height: number, plotLeft: number, plotRight: number): LabelPlacement[] {
  const cap = width < 420 ? 4 : width < 640 ? 6 : 8;
  const candidates = chooseLabelEvents(events, cap).sort((a, b) => a.x - b.x || a.y - b.y);
  const lanes = [24, 50, height - 88, height - 60];
  const occupied = lanes.map(() => [] as { left: number; right: number }[]);
  const placements: LabelPlacement[] = [];
  for (const event of candidates) {
    const metric = eventMetric(event);
    const widthEstimate = Math.min(Math.max(labelTextWidth(event.label), labelTextWidth(metric)), plotRight - plotLeft - 4);
    const labelText = fitSvgText(event.label, widthEstimate);
    const metricText = fitSvgText(metric, widthEstimate);
    const centeredLeft = event.x - widthEstimate / 2;
    const centeredRight = event.x + widthEstimate / 2;
    const anchor: "start" | "middle" | "end" = centeredLeft < plotLeft + 4 ? "start" : centeredRight > plotRight - 4 ? "end" : "middle";
    const textX = anchor === "start" ? Math.max(plotLeft + 2, event.x - 2) : anchor === "end" ? Math.min(plotRight - 2, event.x + 2) : event.x;
    const left = anchor === "start" ? textX : anchor === "end" ? textX - widthEstimate : textX - widthEstimate / 2;
    const right = left + widthEstimate;
    const laneOrder = event.y < height / 2 ? [0, 1, 3, 2] : [2, 3, 1, 0];
    for (const laneIndex of laneOrder) {
      const clear = occupied[laneIndex].every(box => right + 8 < box.left || left - 8 > box.right);
      if (!clear) continue;
      occupied[laneIndex].push({ left, right });
      placements.push({ event, laneY: lanes[laneIndex], anchor, textX, width: widthEstimate, labelText, metricText });
      break;
    }
  }
  return placements;
}

export default function ArtifactTimeline({
  events,
  xLabel = "Game date",
  yLabel,
  footnote,
  title = "Timeline",
  height = 300,
}: {
  events: TimelineEvent[];
  xLabel?: string;
  yLabel?: string;
  footnote?: string;
  title?: string;
  height?: number;
}) {
  const [containerRef, containerWidth] = useContainerWidth();
  const width = Math.max(300, containerWidth - 8);
  const model = useMemo(() => {
    const times = events.map(event => utcTime(event.date)).filter(Number.isFinite);
    if (!events.length || !times.length) return null;
    const minTime = Math.min(...times);
    const maxTime = Math.max(...times);
    const span = maxTime - minTime;
    const pad = Math.max(span * 0.055, 86400000 * 12);
    const x0 = span === 0 ? minTime - 86400000 * 30 : minTime - pad;
    const x1 = span === 0 ? maxTime + 86400000 * 30 : maxTime + pad;
    const values = events.map(event => event.value).filter((value): value is number => value !== undefined);
    const varied = values.length > 0 && Math.max(...values) !== Math.min(...values);
    const rawMin = varied ? Math.min(...values) : 0;
    const rawMax = varied ? Math.max(...values) : 1;
    const valuePad = (rawMax - rawMin) * 0.16 || 1;
    const y0 = varied ? rawMin - valuePad : 0;
    const y1 = varied ? rawMax + valuePad : 1;
    const left = varied ? 48 : 22;
    const right = width - 20;
    const top = 78;
    const bottom = height - 108;
    const xFor = (time: number) => left + ((time - x0) / (x1 - x0 || 1)) * (right - left);
    const yFor = (value: number | undefined, index: number) => {
      if (!varied) return (top + bottom) / 2 + ((index % 3) - 1) * 7;
      return bottom - (((value ?? rawMin) - y0) / (y1 - y0 || 1)) * (bottom - top);
    };
    const positioned: PositionedEvent[] = events.map((event, index) => ({
      ...event,
      index,
      time: utcTime(event.date),
      x: xFor(utcTime(event.date)),
      y: yFor(event.value, index),
    }));
    const yTicks = varied ? [rawMin, (rawMin + rawMax) / 2, rawMax] : [];
    return { positioned, x0, x1, left, right, top, bottom, ticks: buildDateTicks(x0, x1, width), varied, yTicks };
  }, [events, width, height]);
  const labels = useMemo(() => model ? planLabels(model.positioned, width, height, model.left, model.right) : [], [model, width, height]);
  if (!events.length || !model) return null;
  const hiddenLabels = Math.max(0, model.positioned.length - labels.length);
  const axisLabelY = height - 18;
  return <div ref={containerRef} className="min-w-0 px-3 py-2">
    <svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${title}. ${events.length} events plotted by date.`} className="block overflow-visible">
      {model.varied && <text x={model.left} y={14} fontSize={chartFontSize} fill="var(--ink-3)">{yLabel ?? "Metric"}</text>}
      {model.yTicks.map((tick, index) => {
        const y = model.bottom - ((tick - model.yTicks[0]) / ((model.yTicks[model.yTicks.length - 1] - model.yTicks[0]) || 1)) * (model.bottom - model.top);
        return <g key={`y-${index}`}>
          <line x1={model.left} x2={model.right} y1={y} y2={y} stroke="var(--line)" strokeWidth={1} opacity={index === 0 ? 0.9 : 0.55} />
          <text x={model.left - 8} y={y + 4} textAnchor="end" fontSize={chartFontSize} fill="var(--ink-3)" className="tabular-nums">{formatMetric(tick)}</text>
        </g>;
      })}
      {!model.varied && <line x1={model.left} x2={model.right} y1={(model.top + model.bottom) / 2} y2={(model.top + model.bottom) / 2} stroke="var(--line-strong)" strokeWidth={1} />}
      {model.ticks.map(tick => {
        const x = model.left + ((tick.time - model.x0) / (model.x1 - model.x0 || 1)) * (model.right - model.left);
        if (x < model.left - 4 || x > model.right + 4) return null;
        return <g key={tick.time}>
          <line x1={x} x2={x} y1={model.top - 6} y2={model.bottom + 8} stroke="var(--line)" strokeWidth={1} opacity={0.65} />
          <text x={x} y={axisLabelY - 12} textAnchor="middle" fontSize={chartFontSize} fill="var(--ink-3)">{tick.label}</text>
        </g>;
      })}
      <text x={model.right} y={axisLabelY + 5} textAnchor="end" fontSize={chartFontSize} fill="var(--ink-2)">{xLabel}</text>
      {labels.map(placement => {
        const event = placement.event;
        const metric = placement.metricText;
        const above = placement.laneY < event.y;
        const lineEnd = above ? placement.laneY + 17 : placement.laneY - 7;
        return <g key={`label-${event.index}`}>
          <line x1={event.x} x2={event.x} y1={event.y + (above ? -6 : 6)} y2={lineEnd} stroke="var(--line-strong)" strokeWidth={1} opacity={0.72} />
          <text x={placement.textX} y={placement.laneY} textAnchor={placement.anchor} fontSize={chartFontSize} fontWeight={event.highlight ? 700 : 400} fill="var(--ink)" stroke="var(--surface)" strokeWidth={3} paintOrder="stroke" aria-label={`${event.label}${eventMetric(event) ? ` ${eventMetric(event)}` : ""}`}>
            {placement.labelText}
            {metric && <tspan x={placement.textX} dy={14} fontSize={chartFontSize} fontWeight={400} fill="var(--ink-2)">{metric}</tspan>}
          </text>
        </g>;
      })}
      {model.positioned.map(event => {
        const highlighted = event.highlight === true;
        return <g key={`${event.date}-${event.index}`}>
          <circle cx={event.x} cy={event.y} r={highlighted ? 5 : 4} fill={highlighted ? "var(--ink)" : "var(--ink-3)"} stroke="var(--surface)" strokeWidth={1.5} opacity={highlighted ? 1 : 0.86}>
            <title>{`${event.label} · ${dayFormat.format(utcDate(event.time))}${eventMetric(event) ? ` · ${eventMetric(event)}` : ""}${event.detail ? ` · ${event.detail}` : ""}`}</title>
          </circle>
        </g>;
      })}
    </svg>
    {hiddenLabels > 0 && <p className="mt-1 break-words text-meta leading-relaxed text-ink-3">Showing {labels.length} of {events.length} event labels. Open event data for the complete enumeration.</p>}
    {footnote && <EvidenceFootnote text={footnote} />}
    <QuietDetails label="View event data">
      <ArtifactTable title={`${title} events`} columns={[
        { key: "date", label: "Date" },
        { key: "player", label: "Player" },
        { key: "metric", label: yLabel ?? "Metric", numeric: events.some(event => event.value !== undefined && !event.valueLabel) },
        { key: "detail", label: "Detail" },
      ]} rows={events.map(event => [dayFormat.format(utcDate(utcTime(event.date))), event.label, eventMetric(event), event.detail ?? ""])} />
    </QuietDetails>
  </div>;
}
