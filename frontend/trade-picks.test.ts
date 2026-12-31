import test from "node:test";
import assert from "node:assert/strict";
import {
  parsePickId,
  pickIdLabel,
  pickKey,
} from "./components/dime/views/TradesView";
import { hydrateLegs, tradeLegs } from "./components/dime/views/trades/hydrate";
import { buildAskText, buildCapMoves, buildTradeContext } from "./components/dime/views/trades/trade-artifacts";
import { tradeVerdict } from "./lib/trade-terms";
import { asResolvedArtifacts } from "./lib/stream/artifacts";
import { tradeVerdictFixture } from "./lib/generative-fixture";

test("cap moves use the matching contract dollars or omit unknown amounts, never rounded millions", () => {
  const { teams, pkgs } = hydrateLegs([
    { from: "BOS", to: "NYK", players: ["Forward"] },
    { from: "NYK", to: "BOS", players: ["Guard"] },
  ]);
  const base = { state: "ready" as const, season: "2026-27", source: "fixture", picks: [] };
  const cap = buildCapMoves(teams, pkgs, {
    BOS: { ...base, players: [{ name: "Forward", salary: 7.7, contract: { years: 2, remainingSalary: 15.8, salaryDollars: 7_691_357 } }] },
    NYK: { ...base, players: [{ name: "Guard", salary: 3.1 }] },
  }, teams.indexOf("BOS"), "group");
  assert.deepEqual(cap?.moves.map(move => move.amount), [7_691_357, undefined]);
});

test("pick identity preserves protection through evaluation serialization", () => {
  const pick = {
    year: 2028,
    round: 1,
    orig: "LAC",
    protection: "Top-16 protected",
    conditional: false,
    summary: "LA Clippers' 2028 first",
  };
  const id = pickKey(pick);
  assert.notEqual(
    id,
    "2028-1-LAC",
    "the identity cannot collapse protected and unprotected picks",
  );
  assert.deepEqual(parsePickId(id), {
    year: 2028,
    round: 1,
    protection: "Top-16 protected",
  });
  assert.match(pickIdLabel(id), /2028 R1 \(via LAC\), top-16 protected/, "the display label normalizes protection casing while the identity keeps the raw string");
});

test("legacy saved pick identities still evaluate without inventing protection", () => {
  assert.deepEqual(parsePickId("2029-2-BOS"), { year: 2029, round: 2 });
  assert.equal(pickIdLabel("2029-2-BOS"), "2029 R2 (via BOS)");
});

test("an unknown evaluator verdict stays unresolved even when salaries match", () => {
  const rows = [{ team: "BOS", matching_ok: true }, { team: "LAL", matching_ok: true }];
  for (const legal of [false, true, null, undefined]) {
    const result = { rows, legal };
    assert.equal(tradeVerdict(result), legal ?? null);
  }
});

test("a resolved verdict keeps split destinations, pick swaps and exceptions through Ask and Cap", () => {
  const pick = { year: 2029, round: 1, swap: true, protection: "top-4 protected" };
  const tpes = [{ team: "DAL", amount: 2_500_000, origin_year: 2025 }];
  const season = "2025-26";
  const legs = [
    { from: "DAL", to: "NYK", players: ["Alpha"], picks: [] },
    { from: "DAL", to: "MIA", players: ["Bravo"], picks: [pick] },
    { from: "NYK", to: "MIA", players: ["Charlie"], picks: [] },
    { from: "MIA", to: "DAL", players: ["Delta"], picks: [] },
  ];
  const construction = { legs, season, tpes };
  const [verdict] = asResolvedArtifacts([{ ...tradeVerdictFixture, construction }]);
  assert.ok(verdict.kind === "trade_verdict" && verdict.construction);
  assert.deepEqual(verdict.construction, construction);
  const { teams, pkgs } = hydrateLegs(verdict.construction.legs);
  assert.deepEqual(tradeLegs(teams, pkgs), legs);
  const check = { state: "ok-legs" as const, legal: null, issues: ["Payroll unknown"], rows: [], disclaimer: "" };
  const ask = buildAskText(teams, pkgs, check, season, tpes);
  assert.match(ask, /2025-26/);
  assert.match(ask, /DAL sends Bravo, 2029 R1 swap \(top-4 protected\) to MIA/);
  assert.match(ask, /legality unresolved/);
  assert.doesNotMatch(ask, /not legal/);
  const { entities } = buildTradeContext(teams, pkgs, check, season, tpes);
  assert.deepEqual(entities, { teams, season, tpes, legs, issues: check.issues, legal: null });
  const cap = buildCapMoves(teams, pkgs, {}, teams.indexOf("MIA"), "trade-id");
  assert.deepEqual(cap?.moves.map(move => move.player), ["Delta", "Bravo", "Charlie"]);
  pkgs[0].players = ["Alpha", "Echo"];
  const edited = tradeLegs(teams, pkgs);
  assert.deepEqual(edited[0].players, ["Alpha", "Echo"]);
  assert.deepEqual(edited[1], { ...legs[1], players: [] });
});
