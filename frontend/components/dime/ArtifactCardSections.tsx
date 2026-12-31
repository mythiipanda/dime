"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";

import type { PlayerCardSectionPayload } from "@/lib/dime-stream";
import { displayUnit, formatHeadlineMetric, unitEmbeddedInline, unitPhrase } from "@/lib/metric-format";
import { humanizeProvenanceText, humanizeSourceName } from "@/lib/provenance";

export function cardSectionCitation(section: PlayerCardSectionPayload, omitSeason?: string): string {
  const parts = [section.provenance?.dataset, section.provenance?.season === omitSeason ? undefined : section.provenance?.season, section.provenance?.capability].filter((part): part is string => Boolean(part));
  return parts.map((part) => humanizeProvenanceText(part)).join(", ");
}

export function cardOriginLabel(origin: string | undefined): string {
  return origin === "warehouse" ? "Warehouse" : origin === "live" ? "Live" : origin === "mixed" ? "Mixed source" : "Undeclared source";
}

const FULL_ROW_FIELD_LENGTH = 40;

const MACHINE_ID_VALUE = /^[a-z0-9]+(_[a-z0-9]+)+$/;

function fieldDisplayValue(value: string): string {
  return MACHINE_ID_VALUE.test(value) ? humanizeSourceName(value) : value;
}

type MetricItem = PlayerCardSectionPayload["metrics"] extends (infer T)[] | undefined ? T : never;

export function cardMetricUnitLabel(unit: string | undefined, value: unknown): string {
  const display = displayUnit(unit, value);
  return unit?.includes("_") ? unitPhrase(display) : display;
}

function unitRuns(metrics: MetricItem[]): { unit: string | undefined; metrics: MetricItem[] }[] {
  const runs: { unit: string | undefined; metrics: MetricItem[] }[] = [];
  for (const metric of metrics) {
    const unit = unitEmbeddedInline(metric.unit) ? undefined : metric.unit;
    const last = runs[runs.length - 1];
    if (last && last.unit === unit && unit !== undefined) last.metrics.push(metric);
    else runs.push({ unit, metrics: [metric] });
  }
  return runs;
}

function renderMetric(metric: MetricItem, i: number, hideUnit: boolean, mixed: boolean) {
  const value = metric.value === null ? <span aria-label="Not available">-</span> : formatHeadlineMetric(metric.value, metric.unit);
  const showUnit = !hideUnit && !unitEmbeddedInline(metric.unit) && metric.value !== null;
  if (mixed) return <div key={`${metric.column}-${i}`} className="flex min-w-0 flex-wrap items-baseline justify-between gap-2 @sm:justify-start">
    <dt className="break-words text-meta text-ink-2">{metric.label}</dt>
    <dd className="break-words text-right text-ui font-bold tabular-nums text-ink">{value}</dd>
    {showUnit && <dd className="mt-0 basis-full break-words text-right text-meta text-ink-3 @sm:text-left">{unitPhrase(displayUnit(metric.unit, metric.value))}</dd>}
  </div>;
  return <div key={`${metric.column}-${i}`} className="min-w-0">
    <dt className="break-words text-meta text-ink-2">{metric.label}</dt>
    <dd className="mt-1 break-words text-body font-bold tabular-nums tracking-tight text-ink">{value}</dd>
    {showUnit && <dd className="mt-0 break-words text-meta text-ink-3">{unitPhrase(displayUnit(metric.unit, metric.value))}</dd>}
  </div>;
}

