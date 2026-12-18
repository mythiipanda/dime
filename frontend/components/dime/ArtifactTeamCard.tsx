"use client";

import { Database } from "lucide-react";
import { Button } from "@/components/ds/Button";
import { Popover, PopoverContent, PopoverDescription, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { CardSection, CardSectionSources, SourceValueRow, cardMetricUnitLabel, cardSectionCitation, useInspectPopover } from "@/components/dime/ArtifactCardSections";
import { formatHeadlineMetric, unitEmbeddedInline } from "@/lib/metric-format";
import type { TeamCardArtifactPayload } from "@/lib/dime-stream";

export default function ArtifactTeamCard({ artifact }: { artifact: TeamCardArtifactPayload }) {
  const inspect = useInspectPopover();
  return <div className="p-3">
    <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 flex-auto"><h3 className="mb-1 break-words font-head text-body font-semibold tracking-tight text-ink">{artifact.teamName}</h3><p className="mt-1 break-words text-meta text-ink-2">{artifact.provenance?.season}</p></div>
      <span className="text-meta text-ink-3">Source values</span>
    </div>
    <dl className="grid grid-cols-2 gap-x-3 gap-y-3 sm:grid-cols-3">
      {artifact.metrics.map((metric, i) => <div key={`${metric.column}-${i}`} className="min-w-0">
        <dt className="break-words text-meta font-medium text-ink-3">{metric.label}</dt>
        <dd className="mt-1 break-words font-head text-body font-semibold tabular-nums tracking-[-0.01em] text-ink">{metric.value === null ? <span aria-label="Not available">-</span> : formatHeadlineMetric(metric.value, metric.unit)}</dd>
        {!(unitEmbeddedInline(metric.unit)) && metric.value !== null && <dd className="mt-0.5 break-words text-meta text-ink-3">{cardMetricUnitLabel(metric.unit, metric.value)}</dd>}
      </div>)}
    </dl>
    {artifact.sections && artifact.sections.length > 0 && (() => {
      const citations = [...new Set(artifact.sections.map(section => cardSectionCitation(section)).filter(Boolean))];
      const sharedCitation = citations.length === 1 ? citations[0] : undefined;
      return <div className="mt-4 space-y-3">
        {sharedCitation && <p className="text-meta text-ink-3">{sharedCitation}</p>}
        {artifact.sections.map((section, i) => <CardSection key={`${section.label}-${i}`} section={section} sharedCitation={sharedCitation} />)}
      </div>;
    })()}
    <div className="mt-4 flex flex-wrap items-center justify-between gap-2 pt-2">
      <p className="text-meta text-ink-3">Selected from source rows. Not a verification.</p>
      <Popover open={inspect.open} onOpenChange={inspect.onOpenChange}><PopoverTrigger asChild><Button size="sm" variant="quiet"><Database size={14} aria-hidden="true" />Inspect source values</Button></PopoverTrigger>
        <PopoverContent align="end" aria-label={`Source values for ${artifact.teamName}`} className="w-80 overscroll-contain bg-surface text-ink" tabIndex={0} data-testid="inspect-scroll">
          <PopoverTitle>Source values</PopoverTitle><PopoverDescription>Raw values and declared units, without conversion. Labels and conclusions are not verified.</PopoverDescription>
          <dl className="mt-3 grid grid-cols-[max-content_minmax(0,1fr)] gap-2 text-meta"><dt className="text-ink-3">Reference</dt><dd className="break-all">{artifact.sourceRef}</dd><dt className="text-ink-3">Source row</dt><dd>{artifact.sourceRow + 1}</dd><dt className="text-ink-3">Identity</dt><dd className="break-all">{artifact.nameColumn}</dd></dl>
          <dl className="mt-3 space-y-2 pt-3 text-meta">{artifact.metrics.map((metric, i) => <SourceValueRow key={i} label={metric.label} column={metric.column}>{metric.value === null ? "Not available" : String(metric.value)} · {metric.unit || "Unit not declared"}</SourceValueRow>)}</dl>
          {artifact.sections && <CardSectionSources sections={artifact.sections} />}
        </PopoverContent>
      </Popover>
    </div>
  </div>;
}
