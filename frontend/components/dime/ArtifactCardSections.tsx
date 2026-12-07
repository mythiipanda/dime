"use client";

import type { PlayerCardSectionPayload } from "@/lib/dime-stream";
import { displayUnit, formatHeadlineMetric, unitEmbeddedInline } from "@/lib/metric-format";
import { humanizeProvenanceText } from "@/lib/provenance";

export function cardSectionCitation(section: PlayerCardSectionPayload): string {
  const parts = [section.provenance?.dataset, section.provenance?.season, section.provenance?.capability].filter((part): part is string => Boolean(part));
  return parts.map((part) => humanizeProvenanceText(part)).join(" · ");
}

const FULL_ROW_FIELD_LENGTH = 40;

export function CardSection({ section, sharedCitation }: { section: PlayerCardSectionPayload; sharedCitation?: string }) {
  const citation = cardSectionCitation(section);
  const showCitation = citation && citation !== sharedCitation;
  const fields = section.fields ?? [];
  const metrics = section.metrics ?? [];
  const mixed = fields.length > 0 && metrics.length > 0;
  return <div className=" pt-4">
    <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
      <p className="text-body font-bold text-ink">{section.label}</p>
      {showCitation && <p className="text-meta text-ink-3">{citation}</p>}
    </div>
    {!mixed && fields.length > 0 && <dl className="mb-3 space-y-1.5">
      {fields.map((item, i) => <div key={`${item.column}-${i}`} className="flex flex-wrap items-baseline justify-between gap-2">
        <dt className="break-words text-meta text-ink-2">{item.label}</dt>
        <dd className="break-words text-ui font-bold text-ink">{item.value === null ? <span aria-label="Not available">-</span> : item.value}</dd>
      </div>)}
    </dl>}
    {!mixed && metrics.length > 0 && <dl className="grid grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-3">
      {metrics.map((metric, i) => <div key={`${metric.column}-${i}`} className="min-w-0">
        <dt className="break-words text-meta text-ink-2">{metric.label}</dt>
        <dd className="mt-1 break-words text-body font-bold tabular-nums tracking-tight text-ink">{metric.value === null ? <span aria-label="Not available">-</span> : formatHeadlineMetric(metric.value, metric.unit)}</dd>
        {!(unitEmbeddedInline(metric.unit)) && metric.value !== null && <dd className="mt-0.5 break-words text-meta text-ink-3">{displayUnit(metric.unit, metric.value)}</dd>}
      </div>)}
    </dl>}
    {mixed && <div className="@container"><dl className="grid gap-x-6 gap-y-2 @xs:grid-cols-2 @xl:grid-cols-3">
      {metrics.map((metric, i) => <div key={`${metric.column}-${i}`} className="flex min-w-0 flex-wrap items-baseline justify-between gap-2 @sm:justify-start">
        <dt className="break-words text-meta text-ink-2">{metric.label}</dt>
        <dd className="break-words text-right text-ui font-bold tabular-nums text-ink">{metric.value === null ? <span aria-label="Not available">-</span> : formatHeadlineMetric(metric.value, metric.unit)}</dd>
        {!(unitEmbeddedInline(metric.unit)) && metric.value !== null && <dd className="mt-0.5 basis-full break-words text-right text-meta text-ink-3 @sm:text-left">{displayUnit(metric.unit, metric.value)}</dd>}
      </div>)}
      {fields.map((item, i) => {
        const fullRow = item.value !== null && item.value.length > FULL_ROW_FIELD_LENGTH;
        return <div key={`${item.column}-${i}`} className={`${fullRow ? "col-span-full " : ""}flex min-w-0 flex-wrap items-baseline justify-between gap-2 @sm:justify-start`}>
          <dt className="break-words text-meta text-ink-2">{item.label}</dt>
          <dd className="break-words text-ui font-bold text-ink">{item.value === null ? <span aria-label="Not available">-</span> : item.value}</dd>
        </div>;
      })}
    </dl></div>}
  </div>;
}

export function CardSectionSources({ sections }: { sections: PlayerCardSectionPayload[] }) {
  return <>{sections.map((section, i) => <div key={i} className="mt-3 pt-3">
    <p className="mb-2 text-meta font-bold">{section.label} · <span className="text-ink-3">source {section.sourceRef}, row {section.sourceRow + 1}</span></p>
    <dl className="space-y-2 text-meta">
      {(section.fields ?? []).map((item, j) => <div key={j} className="flex flex-wrap justify-between gap-2"><dt className="break-all text-ink-2">{item.column}</dt><dd className="break-words">{item.value === null ? "Not available" : item.value}</dd></div>)}
      {(section.metrics ?? []).map((metric, j) => <div key={j} className="flex flex-wrap justify-between gap-2"><dt className="break-all text-ink-2">{metric.column}</dt><dd className="break-words tabular-nums">{metric.value === null ? "Not available" : String(metric.value)} · {metric.unit || "Unit not declared"}</dd></div>)}
    </dl>
  </div>)}</>;
}
