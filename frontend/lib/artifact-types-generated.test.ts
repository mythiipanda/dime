import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type {
  ChartArtifactPayload,
  DimeArtifact,
  HistogramArtifactPayload,
  TableArtifactPayload,
  TradeVerdictArtifactPayload,
} from "./stream/types";

test("frontend stream types are generated artifact payload types", () => {
  const table: TableArtifactPayload = {
    kind: "table",
    title: "Generated table",
    columns: [{ key: "pts", label: "PTS", numeric: true }, { key: "trend", label: "Trend", sparkline: true }],
    rows: [[31.4, [20, 24, 28]], [null, [18, 19, 22]]],
  };
  const chart: ChartArtifactPayload = {
    kind: "chart",
    title: "Generated chart",
    series: [{ name: "Points", values: [20, null, 28], valueLabels: ["20", null, 28], tone: "accent", unit: "points" }],
    xLabels: ["G1", "G2", "G3"],
  };
  const verdict: TradeVerdictArtifactPayload = {
    kind: "trade_verdict",
    title: "Generated verdict",
    legal: true,
    teams: [{ team: "BOS", playersOut: [], playersIn: [] }],
    sourceRef: "trade:1",
  };
  const histogram: HistogramArtifactPayload = {
    kind: "histogram",
    title: "Generated distribution",
    bins: [{ start: 0, end: 1, count: 4 }, { start: 1, end: 2, count: null }],
    xLabel: "Points per game",
    yLabel: "Players",
  };
  const artifacts: DimeArtifact[] = [table, chart, histogram, verdict];
  assert.deepEqual(artifacts.map(artifact => artifact.kind), ["table", "chart", "histogram", "trade_verdict"]);
  const streamTypes = readFileSync(new URL("./stream/types.ts", import.meta.url), "utf8");
  assert.equal(streamTypes.includes("export interface TableArtifactPayload"), false);
  assert.match(streamTypes, /from "\.\/artifact-types\.generated";/);
  const generated = readFileSync(new URL("./stream/artifact-types.generated.ts", import.meta.url), "utf8");
  assert.match(generated, /export type DimeArtifact =/);
});
