import { humanDate, humanizeProvenanceText, humanizeSourceName } from "@/lib/provenance";
import { QuietDetails } from "@/components/ds/QuietDetails";

type SourceLineProps = {
  table?: string | null;
  asOf?: string | null;
  extra?: string;
  className?: string;
  subtle?: boolean;
};

export function SourceLine({ table, asOf, extra, className = "", subtle = false }: SourceLineProps) {
  const fresh = humanDate(asOf);
  const label = table ? humanizeSourceName(table) : "Source unknown";
  const detail = extra ? humanizeProvenanceText(extra) : "";
  if (!table) {
    return (
      <p className={`mt-4 pt-3 text-meta text-ink-2 ${className}`}>
        {label}{fresh ? ` · as of ${fresh}` : ""}{detail ? ` · ${detail}` : ""}
      </p>
    );
  }
  return (
    <div className={`mt-4 pt-3 text-meta text-ink-2 ${className}`}>
      <QuietDetails
        subtle={subtle}
        className="mt-0"
        label={<span className="font-normal text-ink-2">{label}{fresh ? ` · as of ${fresh}` : ""}{detail ? ` · ${detail}` : ""}<span className="sr-only">. Inspect exact source</span></span>}
      >
        <dl className="grid grid-cols-[88px_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-meta leading-5">
          <dt className="text-ink-3">Exact source</dt>
          <dd className="break-all text-ink-2">{table}</dd>
          {asOf ? <><dt className="text-ink-3">Source time</dt><dd className="break-all text-ink-2">{asOf}</dd></> : null}
          {extra ? <><dt className="text-ink-3">Detail</dt><dd className="break-all text-ink-2">{extra}</dd></> : null}
        </dl>
      </QuietDetails>
    </div>
  );
}
