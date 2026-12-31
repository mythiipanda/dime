import "./test-dom";
import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { ArtifactBody, artifactToCopyText, artifactDedupeKey, dedupeArtifacts, firstArtifactLocations } from "./components/site/harness/ArtifactsView";
import { rollingAverageValues } from "./components/dime/ArtifactChart";
import { AssistantTurn, LiveTurn } from "./components/shell/ChatView";
import { DimeStream, type DimeArtifact, type StreamSnapshot } from "./lib/dime-stream";
import { assistantMessageFromSnapshot } from "./components/site/harness/types";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

function render(artifact: DimeArtifact): string {
  return renderToStaticMarkup(<ArtifactBody artifact={artifact} />);
}

async function renderClient(node: React.ReactElement): Promise<string> {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(node));
    const deadline = Date.now() + 3000;
    while (host.querySelector('[aria-label="Loading chart"]') && Date.now() < deadline) {
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
    }
    return host.innerHTML;
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
}

type LiveRun = StreamSnapshot & { id: number; startedAt: number };

const ANSWER_TEXT = "QA FIXTURE ONLY: Fixture metric is 12.3.";

function liveProvenance() {
  return {
    capability: "fixture_capability",
    origin: "live",
    warehouse_id: null,
    season: "fixture-season",
    as_of: "2000-01-01",
    live_sources: ["https://fixture.invalid/source"],
  };
}

function warehouseProvenance() {
  return {
    capability: "fixture_capability",
    origin: "warehouse",
    warehouse_id: "fixture-warehouse",
    season: "fixture-season",
    as_of: "2000-01-01",
    live_sources: [],
  };
}

function row(subject: string, provenance?: unknown) {
  return {
    output_id: "fixture-metric",
    display_name: "Fixture metric",
    subject_type: "player",
    subject_id: `fixture-${subject}`,
    subject_display_name: `QA Fixture ${subject}`,
    value: 12.3,
    unit: "points",
    ...(provenance === undefined ? {} : { provenance }),
  };
}

function runOf(frames: [string, unknown][]): LiveRun {
  const stream = new DimeStream();
  for (const [type, data] of frames) stream.handle(type, data);
  stream.finish();
  return { id: 1, startedAt: 0, ...stream.snapshot() };
}

function persistedAnswer(run: LiveRun): string {
  return renderToStaticMarkup(
    <AssistantTurn
      message={assistantMessageFromSnapshot(run, "")}
      prefix="turn-test-"
      thread="t"
      onFollowUp={() => {}}
    />,
  );
}

function liveAnswer(run: LiveRun): string {
  return renderToStaticMarkup(<LiveTurn live={run} thread="t" commitIndex={1} />);
}

function persistedAnswerClient(run: LiveRun): Promise<string> {
  return renderClient(
    <AssistantTurn
      message={assistantMessageFromSnapshot(run, "")}
      prefix="turn-test-"
      thread="t"
      onFollowUp={() => {}}
    />,
  );
}

function liveAnswerClient(run: LiveRun): Promise<string> {
  return renderClient(<LiveTurn live={run} thread="t" commitIndex={1} />);
}

const CHECKMARK_PATH = "M20 6L9 17l-5-5";

const STATIC_DEMO_ROWS = ["Reading flavor briefs", "Scanning supplier lists", "Comparing tasting notes", "Writing the scoop report"];

function statusRun(finished: boolean): LiveRun {
  const run = runOf([
    ["node_update", { node: "entry", status: "running" }],
    ["node_update", { node: "tools", status: "running" }],
    ["node_update", { node: "analytics", status: "running" }],
    ["final_answer", { text: ANSWER_TEXT, carry: PARTIAL_CARRY }],
    ["graph_end", {}],
  ]);
  return finished ? run : { ...run, done: false };
}

test("a running live stream shows one plain-language phase line and no checkmark rows", async () => {
  const run = statusRun(false);
  assert.equal(run.thinking.length, 3);
  const html = await liveAnswerClient(run);
  for (const row of STATIC_DEMO_ROWS) {
    assert.ok(!html.includes(row), html);
  }
  assert.ok(!html.includes(CHECKMARK_PATH), html);
  assert.ok(html.includes("Checking the numbers"), html);
  assert.ok(!html.includes("shimmer-text"), html);
  assert.ok(html.includes(ANSWER_TEXT), html);
});

test("a finished stream settles without shimmer or live-only chrome", async () => {
  const run = statusRun(true);
  const html = await persistedAnswerClient(run);
  for (const row of STATIC_DEMO_ROWS) {
    assert.ok(!html.includes(row), html);
  }
  assert.ok(!html.includes("shimmer-text"), html);
  assert.ok(!html.includes("Thought for"), html);
  assert.ok(html.includes(ANSWER_TEXT), html);
});

test("the live stream view renders the streaming anatomy while busy", async () => {
  const run = statusRun(false);
  const html = await liveAnswerClient(run);
  assert.ok(!html.includes("shimmer-text"), html);
  assert.ok(html.includes("Checking the numbers"), html);
  assert.ok(html.includes("stream-caret"), html);
  assert.ok(html.includes(ANSWER_TEXT), html);
});

