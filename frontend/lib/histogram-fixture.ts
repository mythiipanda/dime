import type { HistogramArtifactPayload } from "./dime-stream";

export const histogramFixture: HistogramArtifactPayload = {
  kind: "histogram",
  title: "Illustrative wing scoring distribution",
  subtitle: "Qualified wings · fictional cohort",
  unit: "points per game",
  xLabel: "Points per game bin",
  yLabel: "Players",
  bins: [
    { start: 15, end: 17.5, count: 2 },
    { start: 17.5, end: 20, count: 5 },
    { start: 20, end: 22.5, count: 9 },
    { start: 22.5, end: 25, count: 14 },
    { start: 25, end: 27.5, count: 18 },
    { start: 27.5, end: 30, count: 12 },
    { start: 30, end: 32.5, count: null },
    { start: 32.5, end: 35, count: 5 },
    { start: 35, end: 37.5, count: 0 },
    { start: 37.5, end: 40, count: 2 },
  ],
  footnote: "Fictional values. The 30–32.5 bin is missing, not zero; 35–37.5 is an observed empty bin.",
  provenance: { origin: "undeclared", capability: "Design fixture · no live query", season: "Illustrative season", liveSources: [] },
};

export const histogramEvents: [string, unknown][] = [
  ["status", { text: "Reading illustrative distribution rows" }],
  ["tool_call", { event_id: "fx-histogram", name: "sql_exec", data: { sql: "select scoring bins" } }],
  ["tool_result", { event_id: "fx-histogram", name: "sql_exec", status: "ok", rows: 67, ms: 96 }],
  ["token", { ms: 60, text: "## Histogram fixture\n\n" }],
  ["token", { ms: 60, text: "Fictional players and values. No provider or warehouse call was made.\n" }],
  ["custom_data", { artifacts: [histogramFixture] }],
  ["final_answer", { ms: 300, text: "## Histogram fixture\n\nFictional players and values. No provider or warehouse call was made.", carry: { verification: "unknown", verified_claims: 0, gaps: [] } }],
  ["graph_end", {}],
];
