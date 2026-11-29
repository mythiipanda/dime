import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAnalyst } from "./dist/analyst.js";
import { createProductServer } from "./dist/http.js";

function fixture(data) {
  const root = mkdtempSync(join(tmpdir(), "dime-cap-projection-route-"));
  const env = { ...process.env, DIME_CONVERSATION_STORE: join(root, "chat.sqlite"), DIME_PROJECT_STORE: join(root, "projects.sqlite"), DIME_WORKSPACE_STORE: join(root, "workspaces.sqlite") };
  const analyst = createAnalyst({ env, resolveModel: () => { throw new Error("No provider required"); }, saveChat: async () => {}, saveRun: async () => {} });
  const server = createProductServer({ env, data, analyst, manifest: {} });
  return { server, root };
}

async function post(server, payload) {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}/api/cap/projection`;
  const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
  const body = await response.json();
  return { status: response.status, body };
}

test("cap projection route accepts and forwards protection, set-off, and extension inputs", async () => {
  const calls = [];
  const data = { close: async () => {}, call: async (name, payload) => { calls.push({ name, payload }); return { ok: true }; } };
  const { server, root } = fixture(data);
  const move = {
    kind: "waive",
    player: "Example Player",
    season: "2026-27",
    stretch: true,
    protection_schedule: { "2026-27": 10000000, "2027-28": 10000000 },
    subsequent_compensation: 4185116,
    subsequent_compensation_by_season: { "2026-27": 4185116, "2027-28": 4185116 },
    subsequent_contract_years: 2,
    years_of_service_at_termination: 3,
    termination_season: "2026-27",
    waiver_date: "2026-08-15",
    original_contract_end: "2027-28"
  };
  const extension = {
    kind: "extend",
    player: "Example Player",
    season: "2027-28",
    years: 2,
    first_year_amount: 50000000,
    extension_type: "veteran",
    higher_max_criteria_met: true,
    max_percentage: 30,
    years_of_service: 8
  };
  try {
    const out = await post(server, { team: "TST", season: "2026-27", waiver_date: "2026-08-15", moves: [move, extension] });
    assert.equal(out.status, 200);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].name, "product_cap_projection");
    assert.equal(calls[0].payload.payload.waiver_date, "2026-08-15");
    assert.deepEqual(calls[0].payload.payload.moves, [move, extension]);
  } finally {
    server.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("cap projection route keeps rejecting undeclared move keys", async () => {
  const data = { close: async () => {}, call: async () => ({ ok: true }) };
  const { server, root } = fixture(data);
  try {
    const out = await post(server, { team: "TST", moves: [{ kind: "waive", player: "Example Player", undeclared: true }] });
    assert.equal(out.status, 422);
  } finally {
    server.close();
    rmSync(root, { recursive: true, force: true });
  }
});
