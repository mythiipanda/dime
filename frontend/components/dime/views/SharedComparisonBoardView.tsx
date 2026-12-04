import type { ComparisonBoardPayload, ComparisonEvaluation } from "@/lib/comparison-boards";
import { ComparisonTable } from "./ComparisonTable";
import { SharedFrame } from "./SharedScenarioView";

export type SharedComparisonBoardObject = {
  kind: string;
  title: string;
  payload: ComparisonBoardPayload;
  schema_version: number;
  updated_at: string;
  archived: boolean;
  pinned?: boolean;
  pinned_at?: string;
  newer_exists?: boolean;
};

function sharedDate(value: string): string {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

export function SharedComparisonBoardView({ object, evaluation, token }: { object: SharedComparisonBoardObject; evaluation: ComparisonEvaluation | null; token: string }) {
  const noun = object.payload.entity_type === "player" ? "player comparison" : object.payload.entity_type === "lineup" ? "lineup comparison" : "trade comparison";
  return <SharedFrame label={`shared ${noun}`} fork={{ readToken: token, kind: "comparison_board", payload: object.payload as unknown as Record<string, unknown> }}>
    <div className="mt-6">
      <h1 className="font-head text-[19px] font-semibold tracking-[-0.015em] text-ink">{object.title}</h1>
      <p className="mt-1 text-ui text-ink-3">{object.payload.season} · {object.payload.entities.length} entities · shared {sharedDate(object.updated_at)}</p>
      <p className="mt-3 max-w-2xl text-meta leading-relaxed text-ink-3">Metric rows include units. Missing values stay dashes, and source details appear when the warehouse records them.</p>
    </div>
    <div className="mt-6">
      {evaluation ? <ComparisonTable caption={`${object.title} shared comparison table`} rows={evaluation.rows} entities={evaluation.entities} /> : <div className="rounded-xl bg-surface p-8"><p className="text-ui font-bold text-ink">This comparison cannot be evaluated right now</p><p className="mt-2 text-meta leading-relaxed text-ink-3">The saved comparison is intact, but the warehouse is unavailable. No substitute values are shown.</p></div>}
    </div>
  </SharedFrame>;
}
