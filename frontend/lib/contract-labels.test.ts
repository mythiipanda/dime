import assert from "node:assert/strict";
import { test } from "node:test";
import { contractLabel } from "./contract-labels";

test("machine constants resolve to human labels", () => {
  assert.equal(contractLabel("DVET-EXT"), "designated veteran extension");
  assert.equal(contractLabel("DRK-EXT"), "designated rookie extension");
  assert.equal(contractLabel("RK-2ND"), "second-round rookie contract");
  assert.equal(contractLabel("Veteran"), "veteran contract");
  assert.equal(contractLabel("Veteran Minimum"), "minimum contract");
  assert.equal(contractLabel("Free Agent"), "free-agent contract");
});

test("already-human labels pass through", () => {
  assert.equal(contractLabel("Rookie Scale"), "Rookie Scale");
  assert.equal(contractLabel("Rookie Extension"), "Rookie Extension");
  assert.equal(contractLabel("Sign and Trade"), "Sign and Trade");
  assert.equal(contractLabel("Two-way"), "Two-way");
});

test("unknown machine strings never render raw", () => {
  assert.equal(contractLabel("nan"), "contract type unavailable");
  assert.equal(contractLabel("rookie-maximum-extension"), "contract type unavailable");
  assert.equal(contractLabel(""), "contract type unavailable");
  assert.equal(contractLabel(null), "contract type unavailable");
  assert.equal(contractLabel(undefined), "contract type unavailable");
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
