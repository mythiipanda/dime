import test from "node:test";
import assert from "node:assert/strict";
import { draftProspects } from "../components/dime/views/draft-context";
import { careerSeasonDetails } from "../components/dime/views/history-shared";
import { hydrateLegs } from "../components/dime/views/trades/hydrate";
import { buildTradeContext } from "../components/dime/views/trades/trade-artifacts";
import { boundedViewContext } from "./view-context";
import { toolEvidence } from "./tool-evidence";

const summary = "BOS vs NYK";
const season = "2025-26";

test("empty selections, pending results and unrecognized contexts cannot become evidence", () => {
  for (const kind of ["compare", "career_arc", "scout_dossier", "matchup_dossier", "draft_scout", "cap_sheet", "cap_scenario", "trade", "unknown"]) {
    const entities = {
      team: "BOS", opponent: "NYK", season, player: "A", players: [{ name: "B", season }],
      stats: { gp: null, ppg: NaN }, top_rows: [{ name: "C" }], moves: [{ kind: "signing" }],
      legs: [{ from: "BOS", to: "NYK", players: ["A"] }], source: "nba_api", as_of: "2026-01-02",
    };
    assert.equal(toolEvidence({ kind, summary, entities }), null, kind);
  }
});

test("Compare keeps each line's actual season and units without leaking credentials or absent data", () => {
  const players = [
    { name: "A", team: "BOS", season, stats: { gp: 40, ppg: 20.1, rpg: 6.8, apg: 0, ts_pct: 0.615 }, source: "nba_api", as_of: "2026-01-02" },
    { name: "B", team: "NYK", season: "2024-25", stats: { fg3_pct: 0.38, gp: null }, owner_token: "private" },
    { name: "Unavailable", season }, { name: "<strong>Private</strong>", stats: { gp: 4 } },
  ];
  const evidence = toolEvidence({ kind: "compare", summary, entities: { players }, refs: { read_token: "private" } });
  assert.deepEqual(evidence, { title: summary, body: [
    "A · BOS · 2025-26 · 40 GP · 20.1 PPG · 6.8 RPG · 0.0 APG · 61.5% TS · NBA statistics feed · as of 2026-01-02",
    "B · NYK · 2024-25 · 38.0% 3PT",
  ].join("\n") });
});

test("History preserves the selected season separately from the career peak", () => {
  const row = { season, end_year: 2026, gp: 70, fg_pct: 0.494, fg3_pct: null, pts: 12, reb: null, ast: null, min: null, raptor: null, source: "hist" };
  const entities = { player: "A", season, peak_season: "2022-23", ...careerSeasonDetails(row) };
  assert.equal(toolEvidence({ kind: "career_arc", summary, entities })?.body, "A · 2025-26 · 70 GP · 12.0 PPG · 49.4% FG · Historical player seasons");
  assert.equal(careerSeasonDetails({ ...row, source: "current", ts_pct: 0.61 }).source, "silver_leaders_pts+silver_advanced");
  assert.equal(careerSeasonDetails({ ...row, source: "current" }).source, "silver_leaders_pts");
});

test("Scout attributes series and form to the opponent, including dated form and a zero net rating", () => {
  const entities = {
    team: "BOS", opponent: "NYK", team_net_rating: 4.7, opponent_net_rating: 0, opponent_last10: "7-3",
    head_to_head: "1-0", season, form_source: "silver_team_games", form_as_of: "2026-03-18",
  };
  const body = toolEvidence({ kind: "scout_dossier", summary, entities })?.body ?? "";
  assert.match(body, /BOS · \+4.7 net points per 100 possessions/);
  assert.match(body, /NYK · 0.0 net points/);
  assert.match(body, /NYK last 10 · 7-3 · Team game logs · as of 2026-03-18/);
  assert.match(body, /NYK 1-0 against BOS/);
});

test("Matchup distinguishes final, live, pregame, missing scores and other matchups", () => {
  const game = { date: "2026-03-18", awayAbbr: "BOS", homeAbbr: "NYK", awayScore: 112, homeScore: 108 };
  const entities = { team_a: "BOS", team_b: "NYK", game, mode: "postgame", season };
  const context = { kind: "matchup_dossier", summary, entities };
  assert.equal(toolEvidence(context)?.body, "Final · 2026-03-18 · BOS 112, NYK 108");
  for (const changes of [{ mode: "prep" }, { team_a: "DAL" }, { game: { ...game, awayScore: null } }]) {
    assert.equal(toolEvidence({ ...context, entities: { ...entities, ...changes } }), null);
  }
  const factors = [{ team: "BOS", offense: { efg_pct: 0.542, tov_pct: null }, as_of: "2026-03-17" }];
  const live = toolEvidence({ ...context, entities: { ...entities, mode: "live", factors } });
  assert.equal(live?.body, "Live · 2026-03-18 · BOS 112, NYK 108\nBOS · 2025-26 · 54.2% eFG · as of 2026-03-17");
});

