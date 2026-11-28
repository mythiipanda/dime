"use client";

import Link from "next/link";
import { ArrowUpRight, FileText } from "lucide-react";
import type { ReportLinkArtifactPayload } from "@/lib/dime-stream";

export function ReportLinkCard({ artifact }: { artifact: ReportLinkArtifactPayload }) {
  return (
    <div className="flex items-center gap-3 rounded-[10px] bg-surface px-4 py-3 shadow-hairline">
      <FileText width={15} height={15} className="shrink-0 text-ink-3" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="text-[11px] uppercase tracking-wide text-ink-3">Report draft compiled</p>
        <p className="truncate text-[13px] font-medium text-ink">{artifact.title}</p>
      </div>
      <Link
        href={`/compose?id=${encodeURIComponent(artifact.object_id)}`}
        className="inline-flex shrink-0 items-center gap-1 text-[12px] text-ink-3 transition-colors hover:text-ink"
      >
        Open in composer
        <ArrowUpRight width={12} height={12} aria-hidden="true" />
      </Link>
    </div>
  );
}
