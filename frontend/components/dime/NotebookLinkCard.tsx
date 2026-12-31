"use client";

import Link from "next/link";
import { ArrowUpRightIcon, NotebookIcon } from "@phosphor-icons/react";
import { desktopApp } from "@/lib/desktop";
import type { NotebookLinkArtifactPayload } from "@/lib/dime-stream";
import { Button } from "@/components/ds/Button";

export function NotebookLinkCard({ artifact }: { artifact: NotebookLinkArtifactPayload }) {
  return (
    <div className="flex flex-col gap-2 rounded-card border border-line bg-surface px-3 py-2 sm:flex-row sm:items-center sm:gap-3">
      <div className="flex min-w-0 flex-1 items-start gap-3 sm:items-center">
        <NotebookIcon className="mt-0 size-4 shrink-0 text-ink-3 sm:mt-0" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="break-words text-ui font-bold text-ink">{artifact.title}</p>
          <p className="text-meta text-ink-3">Notebook draft. Rerun, edit and {desktopApp ? "export" : "share"} its cells</p>
        </div>
      </div>
      <Button asChild variant="quiet" size="sm" className="ml-4 shrink-0 self-start text-ink-3 hover:text-ink any-pointer-coarse:min-h-11 sm:ml-0 sm:self-auto">
        <Link
          href={`/notebooks?nb=${encodeURIComponent(artifact.object_id)}`}
          onClick={event => {
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
            event.preventDefault();
            window.dispatchEvent(new CustomEvent("dime:navigate", { detail: { nb: artifact.object_id } }));
          }}
        >
          Open notebook
          <ArrowUpRightIcon className="size-3.5" aria-hidden="true" />
        </Link>
      </Button>
    </div>
  );
}