test("live reasoning settles once answer text starts", () => {
  const reasoningOnly = { ...runOf([["reasoning", { text: "checking the season rows" }]]), done: false };
  const streamingHtml = liveAnswer(reasoningOnly);
  assert.ok(streamingHtml.includes("reasoning-trace-stream"), streamingHtml);
  assert.doesNotMatch(streamingHtml, /stream-caret/);
  assert.ok(!streamingHtml.includes("reasoning-trace-summary"), streamingHtml);
  const answering = { ...runOf([["reasoning", { text: "checking the season rows" }], ["token", { text: "The answer starts." }]]), done: false };
  const answeringHtml = liveAnswer(answering);
  assert.ok(answeringHtml.includes("reasoning-trace-summary"), answeringHtml);
  assert.ok(!answeringHtml.includes("reasoning-trace-stream"), answeringHtml);
});

function bothAnswers(run: LiveRun): string {
  return `${persistedAnswer(run)}${liveAnswer(run)}`;
}

test("streamed chart artifacts render a chart", async () => {
  const html = await renderClient(<ArtifactBody artifact={{
    kind: "chart",
    title: "Scoring trend",
    series: [
      { name: "Gilgeous-Alexander", values: [24, 31, 28] },
      { name: "Doncic", values: [27, 25, 30] },
    ],
    footnote: "points per game",
  }} />);
  assert.ok(html.includes("recharts-responsive-container"), html.slice(0, 120));
  assert.ok(html.includes("Chart data"), html);
  assert.match(html, />24</);
  assert.ok(html.includes("Gilgeous-Alexander"), html);
});

test("streamed chart artifacts render custom unit and xLabels", async () => {
  const html = await renderClient(<ArtifactBody artifact={{
    kind: "chart",
    title: "Net Rating Trend",
    series: [
      { name: "Thunder", values: [8, 11, 14], tone: "ink" },
      { name: "Celtics", values: [10, 9, 12], tone: "muted" },
    ],
    unit: "NetRtg",
    xLabels: ["Oct", "Nov", "Dec"],
  }} />);
  assert.ok(html.includes("recharts-responsive-container"), html.slice(0, 120));
  assert.match(html, />14</);
  assert.ok(html.includes("NetRtg"), html);
  assert.ok(html.includes("Oct"), html);
  assert.ok(html.includes("Nov"), html);
  assert.ok(html.includes("Dec"), html);
});

test("streamed bar charts render marks, annotations and axis labels", async () => {
  const html = await renderClient(<ArtifactBody artifact={{
    kind: "chart",
    title: "Five spots clear a full max slot",
    variant: "bar",
    unit: "$M",
    xLabels: ["DET", "CHI", "ORL"],
    xLabel: "Practical cap space",
    series: [{ name: "2026 practical space", values: [74.2, 63.1, 54.6], tone: "accent" }],
    marks: [{ value: 54.45, label: "Max-slot threshold" }],
    annotations: [{ index: 2, text: "ORL is the last team that clears a full max" }],
    labelValues: true,
  }} />);
  assert.ok(html.includes("recharts-responsive-container"), html.slice(0, 120));
  assert.ok(html.includes("ORL is the last team that clears a full max"), html);
});

test("streamed shot chart artifacts render a court", () => {
  const html = render({
    kind: "shot_chart",
    title: "Shot chart",
    zones: [
      { x: 50, y: 12, att: 142, pct: 71 },
      { x: 32, y: 22, att: 88, pct: 52 },
    ],
    footnote: "Source: silver_shotchart",
  });
  assert.ok(html.includes("<svg"), html.slice(0, 120));
  assert.ok(html.includes("Source: silver_shotchart"), html);
});

test("streamed shot chart artifacts support court feet coordinates", () => {
  const html = render({
    kind: "shot_chart",
    title: "Shot diet feet coordinates",
    zones: [
      { x: 0, y: 0, att: 250, pct: 68 },
      { x: -22, y: 0, att: 40, pct: 42 },
      { x: 22, y: 0, att: 35, pct: 40 },
      { x: 0, y: 25, att: 180, pct: 38 },
    ],
  });
  assert.ok(html.includes("<svg"), html.slice(0, 120));
  assert.ok(html.includes('cx="250"'), html);
});

test("streamed shot chart artifacts encode league delta direction in hue without red-green data coloring and show makes", () => {
  const html = render({
    kind: "shot_chart",
    title: "Zone efficiency",
    zones: [
      { x: 0, y: 2, att: 120, pct: 64, makes: 77, delta: 5.2, label: "rim-C" },
      { x: 22, y: 4, att: 60, pct: 30, makes: 18, delta: -6.1, label: "corner_3-R" },
      { x: -14, y: 20, att: 45, pct: 40 },
    ],
  });
  assert.equal(html.includes("var(--green)"), false, html);
  assert.equal(html.includes("var(--red)"), false, html);
  assert.ok(html.includes("color-mix(in oklch, var(--accent)"), html);
  assert.ok(html.includes("color-mix(in oklch, var(--orange)"), html);
  assert.ok(html.includes("above league"), html);
  assert.ok(html.includes("77/120"), html);
  assert.ok(html.includes("+5.2 pp"), html);
  assert.ok(html.includes("−6.1 pp"), html);
  assert.ok(html.includes("below league"), html);
  assert.ok(html.includes("attempts"), html);
});

test("chart and shot artifacts with no data render nothing", () => {
  assert.equal(
    render({ kind: "chart", title: "empty", series: [] }),
    "",
  );
  assert.equal(
    render({ kind: "shot_chart", title: "empty", zones: [] }),
    "",
  );
  assert.equal(
    render({ kind: "scatter", title: "empty", xLabel: "TS%", yLabel: "USG%", points: [] }),
    "",
  );
  assert.equal(
    render({ kind: "timeline", title: "empty", events: [] }),
    "",
  );
});

