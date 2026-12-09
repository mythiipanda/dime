"use client";

import Link from "next/link";
import { ArrowUpRight, FileText } from "lucide-react";
import type { ReportLinkArtifactPayload } from "@/lib/dime-stream";

export function ReportLinkCard({ artifact }: { artifact: ReportLinkArtifactPayload }) {
  return (
    <div className="flex flex-col gap-2 rounded-control bg-surface px-3 py-2 shadow-hairline sm:flex-row sm:items-center sm:gap-3">
      <FileText width={15} height={15} className="shrink-0 text-ink-3" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="break-words text-ui font-bold text-ink">{artifact.title}</p>
        <p className="text-meta text-ink-3">Report draft. Edit, pin and share its sections</p>
      </div>
      <Link
        href={`/compose?id=${encodeURIComponent(artifact.object_id)}`}
        className="inline-flex shrink-0 items-center gap-1 text-meta text-ink-3 transition-colors hover:text-ink"
      >
        Open report
        <ArrowUpRight width={12} height={12} aria-hidden="true" />
      </Link>
    </div>
  );
}
