"use client";

import { ArrowUpRightIcon } from "@phosphor-icons/react";
import type { DimeArtifact } from "@/lib/dime-stream";
import { openCapScenarioInWorkbench, openTradeInWorkbench } from "@/lib/workbench-navigation";

export function WorkbenchOpenButton({ artifact }: { artifact: DimeArtifact }) {
  if (artifact.kind === "trade_verdict" && artifact.construction) {
    const construction = artifact.construction;
    return (
      <button
        className="inline-flex items-center gap-1 text-meta text-ink-3 transition-colors hover:text-ink"
        onClick={() => openTradeInWorkbench(construction)}
      >
        Open in war room
        <ArrowUpRightIcon width={14} height={14} aria-hidden="true" />
      </button>
    );
  }
  if (artifact.kind === "cap_summary" && artifact.construction) {
    const construction = artifact.construction;
    return (
      <button
        className="inline-flex items-center gap-1 text-meta text-ink-3 transition-colors hover:text-ink"
        onClick={() => openCapScenarioInWorkbench(construction)}
      >
        Open in cap sheet
        <ArrowUpRightIcon width={14} height={14} aria-hidden="true" />
      </button>
    );
  }
  return null;
}