test("streamed scatter artifacts expose the chart frame and full point data", async () => {
  const html = await renderClient(<ArtifactBody artifact={{
    kind: "scatter",
    title: "Efficiency vs Volume",
    xLabel: "True Shooting %",
    yLabel: "Usage %",
    xMid: 58.0,
    yMid: 20.0,
    footnote: "Minimum 500 minutes",
    points: [
      { label: "Nikola Jokic", x: 65.0, y: 28.5, highlight: true },
      { label: "Shai Gilgeous-Alexander", x: 63.6, y: 32.0, highlight: true },
      { label: "Role Player", x: 54.0, y: 15.0 },
    ],
  }} />);
  assert.ok(html.includes("recharts-responsive-container"), html.slice(0, 180));
  assert.ok(html.includes("Highlighted"), html);
  assert.ok(html.includes("Chart data"), html);
  assert.ok(html.includes("Nikola Jokic"), html);
  assert.ok(html.includes("Shai Gilgeous-Alexander"), html);
  assert.ok(html.includes("True Shooting %"), html);
  assert.ok(html.includes("Usage %"), html);
  assert.ok(html.includes("Minimum 500 minutes"), html);
});


test("timeline artifacts expose exact event enumeration, metric annotations and CSV copy", () => {
  const artifact: DimeArtifact = {
    kind: "timeline",
    title: "Every 40+ point, 5+ block game since 2020",
    xLabel: "Game date",
    yLabel: "Points",
    footnote: "Regular season; complete enumeration of 2 games.",
    events: [
      { date: "2022-11-13", label: "Joel Embiid", value: 59, valueLabel: "59 pts · 7 blk", detail: "PHI vs UTA", highlight: true },
      { date: "2024-01-26", label: "Victor Wembanyama", value: 41, valueLabel: "41 pts · 6 blk", detail: "SAS vs POR" },
    ],
  };
  const html = render(artifact);
  assert.ok(html.includes("Game date"), html);
  assert.ok(html.includes("Joel Embiid"), html);
  assert.ok(html.includes("59 pts · 7 blk"), html);
  assert.ok(html.includes("Victor Wembanyama"), html);
  assert.ok(html.includes("View event data"), html);
  assert.ok(html.includes("complete enumeration"), html);
  const csv = artifactToCopyText(artifact);
  assert.ok(csv.startsWith("Date,Player,Metric,Detail"), csv);
  assert.ok(csv.includes("2022-11-13,Joel Embiid,59 pts · 7 blk,PHI vs UTA"), csv);
  assert.ok(csv.includes("2024-01-26,Victor Wembanyama"), csv);
});

test("table and compare artifacts still render their rows", () => {
  const table = render({
    kind: "table",
    title: "Verified numbers",
    columns: [{ key: "metric", label: "Metric" }],
    rows: [["Wins", "OKC"]],
  });
  assert.ok(table.includes("Wins"), table);

  const compare = render({
    kind: "compare",
    title: "Head-to-head",
    aName: "SGA",
    bName: "Luka",
    rows: [{ label: "PPG", a: 31.2, b: 28.4 }],
  });
  assert.ok(compare.includes("SGA"), compare);
  assert.ok(compare.includes("Luka"), compare);
});

const PARTIAL_CARRY = {
  run_id: "run-fixture",
  verification: "partial",
  verified_claims: 0,
  gaps: [{ kind: "fixture-gap", blocks: [] }],
};

const PASS_CARRY = { run_id: "run-fixture", verification: "pass", verified_claims: 1, gaps: [] };

function answerFrames(tables: unknown[], carry: unknown, artifacts: unknown[] = []): [string, unknown][] {
  return [
    ["custom_data", { node: "analytics", tables, artifacts, unverified_numbers: [] }],
    ["final_answer", { text: ANSWER_TEXT, carry }],
    ["graph_end", {}],
  ];
}

test("live evidence is disclosed with its sources, season and as-of date", () => {
  const run = runOf(answerFrames([row("A", liveProvenance())], PARTIAL_CARRY));
  for (const html of [persistedAnswer(run)]) {
    assert.ok(html.includes(ANSWER_TEXT), html);
    assert.ok(!/Verified numbers/i.test(html), html);
    assert.ok(!/dime warehouse/i.test(html), html);
    assert.match(html, /live/i);
    assert.ok(html.includes("fixture-season"), html);
    assert.ok(html.includes("2000-01-01"), html);
    assert.ok(html.includes('href="https://fixture.invalid/source"'), html);
    assert.match(html, /partial/i);
    assert.match(html, /0 verified claims/);
    assert.ok(html.includes("fixture-gap"), html);
  }
});

test("every stream artifact offers accessible provenance inspection", () => {
  const run = runOf(answerFrames([row("A", liveProvenance())], PARTIAL_CARRY));
  for (const html of [persistedAnswer(run), liveAnswer(run)]) {
    assert.match(html, /<details/, html);
    assert.match(html, /<summary[^>]*>[\s\S]{0,600}?([Ss]ources|[Pp]rovenance|[Cc]itation)[\s\S]{0,100}?<\/summary>/, html);
  }
});

test("declared warehouse evidence with a passing carry is disclosed as verified", () => {
  const run = runOf(answerFrames([row("A", warehouseProvenance())], PASS_CARRY));
  for (const html of [persistedAnswer(run)]) {
    assert.ok(!/Verified numbers/i.test(html), html);
    assert.match(html, /Verified/, html);
    assert.match(html, /warehouse/, html);
    assert.ok(html.includes("fixture-warehouse"), html);
  }
});

