import type { CapSummaryArtifactPayload, DimeArtifact, PlayerCardArtifactPayload, TradeVerdictArtifactPayload } from "./dime-stream";

export const playerCardFixture: PlayerCardArtifactPayload = {
  kind: "player_card", title: "Illustrative player snapshot", playerName: "Alex Example", team: "Fixture City",
  sourceRef: "design-player-fixture", sourceRow: 0, nameColumn: "player", teamColumn: "team",
  provenance: { origin: "undeclared", capability: "Design fixture · no live query", season: "Illustrative season", liveSources: [] },
  metrics: [
    { column: "points", label: "Scoring", value: 24.6, unit: "points/game" },
    { column: "assists", label: "Playmaking", value: 7.2, unit: "assists/game" },
    { column: "ts", label: "True shooting", value: 0.612, unit: "ratio" },
    { column: "games", label: "Sample", value: 48, unit: "games" },
    { column: "missed", label: "Missed games", value: 0, unit: "games" },
    { column: "impact", label: "Impact", value: null },
  ],
};

export const tradeVerdictFixture: TradeVerdictArtifactPayload = { kind: "trade_verdict", title: "Illustrative trade verdict", legal: false, sourceRef: "design-verdict-fixture",
  issues: ["DAL cannot use expanded salary matching because post-trade payroll proxy ($199,400,000) would exceed the first apron ($198,000,000) in this fictional construction"],
  capLines: { cap: 150000000, tax: 172000000, apron1: 198000000, apron2: 210000000, source: "fictional cap lines", projected: true, season: "2026-27" },
  decisiveMargin: { team: "DAL", rule: "first apron hard cap", payrollAfter: 199400000, line: 198000000, margin: -1400000, causes: ["expanded salary matching"] },
  teams: [
    { team: "DAL", playersOut: ["Alex Example"], playersIn: ["Blake Example"], playersOutDetail: [{ player: "Alex Example", salary: 24600000 }], playersInDetail: [{ player: "Blake Example", salary: 31200000 }], outgoing: 24600000, incoming: 31200000, payrollBefore: 192800000, payrollAfter: 199400000, allowedIncoming: 33696000, matchingMargin: 2496000, matchRule: "outgoing salary plus $9.096M (below the first apron)", hardCap: "first apron", overApron1: true, hardCapLines: [{ apron: "first apron", amount: 198000000, room: -1400000, violated: true, causes: ["expanded salary matching"] }] },
    { team: "NYK", playersOut: ["Blake Example"], playersIn: ["Alex Example"], playersOutDetail: [{ player: "Blake Example", salary: 31200000 }], playersInDetail: [{ player: "Alex Example", salary: 24600000 }], outgoing: 31200000, incoming: 24600000, payrollBefore: 156800000, payrollAfter: 150200000, allowedIncoming: 40296000, matchingMargin: 15696000, matchRule: "standard TPE matching: 100% of outgoing salary plus applicable cushion" },
  ],
  construction: { season: "2026-27", legs: [{ from: "DAL", to: "NYK", players: ["Alex Example"] }, { from: "NYK", to: "DAL", players: ["Blake Example"] }] } };

export const capSummaryFixture: CapSummaryArtifactPayload = { kind: "cap_summary", title: "Illustrative cap scenario", team: "BOS", season: "2026-27", sourceRef: "design-capscenario-fixture",
  payrollBefore: 168200000, payrollAfter: 174900000, delta: 6700000, capRoom: -12100000, roomApron1: 6400000,
  construction: { team: "BOS", season: "2026-27", moves: [{ kind: "signing", label: "Fixture signing", amount: 6700000 }] } };

