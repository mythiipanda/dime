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
  if (!server.listening) await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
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

test("adjacent distinct trades are separated for validation and remapped to user move indices", async () => {
  const calls = [];
  const data = {
    close: async () => {},
    call: async (name, payload) => {
      calls.push({ name, payload });
      if (name === "product_cap_projection") return { ok: true, seasons: [] };
      if (name === "product_cap_scenario_eval") {
        const moves = payload.payload.moves;
        const boundary = moves.findIndex(move => move.kind === "transaction_boundary");
        const last = moves.length - 1;
        return {
          ok: true,
          errors: [
            ...(boundary >= 0 ? [{ move: String(boundary), error: "unknown move kind 'transaction_boundary'" }] : []),
            { move: String(last), error: "synthetic validation failure" },
          ],
          illegal_move_indices: [last - 1, last],
          unvalidated_move_indices: [last],
          hard_cap_triggers: [{ move_index: last, status: "prohibited" }],
          would_be_hard_cap_triggers: [{ move_index: last, status: "prohibited" }],
          signing_validations: [{ move_index: last }],
          matching: { evaluation_move_index: last },
        };
      }
      if (name === "product_trade_legs") return { ok: true, legal: true, issues: [], rows: [] };
      throw new Error(`unexpected ${name}`);
    },
  };
  const { server, root } = fixture(data);
  try {
    const out = await post(server, {
      team: "BOS",
      season: "2026-27",
      moves: [
        { kind: "trade_out", player: "First Out", group: "g1" },
        { kind: "trade_in", player: "First In", group: "g1" },
        { kind: "trade_out", player: "Second Out", group: "g2" },
        { kind: "trade_in", player: "Second In", group: "g2" },
      ],
      groups: { g1: { partner: "DEN" }, g2: { partner: "MIA" } },
    });
    assert.equal(out.status, 200);
    assert.equal(out.body.steps.length, 2);
    const validations = calls.filter(call => call.name === "product_cap_scenario_eval");
    assert.equal(validations.length, 2);
    assert.deepEqual(validations[1].payload.payload.moves.map(move => move.kind), ["trade_out", "trade_in", "transaction_boundary", "trade_out", "trade_in"]);
    assert.equal(validations[1].payload.payload.moves.filter(move => move.kind === "transaction_boundary").length, 1);
    const validation = out.body.steps[1].validation;
    assert.deepEqual(validation.errors, [{ move: "3", error: "synthetic validation failure" }]);
    assert.deepEqual(validation.illegal_move_indices, [2, 3]);
    assert.deepEqual(validation.unvalidated_move_indices, [3]);
    assert.equal(validation.hard_cap_triggers[0].move_index, 3);
    assert.equal(validation.would_be_hard_cap_triggers[0].move_index, 3);
    assert.equal(validation.signing_validations[0].move_index, 3);
    assert.equal(validation.matching.evaluation_move_index, 3);
  } finally {
    server.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("extension filtering preserves original validation error positions", async () => {
  const data = {
    close: async () => {},
    call: async name => {
      if (name === "product_cap_projection") return { ok: true, seasons: [] };
      if (name === "product_cap_scenario_eval") return {
        ok: true,
        errors: [{ move: "0", error: "post-extension failure" }],
        illegal_move_indices: [0],
        unvalidated_move_indices: [0],
        hard_cap_triggers: [{ move_index: 0, status: "prohibited" }],
        signing_validations: [{ move_index: 0 }],
      };
      throw new Error(`unexpected ${name}`);
    },
  };
  const { server, root } = fixture(data);
  try {
    const out = await post(server, {
      team: "BOS",
      season: "2026-27",
      moves: [
        { kind: "extend", player: "Extension Player", first_year_amount: 50000000, years: 2 },
        { kind: "signing", player: "Free Agent", amount: 12000000, years: 1 },
      ],
    });
    assert.equal(out.status, 200);
    assert.equal(out.body.steps[0].validation, null);
    const validation = out.body.steps[1].validation;
    assert.deepEqual(validation.errors, [{ move: "1", error: "post-extension failure" }]);
    assert.deepEqual(validation.illegal_move_indices, [1]);
    assert.deepEqual(validation.unvalidated_move_indices, [1]);
    assert.equal(validation.hard_cap_triggers[0].move_index, 1);
    assert.equal(validation.signing_validations[0].move_index, 1);
  } finally {
    server.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("evaluation date and declared TPE inputs round-trip into validation and trade legality", async () => {
  const calls = [];
  const data = {
    close: async () => {},
    call: async (name, payload) => {
      calls.push({ name, payload });
      if (name === "product_cap_projection") return { ok: true, seasons: [] };
      if (name === "product_cap_scenario_eval") return { ok: true, errors: [] };
      if (name === "product_trade_legs") return { ok: true, legal: true, issues: [], rows: [], meta: { evaluation_date: payload.evaluation_date } };
      throw new Error(`unexpected ${name}`);
    },
  };
  const { server, root } = fixture(data);
  try {
    const payload = scenarioPayload();
    payload.evaluation_date = "2026-12-15";
    payload.tpes = [{ team: "BOS", amount: 8000000, kind: "ordinary", origin_year: 2025 }];
    const out = await post(server, payload);
    assert.equal(out.status, 200);
    const validationCall = calls.find(call => call.name === "product_cap_scenario_eval");
    assert.equal(validationCall.payload.payload.evaluation_date, "2026-12-15");
    const tradeCall = calls.find(call => call.name === "product_trade_legs");
    assert.equal(tradeCall.payload.evaluation_date, "2026-12-15");
    assert.deepEqual(JSON.parse(tradeCall.payload.tpes), payload.tpes);
    assert.equal(out.body.steps[0].trade_legality.meta.evaluation_date, "2026-12-15");
    assert.equal(out.body.steps[0].trade_legality.evaluation_scope, "league_baseline_at_evaluation_date");
    assert.ok(out.body.disclosures.some(disclosure => disclosure.includes("2026-12-15")));
    assert.ok(out.body.disclosures.some(disclosure => disclosure.includes("league baseline")));
  } finally {
    server.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("malformed and impossible evaluation dates reject instead of silently defaulting", async () => {
  const data = { close: async () => {}, call: async () => ({ ok: true }) };
  const { server, root } = fixture(data);
  try {
    for (const evaluationDate of ["12/15/2026", "2026-02-31", "2026-13-01", "2026-02-29"]) {
      const payload = scenarioPayload();
      payload.evaluation_date = evaluationDate;
      const out = await post(server, payload);
      assert.equal(out.status, 422, evaluationDate);
      assert.match(JSON.stringify(out.body), /date/i, evaluationDate);
    }
  } finally {
    server.close();
    rmSync(root, { recursive: true, force: true });
  }
});