test("warehouse evidence with a partial carry is never disclosed as verified", () => {
  const run = runOf(answerFrames([row("A", warehouseProvenance())], PARTIAL_CARRY));
  for (const html of [persistedAnswer(run)]) {
    assert.ok(!/Verified numbers/i.test(html), html);
    assert.match(html, /partial/i);
    assert.match(html, /0 verified claims/);
    assert.ok(html.includes("fixture-gap"), html);
  }
});

test("a mixed live and warehouse answer stays mixed", () => {
  const run = runOf(
    answerFrames([row("A", liveProvenance()), row("B", warehouseProvenance())], PARTIAL_CARRY),
  );
  for (const html of [persistedAnswer(run), liveAnswer(run)]) {
    assert.ok(!/Verified numbers/i.test(html), html);
    assert.match(html, /mixed/i);
    assert.ok(html.includes('href="https://fixture.invalid/source"'), html);
    assert.ok(html.includes("2000-01-01"), html);
  }
});

test("undeclared evidence is disclosed as undeclared, not as a warehouse", () => {
  const run = runOf(answerFrames([row("A")], undefined));
  for (const html of [persistedAnswer(run), liveAnswer(run)]) {
    assert.ok(!/Verified numbers/i.test(html), html);
    assert.ok(!/dime warehouse/i.test(html), html);
    assert.match(html, /unknown|undeclared|not declared|not reported/i);
  }
});

test("malformed provenance never renders an unsafe source link", () => {
  const run = runOf(
    answerFrames(
      [
        row("A", {
          origin: "warehouse",
          warehouse_id: 42,
          season: [],
          as_of: {},
          live_sources: ["javascript:alert(1)", "https://fixture.invalid/safe"],
        }),
      ],
      { verification: "pass", verified_claims: -1, gaps: "bad" },
    ),
  );
  for (const html of [persistedAnswer(run), liveAnswer(run)]) {
    assert.ok(!/javascript:/i.test(html), html);
    assert.ok(!/data:/i.test(html), html);
    assert.ok(html.includes('href="https://fixture.invalid/safe"'), html);
    assert.ok(!/Verified numbers/i.test(html), html);
    assert.ok(!/dime warehouse/i.test(html), html);
    assert.ok(!html.includes("[]"), html);
    assert.ok(!html.includes("[object Object]"), html);
  }
});

test("a resolved artifact keeps its provenance through the answer", () => {
  const run = runOf(
    answerFrames([], PARTIAL_CARRY, [
      {
        kind: "chart",
        title: "QA FIXTURE resolved chart",
        series: [{ name: "QA Fixture A", values: [12.3] }],
        provenance: liveProvenance(),
      },
    ]),
  );
  for (const html of [persistedAnswer(run)]) {
    assert.ok(!/Verified numbers/i.test(html), html);
    assert.ok(!/dime warehouse/i.test(html), html);
    assert.match(html, /live/i);
    assert.ok(html.includes("fixture-season"), html);
    assert.ok(html.includes("2000-01-01"), html);
    assert.ok(html.includes('href="https://fixture.invalid/source"'), html);
    assert.match(html, /partial/i);
    assert.match(html, /0 verified claims/);
    assert.ok(html.includes("fixture-gap"), html);
  }
});

test("a warehouse-resolved artifact displays warehouse provenance instead of source not declared", () => {
  const run = runOf(
    answerFrames([], PASS_CARRY, [
      {
        kind: "chart",
        title: "QA FIXTURE warehouse chart",
        series: [{ name: "QA Fixture A", values: [12.3] }],
        provenance: {
          capability: "sql_exec",
          origin: "warehouse",
          warehouse_id: "fixture-team-warehouse",
          dataset: "warehouse",
          season: "2026-27",
          as_of: "2026-06-18",
          sql: "SELECT team_name, wins FROM fixture_team",
          live_sources: [],
        },
      },
    ]),
  );
  for (const html of [persistedAnswer(run), liveAnswer(run)]) {
    assert.match(html, /warehouse/i, html);
    assert.ok(html.includes("fixture-team-warehouse"), html);
    assert.ok(html.includes("2026-27"), html);
    assert.ok(html.includes("2026-06-18"), html);
    assert.ok(!/source not declared/i.test(html), html);
  }
});

test("a resolved artifact with no provenance is disclosed as undeclared", () => {
  const run = runOf(
    answerFrames([], PASS_CARRY, [
      {
        kind: "chart",
        title: "QA FIXTURE resolved chart",
        series: [{ name: "QA Fixture A", values: [12.3] }],
      },
    ]),
  );
  for (const html of [persistedAnswer(run), liveAnswer(run)]) {
    assert.ok(!/Verified numbers/i.test(html), html);
    assert.ok(!/dime warehouse/i.test(html), html);
    assert.match(html, /unknown|undeclared|not declared|not verified/i);
  }
});

test("an answer with no evidence and no carry shows no verification note", () => {
  const run = runOf([["final_answer", { text: ANSWER_TEXT }]]);
  for (const html of [persistedAnswer(run), liveAnswer(run)]) {
    assert.ok(!/<details/.test(html), html);
    assert.ok(!/Verification/.test(html), html);
  }
});