export const generativeFixtures: DimeArtifact[] = [
  playerCardFixture,
  { kind: "chart", title: "Illustrative scoring trend", unit: "points/game", xLabels: ["Oct", "Nov", "Dec", "Jan", "Feb"], series: [
    { name: "Alex Example", values: [22.4, 24.1, null, 25.6, 24.6], tone: "accent" },
    { name: "Blake Example", values: [20.1, 21.8, 23.2, 22.8, 23.5], tone: "muted" },
  ], footnote: "Fictional values. December is missing, not zero." },
  { kind: "chart", title: "Illustrative cap-space leaderboard", subtitle: "Practical space vs the fictional max slot · fixture", variant: "bar", unit: "$M",
    xLabels: ["Fixture A", "Fixture B", "Fixture C", "Fixture D", "Fixture E", "Fixture F"],
    xLabel: "Practical cap space",
    series: [{ name: "Illustrative space", values: [74.2, 63.1, 58.7, 55.9, 54.6, 41.5], tone: "accent" }],
    marks: [{ value: 54.45, label: "Max-slot threshold" }],
    annotations: [{ index: 4, text: "Last fixture that clears a full max slot" }],
    labelValues: true,
    footnote: "Fictional values. 6 fixtures shown of 30." },
  { kind: "chart", title: "Illustrative percentile profile", subtitle: "Key wing metrics · fictional cohort", variant: "percentile", unit: "Percentile",
    xLabels: ["Scoring", "Playmaking", "Efficiency", "Rebounding", "Defense"],
    xLabel: "Percentile vs wings",
    series: [{ name: "Alex Example", values: [86, 74, 62, null, 31], valueLabels: ["24.6 pts", "7.2 ast", "61.2% TS", null, "+0.8 impact"], tone: "accent" }],
    marks: [{ value: 50, label: "Wing median" }],
    footnote: "Fictional values. Rebounding is missing, not zero." },
  { kind: "table", title: "Illustrative shortlist", columns: [{ key: "player", label: "Player" }, { key: "points", label: "Points/game", numeric: true }, { key: "assists", label: "Assists/game", numeric: true }, { key: "impact", label: "Impact", numeric: true }, { key: "form", label: "Recent form", sparkline: true }], rows: [
    ["Alex Example", 24.6, 7.2, "", [22.1, 25.8, 24.0, 26.4, 24.6]], ["Blake Example", 23.5, 5.8, 1.4, [20.4, 21.8, 22.6, 24.1, 23.5]], ["Casey Example", 18.2, 8.1, 0, [19.8, 18.6, 17.9, 18.0, 18.2]],
  ] },
  { kind: "compare", title: "Illustrative head-to-head", aName: "Alex Example", bName: "Blake Example", rows: [
    { label: "Points/game", a: 24.6, b: 23.5 }, { label: "Assists/game", a: 7.2, b: 5.8 }, { label: "True shooting", a: 61.2, b: 58.4 },
  ] },
  { kind: "scatter", title: "Illustrative usage vs efficiency", xLabel: "Usage rate", yLabel: "True shooting", xMid: 25, yMid: 58, points: [
    { label: "Alex Example", x: 31.2, y: 61.2, highlight: true }, { label: "Blake Example", x: 27.8, y: 58.4, labelFew: true },
    { label: "Casey Example", x: 22.1, y: 55.9, labelFew: true }, { label: "Drew Example", x: 19.4, y: 60.1, labelFew: true },
    { label: "Emery Example", x: 29.4, y: 57.6 }, { label: "Finley Example", x: 26.2, y: 56.7 },
    { label: "Gray Example", x: 24.8, y: 59.3 }, { label: "Harper Example", x: 23.6, y: 57.2 },
    { label: "Indigo Example", x: 21.7, y: 61.5 }, { label: "Jules Example", x: 18.8, y: 56.4 },
    { label: "Kai Example", x: 17.6, y: 58.8 }, { label: "Logan Example", x: 16.9, y: 54.7 },
  ], footnote: "Fictional values. Above-right is high usage and high efficiency. n=12 qualified players." },
  { kind: "shot_chart", title: "Illustrative shot profile", zones: [
    { x: 0, y: 0, att: 120, makes: 79, pct: 65.8, label: "Rim", delta: 3.1 },
    { x: -160, y: 60, att: 44, makes: 18, pct: 40.9, label: "Left mid", delta: -1.2 },
    { x: 160, y: 60, att: 38, makes: 15, pct: 39.5, label: "Right mid", delta: -2.6 },
    { x: -220, y: 230, att: 61, makes: 26, pct: 42.6, label: "Left three", delta: 4.4 },
    { x: 220, y: 230, att: 57, makes: 20, pct: 35.1, label: "Right three", delta: -3.1 },
    { x: 0, y: 300, att: 34, makes: 12, pct: 35.3, label: "Top three", delta: -2.0 },
  ], footnote: "Fictional zone data. Color marks zone fg% vs league average." },
  { kind: "team_card", title: "Illustrative team snapshot", teamName: "Fixture City", sourceRef: "design-team-fixture", sourceRow: 0, nameColumn: "team",
    provenance: { origin: "undeclared", capability: "Design fixture · no live query", season: "Illustrative season", liveSources: [] },
    metrics: [
      { column: "wins", label: "Wins", value: 41, unit: "games" },
      { column: "net_rtg", label: "Net rating", value: 2.4, unit: "per 100" },
      { column: "pace", label: "Pace", value: 99.8, unit: "poss/48" },
    ],
    sections: [
      { label: "Payroll", sourceRef: "design-cap-fixture", sourceRow: 0, metrics: [
        { column: "payroll", label: "Payroll", value: 172000000, unit: "usd_dollars" },
        { column: "apron_room", label: "Room below 1st apron", value: 6000000, unit: "usd_dollars" },
      ], fields: [{ column: "apron", label: "Apron status", value: "below first apron" }],
      provenance: { origin: "undeclared", capability: "Design fixture · no live query", season: "Illustrative season", liveSources: [] } },
      { label: "Four factors", sourceRef: "design-4f-fixture", sourceRow: 0, metrics: [
        { column: "efg", label: "eFG%", value: 55.1, unit: "%" },
        { column: "tov", label: "TOV%", value: 13.2, unit: "%" },
      ], provenance: { origin: "undeclared", capability: "Design fixture · no live query", season: "Illustrative season", liveSources: [] } },
    ] },
  { kind: "memo", title: "Illustrative scouting memo", subtitle: "Fixture City", text: "Fixture City outscores opponents behind rim pressure and corner shooting.",
    provenance: { origin: "undeclared", capability: "Design fixture · no live query", season: "Illustrative season", liveSources: [] },
    sections: [
      { heading: "Offense", body: "65.8% at the rim on this sample; the left wing three is the second-best look.", anchors: [{ ref: "design-fixture", row: 0, columns: ["zone", "pct"] }] },
      { heading: "Watchouts", body: "Midrange attempts are down but efficiency there lags both corners." },
    ],
    footnote: "Fictional memo. Section citations reference fixture rows only." },
  tradeVerdictFixture,
  capSummaryFixture,
  { kind: "report_link", title: "Illustrative compiled report", object_id: "fixture-report-object" },
  { kind: "notebook_link", title: "Illustrative reproducible notebook", object_id: "fixture-notebook-object" },
];

