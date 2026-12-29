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
    { column: "impact", label: "Impact", value: null, unit: "unbrokenunitidentifierxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx" },
  ],
  sections: [
    { label: "Floorprint impact", sourceRef: "designimpactfixturexxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx", sourceRow: 0,
      metrics: [
        { column: "floorprint", label: "Floorprint", value: 4.23, unit: "points_per_100_vs_average" },
        { column: "floorprint_offense", label: "Offense", value: null, unit: "points_per_100_vs_average" },
        { column: "floorprint_defense", label: "Defense", value: 0, unit: "points_per_100_vs_average" },
        { column: "lineup_reliability", label: "Lineup reliability", value: 0.62, unit: "fraction_0_1" },
      ],
      fields: [{ column: "lineup_component_source", label: "Lineup input", value: "possession_rapm" }],
      provenance: { origin: "warehouse", warehouse_id: "fixture-warehouse", capability: "Design fixture · no live query", season: "Illustrative season", liveSources: [] } as PlayerCardArtifactPayload["provenance"] },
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
  { kind: "chart", title: "Illustrative scoring trend", unit: "points/game", xLabels: ["G1", "G2", "G3", "G4", "G5", "G6", "G7", "G8"], series: [
    { name: "Alex Example", values: [22.4, 24.1, null, 25.6, 27.2, 24.6, 25.1, 26.0], tone: "accent", rollingAverageWindow: 3 },
    { name: "Blake Example", values: [20.1, 21.8, 23.2, 22.8, 23.5, 22.9, 23.1, 23.7], tone: "muted" },
  ], annotations: [{ index: 4, text: "Season high after the absence" }], footnote: "Fictional values. Game 3 is missing, not zero; the rolling average waits for three complete games." },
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
    { label: "Ira Example", x: 21.7, y: 61.5 }, { label: "Jules Example", x: 18.8, y: 56.4 },
    { label: "Kai Example", x: 17.6, y: 58.8 }, { label: "Logan Example", x: 16.9, y: 54.7 },
    { label: "Micah Example", x: 28.6, y: 62.4 }, { label: "Noel Example", x: 25.4, y: 61.1 },
    { label: "Owen Example", x: 30.4, y: 55.8 }, { label: "Parker Example", x: 20.6, y: 59.8 },
    { label: "Quinn Example", x: 18.2, y: 62.0 }, { label: "Reese Example", x: 24.2, y: 54.9 },
    { label: "Sawyer Example", x: 27.1, y: 60.7 }, { label: "Taylor Example", x: 15.9, y: 57.9 },
  ], footnote: "Fictional values. Above-right is high usage and high efficiency. n=20 qualified players." },
  { kind: "timeline", title: "Fictional 40+ point, 5+ block games since 2020", xLabel: "Game date", yLabel: "Points", events: [
    { date: "2021-01-22", label: "Fictional Player A", value: 44, valueLabel: "44 pts · 5 blk", detail: "Fictional Team vs Fictional Opponent" },
    { date: "2022-11-13", label: "Fictional Player B", value: 59, valueLabel: "59 pts · 7 blk", detail: "Fictional Team vs Fictional Opponent", highlight: true },
    { date: "2024-01-26", label: "Fictional Player C", value: 41, valueLabel: "41 pts · 6 blk", detail: "Fictional Team vs Fictional Opponent" },
    { date: "2025-03-08", label: "Fictional Player D", value: 46, valueLabel: "46 pts · 5 blk", detail: "Fictional Team vs Fictional Opponent" }
  ], footnote: "Fictional example data: every game with 40+ points and 5+ blocks, regular season, Jan 1, 2020 onward." },
  { kind: "shot_chart", title: "Illustrative shot profile", zones: [
    { x: 0, y: 1.8, att: 120, makes: 79, pct: 65.8, zone: "rim", label: "rim-C", league_pct: 62.7, delta: 3.1 },
    { x: -4.2, y: 7.4, att: 44, makes: 18, pct: 40.9, zone: "short_mid", label: "short_mid-L", league_pct: 42.1, delta: -1.2 },
    { x: 4.4, y: 7.1, att: 38, makes: 15, pct: 39.5, zone: "short_mid", label: "short_mid-R", league_pct: 42.1, delta: -2.6 },
    { x: -13.2, y: 14.6, att: 36, makes: 16, pct: 44.4, zone: "long_mid", label: "long_mid-L", league_pct: 41.8, delta: 2.6 },
    { x: 13.6, y: 14.2, att: 32, makes: 12, pct: 37.5, zone: "long_mid", label: "long_mid-R", league_pct: 41.8, delta: -4.3 },
    { x: -22.1, y: 5.2, att: 61, makes: 26, pct: 42.6, zone: "corner_3", label: "corner_3-L", league_pct: 38.2, delta: 4.4 },
    { x: 22.0, y: 5.4, att: 57, makes: 20, pct: 35.1, zone: "corner_3", label: "corner_3-R", league_pct: 38.2, delta: -3.1 },
    { x: -16.4, y: 20.8, att: 54, makes: 21, pct: 38.9, zone: "atb_3", label: "atb_3-L", league_pct: 35.8, delta: 3.1 },
    { x: 16.8, y: 20.4, att: 49, makes: 16, pct: 32.7, zone: "atb_3", label: "atb_3-R", league_pct: 35.8, delta: -3.1 },
    { x: 0, y: 27.3, att: 34, makes: 12, pct: 35.3, zone: "atb_3", label: "atb_3-C", league_pct: 35.8, delta: -0.5 },
  ], footnote: "Fictional zone data. Color marks zone FG% vs the same-region league average." },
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
      { heading: "Lineups", body: "Closing groups lean on the two-way wings when shots stop falling.", anchors: [
        { ref: "design_fixture_shot_profile_breakdown", row: 4, columns: ["contest_rate"] },
        { ref: "design_fixture_shot_profile_breakdown", row: 4, columns: ["shot_frequency"] },
      ] },
      { heading: "Salary notes", body: "The books stay flexible if the mid-tier deals expire together.", anchors: [
        { ref: "silver_salaries", row: 0, columns: ["raw_salary"] },
        { ref: "silver_salaries", row: 0, columns: ["salary"] },
        { ref: "salary_records", row: 0, columns: ["cap_hit"] },
      ] },
    ],
    footnote: "Fictional memo. Section citations reference fixture rows only." },
  tradeVerdictFixture,
  capSummaryFixture,
  { kind: "report_link", title: "Illustrative compiled report", object_id: "fixture-report-object" },
  { kind: "notebook_link", title: "Illustrative reproducible notebook", object_id: "fixture-notebook-object" },
];