test("a typed failure still renders alongside provenance and a partial carry", () => {
  const run = runOf([
    ...answerFrames([row("A", liveProvenance())], PARTIAL_CARRY),
    ["failure", { kind: "quota", message: "quota exhausted" }],
    ["error", { message: "Unable to complete this run." }],
  ]);
  const html = persistedAnswer(run);
  assert.match(html, /usage limit/i);
  assert.ok(html.includes("fixture-gap"), html);
  assert.ok(html.includes('href="https://fixture.invalid/source"'), html);
  assert.ok(!/Verified numbers/i.test(html), html);
  assert.ok(!/dime warehouse/i.test(html), html);
});

test("two rows with different provenance render both seasons, dates and capabilities", () => {
  const run = runOf(
    answerFrames(
      [
        row("A", liveProvenance()),
        row("B", {
          ...warehouseProvenance(),
          capability: "fixture_capability_2",
          warehouse_id: "fixture-warehouse-2",
          season: "fixture-season-2",
          as_of: "2001-02-03",
        }),
      ],
      PARTIAL_CARRY,
    ),
  );
  for (const html of [persistedAnswer(run), liveAnswer(run)]) {
    assert.match(html, /<summary[^>]*>[\s\S]{0,600}?([Ss]ources|[Pp]rovenance|[Cc]itation)[\s\S]{0,100}?<\/summary>/, html);
    assert.ok(html.includes("QA Fixture A"), html);
    assert.ok(html.includes("QA Fixture B"), html);
    assert.ok(html.includes("fixture-season"), html);
    assert.ok(html.includes("fixture-season-2"), html);
    assert.ok(html.includes("2000-01-01"), html);
    assert.ok(html.includes("2001-02-03"), html);
    assert.ok(html.includes("fixture capability"), html);
    assert.ok(html.includes("fixture capability 2"), html);
    assert.ok(html.includes("fixture-warehouse-2"), html);
    assert.ok(!/>Verified</.test(html), html);
  }
});

test("an unknown provenance artifact blocks a verified claim and stays inspectable", () => {
  const run = runOf(
    answerFrames(
      [row("A", warehouseProvenance())],
      PASS_CARRY,
      [
        {
          kind: "chart",
          title: "QA FIXTURE unknown provenance chart",
          series: [{ name: "QA Fixture A", values: [12.3] }],
        },
      ],
    ),
  );
  for (const html of [persistedAnswer(run)]) {
    assert.ok(!/>Verified</.test(html), html);
    assert.match(html, /not declared/i, html);
    assert.match(html, /partly undeclared/i, html);
    assert.ok(html.includes("QA FIXTURE unknown provenance chart"), html);
    assert.equal((html.match(/<summary[^>]*>[\s\S]{0,600}?Provenance[\s\S]{0,100}?<\/summary>/g) ?? []).length, 2, html);
  }
});

test("a malformed gap report is never disclosed as verified", () => {
  const run = runOf(
    answerFrames([row("A", warehouseProvenance())], {
      verification: "pass",
      verified_claims: 1,
      gaps: "invalid",
    }),
  );
  const html = bothAnswers(run);
  assert.ok(!/>Verified</.test(html), html);
  assert.match(html, /gap report could not be read/i, html);
  assert.ok(!html.includes("[]"), html);
});

test("one malformed gap entry is never disclosed as a complete gap report", () => {
  const run = runOf(
    answerFrames([row("A", warehouseProvenance())], {
      verification: "pass",
      verified_claims: 1,
      gaps: [{ kind: "fixture-gap", blocks: ["second_metric"] }, { blocks: [] }],
    }),
  );
  const html = bothAnswers(run);
  assert.ok(!/>Verified</.test(html), html);
  assert.match(html, /gap report could not be read/i, html);
  assert.ok(html.includes("fixture-gap"), html);
});

test("an unreported verification status never claims the run passed", () => {
  const run = runOf(
    answerFrames([row("A", warehouseProvenance())], {
      verification: "unknown",
      verified_claims: 1,
      gaps: [],
    }),
  );
  const html = bothAnswers(run);
  assert.ok(!/>Verified</.test(html), html);
  assert.ok(!html.includes("The run reported a pass"), html);
  assert.match(html, /did not report a verification status/i, html);
  assert.match(html, /Verification status: not reported/, html);
});

test("zero verified claims never headline as partly verified", () => {
  const run = runOf(answerFrames([row("A", warehouseProvenance())], PARTIAL_CARRY));
  const html = bothAnswers(run);
  assert.ok(!/>Verified</.test(html), html);
  assert.ok(!/>Partially verified</.test(html), html);
  assert.match(html, />No verified claims</, html);
  assert.match(html, /Verification status: partial/, html);
  assert.match(html, /0 verified claims/, html);
  assert.ok(html.includes("fixture-gap"), html);
});

test("a gap ledger renders as human-wording disclosure, not as enum kinds", () => {
  const run = runOf(
    answerFrames([row("A", warehouseProvenance())], {
      run_id: "run-fixture",
      verification: "partial",
      verified_claims: 1,
      gaps: [
        { kind: "missing_evidence", blocks: ["requirement:req_season_series"] },
        { kind: "source_conflict", blocks: [] },
        { kind: "fixture-gap", blocks: [] },
      ],
    }),
  );
  for (const html of [persistedAnswer(run)]) {
    assert.match(html, /What this answer could not confirm/, html);
    assert.ok(
      html.includes("Some of what you asked for isn&#x27;t backed by data."),
      html,
    );
    assert.ok(
      html.includes("The sources behind this disagree with each other."),
      html,
    );
    assert.ok(
      html.includes("Part of this answer could not be fully verified."),
      html,
    );
    assert.ok(html.includes('data-gap-kind="missing_evidence"'), html);
    assert.ok(html.includes('data-gap-kind="source_conflict"'), html);
    assert.ok(html.includes('data-gap-kind="fixture-gap"'), html);
    const withoutAttributes = html.replace(/data-gap-kind="[^"]*"/g, "");
    assert.ok(!withoutAttributes.includes("missing_evidence"), withoutAttributes);
    assert.ok(!withoutAttributes.includes("source_conflict"), withoutAttributes);
    assert.ok(!/>Gap: /.test(html), html);
  }
});