test("Draft distinguishes ranks from projected picks and omits unavailable prospect stats", () => {
  const row = { pick: 8, board_order: 2, name: "A", school: "East", position: "C", gp: 22, pts: 18, reb: 10, ast: 2, ts_pct: 0.62, usg: 27 };
  const top_rows = draftProspects([row, { ...row, board_order: 4, name: "B", stats_available: false }]);
  const entities = { top_rows, draft_class: "2026", order: "rank", team_abbr: "BOS", cap_season: season, projected_room: 0 };
  const context = { kind: "draft_scout", summary, entities };
  assert.equal(toolEvidence(context)?.body, "2026\nRank 2 · A · East · 22 GP · 18.0 PPG · 10.0 RPG · 2.0 APG · 62.0% TS\nRank 4 · B · East\nBOS · 2025-26 · $0 projected room");
  assert.match(toolEvidence({ ...context, entities: { ...entities, order: "pick" } })?.body ?? "", /Projected pick 2/);
});

test("Cap keeps partial payroll, option treatment and scenario limitations explicit", () => {
  const entities = { team: "BOS", season, payroll: 202500000, payroll_partial: true, floor: true, include_pending: true, as_of: "2026-02-01" };
  const sheet = toolEvidence({ kind: "cap_sheet", summary, entities });
  assert.equal(sheet?.body, "Payroll estimate at least $202,500,000 · partial · includes pending options\nas of 2026-02-01");
  const scenario = toolEvidence({ kind: "cap_scenario", summary, entities: {
    move_labels: ["trade in A"], payroll_after: 203000000, includes_illegal_moves: true, issues: [{ error: "Hard cap exceeded" }],
  } });
  assert.equal(scenario?.body, "Post-scenario payroll $203,000,000\nIncludes illegal moves\ntrade in A\nHard cap exceeded");
});

test("Date-only source lines preserve the original day, names and hyphenated dates", () => {
  const source = "basketball-reference contracts (2026-27 salaries, fetched 2026-12-14)";
  const entities = { payroll: 253500000, source, as_of: "2026-12-14T07:30:17.693497+00:00" };
  const sheet = toolEvidence({ kind: "cap_sheet", summary, entities });
  assert.equal(sheet?.body.split("\n").at(-1), `${source} · as of 2026-12-14`);
});

test("Trade carries protected picks, exceptions, exact salary figures and the evaluated verdict", () => {
  const { teams, pkgs } = hydrateLegs([
    { from: "BOS", to: "NYK", players: ["A"], picks: [{ year: 2029, round: 1, swap: true, protection: "Top-4 protected" }] },
    { from: "NYK", to: "BOS", players: ["B"], picks: [] },
  ]);
  const rows = [{ team: "BOS", outgoing: 5000000, incoming: 6500000, allowed_incoming: 7500000, tpe_used: 0, payroll_after_known: 175000000 }];
  const check = { state: "ok-legs" as const, legal: null, rows, disclaimer: "", issues: ["Incomplete salary", "read_token=private"], salary_date: "2026-03-17" };
  const context = buildTradeContext(teams, pkgs, check, season, [{ team: "BOS", amount: 1500000 }]);
  const body = toolEvidence(boundedViewContext(context))?.body ?? "";
  assert.match(body, /BOS sends A, 2029 R1 swap \(Top-4 protected\) to NYK/);
  assert.match(body, /BOS · \$1,500,000 trade exception entered/);
  assert.match(body, /\$0 exception used · payroll after at least \$175,000,000/);
  assert.match(body, /BOS · \$5,000,000 out · \$6,500,000 in · \$7,500,000 allowed in/);
  assert.match(body, /Legality cannot be fully determined\nIncomplete salary\nTrade legality · as of 2026-03-17/);
  assert.doesNotMatch(body, /private|[{}]/);
  for (const legal of [true, false]) {
    const checked = buildTradeContext(teams, pkgs, { ...check, legal, issues: [] }, season, []);
    assert.match(toolEvidence(checked)?.body ?? "", legal ? /Legal under current trade rules/ : /Not legal as constructed/);
  }
});
