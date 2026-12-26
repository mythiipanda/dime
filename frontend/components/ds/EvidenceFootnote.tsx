import { QuietDetails } from "@/components/ds/QuietDetails";
import { hasMachineIdentifier, humanizeProvenanceText } from "@/lib/provenance";

type EvidenceFootnoteProps = {
  text: string;
  className?: string;
};

export function EvidenceFootnote({ text, className = "mt-2 break-words text-meta leading-relaxed text-ink-3" }: EvidenceFootnoteProps) {
  const visible = humanizeProvenanceText(text);
  if (!hasMachineIdentifier(text)) return <p className={className}>{visible}</p>;
  return (
    <div className={className}>
      <QuietDetails subtle
        className="mt-0"
        label={<span className="font-normal leading-relaxed text-ink-3">{visible}<span className="sr-only">. Inspect exact source text</span></span>}
      >
        <p className="break-words text-meta leading-relaxed text-ink-3"><span className="font-bold text-ink-2">Exact source text:</span> {text}</p>
      </QuietDetails>
    </div>
  );
}
