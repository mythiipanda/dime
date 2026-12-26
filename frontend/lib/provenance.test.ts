import test from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { humanizeProvenanceText, humanizeSourceName } from "./provenance";
import { SourceLine } from "../components/ds/SourceLine";
import { EvidenceFootnote } from "../components/ds/EvidenceFootnote";

test("provenance labels humanize warehouse tables, endpoints, source keys, and composites", () => {
  assert.equal(humanizeSourceName("silver_scoreboard"), "Scoreboard");
  assert.equal(humanizeSourceName("silver_standings + silver_preseason_projections"), "Standings and preseason projections");
  assert.equal(humanizeProvenanceText("cap_sheet_rows per team; payroll uses /api/cap/sheet"), "cap-sheet ledger per team; payroll uses cap sheet");
  assert.equal(humanizeProvenanceText("orojas119/nba-salary-cap (estimated)"), "community NBA salary-cap dataset (estimated)");
  assert.equal(humanizeSourceName("configured-runtime"), "Current warehouse snapshot");
});

test("source lines present a human label and keep exact identifiers inside inspection", () => {
  const html = renderToStaticMarkup(createElement(SourceLine, { table: "silver_schedule", asOf: "2026-11-20T00:00:00Z" }));
  const summary = html.match(/<summary[^>]*>([\s\S]*?)<\/summary>/)?.[1] ?? "";
  assert.match(summary, /League schedule/);
  assert.doesNotMatch(summary, /silver_schedule/);
  assert.match(html, /Exact source<\/dt><dd[^>]*>silver_schedule<\/dd>/);
});

test("evidence footnotes humanize the reading layer and preserve exact source text", () => {
  const html = renderToStaticMarkup(createElement(EvidenceFootnote, { text: "Source: silver_hist_player_seasons" }));
  const summary = html.match(/<summary[^>]*>([\s\S]*?)<\/summary>/)?.[1] ?? "";
  assert.match(summary, /historical player seasons/);
  assert.doesNotMatch(summary, /silver_hist_player_seasons/);
  assert.match(html, /Exact source text:.*silver_hist_player_seasons/);
});

test("composite provenance serializes grammatically instead of chaining ands", () => {
  assert.equal(humanizeSourceName("silver_team_ratings + silver_cap_room + silver_free_agents + silver_player_season"), "Team ratings, cap-room projections, free-agent inventory, and player season stats");
  assert.equal(humanizeSourceName("silver_standings+silver_preseason_projections"), "Standings and preseason projections");
  assert.doesNotMatch(humanizeSourceName("silver_team_ratings + silver_cap_room + silver_free_agents + silver_player_season"), /\band\b.*\band\b/);
});

test("machine-formatted season labels restore the established dashed season format", async () => {
  const { restoreSeasonLabels, humanizeMachineIdentifier } = await import("./provenance");
  assert.equal(restoreSeasonLabels("2027 28 salaries"), "2027-28 salaries");
  assert.equal(restoreSeasonLabels("2027–28 salaries"), "2027-28 salaries");
  assert.equal(restoreSeasonLabels("fetched 2026 11 20"), "fetched 2026 11 20");
  assert.equal(humanizeMachineIdentifier("silver_salaries_2027-28"), "salaries 2027-28");
});

test("a leaderboard footnote keeps the original calculation one disclosure away", () => {
  const text = "deterministic-composition provenance: the first row of the verified get_leaders APG board; the value is the exact source value on the board's published scale.";
  const html = renderToStaticMarkup(createElement(EvidenceFootnote, { text }));
  const summary = html.match(/<summary[^>]*>([\s\S]*?)<\/summary>/)?.[1] ?? "";
  assert.match(summary, /First place on the APG leaderboard/);
  assert.doesNotMatch(summary, /deterministic-composition|get_leaders/);
  assert.match(html, /Exact source text:.*get_leaders APG board/);
});
