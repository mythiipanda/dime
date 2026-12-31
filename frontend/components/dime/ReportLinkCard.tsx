"use client";

import Link from "next/link";
import { ArrowUpRightIcon, FileTextIcon } from "@phosphor-icons/react";
import { desktopApp } from "@/lib/desktop";
import type { ReportLinkArtifactPayload } from "@/lib/dime-stream";
import { Button } from "@/components/ds/Button";

export function ReportLinkCard({ artifact }: { artifact: ReportLinkArtifactPayload }) {
  return (
    <div className="flex flex-col gap-2 rounded-card border border-line bg-surface px-3 py-2 sm:flex-row sm:items-center sm:gap-3">
      <div className="flex min-w-0 flex-1 items-start gap-3 sm:items-center">
        <FileTextIcon className="mt-0 size-4 shrink-0 text-ink-3 sm:mt-0" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="break-words text-ui font-bold text-ink">{artifact.title}</p>
          <p className="text-meta text-ink-3">Report draft. Edit, pin and {desktopApp ? "export" : "share"} its sections</p>
        </div>
      </div>
      <Button asChild variant="quiet" size="sm" className="ml-4 shrink-0 self-start text-ink-3 hover:text-ink any-pointer-coarse:min-h-11 sm:ml-0 sm:self-auto">
        <Link href={`/compose?id=${encodeURIComponent(artifact.object_id)}`}>
          Open report
          <ArrowUpRightIcon className="size-3.5" aria-hidden="true" />
        </Link>
      </Button>
    </div>
  );
}
