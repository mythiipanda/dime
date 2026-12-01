import test from "node:test";
import assert from "node:assert/strict";

const { withModelWaitHeartbeat, modelWaitHeartbeatMs } = await import("../dist/analyst.js");

const sleep = ms => new Promise(r => setTimeout(r, ms));

test("beats interleave during dead air without reordering inner events", async () => {
  async function* inner() {
    yield "a";
    await sleep(250);
    yield "b";
  }
  const seen = [];
  for await (const ev of withModelWaitHeartbeat(inner(), 60, elapsed => `beat:${Math.round(elapsed)}`))
    seen.push(ev);
  assert.equal(seen[0], "a");
  assert.equal(seen.at(-1), "b");
  const beats = seen.filter(x => typeof x === "string" && x.startsWith("beat:"));
  assert.ok(beats.length >= 2, `expected multiple beats during 250ms dead air, got ${beats.length}`);
  assert.equal(seen.filter(x => x === "b").length, 1);
});

test("no beats when inner events flow faster than the interval", async () => {
  async function* inner() {
    yield "x";
    yield "y";
  }
  const seen = [];
  for await (const ev of withModelWaitHeartbeat(inner(), 5000, () => "beat"))
    seen.push(ev);
  assert.deepEqual(seen, ["x", "y"]);
});

test("completion after beats terminates cleanly", async () => {
  async function* inner() {
    await sleep(150);
    return;
  }
  const seen = [];
  for await (const ev of withModelWaitHeartbeat(inner(), 40, () => "beat"))
    seen.push(ev);
  assert.ok(seen.length >= 2);
  assert.ok(seen.every(x => x === "beat"));
});

test("interval parses env with sane fallback", () => {
  assert.equal(modelWaitHeartbeatMs({}), 10000);
  assert.equal(modelWaitHeartbeatMs({ DIME_MODEL_WAIT_HEARTBEAT_MS: "4000" }), 4000);
  assert.equal(modelWaitHeartbeatMs({ DIME_MODEL_WAIT_HEARTBEAT_MS: "garbage" }), 10000);
  assert.equal(modelWaitHeartbeatMs({ DIME_MODEL_WAIT_HEARTBEAT_MS: "-5" }), 10000);
});
