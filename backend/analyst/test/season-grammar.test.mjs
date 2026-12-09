import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { canonicalSeasonLabel, currentSeason, parseUserSeason, currentSeasonReferenceRegex, extractSqlSeasonLabels, seasonFromEndYear, seasonFromStartYear, seasonsNear, SEASON_START_DAY, SEASON_START_MONTH } from "../dist/season-grammar.js";
import { auditImpossibleGamesPlayed, auditSeasonAlignment } from "../dist/verify-answer.js";

const fixture = JSON.parse(readFileSync(new URL("../../shared/season_grammar.json", import.meta.url), "utf8"));



test("season boundary constants match the golden fixture", () => {
  assert.equal(SEASON_START_MONTH, fixture.boundary.seasonStartMonth);
  assert.equal(SEASON_START_DAY, fixture.boundary.seasonStartDay);
});

test("user season inputs match the cross-language golden fixture", () => {
  for (const item of fixture.userInputs) {
    const parsed = parseUserSeason(item.input);
    assert.equal(parsed.status, item.status, item.input);
    assert.equal(parsed.value, item.expected, item.input);
  }
});

test("strict labels match the cross-language golden fixture", () => {
  for (const item of fixture.strictLabels)
    assert.equal(canonicalSeasonLabel(item.input), item.expected ?? undefined, item.input);
});

test("text season normalization accepts only adjacent seasons", () => {
  assert.deepEqual(seasonsNear("in 2024-25 data"), ["2024-25"]);
  assert.deepEqual(seasonsNear("in 2024/2025 data"), ["2024-25"]);
  assert.deepEqual(seasonsNear("in 2024-26 data"), []);
});

test("season encodings match the cross-language golden fixture", () => {
  for (const item of fixture.endYears)
    assert.equal(seasonFromEndYear(item.input), item.expected ?? undefined, String(item.input));
  for (const item of fixture.nbaSeasonIds)
    assert.equal(seasonFromStartYear(item.input), item.expected ?? undefined, String(item.input));
});

test("July rollover current-season dates match the golden fixture", () => {
  for (const item of fixture.dates)
    assert.equal(currentSeason(new Date(`${item.date}T00:00:00Z`)), item.current, item.date);
});

test("SQL season extraction validates labels and end-year boundaries", () => {
  for (const item of fixture.sql)
    assert.deepEqual(extractSqlSeasonLabels(item.text), item.expected, item.text);
});

test("current-season references are injected dynamically rather than hardcoded", () => {
  const regex = currentSeasonReferenceRegex("2039-40");
  assert.equal(regex.test("the season of 2039-40"), true);
  assert.equal(regex.test("the season of 2026-27"), false);
  assert.equal(regex.test("this NBA season"), true);
});

function sourceRecord(rows) {
  const result = { rows };
  return {
    ref: "season-fixture",
    callId: "season-fixture-call",
    tool: "sql_exec",
    response: {
      content: [{ type: "text", text: JSON.stringify(result) }],
      structuredContent: result,
      isError: false,
    },
  };
}

test("season alignment accepts an injected current-season authority", () => {
  const record = sourceRecord([{ player: "Fixture Player", pts: 20, season: "2039-40" }]);
  assert.deepEqual(auditSeasonAlignment("top scorers?", [record], undefined, "2039-40"), []);
  const flags = auditSeasonAlignment("top scorers?", [record], undefined, "2040-41");
  assert.equal(flags.length, 1);
  assert.match(flags[0], /2040-41/);
});

test("games-played ceiling follows the injected audit calendar across July rollover", () => {
  const record = sourceRecord([{ player: "Fixture Player", gp: 40, season: "2039-40" }]);
  const flags = auditImpossibleGamesPlayed("top scorers this season?", [record], new Date(Date.UTC(2039, 10, 20)));
  assert.equal(flags.length, 1);
  assert.match(flags[0], /games-played/);
});
