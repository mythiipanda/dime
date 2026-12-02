import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAnalyst } from "../dist/analyst.js";
import { createProductServer } from "../dist/http.js";

function fixture(data) {
  const root = mkdtempSync(join(tmpdir(), "dime-scenario-simulator-"));
  const env = { ...process.env, DIME_CONVERSATION_STORE: join(root, "chat.sqlite"), DIME_PROJECT_STORE: join(root, "projects.sqlite"), DIME_WORKSPACE_STORE: join(root, "workspaces.sqlite") };
  const analyst = createAnalyst({ env, resolveModel: () => { throw new Error("No provider required"); }, saveChat: async () => {}, saveRun: async () => {} });
  const server = createProductServer({ env, data, analyst, manifest: {} });
  return { server, root };
}

async function post(server, payload) {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}/api/scenarios/simulate`;
  const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
  const body = await response.json();
  return { status: response.status, body };
}

function scenarioPayload() {
  return {
    team: "BOS",
    season: "2026-27",
    moves: [
      { kind: "trade_out", player: "Outgoing Player", amount: 20000000, group: "g1" },
      { kind: "trade_in", player: "Incoming Player", amount: 24000000, group: "g1" },
      { kind: "signing", player: "Free Agent", amount: 12800000, years: 2, exception: "mle" },
      { kind: "extend", player: "Extension Player", first_year_amount: 50000000, years: 2 },
    ],
    groups: { g1: { partner: "DEN" } },
  };
}

test("scenario simulator evaluates ordered grouped prefixes through existing domain tools", async () => {
  const calls = [];
  const data = {
    close: async () => {},
    call: async (name, payload) => {
      calls.push({ name, payload });
      if (name === "product_cap_projection") return { ok: true, seasons: [] };
      if (name === "product_cap_scenario_eval") return { ok: true, moves: [], errors: [] };
      if (name === "product_trade_legs") return { ok: true, rows: [] };
      throw new Error(`unexpected ${name}`);
    },
  };
  const { server, root } = fixture(data);
  try {
    const out = await post(server, scenarioPayload());
    assert.equal(out.status, 200);
    assert.equal(out.body.ok, true);
    assert.equal(out.body.steps.length, 3);
    assert.deepEqual(out.body.steps[0].move_indices, [0, 1]);
    assert.equal(out.body.steps[0].kind, "trade");
    assert.equal(out.body.steps[1].kind, "signing");
    assert.equal(out.body.steps[2].kind, "extension");
    const names = calls.map(call => call.name);
    assert.equal(names.filter(name => name === "product_cap_projection").length, 4);
    assert.equal(names.filter(name => name === "product_cap_scenario_eval").length, 3);
    assert.equal(names.filter(name => name === "product_trade_legs").length, 1);
    const secondValidation = calls.filter(call => call.name === "product_cap_scenario_eval")[1];
    assert.equal(secondValidation.payload.payload.moves.length, 3);
    assert.equal(secondValidation.payload.payload.moves[2].mechanism, "ntmle");
    assert.equal("exception" in secondValidation.payload.payload.moves[2], false);
    assert.equal("group" in secondValidation.payload.payload.moves[0], false);
    const tradeCall = calls.find(call => call.name === "product_trade_legs");
    assert.deepEqual(JSON.parse(tradeCall.payload.legs), [
      { from: "BOS", to: "DEN", players: ["Outgoing Player"] },
      { from: "DEN", to: "BOS", players: ["Incoming Player"] },
    ]);
    assert.match(String(out.body.steps[2].notes[0]), /current-season validation excludes extension/);
  } finally {
    server.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("scenario simulator truthfully reports incomplete trade construction", async () => {
  const data = { close: async () => {}, call: async () => ({ ok: true }) };
  const { server, root } = fixture(data);
  try {
    const payload = scenarioPayload();
    payload.groups = {};
    const out = await post(server, payload);
    assert.equal(out.status, 200);
    assert.equal(out.body.steps[0].trade_legality.ok, false);
    assert.match(String(out.body.steps[0].trade_legality.error), /partner team/);
  } finally {
    server.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("scenario simulator rejects more than three sequential transactions", async () => {
  const data = { close: async () => {}, call: async () => ({ ok: true }) };
  const { server, root } = fixture(data);
  try {
    const payload = scenarioPayload();
    payload.moves.push({ kind: "waive", player: "Extra Player" });
    const out = await post(server, payload);
    assert.equal(out.status, 422);
    assert.match(String(out.body.error), /at most three/);
  } finally {
    server.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("scenario simulator rejects malformed payloads", async () => {
  const data = { close: async () => {}, call: async () => ({ ok: true }) };
  const { server, root } = fixture(data);
  try {
    const payload = scenarioPayload();
    payload.injected = true;
    const out = await post(server, payload);
    assert.equal(out.status, 422);
  } finally {
    server.close();
    rmSync(root, { recursive: true, force: true });
  }
});