test("backend gap block ids never reach the visible answer text", () => {
  const run = runOf(
    answerFrames([row("A", warehouseProvenance())], {
      run_id: "run-fixture",
      verification: "partial",
      verified_claims: 1,
      gaps: [
        { kind: "missing_evidence", blocks: ["requirement:req_season_series"] },
        { kind: "fixture-gap", blocks: ["claim:17", "requirement:req_head_to_head"] },
      ],
    }),
  );
  for (const html of [persistedAnswer(run)]) {
    assert.match(html, /What this answer could not confirm/, html);
    assert.ok(
      html.includes("Some of what you asked for isn&#x27;t backed by data."),
      html,
    );
    assert.ok(html.includes("Part of this answer could not be fully verified."), html);
    const visible = html.replace(/<[^>]*>/g, "");
    for (const block of [
      "requirement:req_season_series",
      "requirement:req_head_to_head",
      "claim:17",
    ]) {
      assert.ok(!visible.includes(block), `${block} reached the visible copy`);
    }
  }
});

test("an unreadable gap report is never shown as gap wording", () => {
  const run = runOf(
    answerFrames([row("A", warehouseProvenance())], {
      verification: "pass",
      verified_claims: 1,
      gaps: "invalid",
    }),
  );
  for (const html of [persistedAnswer(run)]) {
    assert.match(html, /gap report could not be read/i, html);
    assert.ok(!/What this answer could not confirm/.test(html), html);
  }
});

function idProvenance() {
  return {
    capability: "fixture_capability",
    origin: "live",
    warehouse_id: null,
    season: "fixture-season",
    as_of: "2000-01-01",
    live_sources: ["nba_api", "espn"],
  };
}

function mixedIdProvenance() {
  return {
    capability: "fixture_capability",
    origin: "mixed",
    warehouse_id: "fixture-warehouse",
    season: "fixture-season",
    as_of: "2000-01-01",
    live_sources: ["basketball_reference"],
  };
}

function interruptedRun(frames: [string, unknown][], transport: string | null): LiveRun {
  const stream = new DimeStream();
  for (const [type, data] of frames) stream.handle(type, data);
  if (transport !== null) stream.fail("connection", transport);
  stream.finish();
  return { id: 1, startedAt: 0, ...stream.snapshot() };
}

test("enum source ids render as human source names without links", () => {
  const run = runOf(answerFrames([row("A", idProvenance())], PARTIAL_CARRY));
  for (const html of [persistedAnswer(run), liveAnswer(run)]) {
    assert.ok(html.includes("NBA statistics feed"), html);
    assert.ok(html.includes("ESPN"), html);
    assert.ok(!html.includes('href="nba_api"'), html);
    assert.ok(!html.includes('href="espn"'), html);
    assert.match(html, /live/i);
    assert.ok(!/dime warehouse/i.test(html), html);
  }
});

test("a mixed warehouse id with enum ids stays mixed", () => {
  const run = runOf(answerFrames([row("A", mixedIdProvenance())], PARTIAL_CARRY));
  for (const html of [persistedAnswer(run), liveAnswer(run)]) {
    assert.match(html, /mixed/i);
    assert.ok(html.includes("Basketball Reference"), html);
    assert.ok(!html.includes('href="basketball_reference"'), html);
    assert.ok(html.includes("fixture-warehouse"), html);
    assert.ok(!/partly undeclared/i.test(html), html);
  }
});

test("a typed quota failure then an EOF keeps text artifacts carry and quota", () => {
  const run = interruptedRun(
    [
      ["custom_data", { node: "analytics", tables: [row("A", idProvenance())], artifacts: [] }],
      ["final_answer", { text: ANSWER_TEXT, carry: PARTIAL_CARRY }],
      ["failure", { kind: "quota", message: "quota exhausted" }],
    ],
    "Connection to the backend ended before the run completed. Try again.",
  );
  const msg = assistantMessageFromSnapshot(run, "Connection to the backend ended before the run completed. Try again.");
  assert.equal(msg.text, ANSWER_TEXT);
  assert.equal(msg.artifacts.length, 1);
  assert.deepEqual(msg.failure, { kind: "quota", message: "quota exhausted" });
  assert.deepEqual(msg.carry?.gaps, [{ kind: "fixture-gap", blocks: [] }]);
  const html = persistedAnswer({ ...run });
  assert.ok(html.includes(ANSWER_TEXT), html);
  assert.match(html, /usage limit/i);
  assert.ok(!/connection to Dime did not complete/i.test(html), html);
  assert.ok(html.includes("NBA statistics feed"), html);
  assert.ok(html.includes("fixture-gap"), html);
});