export const generativeEvents: [string, unknown][] = [
  ["status", { text: "Reading illustrative source rows" }],
  ["tool_call", { event_id: "fx-t0", name: "warehouse_schema" }],
  ["tool_result", { event_id: "fx-t0", name: "warehouse_schema", status: "ok", ms: 42 }],
  ["tool_call", { event_id: "fx-t0py", name: "run_python" }],
  ["tool_result", { event_id: "fx-t0py", name: "run_python", status: "ok", rows: 12, ms: 122 }],
  ["tool_call", { event_id: "fx-t1", name: "get_leaders", data: { stat: "pts" } }],
  ["tool_call", { event_id: "fx-t2", name: "sql_exec", data: { sql: "select …" } }],
  ["tool_result", { event_id: "fx-t1", name: "get_leaders", status: "ok", rows: 48, ms: 210 }],
  ["tool_call", { event_id: "fx-t3", name: "get_shot_zones", data: { player: "Alex Example" } }],
  ["tool_result", { event_id: "fx-t2", name: "sql_exec", status: "ok", rows: 12, ms: 88 }],
  ["tool_result", { event_id: "fx-t3", name: "get_shot_zones", status: "ok", rows: 14, ms: 164 }],
  ["tool_call", { event_id: "fx-t4", name: "web_search", data: { query: "illustrative context" } }],
  ["tool_result", { event_id: "fx-t4", name: "web_search", status: "fail", error: "Fixture failure state" }],
  ["token", { ms: 90, text: "## Generative answer fixture\n\n" }],
  ["token", { ms: 90, text: "Fictional players and values. " }],
  ["token", { ms: 90, text: "No provider or warehouse call was made.\n\n" }],
  ["token", { ms: 90, text: "Alex Example has 24.6 points per game in this sample. " }],
  ["token", { ms: 90, text: "Source values are not a verification.\n" }],
  ["custom_data", { artifacts: generativeFixtures }],
  ["final_answer", { text: "## Generative answer fixture\n\nFictional players and values. No provider or warehouse call was made.\n\nAlex Example has 24.6 points per game in this sample. Source values are not a verification.", carry: { verification: "unknown", verified_claims: 0, gaps: [] } }],
  ["graph_end", {}],
];