export function CardSection({ section, sharedCitation, omitSeason, cardOrigin }: { section: PlayerCardSectionPayload; sharedCitation?: string; omitSeason?: string; cardOrigin?: string }) {
  const citation = cardSectionCitation(section, omitSeason);
  const showCitation = citation && citation !== sharedCitation;
  const originLabel = cardOriginLabel(section.provenance?.origin);
  const showOrigin = (section.provenance?.origin ?? "undeclared") !== (cardOrigin ?? "undeclared");
  const fields = section.fields ?? [];
  const metrics = section.metrics ?? [];
  const mixed = fields.length > 0 && metrics.length > 0;
  return <div className="pt-4" data-testid="card-section">
    <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
      <h5 className="text-body font-bold text-ink">{section.label}</h5>
      <span className="flex items-baseline gap-2">{showOrigin && <span className="text-meta text-ink-3">{originLabel}</span>}{showCitation && <span className="text-meta text-ink-3">{citation}</span>}</span>
    </div>
    {!mixed && fields.length > 0 && <dl className="mb-3 space-y-2">
      {fields.map((item, i) => <div key={`${item.column}-${i}`} className="flex flex-wrap items-baseline justify-between gap-2">
        <dt className="break-words text-meta text-ink-2">{item.label}</dt>
        <dd className="break-words text-ui font-bold text-ink">{item.value === null ? <span aria-label="Not available">-</span> : fieldDisplayValue(item.value)}</dd>
      </div>)}
    </dl>}
    {!mixed && metrics.length > 0 && <dl className="grid grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-3">
      {unitRuns(metrics).flatMap((run, r) => {
        const shared = run.metrics.length > 1 && run.unit ? [<div key={`unit-${r}`} className="col-span-full -mb-2 text-meta text-ink-3"><dt className="sr-only">Unit</dt><dd>{unitPhrase(run.unit)}</dd></div>] : [];
        return [...shared, ...run.metrics.map((metric, i) => renderMetric(metric, i, run.metrics.length > 1 && Boolean(run.unit), false))];
      })}
    </dl>}
    {mixed && <div className="@container"><dl className="grid gap-x-6 gap-y-2 @xs:grid-cols-2 @xl:grid-cols-3">
      {unitRuns(metrics).flatMap((run, r) => {
        const shared = run.metrics.length > 1 && run.unit ? [<div key={`unit-${r}`} className="col-span-full text-meta text-ink-3"><dt className="sr-only">Unit</dt><dd>{unitPhrase(run.unit)}</dd></div>] : [];
        return [...shared, ...run.metrics.map((metric, i) => renderMetric(metric, i, run.metrics.length > 1 && Boolean(run.unit), true))];
      })}
      {fields.map((item, i) => {
        const display = item.value === null ? null : fieldDisplayValue(item.value);
        const fullRow = display !== null && display.length > FULL_ROW_FIELD_LENGTH;
        return <div key={`${item.column}-${i}`} className={`${fullRow ? "col-span-full " : ""}flex min-w-0 flex-wrap items-baseline justify-between gap-2 @sm:justify-start`}>
          <dt className="break-words text-meta text-ink-2">{item.label}</dt>
          <dd className="break-words text-ui font-bold text-ink">{display === null ? <span aria-label="Not available">-</span> : display}</dd>
        </div>;
      })}
    </dl></div>}
  </div>;
}


export function useInspectPopover() {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLElement | null>(null);
  const returnFocusRef = useRef(false);
  useEffect(() => {
    if (!open) {
      if (returnFocusRef.current) {
        returnFocusRef.current = false;
        triggerRef.current?.focus({ preventScroll: true });
      }
      return;
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      returnFocusRef.current = true;
      triggerRef.current?.focus({ preventScroll: true });
      setOpen(false);
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [open]);
  return {
    open,
    onOpenChange: (next: boolean) => {
      if (next) triggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setOpen(next);
    },
  };
}

export function SourceValueRow({ label, column, children }: { label?: string; column: string; children: ReactNode }) {
  return <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0">
    <dt className="min-w-0 flex-1 basis-40 break-words text-ink"><span className="block">{label ?? column}</span><span className="mt-0 block break-all text-ink-3">{column}</span></dt>
    <dd className="min-w-0 max-w-full break-words tabular-nums text-ink-2 [overflow-wrap:anywhere]">{children}</dd>
  </div>;
}

export function CardSectionSources({ sections }: { sections: PlayerCardSectionPayload[] }) {
  return <>{sections.map((section, i) => <div key={i} className="mt-3 pt-3">
    <p className="mb-2 text-meta font-bold">{section.label}, <span className="text-ink-3 [overflow-wrap:anywhere]">source {section.sourceRef}, row {section.sourceRow + 1}</span></p>
    <dl className="space-y-2 text-meta">
      {(section.fields ?? []).map((item, j) => <SourceValueRow key={j} label={item.label} column={item.column}>{item.value === null ? "Not available" : item.value}</SourceValueRow>)}
      {(section.metrics ?? []).map((metric, j) => <SourceValueRow key={j} label={metric.label} column={metric.column}>{metric.value === null ? "Not available" : String(metric.value)}, {metric.unit || "Unit not declared"}</SourceValueRow>)}
    </dl>
  </div>)}</>;
}