test("an untyped interruption keeps text artifacts carry with a connection failure", () => {
  const run = interruptedRun(
    [
      ["custom_data", { node: "analytics", tables: [row("A", idProvenance())], artifacts: [] }],
      ["final_answer", { text: ANSWER_TEXT, carry: PARTIAL_CARRY }],
    ],
    "socket closed",
  );
  const msg = assistantMessageFromSnapshot(run, "socket closed");
  assert.equal(msg.text, ANSWER_TEXT);
  assert.equal(msg.artifacts.length, 1);
  assert.deepEqual(msg.failure, { kind: "connection", message: "socket closed" });
  const html = persistedAnswer({ ...run, failed: msg.failure });
  assert.ok(html.includes(ANSWER_TEXT), html);
  assert.match(html, /connection to Dime did not complete/i);
  assert.ok(html.includes("fixture-gap"), html);
});

test("a normal graph_end keeps text artifacts carry with no failure", () => {
  const run = runOf(answerFrames([row("A", idProvenance())], PARTIAL_CARRY));
  const msg = assistantMessageFromSnapshot(run, "");
  assert.equal(msg.text, ANSWER_TEXT);
  assert.equal(msg.artifacts.length, 1);
  assert.equal(msg.failure, null);
  assert.equal(msg.carry?.verifiedClaims, 0);
  const html = persistedAnswer(run);
  assert.ok(html.includes(ANSWER_TEXT), html);
  assert.ok(!/connection to Dime did not complete/i.test(html), html);
  assert.ok(!/usage limit/i.test(html), html);
});

test("artifactToCopyText formats table artifacts as CSV with proper header and escaped cells", () => {
  const tableArtifact: DimeArtifact = {
    kind: "table",
    title: "League leaders",
    columns: [
      { key: "player", label: "Player" },
      { key: "team", label: "Team" },
      { key: "notes", label: "" },
      { key: "ppg", label: "PPG", numeric: true },
    ],
    rows: [
      ["Shai Gilgeous-Alexander", "OKC", "MVP candidate, elite scorer", 31.1],
      ['Luka "Magic" Doncic', "DAL\nTexas", '30+ ppg, "clutch"', 33.9],
    ],
  };

  const csv = artifactToCopyText(tableArtifact);
  assert.equal(
    csv,
    'Player,Team,notes,PPG\nShai Gilgeous-Alexander,OKC,"MVP candidate, elite scorer",31.1\n"Luka ""Magic"" Doncic","DAL\nTexas","30+ ppg, ""clutch""",33.9',
  );
});

test("artifactToCopyText protects spreadsheet headers and text without changing negative numbers", () => {
  const csv = artifactToCopyText({
    kind: "table", title: "Adjustments",
    columns: [{ key: "player", label: "@Player" }, { key: "delta", label: "Delta" }],
    rows: [[" =1+2", -12.345678], ["+reserve", "-12.3"], ["\uFEFF@pending", 0]],
  });
  assert.equal(csv, "'@Player,Delta\n' =1+2,-12.345678\n'+reserve,'-12.3\n'\uFEFF@pending,0");
});

test("artifactToCopyText keeps card sections and shot zone context", () => {
  const card: DimeArtifact = {
    kind: "team_card", title: "Card", teamName: "OKC", sourceRef: "standings", sourceRow: 0, nameColumn: "team",
    metrics: [{ column: "wins", label: "Wins", value: 41, unit: "games" }],
    sections: [
      { label: "Payroll", sourceRef: "cap", sourceRow: 1,
        fields: [{ column: "apron", label: "Apron status", value: "below first apron" }],
        metrics: [{ column: "payroll", label: "Payroll", value: 172, unit: "$M" }] },
    ],
  } as unknown as DimeArtifact;
  const csv = artifactToCopyText(card);
  assert.ok(csv.startsWith("Section,Player,Team,Metric,Value,Unit,Source,Row,Column"), csv);
  assert.ok(csv.includes(",OKC,,Wins,41,games,standings,0,wins"), csv);
  assert.ok(csv.includes("Payroll,OKC,,Apron status,below first apron,,cap,1,apron"), csv);
  assert.ok(csv.includes("Payroll,OKC,,Payroll,172,$M,cap,1,payroll"), csv);

  const shot: DimeArtifact = {
    kind: "shot_chart", title: "Zones", zones: [{ x: 0, y: 0, att: 120, makes: 79, pct: 65.8, label: "Rim", delta: 3.1 }],
  };
  const shotCsv = artifactToCopyText(shot);
  assert.ok(shotCsv.startsWith("Zone,X,Y,Attempts,Makes,FG%,Delta vs league"), shotCsv);
  assert.ok(shotCsv.includes("Rim,0,0,120,79,65.8,3.1"), shotCsv);
});

test("artifactToCopyText formats compare artifacts as CSV", () => {
  const compareArtifact: DimeArtifact = {
    kind: "compare",
    title: "Head-to-head",
    aName: "SGA",
    bName: "Luka",
    rows: [
      { label: "PPG", a: 31.2, b: 28.4 },
      { label: "TS%", a: 63.5, b: 61.2 },
    ],
  };

  const text = artifactToCopyText(compareArtifact);
  assert.equal(
    text,
    "Metric,SGA,Luka\nPPG,31.2,28.4\nTS%,63.5,61.2",
  );
});

