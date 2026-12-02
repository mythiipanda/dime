"use client";

import { useState } from "react";
import { forkObject } from "@/lib/objects-client";
import { landCapFork, landTradeFork } from "@/lib/fork-landing";
import { Button } from "@/components/ds/Button";

export function ForkButton({ readToken, kind, payload }: {
  readToken: string;
  kind: "cap_scenario" | "trade_scenario" | "report" | "ranked_board" | "artifact_ref" | "notebook" | "comparison_board" | "matchup_dossier" | "workflow_template";
  payload: Record<string, unknown>;
}) {
  const [state, setState] = useState<"idle" | "forking" | "error">("idle");
  const label = kind === "cap_scenario" ? "Fork this scenario" : kind === "report" ? "Fork this report" : kind === "ranked_board" ? "Fork this board" : kind === "artifact_ref" ? "Fork this artifact" : kind === "notebook" ? "Fork this notebook" : kind === "comparison_board" ? "Fork this comparison" : kind === "matchup_dossier" ? "Fork this dossier" : kind === "workflow_template" ? "Fork this template" : "Fork this trade";
  const click = async () => {
    if (state === "forking") return;
    setState("forking");
    try {
      const forked = await forkObject({ read_token: readToken });
      if (kind === "cap_scenario") {
        landCapFork(forked.object_id, payload as never);
      } else if (kind === "report") {
        window.location.href = `/compose?id=${encodeURIComponent(forked.object_id)}`;
      } else if (kind === "ranked_board") {
        window.location.href = `/board?id=${encodeURIComponent(forked.object_id)}`;
      } else if (kind === "artifact_ref") {
        window.location.href = `/?tab=briefs&artifact=${encodeURIComponent(forked.object_id)}`;
      } else if (kind === "notebook") {
        window.location.href = `/?tab=notebooks&nb=${encodeURIComponent(forked.object_id)}`;
      } else if (kind === "comparison_board") {
        window.location.href = `/?tab=boards&board=cmp-${encodeURIComponent(forked.object_id.replace(/^obj-/, ""))}`;
      } else if (kind === "matchup_dossier") {
        window.location.href = `/?tab=matchups&md=${encodeURIComponent(forked.object_id)}`;
      } else if (kind === "workflow_template") {
        window.location.href = "/?tab=workflows";
      } else {
        landTradeFork(payload as never, forked.object_id);
      }
    } catch {
      setState("error");
    }
  };
  return (
    <span className="inline-flex flex-col items-end gap-1">
      <Button variant="accent" size="sm" onClick={click} disabled={state === "forking"}>
        {state === "forking" ? "Forking…" : label}
      </Button>
      {state === "error" && (
        <span className="text-meta text-red">The fork didn't go through. Your link is unaffected; try again.</span>
      )}
    </span>
  );
}
