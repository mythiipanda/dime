"use client";

import { useState } from "react";
import { forkObject, ObjectRevisionConflict } from "@/lib/objects-client";
import { landCapFork, landTradeFork } from "@/lib/fork-landing";
import { Button } from "@/components/ds/Button";

export function ForkButton({ readToken, kind, payload, sharedVersion }: {
  sharedVersion?: number;
  readToken: string;
  kind: "cap_scenario" | "trade_scenario" | "report" | "ranked_board" | "notebook" | "comparison_board" | "matchup_dossier" | "workflow_template";
  payload: Record<string, unknown>;
}) {
  const [state, setState] = useState<"idle" | "forking" | "changed" | "error">("idle");
  const click = async () => {
    if (state === "forking") return;
    setState("forking");
    try {
      const forked = await forkObject({ read_token: readToken, expected_shared_version_seq: sharedVersion });
      if (kind === "cap_scenario") {
        if (payload.surface === "scenario_simulator") window.location.href = `/?tab=scenarios&object=${encodeURIComponent(forked.object_id)}`;
        else landCapFork(forked.object_id, payload as never);
      } else if (kind === "report") {
        window.location.href = `/compose?id=${encodeURIComponent(forked.object_id)}`;
      } else if (kind === "ranked_board") {
        window.location.href = `/board?id=${encodeURIComponent(forked.object_id)}`;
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
    } catch (error) {
      setState(error instanceof ObjectRevisionConflict ? "changed" : "error");
    }
  };
  if (state === "changed") return <div className="flex flex-wrap items-center gap-3">
    <span role="alert" className="text-ui text-ink">The owner updated this link. Review the new version before copying.</span>
    <Button size="sm" onClick={() => window.location.reload()}>Review new version</Button>
  </div>;
  return (
    <span className="inline-flex flex-col items-end gap-1">
      <Button variant="accent" size="sm" onClick={click} disabled={state === "forking"}>
        {state === "forking" ? "Copying…" : "Make a copy"}
      </Button>
      {state === "error" && (
        <span role="alert" className="text-meta text-red">Couldn’t save a copy. Try again.</span>
      )}
    </span>
  );
}