const leadersSource = { ref: "fx-leaders", tool: "get_leaders", args: { stat: "pts", season: "illustrative" }, response: { content: [
  { type: "text", text: JSON.stringify({
    rows: [
      { player: "Alex Example", team: "Fixture City", gp: 48, pts: 24.6, ast: 7.2 },
      { player: "Blake Example", team: "Fixture Town", gp: 51, pts: 23.5, ast: 5.8 },
      { player: "Casey Example", team: "Fixture Harbor", gp: 49, pts: 18.2, ast: 8.1 },
    ],
    meta: { tables: ["illustrative_leaders"], season: "Illustrative season", source: "Fictional player statistics" },
    declared_column_semantics: { pts: { unit: "points/game" }, ast: { unit: "assists/game" }, gp: { unit: "games" } },
  }) },
] } };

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
  ["token", { ms: 90, text: "\nAlex Example repeats at 24.6 points and adds 7.2 assists in this fixture.\n" }],
  ["custom_data", { artifacts: generativeFixtures }],
  ["final_answer", { ms: 1500, text: "## Generative answer fixture\n\nFictional players and values. No provider or warehouse call was made.\n\nAlex Example has 24.6 points per game in this sample. Source values are not a verification.\n\nAlex Example repeats at 24.6 points and adds 7.2 assists in this fixture.", carry: {
    verification: "unknown", verified_claims: 0, gaps: [],
    submission: { blocks: [
      { text: "## Generative answer fixture\n\nFictional players and values. No provider or warehouse call was made.\n\nAlex Example has 24.6 points per game in this sample. Source values are not a verification.", anchors: [{ ref: "fx-leaders", row: 0, columns: ["pts"] }] },
      { text: "Alex Example repeats at 24.6 points and adds 7.2 assists in this fixture.", anchors: [{ ref: "fx-leaders", row: 0, columns: ["pts"] }, { ref: "fx-leaders", row: 0, columns: ["ast"] }] },
      { text: "Rowan Example posts a 6.4 impact rating in this fixture.", anchors: [{ ref: "fx-wide", row: 18, columns: ["impact"] }] },
      { text: "Marlowe Example-Extralongname's steals are not recorded in this fixture.", anchors: [{ ref: "fx-wide", row: 12, columns: ["stl"] }] },
    ], followups: [] },
    source_refs: ["fx-leaders", "fx-wide"],
    sources: [
      leadersSource,
      { ref: "fx-wide", tool: "get_leaders", args: { stat: "impact", season: "illustrative", players: Array.from({ length: 65 }, (_, index) => `Fixture Player ${index + 1}`) }, response: { content: [
        { type: "text", text: JSON.stringify({
          rows: [{"player": "Alex Example", "team": "Fixture City", "gp": 40, "pts": 14.0, "ast": 3.0, "reb": 4.0, "stl": 0.6, "impact": -2.0}, {"player": "Blake Example", "team": "Fixture Town", "gp": 41, "pts": 14.7, "ast": 3.4, "reb": 4.3, "stl": 0.7, "impact": -1.5}, {"player": "Casey Example", "team": "Fixture Harbor", "gp": 42, "pts": 15.4, "ast": 3.8, "reb": 4.6, "stl": 0.8, "impact": -1.0}, {"player": "Devon Example-Longsurname", "team": "Fixture Rapids", "gp": 43, "pts": 16.1, "ast": 4.2, "reb": 4.9, "stl": 0.9, "impact": -0.5}, {"player": "Ellis Example", "team": "Fixture Falls", "gp": 44, "pts": 16.8, "ast": 4.6, "reb": 5.2, "stl": 1.0, "impact": 0.0}, {"player": "Frank Example", "team": "Fixture City", "gp": 45, "pts": 17.5, "ast": 5.0, "reb": 5.5, "stl": 1.1, "impact": 0.5}, {"player": "Gray Example", "team": "Fixture Town", "gp": 46, "pts": 18.2, "ast": 5.4, "reb": 5.8, "stl": 1.2, "impact": 1.0}, {"player": "Harper Example", "team": "Fixture Harbor", "gp": 47, "pts": 18.9, "ast": 5.8, "reb": 6.1, "stl": 1.3, "impact": null}, {"player": "Ira Example", "team": "Fixture Rapids", "gp": 48, "pts": 19.6, "ast": 6.2, "reb": 6.4, "stl": 1.4, "impact": 2.0}, {"player": "Jordan Example", "team": "Fixture Falls", "gp": 49, "pts": 20.3, "ast": 6.6, "reb": 6.7, "stl": 1.5, "impact": 2.5}, {"player": "Kendall Example", "team": "Fixture City", "gp": 50, "pts": 21.0, "ast": 7.0, "reb": 7.0, "stl": 1.6, "impact": 3.0}, {"player": "Logan Example", "team": "Fixture Town", "gp": 51, "pts": 21.7, "ast": 7.4, "reb": 7.3, "stl": 1.7, "impact": 3.5}, {"player": "Marlowe Example-Extralongname", "team": "Fixture Harbor", "gp": 40, "pts": 22.4, "ast": 7.8, "reb": 7.6, "stl": null, "impact": 4.0}, {"player": "Nico Example", "team": "Fixture Rapids", "gp": 41, "pts": 23.1, "ast": 8.2, "reb": 7.9, "stl": 1.9, "impact": 4.5}, {"player": "Oakley Example", "team": "Fixture Falls", "gp": 42, "pts": 23.8, "ast": 8.6, "reb": 8.2, "stl": 2.0, "impact": 5.0}, {"player": "Parker Example", "team": "Fixture City", "gp": 43, "pts": 24.5, "ast": 3.0, "reb": 8.5, "stl": 2.1, "impact": 5.5}, {"player": "Quinn Example", "team": "Fixture Town", "gp": 44, "pts": 25.2, "ast": 3.4, "reb": 8.8, "stl": 0.6, "impact": -2.0}, {"player": "Reese Example", "team": "Fixture Harbor", "gp": 45, "pts": 25.9, "ast": 3.8, "reb": 9.1, "stl": 0.7, "impact": -1.5}, {"player": "Rowan Example", "team": "Fixture Rapids", "gp": 46, "pts": 14.6, "ast": 4.2, "reb": 9.4, "stl": 0.8, "impact": 6.4}, {"player": "Sawyer Example", "team": "Fixture Falls", "gp": 47, "pts": 15.3, "ast": 4.6, "reb": 9.7, "stl": 0.9, "impact": -0.5}, {"player": "Taylor Example", "team": "Fixture City", "gp": 48, "pts": 16.0, "ast": 5.0, "reb": 10.0, "stl": 1.0, "impact": 0.0}, {"player": "Val Example", "team": "Fixture Town", "gp": 49, "pts": 16.7, "ast": 5.4, "reb": 10.3, "stl": 1.1, "impact": 0.5}, {"player": "Wren Example", "team": "Fixture Harbor", "gp": 50, "pts": 17.4, "ast": 5.8, "reb": 10.6, "stl": 1.2, "impact": 1.0}, {"player": "Zion Example", "team": "Fixture Rapids", "gp": 51, "pts": 18.1, "ast": 6.2, "reb": 10.9, "stl": 1.3, "impact": 1.5}],
          sql: "SELECT player, team, gp, pts, ast, reb, stl, impact FROM illustrative_impact WHERE season = 'illustrative' AND gp >= 40 AND team IS NOT NULL ORDER BY impact DESC NULLS LAST, player ASC LIMIT 48 OFFSET 0",
          meta: { tables: ["illustrative_impact"], season: "Illustrative season", source: "Fixture rows · no live query" },
          declared_column_semantics: { impact: { unit: "points/100" }, pts: { unit: "points/game" }, ast: { unit: "assists/game" }, gp: { unit: "games" } },
        }) },
      ] } },
        ],
  } }],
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
  ["final_answer", { text: "## Recovery fixture\n\nOne fixture source failed and was retried. Fictional players and values. Alex Example still holds 7.2 assists in this fixture.", carry: {
    verification: "unknown", verified_claims: 0, gaps: [],
    submission: { blocks: [
      { text: "## Recovery fixture\n\nOne fixture source failed and was retried. Fictional players and values. Alex Example still holds 7.2 assists in this fixture.", anchors: [{ ref: "fx-leaders", row: 0, columns: ["ast"] }] },
    ], followups: [] },
    source_refs: ["fx-leaders"],
    sources: [
      leadersSource,
    ],
  } }],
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

