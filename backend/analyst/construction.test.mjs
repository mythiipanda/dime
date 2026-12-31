import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveTradeVerdict } from "./dist/trade-verdict.js";
import { resolveCapSummary } from "./dist/cap-summary.js";
import { tradeConstructionFromArgs, capConstructionFromArgs, constructionSeasonEcho } from "./dist/construction.js";
import { attachVerdict } from "./test-helpers/verdict-oracle.mjs";
import { comparisonBoardPayloadSchema } from "./dist/object-payloads.js";
import { Value } from "typebox/value";

function record(tool, args, result) {
  return { ref: "r1", callId: "c1", tool, args, response: { content: [], structuredContent: result, isError: false } };
}

const tradeArgs = {
  legs: JSON.stringify([
    { from: "DAL", to: "MIL", players: ["Klay Thompson"], picks: [{ year: 2029, round: 1 }] },
    { from: "MIL", to: "DAL", players: ["Kyle Kuzma"] },
  ]),
  season: "2026-27",
};
const tradeResult = attachVerdict({
  legal: true,
  rows: [
    { team: "DAL", players_out: ["Klay Thompson"], players_in: ["Kyle Kuzma"], outgoing: 16000000, incoming: 15000000, payroll_before: 189000000, payroll_after: 188000000 },
    { team: "MIL", players_out: ["Kyle Kuzma"], players_in: ["Klay Thompson"], outgoing: 15000000, incoming: 16000000, payroll_before: 170000000, payroll_after: 171000000 },
  ],
  issues: [],
}, "get_trade_legality");

test("trade_verdict embeds the construction validated against the object payload shape", () => {
  const out = resolveTradeVerdict({ kind: "trade_verdict", title: "t", ref: "r1" }, () => record("get_trade_legality", tradeArgs, tradeResult));
  assert.ok(out.construction, "construction embedded");
  assert.equal(out.construction.season, "2026-27");
  assert.equal(out.construction.legs.length, 2);
  assert.equal(out.construction.legs[0].from, "DAL");
  assert.equal(out.construction.legs[0].picks[0].year, 2029);
});

test("trade construction falls back to the result season echo when args omit it", () => {
  const args = { legs: tradeArgs.legs };
  const out = tradeConstructionFromArgs(args, "2026-27");
  assert.equal(out?.season, "2026-27");
  assert.equal(tradeConstructionFromArgs(args), undefined, "no season anywhere means no construction");
});

test("a two-team trade check opens with the evaluated season and outgoing packages", () => {
  const args = { team_a: "DAL", players_a: "Alpha, Beta", team_b: "NYK", players_b: "Gamma" };
  const season = constructionSeasonEcho({ meta: { season: "2025-26" } });
  assert.deepEqual(tradeConstructionFromArgs(args, season), {
    season: "2025-26", legs: [
      { from: "DAL", to: "NYK", players: ["Alpha", "Beta"] },
      { from: "NYK", to: "DAL", players: ["Gamma"] },
    ],
  });
  assert.equal(tradeConstructionFromArgs({ ...args, players_a: "", players_b: "" }, season), undefined);
});

test("trade_verdict retains all leg and exception terms or declines an unsupported construction", () => {
  const tpes = [{ team: "DAL", amount: 2_500_000, kind: "ordinary", origin_year: 2025 }];
  const legs = JSON.parse(tradeArgs.legs);
  legs[0].picks[0].protection = "top-4 protected";
  const args = { season: "2025-26", legs: JSON.stringify(legs), tpe: JSON.stringify(tpes) };
  const out = resolveTradeVerdict({ kind: "trade_verdict", title: "t", ref: "r1" }, () => record("get_trade_legality", args, tradeResult));
  assert.deepEqual(out.construction, { legs, season: args.season, tpes });
  const payload = { entity_type: "trade", season: args.season, entities: [{ id: "one", kind: "trade", ...out.construction }] };
  assert.equal(Value.Check(comparisonBoardPayloadSchema, payload), true);
  payload.entities[0].tpes = [{ team: "DAL", amount: -1 }];
  assert.equal(Value.Check(comparisonBoardPayloadSchema, payload), false);
  assert.equal(tradeConstructionFromArgs({ ...args, tpe: "not json" }), undefined);
  assert.equal(tradeConstructionFromArgs({ ...args, tpe: '[{"team":"DAL","amount":0}]' }), undefined);
});

test("cap_summary embeds normalized moves: named signings, bare amounts, waive stretch", () => {
  const args = { team: "DAL", signings: "Reggie Bullock=12M, 3000000", waive_players: "Klay Thompson", stretch: true, season: "2026-27" };
  const result = { summary: { team: "DAL", season: "2026-27", payroll_before: 180000000, payroll_after: 189000000 }, rows: [{ kind: "signing", detail: "x", delta: 1, payroll: 2 }] };
  const out = resolveCapSummary({ kind: "cap_summary", title: "t", ref: "r1" }, () => record("get_cap_scenario", args, result));
  assert.ok(out.construction);
  assert.equal(out.construction.team, "DAL");
  const moves = out.construction.moves;
  assert.equal(moves.length, 3);
  assert.deepEqual(moves[0], { kind: "signing", label: "Reggie Bullock", amount: 12000000 });
  assert.equal(moves[1].amount, 3000000);
  assert.deepEqual(moves[2], { kind: "waive", player: "Klay Thompson", stretch: true });
});

test("cap construction covers trade moves and the waiver date", () => {
  const args = { team: "DAL", in_players: "Kyle Kuzma", trade_out_players: "Klay Thompson, Max Christie", waiver_date: "2026-08-15", season: "2026-27" };
  const out = capConstructionFromArgs(args);
  assert.equal(out.waiver_date, "2026-08-15");
  assert.equal(out.moves.filter((m) => m.kind === "trade_in").length, 1);
  assert.equal(out.moves.filter((m) => m.kind === "trade_out").length, 2);
});

test("malformed args never break artifact resolution — construction simply absent", () => {
  const broken = { legs: "not json at all", season: "2026-27" };
  assert.equal(tradeConstructionFromArgs(broken), undefined);
  const out = resolveTradeVerdict({ kind: "trade_verdict", title: "t", ref: "r1" }, () => record("get_trade_legality", broken, tradeResult));
  assert.equal(out.construction, undefined);
  assert.equal(out.legal, true, "artifact itself still resolves");
});

test("schema-incompatible legs are refused rather than embedded lossy", () => {
  const bad = { legs: JSON.stringify([{ from: "DAL", to: "MIL", players: ["x"], evil: "x".repeat(200) }]), season: "2026-27" };
  assert.equal(tradeConstructionFromArgs(bad), undefined, "additionalProperties violation rejected");
});
