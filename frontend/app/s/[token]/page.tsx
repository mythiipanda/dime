import type { Metadata } from "next";
import { cookies } from "next/headers";
import { cache } from "react";
import { BACKEND } from "@/lib/chat";
import { loadSharedScenario } from "@/lib/shared";
import { SharedArtifactView, SharedReportView, SharedScenarioNotice, SharedScenarioView, SharedThreadView, SharedTradeView } from "@/components/dime/views/SharedScenarioView";
import { SharedBoardView } from "@/components/dime/views/SharedBoardView";
import { SharedRankedBoardView } from "@/components/dime/views/SharedRankedBoardView";
import { SharedNotebookView } from "@/components/dime/views/SharedNotebookView";
import { SharedComparisonBoardView } from "@/components/dime/views/SharedComparisonBoardView";
import { SharedMatchupDossierView } from "@/components/dime/views/SharedMatchupDossierView";
import { SharedWorkflowTemplateView } from "@/components/dime/views/SharedWorkflowTemplateView";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ token: string }> };

const sharedState = cache(async (token: string) => {
  const origin = process.env.DIME_DESKTOP_ORIGIN;
  if (BACKEND !== "/_dime" || !origin) return loadSharedScenario(BACKEND, token);

  const session = (await cookies()).get("dime_session");
  const api = origin + BACKEND;
  return loadSharedScenario(api, token, (url, init) => {
    if (!session || !String(url).startsWith(api + "/")) throw new Error("Local session unavailable");
    const headers = new Headers(init?.headers);
    headers.set("cookie", `dime_session=${session.value}`);
    return fetch(url, { ...init, headers, redirect: "error" });
  });
});

const OG_DESCRIPTIONS: Record<string, string> = {
  artifact: "A capture-time snapshot from a Dime analysis, pinned to the exact evidence rows it was built from.",
  "cap scenario": "A cap scenario constructed in the Dime workbench, evaluated live against current cap rules.",
  "trade construction": "A trade construction from the Dime workbench, evaluated against current salary-matching rules.",
  "analysis thread": "A snapshot of a Dime analysis thread as it existed when shared.",
  report: "An analyst-composed report from the Dime workbench.",
  board: "A player board from the Dime workbench.",
  notebook: "A SQL and analysis notebook from the Dime workbench.",
  "comparison board": "A durable side-by-side comparison from the Dime workbench.",
  "matchup dossier": "A team-vs-team game-prep dossier composed from warehouse scouting, lineup and shot-zone sources.",
  "workflow template": "A reusable guided-analysis workflow configuration from the Dime workbench.",
};

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { token } = await params;
  const state = await sharedState(token);
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL;
  const defaults: Metadata = {
    robots: { index: false, follow: false },
    referrer: "no-referrer",
  };
  if (state.status === "ok" || state.status === "ok-report" || state.status === "ok-trade" || state.status === "ok-thread" || state.status === "ok-board" || state.status === "ok-ranked-board" || state.status === "ok-notebook" || state.status === "ok-comparison-board" || state.status === "ok-matchup-dossier" || state.status === "ok-workflow-template" || state.status === "ok-artifact" || state.status === "archived") {
    const label = state.status === "ok-report" ? "report" : state.status === "ok-trade" ? "trade construction" : state.status === "ok-thread" ? "analysis thread" : state.status === "ok-board" || state.status === "ok-ranked-board" ? "board" : state.status === "ok-notebook" ? "notebook" : state.status === "ok-comparison-board" ? "comparison board" : state.status === "ok-matchup-dossier" ? "matchup dossier" : state.status === "ok-workflow-template" ? "workflow template" : state.status === "ok-artifact" ? "artifact" : "cap scenario";
    const title = `${state.object.title}, Dime shared ${label}`;
    const description = OG_DESCRIPTIONS[label] ?? "Shared NBA analysis from Dime.";
    return {
      ...defaults,
      title,
      description,
      openGraph: {
        title,
        description,
        type: "article",
        images: siteUrl ? [{ url: new URL("/og-share.png", siteUrl), width: 1200, height: 630, alt: "Dime NBA analyst workbench" }] : undefined,
      },
      twitter: {
        card: "summary_large_image",
        title,
        description,
      },
    };
  }
  return { ...defaults, title: "Dime shared analysis" };
}

export default async function SharedScenarioPage({ params }: Params) {
  const { token } = await params;
  const state = await sharedState(token);
  switch (state.status) {
    case "ok":
      return <SharedScenarioView object={state.object} evaluation={state.evaluation} token={token} />;
    case "ok-report":
      return <SharedReportView object={state.object} token={token} />;
    case "ok-trade":
      return <SharedTradeView object={state.object} evaluation={state.evaluation} token={token} />;
    case "ok-thread":
      return <SharedThreadView object={state.object} transcript={state.transcript} />;
    case "ok-board":
      return <SharedBoardView object={state.object} board={state.board} metrics={state.metrics} pins={state.pins} />;
    case "ok-ranked-board":
      return <SharedRankedBoardView object={state.object} token={token} />;
    case "ok-notebook":
      return <SharedNotebookView object={state.object} token={token} />;
    case "ok-comparison-board":
      return <SharedComparisonBoardView object={state.object} evaluation={state.evaluation} token={token} />;
    case "ok-matchup-dossier":
      return <SharedMatchupDossierView object={state.object} data={state.data} token={token} />;
    case "ok-workflow-template":
      return <SharedWorkflowTemplateView object={state.object} token={token} />;
    case "ok-artifact":
      return <SharedArtifactView object={state.object} artifact={state.artifact} evidence={state.evidence} capturedAt={state.captured_at} unavailable={state.unavailable} token={token} />;
    case "archived":
      return <SharedScenarioNotice tone="archived" kind={state.object.kind} />;
    case "not_found":
      return <SharedScenarioNotice tone="not_found" />;
    case "invalid":
      return <SharedScenarioNotice tone="invalid" />;
    case "unsupported":
      return <SharedScenarioNotice tone="unsupported" />;
    case "unavailable":
      return <SharedScenarioNotice tone="unavailable" />;
  }
}
