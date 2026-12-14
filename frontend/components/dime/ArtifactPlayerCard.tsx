"use client";
import { useEffect, useRef, useState } from "react";

import { Database } from "lucide-react";
import { Button } from "@/components/ds/Button";
import { Popover, PopoverContent, PopoverDescription, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { CardSection, CardSectionSources, SourceValueRow, cardOriginLabel, cardSectionCitation } from "@/components/dime/ArtifactCardSections";
import { displayUnit, formatHeadlineMetric, unitEmbeddedInline } from "@/lib/metric-format";
import type { PlayerCardArtifactPayload } from "@/lib/dime-stream";

export default function ArtifactPlayerCard({ artifact }: { artifact: PlayerCardArtifactPayload }) {
  const [inspectOpen, setInspectOpen] = useState(false);
  const inspectTriggerRef = useRef<HTMLElement | null>(null);
  const inspectReturnFocusRef = useRef(false);
  useEffect(() => {
    if (!inspectOpen) {
      if (inspectReturnFocusRef.current) {
        inspectReturnFocusRef.current = false;
        inspectTriggerRef.current?.focus({ preventScroll: true });
      }
      return;
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      inspectReturnFocusRef.current = true;
      inspectTriggerRef.current?.focus({ preventScroll: true });
      setInspectOpen(false);
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [inspectOpen]);
  const provenance = artifact.provenance;
  const originLabel = cardOriginLabel(provenance?.origin);
  return <div className="p-3">
    <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 flex-1"><h3 className="mb-1 break-words font-head text-body font-semibold tracking-tight text-ink">{artifact.playerName}</h3><p className="mt-1 break-words text-meta text-ink-2">{[artifact.team, artifact.provenance?.season].filter(Boolean).join(" · ")}</p></div>
      <span className="text-meta text-ink-3">{originLabel}</span>
    </div>
    <dl className="grid grid-cols-2 gap-x-3 gap-y-3 sm:grid-cols-3">
      {artifact.metrics.map((metric, i) => <div key={`${metric.column}-${i}`} className="min-w-0">
        <dt className="break-words text-meta font-medium text-ink-3">{metric.label}</dt>
        <dd className="mt-1 break-words font-head text-body font-semibold tabular-nums tracking-[-0.01em] text-ink">{metric.value === null ? <span aria-label="Not available">-</span> : formatHeadlineMetric(metric.value, metric.unit)}</dd>
        {!(unitEmbeddedInline(metric.unit)) && metric.value !== null && <dd className="mt-0.5 break-words text-meta text-ink-3">{displayUnit(metric.unit, metric.value)}</dd>}
      </div>)}
    </dl>
    {artifact.sections && artifact.sections.length > 0 && (() => {
      const sectionCitations = artifact.sections.map(section => cardSectionCitation(section, provenance?.season));
      const citations = [...new Set(sectionCitations.filter(Boolean))];
      const sharedCitation = citations.length === 1 && sectionCitations.every(citation => citation === citations[0]) ? citations[0] : undefined;
      return <div className="mt-4 space-y-3">
        {sharedCitation && <p className="text-meta text-ink-3">{sharedCitation}</p>}
        {artifact.sections.map((section, i) => <CardSection key={`${section.label}-${i}`} section={section} sharedCitation={sharedCitation} omitSeason={provenance?.season} cardOrigin={provenance?.origin} />)}
      </div>;
    })()}
    <div className="mt-4 flex flex-wrap items-center justify-between gap-2 pt-2">
      <p className="text-meta text-ink-3">Values come directly from the cited source rows. Dime has not independently verified them.</p>
      <Popover open={inspectOpen} onOpenChange={(open) => { if (open) inspectTriggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; setInspectOpen(open); }}><PopoverTrigger asChild><Button size="sm" variant="quiet"><Database size={14} aria-hidden="true" />Inspect source values</Button></PopoverTrigger>
        <PopoverContent align="end" aria-label={`Source values for ${artifact.playerName}`} className="w-80 overscroll-contain bg-surface text-ink" tabIndex={0} data-testid="inspect-scroll">
          <PopoverTitle>Source values</PopoverTitle><PopoverDescription>Raw values and declared units, exactly as stored. Dime has not verified labels or conclusions.</PopoverDescription>
          <dl className="mt-3 grid grid-cols-[64px_minmax(0,1fr)] gap-2 text-meta"><dt className="text-ink-3">Reference</dt><dd className="break-all">{artifact.sourceRef}</dd><dt className="text-ink-3">Source row</dt><dd>{artifact.sourceRow + 1}</dd><dt className="text-ink-3">Identity</dt><dd className="break-all">{artifact.nameColumn}{artifact.teamColumn && ` · ${artifact.teamColumn}`}</dd></dl>
          <dl className="mt-3 space-y-2 pt-3 text-meta">{artifact.metrics.map((metric, i) => <SourceValueRow key={i} label={metric.label} column={metric.column}>{metric.value === null ? "Not available" : String(metric.value)} · {metric.unit || "Unit not declared"}</SourceValueRow>)}</dl>
          {artifact.sections && <CardSectionSources sections={artifact.sections} />}
        </PopoverContent>
      </Popover>
    </div>
  </div>;
}
