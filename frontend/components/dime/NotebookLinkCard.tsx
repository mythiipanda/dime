"use client";

import Link from "next/link";
import { ArrowUpRight, NotebookText } from "lucide-react";
import type { NotebookLinkArtifactPayload } from "@/lib/dime-stream";

export function NotebookLinkCard({ artifact }: { artifact: NotebookLinkArtifactPayload }) {
  return (
    <div className="flex flex-col gap-2 rounded-control bg-surface px-3 py-2 shadow-hairline sm:flex-row sm:items-center sm:gap-3">
      <NotebookText width={15} height={15} className="shrink-0 text-ink-3" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="break-words text-ui font-bold text-ink">{artifact.title}</p>
        <p className="text-meta text-ink-3">Notebook draft. Rerun, edit and share its cells</p>
      </div>
      <Link
        href={`/notebooks?nb=${encodeURIComponent(artifact.object_id)}`}
        onClick={event => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
          event.preventDefault();
          window.dispatchEvent(new CustomEvent("dime:navigate", { detail: { nb: artifact.object_id } }));
        }}
        className="inline-flex shrink-0 items-center gap-1 text-meta text-ink-3 transition-colors hover:text-ink"
      >
        Open notebook
        <ArrowUpRight width={12} height={12} aria-hidden="true" />
      </Link>
    </div>
  );
}