function sampleAnswer(text: string, artifact: DimeArtifact, anchors: { row: number; columns: string[] }[]): [string, unknown][] {
  return [
    ["tool_call", { event_id: "sample-leaders", name: "get_leaders", data: { season: "Sample season" } }],
    ["tool_result", { event_id: "sample-leaders", name: "get_leaders", status: "ok", rows: 3, ms: 120 }],
    ["token", { text }],
    ["custom_data", { artifacts: [artifact] }],
    ["final_answer", { text, carry: {
      verification: "unknown", verified_claims: 0, gaps: [],
      submission: { blocks: [{ text, anchors: anchors.map(anchor => ({ ...anchor, ref: leadersSource.ref })) }] },
      source_refs: [leadersSource.ref], sources: [leadersSource],
    } }],
    ["graph_end", {}],
  ];
}

export const sampleTurns = [
  sampleAnswer(
    "Alex Example leads the three players with 24.6 points per game. Casey Example leads in playmaking with 8.1 assists per game.",
    { ...generativeFixtures[4], title: "Scoring and playmaking" },
    [{ row: 0, columns: ["pts"] }, { row: 2, columns: ["ast"] }],
  ),
  sampleAnswer(
    "Alex leads Blake in both categories, averaging 24.6 points and 7.2 assists per game against Blake’s 23.5 points and 5.8 assists.",
    { ...generativeFixtures[5], title: "Alex vs. Blake" },
    [{ row: 0, columns: ["pts", "ast"] }, { row: 1, columns: ["pts", "ast"] }],
  ),
];
