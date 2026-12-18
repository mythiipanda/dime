"use client";

import { memoToMarkdown, type MemoArtifactPayload } from "@/lib/dime-stream";
import { EvidenceFootnote } from "@/components/ds/EvidenceFootnote";
import { memoCitationRaw, memoCitationText } from "@/lib/stream/memo-citations";

function fileSlug(title: string): string {
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return slug || "memo";
}

export default function ArtifactMemo({ artifact }: { artifact: MemoArtifactPayload }) {
  const save = (blob: Blob, ext: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${fileSlug(artifact.title)}.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  };
  const downloadMd = () => save(new Blob([memoToMarkdown(artifact)], { type: "text/markdown" }), "md");
  const downloadPdf = async () => {
    const { memoToPdfBlob } = await import("@/lib/stream/memo-pdf");
    save(memoToPdfBlob(artifact), "pdf");
  };
  return <div className="p-3">
    {artifact.subtitle && <p className="mb-4 min-w-0 break-words text-meta text-ink-3 [overflow-wrap:anywhere]">{artifact.subtitle}</p>}
    <div className="flex flex-col gap-3">
      {(artifact.sections ?? []).map((section, i) => <section key={i} className="min-w-0">
        <h3 className="break-words text-body font-bold tracking-tight text-ink">{section.heading}</h3>
        <p className="mt-1.5 whitespace-pre-wrap break-words text-ui leading-relaxed text-ink-2">{section.body}</p>
        {memoCitationText(section.anchors) && (
          <p title={memoCitationRaw(section.anchors)} className="mt-1 break-words text-meta text-ink-3 [overflow-wrap:anywhere]">
            {memoCitationText(section.anchors)}
          </p>
        )}
      </section>)}
    </div>
    <div className="mt-4 flex flex-wrap items-center justify-between gap-2 pt-2">
      <EvidenceFootnote text={artifact.footnote || "Section citations reference queried source rows."} className="min-w-0 flex-1 break-words text-meta text-ink-3" />
      <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
        <button type="button" aria-label={`Download ${artifact.title} as markdown`} onClick={downloadMd} className="text-meta text-ink-3 underline decoration-line underline-offset-2 transition-colors hover:text-ink">markdown</button>
        <button type="button" aria-label={`Download ${artifact.title} as PDF`} onClick={downloadPdf} className="text-meta text-ink-3 underline decoration-line underline-offset-2 transition-colors hover:text-ink">pdf</button>
      </span>
    </div>
  </div>;
}