test("artifactToCopyText formats chart series as CSV", () => {
  const chartArtifact: DimeArtifact = {
    kind: "chart",
    title: "Scoring trend",
    series: [
      { name: "Gilgeous-Alexander", values: [24, 31, 28] },
      { name: "Doncic", values: [27, 25, 30] },
    ],
    footnote: "points per game",
  };

  const text = artifactToCopyText(chartArtifact);
  assert.equal(
    text,
    "Series,Val 1,Val 2,Val 3\nGilgeous-Alexander,24,31,28\nDoncic,27,25,30",
  );

  const chartWithoutFootnote: DimeArtifact = {
    kind: "chart",
    title: "Scoring trend",
    series: [{ name: "Gilgeous-Alexander", values: [30] }],
  };
  assert.equal(
    artifactToCopyText(chartWithoutFootnote),
    "Series,Val 1\nGilgeous-Alexander,30",
  );
});

test("artifactToCopyText formats chart series with xLabels as CSV", () => {
  const chartArtifact: DimeArtifact = {
    kind: "chart",
    title: "Net Rating Trend",
    series: [
      { name: "Thunder", values: [8, 11, 14] },
      { name: "Celtics", values: [10, 9, 12] },
    ],
    xLabels: ["Oct", "Nov", "Dec"],
  };

  const text = artifactToCopyText(chartArtifact);
  assert.equal(
    text,
    "Series,Oct,Nov,Dec\nThunder,8,11,14\nCeltics,10,9,12",
  );
});

test("artifactToCopyText formats histogram bins as CSV without zero-filling missing counts", () => {
  const histogramArtifact: DimeArtifact = {
    kind: "histogram",
    title: "Scoring distribution",
    bins: [
      { start: 15, end: 17.5, count: 2 },
      { start: 17.5, end: 20, count: null },
      { start: 20, end: 22.5, count: 0 },
    ],
  };

  assert.equal(
    artifactToCopyText(histogramArtifact),
    "Bin start,Bin end,Count\n15,17.5,2\n17.5,20,\n20,22.5,0",
  );
});

test("artifactToCopyText formats shot chart zones as CSV", () => {
  const shotArtifact: DimeArtifact = {
    kind: "shot_chart",
    title: "Shot chart",
    zones: [
      { x: 50, y: 12, att: 142, pct: 71 },
      { x: 32, y: 22, att: 88, pct: 52 },
    ],
  };

  const text = artifactToCopyText(shotArtifact);
  assert.equal(
    text,
    "Zone,X,Y,Attempts,Makes,FG%,Delta vs league\n,50,12,142,,71,\n,32,22,88,,52,",
  );
});

test("artifactToCopyText formats scatter points as CSV", () => {
  const scatterArtifact: DimeArtifact = {
    kind: "scatter",
    title: "Efficiency vs Volume",
    xLabel: "TS%",
    yLabel: "USG%",
    points: [
      { label: "Nikola Jokic", x: 65.0, y: 28.5, highlight: true },
      { label: 'Luka "Magic" Doncic', x: 61.2, y: 35.5 },
    ],
  };

  const csv = artifactToCopyText(scatterArtifact);
  assert.equal(
    csv,
    'Label,TS%,USG%\nNikola Jokic,65,28.5\n"Luka ""Magic"" Doncic",61.2,35.5',
  );
});
test("StreamArtifacts renders the share affordance only with a share context", async () => {
  const { StreamArtifacts } = await import("./components/site/harness/ArtifactsView");
  const artifact = { kind: "memo", title: "fixture memo", text: "fixture text" } as DimeArtifact;
  const without = renderToStaticMarkup(<StreamArtifacts artifacts={[artifact]} />);
  assert.ok(!without.includes("Share artifact"), "no share affordance without run context");
  const withContext = renderToStaticMarkup(<StreamArtifacts artifacts={[artifact]} shareContext={{ run_id: "run-abc", thread: "thread-1" }} />);
  assert.ok(withContext.includes("Share artifact"), "share affordance renders with run context");
});

test("rolling averages use complete trailing windows and preserve honest gaps", () => {
  assert.deepEqual(rollingAverageValues([1, 2, 3, 4, 5], 3), [null, null, 2, 3, 4]);
  assert.deepEqual(rollingAverageValues([1, null, 3, 4, 5], 3), [null, null, null, null, 4]);
});

test("artifact collections dedupe byte-identical artifact payloads", () => {
  const first: DimeArtifact = { kind: "memo", title: "Fixture memo", text: "", sections: [{ heading: "One", body: "Same" }] };
  const duplicate = JSON.parse(JSON.stringify(first)) as DimeArtifact;
  const distinct: DimeArtifact = { kind: "memo", title: "Fixture memo", text: "", sections: [{ heading: "One", body: "Different" }] };
  const deduped = dedupeArtifacts([first, duplicate, distinct]);
  assert.equal(deduped.length, 2);
  assert.equal(deduped[0], first);
  assert.equal(deduped[1], distinct);
});

test("first artifact locations keep a rail artifact in its earliest message", () => {
  const first: DimeArtifact = { kind: "memo", title: "Fixture memo", text: "", sections: [{ heading: "One", body: "Same" }] };
  const duplicate = JSON.parse(JSON.stringify(first)) as DimeArtifact;
  const distinct: DimeArtifact = { kind: "memo", title: "Fixture memo", text: "", sections: [{ heading: "One", body: "Different" }] };
  const locations = firstArtifactLocations([
    { location: 0, artifacts: [first] },
    { location: 1, artifacts: [duplicate, distinct] },
  ]);
  assert.equal(locations.get(artifactDedupeKey(first)), 0);
  assert.equal(locations.get(artifactDedupeKey(distinct)), 1);
});
