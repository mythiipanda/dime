import test from "node:test";
import assert from "node:assert/strict";
import { citationDetails, unitNamesStat } from "./citation-details";
import type { PiSource } from "./evidence";

function source(rows: Record<string, unknown>[]): PiSource {
  return {
    ref: "s1",
    tool: "get_leaders",
    label: "illustrative_impact",
    args: {},
    rows,
    units: { impact: "points/100" },
    data: {},
  } as unknown as PiSource;
}

test("headline prefers named player fields even when the metric comes first in key order", () => {
  const detail = citationDetails(source([{ impact: 6.4, gp: 46, player: "Rowan Example" }]), { ref: "s1", row: 0, columns: ["impact"] });
  assert.equal(detail.headline?.identity, "Rowan Example");
  assert.equal(detail.headline?.column, "Impact");
  assert.equal(detail.headline?.value, "6.4");
  assert.equal(detail.headline?.unit, "points/100");
});

test("headline uses player_name and team fields as named identity fallbacks", () => {
  const named = citationDetails(source([{ pts: 24.6, player_name: "Alex Example" }]), { ref: "s1", row: 0, columns: ["pts"] });
  assert.equal(named.headline?.identity, "Alex Example");
  const teamed = citationDetails(source([{ pts: 24.6, team: "Fixture City" }]), { ref: "s1", row: 0, columns: ["pts"] });
  assert.equal(teamed.headline?.identity, "Fixture City");
});

test("headline omits identity when no named field exists or the name is null", () => {
  const unnamed = citationDetails(source([{ impact: 6.4, gp: 46 }]), { ref: "s1", row: 0, columns: ["impact"] });
  assert.equal(unnamed.headline?.identity, "");
  const nullNamed = citationDetails(source([{ impact: 6.4, player: null }]), { ref: "s1", row: 0, columns: ["impact"] });
  assert.equal(nullNamed.headline?.identity, "");
});

test("headline renders null values as an em dash without a dangling unit", () => {
  const detail = citationDetails(source([{ player: "Marlowe Example", stl: null }]), { ref: "s1", row: 0, columns: ["stl"] });
  assert.equal(detail.headline?.value, "\u2014");
  assert.equal(detail.headline?.unit, "");
});

test("headline omits the unit entirely when the column declares none", () => {
  const detail = citationDetails(source([{ player: "Alex Example", ast: 7.2 }]), { ref: "s1", row: 0, columns: ["ast"] });
  assert.equal(detail.headline?.value, "7.2");
  assert.equal(detail.headline?.unit, "");
});

test("extraRows drops the headline metric and keeps additional columns", () => {
  const detail = citationDetails(source([{ player: "Alex Example", pts: 24.6, ast: 7.2 }]), { ref: "s1", row: 0, columns: ["pts", "ast"] });
  assert.deepEqual(Object.keys(detail.extraRows[0] ?? {}), ["ast"]);
  const single = citationDetails(source([{ player: "Rowan Example", impact: 6.4 }]), { ref: "s1", row: 0, columns: ["impact"] });
  assert.equal(single.extraRows.length, 0);
});

test("unitNamesStat flags units that already name the stat", () => {
  assert.equal(unitNamesStat("Pts", "points/game"), true);
  assert.equal(unitNamesStat("Ast", "assists/game"), true);
  assert.equal(unitNamesStat("Reb", "rebounds/game"), true);
});

test("unitNamesStat keeps labels for ambiguous units", () => {
  assert.equal(unitNamesStat("Impact", "points/100"), false);
  assert.equal(unitNamesStat("Pts", "%"), false);
  assert.equal(unitNamesStat("Tpm", "threes/100"), false);
});

test("unitNamesStat never flags an empty unit", () => {
  assert.equal(unitNamesStat("Stl", ""), false);
  assert.equal(unitNamesStat("Stl", "  "), false);
});
