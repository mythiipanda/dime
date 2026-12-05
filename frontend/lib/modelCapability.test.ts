import test from "node:test";
import assert from "node:assert/strict";
import { AUTO_MODEL_ID, modelCapability, tierLabel } from "./modelCapability";

test("model capability tiers follow the catalog slugs", () => {
  assert.deepEqual(modelCapability("nvidia:nemotron-3.5-lightning-30b-a3b"), { descriptor: "Fast, light reasoning", tier: 1 });
  assert.deepEqual(modelCapability("gemini:gemini-4-hydrogen"), { descriptor: "Deep multi-step analysis", tier: 3 });
  assert.deepEqual(modelCapability("amd:DeepSeek-V4-Flash"), { descriptor: "Balanced speed and depth", tier: 2 });
  assert.deepEqual(modelCapability("openrouter:nvidia/nemotron-3-ultra-550b-a55b:free"), { descriptor: "Deep multi-step analysis", tier: 3 });
  assert.equal(modelCapability("custom:unknown-endpoint").tier, 2);
  assert.equal(tierLabel(1), "Fast and cheap");
  assert.equal(tierLabel(3), "Deep and expensive");
  assert.equal(AUTO_MODEL_ID, "auto");
});
