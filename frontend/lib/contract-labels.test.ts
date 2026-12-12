import assert from "node:assert/strict";
import { test } from "node:test";
import { contractLabel, contractNounLabel } from "./contract-labels";

test("machine constants resolve to human labels", () => {
  assert.equal(contractLabel("DVET-EXT"), "designated veteran extension");
  assert.equal(contractLabel("DRK-EXT"), "designated rookie extension");
  assert.equal(contractLabel("RK-2ND"), "second-round rookie contract");
  assert.equal(contractLabel("Veteran"), "veteran contract");
  assert.equal(contractLabel("Veteran Minimum"), "minimum contract");
  assert.equal(contractLabel("Free Agent"), "free-agent contract");
});

test("already-human labels pass through", () => {
  assert.equal(contractLabel("Rookie Scale"), "rookie scale");
  assert.equal(contractLabel("Rookie Extension"), "rookie extension");
  assert.equal(contractLabel("Sign and Trade"), "sign and trade");
  assert.equal(contractLabel("Two-way"), "two-way");
});

test("unknown machine strings never render raw", () => {
  assert.equal(contractLabel("nan"), "type unavailable");
  assert.equal(contractLabel("rookie-maximum-extension"), "type unavailable");
  assert.equal(contractLabel(""), "type unavailable");
  assert.equal(contractLabel(null), "type unavailable");
  assert.equal(contractLabel(undefined), "type unavailable");
});

test("contract noun labels use curated decision language", () => {
  assert.equal(contractNounLabel("DVET-EXT", { underContract: true }), "Designated veteran extension");
  assert.equal(contractNounLabel("DRK-EXT", { underContract: true }), "Rookie-scale extension");
  assert.equal(contractNounLabel("RK-2ND", { underContract: true }), "Second-round rookie deal");
  assert.equal(contractNounLabel("Veteran", { underContract: true }), "Veteran deal");
  assert.equal(contractNounLabel("Rookie Extension", { underContract: true }), "Rookie-scale extension");
  assert.equal(contractNounLabel("Rookie Scale", { underContract: true }), "Rookie-scale deal");
  assert.equal(contractNounLabel("Supermax Extension", { underContract: true }), "Designated veteran extension");
  assert.equal(contractNounLabel("Exhibit 10", { underContract: true }), "Exhibit 10 deal");
  assert.equal(contractNounLabel("Free Agent", { underContract: true }), null);
  assert.equal(contractNounLabel("Free Agent", { underContract: false }), "Free agent");
  assert.equal(contractNounLabel("rookie-maximum-extension", { underContract: true }), null);
  assert.equal(contractNounLabel("Non Bird", { underContract: true }), null);
});

test("faTypeLabel humanizes free-agency status enums and never renders raw keys", async () => {
  const { faTypeLabel } = await import("./contract-labels");
  assert.equal(faTypeLabel("ufa"), "unrestricted");
  assert.equal(faTypeLabel("rfa"), "restricted");
  assert.equal(faTypeLabel("team_option"), "team option");
  assert.equal(faTypeLabel("player_option"), "player option");
  assert.equal(faTypeLabel("two_way"), "two-way");
  assert.equal(faTypeLabel("some_future_machine_key"), "free-agent type unavailable");
  assert.equal(faTypeLabel(""), "free-agent type unavailable");
  assert.equal(faTypeLabel(null), "free-agent type unavailable");
});
