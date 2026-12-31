"use client";

import Link from "next/link";
import { CaretRightIcon, FileTextIcon, NotebookIcon, SquaresFourIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ds/Button";
import type { NotebookLinkArtifactPayload, ReportLinkArtifactPayload } from "@/lib/dime-stream";

export function SavedWorkLink({ artifact }: { artifact: NotebookLinkArtifactPayload | ReportLinkArtifactPayload }) {
  const report = artifact.kind === "report_link";
  const dashboard = !report && artifact.dashboard;
  const tab = dashboard ? "dashboards" : "notebooks";
  const label = report ? "Open report" : dashboard ? "Open dashboard" : "Open notebook";
  const Icon = report ? FileTextIcon : dashboard ? SquaresFourIcon : NotebookIcon;
  const id = encodeURIComponent(artifact.object_id);
  return <Button asChild variant="quiet" className="saved-work-link w-full rounded-card border border-line bg-surface py-3 text-left any-pointer-coarse:min-h-11">
    <Link
      href={report ? `/compose?id=${id}` : `/${tab}?nb=${id}`}
      onClick={event => {
        if (report || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
        event.preventDefault();
        window.dispatchEvent(new CustomEvent("dime:navigate", { detail: { nb: artifact.object_id, tab } }));
      }}
    >
      <Icon className="text-ink-2" size={20} aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 text-ui font-medium text-ink [overflow-wrap:anywhere]">{artifact.title}</span>
        <span className="block text-meta font-normal text-ink-2">{label}</span>
      </span>
      <CaretRightIcon className="text-ink-3" size={16} aria-hidden="true" />
    </Link>
  </Button>;
}