const generativeTurn1Events: [string, unknown][] = [
  ["status", { text: "Reading illustrative source rows" }],
  ["tool_call", { event_id: "fx-t1", name: "get_leaders", data: { stat: "pts" } }],
  ["tool_result", { event_id: "fx-t1", name: "get_leaders", status: "fail", error: "Fixture timeout · retrying" }],
  ["tool_call", { event_id: "fx-t2", name: "get_leaders", data: { stat: "pts" } }],
  ["tool_result", { event_id: "fx-t2", name: "get_leaders", status: "ok", rows: 48, ms: 620 }],
  ["token", { ms: 90, text: "## Recovery fixture\n\n" }],
  ["token", { ms: 90, text: "One fixture source failed and was retried. Fictional players and values.\n" }],
  ["custom_data", { artifacts: [generativeFixtures[0], generativeFixtures[4]] }],
  ["final_answer", { text: "## Recovery fixture\n\nOne fixture source failed and was retried. Fictional players and values.", carry: { verification: "unknown", verified_claims: 0, gaps: [] } }],
  ["graph_end", {}],
];

const generativeTurn2Events: [string, unknown][] = [
  ["status", { text: "Reading illustrative source rows" }],
  ["tool_call", { event_id: "fx-t1", name: "sql_exec", data: { sql: "select …" } }],
  ["tool_result", { event_id: "fx-t1", name: "sql_exec", status: "ok", rows: 12, ms: 88 }],
  ["token", { ms: 90, text: "## Comparison fixture\n\n" }],
  ["token", { ms: 90, text: "Fictional head-to-head values. No provider or warehouse call was made.\n" }],
  ["custom_data", { artifacts: [generativeFixtures[5], generativeFixtures[4]] }],
  ["final_answer", { text: "## Comparison fixture\n\nFictional head-to-head values. No provider or warehouse call was made.", carry: { verification: "unknown", verified_claims: 0, gaps: [] } }],
  ["graph_end", {}],
];

const generativeTurn3Events: [string, unknown][] = [
  ["status", { text: "Reading illustrative source rows" }],
  ["tool_call", { event_id: "fx-t1", name: "sql_exec", data: { sql: "select …" } }],
  ["tool_result", { event_id: "fx-t1", name: "sql_exec", status: "ok", rows: 30, ms: 140 }],
  ["token", { ms: 90, text: "## Same-kind stacking fixture\n\n" }],
  ["token", { ms: 90, text: "Two chart artifacts in one turn. Fictional values.\n" }],
  ["custom_data", { artifacts: [generativeFixtures[1], generativeFixtures[2]] }],
  ["final_answer", { text: "## Same-kind stacking fixture\n\nTwo chart artifacts in one turn. Fictional values.", carry: { verification: "unknown", verified_claims: 0, gaps: [] } }],
  ["graph_end", {}],
];


const generativeTurn4Events: [string, unknown][] = [
  ["status", { text: "Reading illustrative source rows" }],
  ["tool_call", { event_id: "fx-t1", name: "get_trade_check", data: { teams: "Fixture A, Fixture B" } }],
  ["tool_result", { event_id: "fx-t1", name: "get_trade_check", status: "ok", rows: 4, ms: 240 }],
  ["token", { ms: 90, text: "## Workbench handoff fixture\n\n" }],
  ["token", { ms: 90, text: "Fictional trade evaluation with an embedded construction. No provider or warehouse call was made.\n" }],
  ["custom_data", { artifacts: [
    tradeVerdictFixture,
    capSummaryFixture,
    { kind: "report_link", title: "Illustrative compiled report", object_id: "fixture-report-object" },
  { kind: "notebook_link", title: "Illustrative reproducible notebook", object_id: "fixture-notebook-object" },
  ] }],
  ["final_answer", { text: "## Workbench handoff fixture\n\nFictional trade evaluation with an embedded construction. No provider or warehouse call was made.", carry: { verification: "unknown", verified_claims: 0, gaps: [] } }],
  ["graph_end", {}],
];

export const generativeTurns: [string, unknown][][] = [generativeEvents, generativeTurn1Events, generativeTurn2Events, generativeTurn3Events, generativeTurn4Events];
