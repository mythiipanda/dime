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
  assert.equal(contractLabel("nan"), "contract");
  assert.equal(contractLabel("rookie-maximum-extension"), "contract");
  assert.equal(contractLabel(""), "contract");
  assert.equal(contractLabel(null), "contract");
  assert.equal(contractLabel(undefined), "contract");
});
