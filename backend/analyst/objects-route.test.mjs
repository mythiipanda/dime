import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAnalyst } from "./dist/analyst.js";
import { notebookPayloadSchema } from "./dist/object-payloads.js";
import { createProductServer } from "./dist/http.js";

const scenario = {
  team: "BOS",
  season: "2026-27",
  moves: [
    { kind: "waive", player: "Player One", stretch: true },
    { kind: "sign", label: "minimum signing", amount: 2300000 },
  ],
};

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "dime-objects-"));
  const env = {
    ...process.env,
    DIME_CONVERSATION_STORE: join(root, "chat.sqlite"),
    DIME_PROJECT_STORE: join(root, "projects.sqlite"),
    DIME_WORKSPACE_STORE: join(root, "workspaces.sqlite"),
    DIME_OBJECT_STORE: join(root, "objects.sqlite"),
  };
  const now = Date.now();
  const runs = [
    { question: "older question", answer: "older answer", tables: [{ title: "t" }], suggestions: [], created_at: new Date(now - 10000).toISOString(), run_id: "r1" },
    { question: "post-grant question", answer: "post-grant answer", tables: [], suggestions: [], created_at: new Date(now + 100000).toISOString(), run_id: "r2" },
  ];
  const data = {
    close: async () => {},
    call: async (op, args) => {
      if (op === "product_runs") {
        if (args.thread === "thread-owned") return { ok: true, runs };
        return { ok: true, runs: [] };
      }
      return { ok: true };
    },
  };
  const analyst = createAnalyst({ env, resolveModel: () => { throw new Error("No provider required"); }, saveChat: async () => {}, saveRun: async () => {} });
  const server = createProductServer({ env, data, analyst, manifest: {} });
  return { server, root };
}

test("objects route contract: trade_scenario kind validates legs payload", async () => {
  const { server, root } = fixture();
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  const owner = "client-trade-owner";
  const post = (path, payload, headers = {}) => fetch(url + path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(payload) });
  const trade = {
    legs: [
      { from: "DAL", to: "NYK", players: "Player One, Player Two", picks: [{ year: 2027, round: 1 }] },
      { from: "NYK", to: "DAL", players: "Player Three" },
    ],
    season: "2026-27",
  };
  try {
    for (const bad of [
      { kind: "trade_scenario", title: "t" },
      { kind: "trade_scenario", title: "t", payload: {} },
      { kind: "trade_scenario", title: "t", payload: { legs: [], season: "2026-27" } },
      { kind: "trade_scenario", title: "t", payload: { legs: [{ from: "DAL" }], season: "2026-27" } },
      { kind: "trade_scenario", title: "t", payload: { ...trade, extra: 1 } },
      { kind: "trade_scenario", title: "t", payload: { legs: [{ ...trade.legs[0], bogus: 1 }], season: "2026-27" } },
    ]) {
      const response = await post("/api/objects", bad, { "x-dime-owner": owner });
      assert.equal(response.status, 422, JSON.stringify(bad));
    }
    for (const badTpe of [
      { kind: "trade_scenario", title: "t", payload: { ...trade, tpes: [{ team: "DAL" }] } },
      { kind: "trade_scenario", title: "t", payload: { ...trade, tpes: [{ team: "DAL", amount: 0 }] } },
      { kind: "trade_scenario", title: "t", payload: { ...trade, tpes: [{ team: "DAL", amount: 1000, bogus: 1 }] } },
    ]) {
      const response = await post("/api/objects", badTpe, { "x-dime-owner": owner });
      assert.equal(response.status, 422, JSON.stringify(badTpe));
    }
    const created = await post("/api/objects", { kind: "trade_scenario", title: "DAL/NYK construction", payload: { ...trade, tpes: [{ team: "DAL", amount: 10_000_000, kind: "ordinary", exactness: "scenario_derived" }] } }, { "x-dime-owner": owner });
    assert.equal(created.status, 201);
    const object = await created.json();
    assert.ok(object.object_id);
    const share = await fetch(`${url}/s/${object.read_token}`);
    assert.equal(share.status, 200);
    const shared = await share.json();
    assert.equal(shared.kind, "trade_scenario");
    assert.equal(shared.payload.legs.length, 2);
    assert.equal(shared.payload.season, "2026-27");
    assert.equal(shared.payload.tpes.length, 1);
    assert.equal(shared.payload.tpes[0].amount, 10_000_000);
    assert.equal(shared.payload.tpes[0].exactness, "scenario_derived");
  }
  finally {
    server.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("objects route contract: create, ownership, update, share rotation, public read", async () => {
  const { server, root } = fixture();
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  const owner = "client-test-owner";
  const post = (path, payload, headers = {}) => fetch(url + path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(payload) });
  const patch = (path, payload, headers = {}) => fetch(url + path, { method: "PATCH", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(payload) });
  try {
    const noOwner = await post("/api/objects", { kind: "cap_scenario", title: "t", payload: scenario });
    assert.equal(noOwner.status, 401);

    for (const bad of [
      {},
      { kind: "cap_scenario", title: "t" },
      { kind: "board", title: "t", payload: scenario },
      { kind: "cap_scenario", title: "", payload: scenario },
      { kind: "cap_scenario", title: "t", payload: {} },
      { kind: "cap_scenario", title: "t", payload: { ...scenario, moves: [] } },
      { kind: "cap_scenario", title: "t", payload: { ...scenario, moves: [{}] } },
      { kind: "cap_scenario", title: "t", payload: scenario, extra: 1 },
    ]) {
      const response = await post("/api/objects", bad, { "x-dime-owner": owner });
      assert.equal(response.status, 422, JSON.stringify(bad));
    }

    const grouped = {
      ...scenario,
      moves: scenario.moves.map((move, index) => ({ ...move, ...(index === 0 ? { group: "trade-abc123" } : {}) })),
      groups: { "trade-abc123": { partner: "NYK", verdict: true, evaluated_at: "2026-11-27T00:00:00.000Z" } },
    };
    const groupedMint = await post("/api/objects", { kind: "cap_scenario", title: "g", payload: grouped }, { "x-dime-owner": owner + "-grouped" });
    assert.equal(groupedMint.status, 201, "group-tagged moves + groups metadata validate");
    const groupedObject = await groupedMint.json();
    assert.deepEqual(groupedObject.payload.groups, grouped.groups, "groups metadata round-trips verbatim");

    const created = await post("/api/objects", { kind: "cap_scenario", title: "Waiver wire plan", payload: scenario }, { "x-dime-owner": owner });
    assert.equal(created.status, 201);
    const object = await created.json();
    assert.match(object.object_id, /^obj-[a-f0-9]{32}$/);
    assert.equal(object.kind, "cap_scenario");
    assert.equal(object.title, "Waiver wire plan");
    assert.equal(object.schema_version, 1);
    assert.ok(object.read_token.length >= 32);
    assert.ok(object.owner_token.length >= 48);
    assert.notEqual(object.read_token, object.object_id);
    assert.notEqual(object.owner_token, object.read_token);
    assert.ok(object.created_at && object.updated_at);
    assert.deepEqual(object.payload, scenario);

    const id = object.object_id;

    const noToken = await fetch(url + "/api/objects/" + id);
    assert.equal(noToken.status, 401);
    const wrongToken = await fetch(url + "/api/objects/" + id, { headers: { "x-owner-token": "deadbeef".repeat(8) } });
    assert.equal(wrongToken.status, 403);
    const malformed = await fetch(url + "/api/objects/notanobject", { headers: { "x-owner-token": object.owner_token } });
    assert.equal(malformed.status, 422);

    const owned = await fetch(url + "/api/objects/" + id, { headers: { "x-owner-token": object.owner_token } });
    assert.equal(owned.status, 200);
    const record = await owned.json();
    assert.deepEqual(record.payload, scenario);
    assert.equal(record.owner_token_hash, undefined);
    assert.equal(record.owner_token, undefined);
    assert.equal(record.object_id, id);

    const listMine = await fetch(url + "/api/objects?kind=cap_scenario", { headers: { "x-dime-owner": owner } });
    assert.equal(listMine.status, 200);
    const mine = (await listMine.json()).objects;
    assert.equal(mine.length, 1);
    assert.equal(mine[0].object_id, id);
    assert.equal(mine[0].payload, undefined);
    assert.equal(mine[0].owner_token, undefined);
    assert.equal(mine[0].read_token, undefined);
    const listOther = await fetch(url + "/api/objects?kind=cap_scenario", { headers: { "x-dime-owner": "someone-else" } });
    assert.deepEqual((await listOther.json()).objects, []);
    const listNoOwner = await fetch(url + "/api/objects");
    assert.equal(listNoOwner.status, 401);

    const patchWrong = await patch("/api/objects/" + id, { title: "stolen" }, { "x-owner-token": "deadbeef".repeat(8) });
    assert.equal(patchWrong.status, 403);
    const patchBadPayload = await patch("/api/objects/" + id, { payload: { team: "BOS" } }, { "x-owner-token": object.owner_token });
    assert.equal(patchBadPayload.status, 422);
    const patched = await patch("/api/objects/" + id, { title: "Waiver plan v2", payload: { ...scenario, waiver_date: "2026-07-06" } }, { "x-owner-token": object.owner_token });
    assert.equal(patched.status, 200);
    const patchRecord = await patched.json();
    assert.equal(patchRecord.title, "Waiver plan v2");
    assert.deepEqual(patchRecord.payload.moves, scenario.moves);
    assert.equal(patchRecord.payload.waiver_date, "2026-07-06");
    assert.ok(Date.parse(patchRecord.updated_at) >= Date.parse(object.updated_at));

    const sharedBefore = await fetch(url + "/s/" + object.read_token);
    assert.equal(sharedBefore.status, 200);
    const sharedBody = await sharedBefore.json();
    assert.deepEqual(sharedBody.payload, patchRecord.payload);
    assert.equal(sharedBody.title, "Waiver plan v2");
    assert.equal(sharedBody.kind, "cap_scenario");
    assert.equal(sharedBody.owner, undefined);
    assert.equal(sharedBody.owner_token_hash, undefined);
    assert.equal(sharedBody.read_token, undefined);
    assert.equal(sharedBody.archived, false);

    const malformedShare = await fetch(url + "/s/x");
    assert.equal(malformedShare.status, 422);
    const unknownShare = await fetch(url + "/s/" + "a".repeat(40));
    assert.equal(unknownShare.status, 404);

    const rotated = await post("/api/objects/" + id + "/rotate-share", {}, { "x-owner-token": object.owner_token });
    assert.equal(rotated.status, 200);
    const rotation = await rotated.json();
    assert.ok(rotation.read_token.length >= 32);
    assert.notEqual(rotation.read_token, object.read_token);
    const staleShare = await fetch(url + "/s/" + object.read_token);
    assert.equal(staleShare.status, 404);
    const freshShare = await fetch(url + "/s/" + rotation.read_token);
    assert.equal(freshShare.status, 200);
    const rotateWrong = await post("/api/objects/" + id + "/rotate-share", {}, { "x-owner-token": "deadbeef".repeat(8) });
    assert.equal(rotateWrong.status, 403);

    const archived = await patch("/api/objects/" + id, { archived: true }, { "x-owner-token": object.owner_token });
    assert.equal(archived.status, 200);
    const archivedShare = await fetch(url + "/s/" + rotation.read_token);
    const unavailable = await archivedShare.json();
    assert.equal(unavailable.archived, true);
    assert.deepEqual(unavailable.payload, {});
    assert.equal(unavailable.title, "Archived");

    const spec = await (await fetch(url + "/openapi.json")).json();
    const { description, ...analysis } = spec.components.schemas.NotebookAnalysis;
    assert.deepEqual(analysis, JSON.parse(JSON.stringify(notebookPayloadSchema.properties.cells.items.properties.analysis)));
    for (const path of ["/api/objects", "/api/objects/{object_id}", "/api/objects/{object_id}/versions", "/api/objects/{object_id}/versions/{seq}", "/api/objects/{object_id}/versions/{seq}/restore", "/api/objects/{object_id}/pin-share", "/api/objects/{object_id}/rotate-share", "/api/fork", "/s/{read_token}"])
      assert.ok(spec.paths[path], `openapi missing ${path}`);

    console.log("Objects route contract: create validation, owner-token auth, metadata listing, patch, share rotation, archived flag and public read passed");
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    rmSync(root, { recursive: true, force: true });
  }
});
test("objects route contract: thread_grant stamping, ownership, immutability, transcript resolution", async () => {
  const { server, root } = fixture();
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  const owner = "client-grant-owner";
  const post = (path, payload, headers = {}) => fetch(url + path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(payload) });
  const patch = (path, payload, headers = {}) => fetch(url + path, { method: "PATCH", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(payload) });
  try {
    const unowned = await post("/api/objects", { kind: "thread_grant", title: "t", payload: { thread: "thread-not-owned" } }, { "x-dime-owner": owner });
    assert.equal(unowned.status, 422);

    const noThread = await post("/api/objects", { kind: "thread_grant", title: "t", payload: {} }, { "x-dime-owner": owner });
    assert.equal(noThread.status, 422);

    const created = await post("/api/objects", {
      kind: "thread_grant",
      title: "shared analysis",
      payload: { thread: "thread-owned", owner: "attacker-injected", granted_before: "1999-01-01T00:00:00.000Z" },
    }, { "x-dime-owner": owner });
    assert.equal(created.status, 201);
    const object = await created.json();
    assert.equal(object.payload.thread, "thread-owned");
    assert.equal(object.payload.owner, owner);
    assert.ok(Date.parse(object.payload.granted_before) > Date.now() - 60000);

    const immutable = await patch(`/api/objects/${object.object_id}`, { payload: { thread: "thread-owned", owner, granted_before: object.payload.granted_before } }, { "x-owner-token": object.owner_token });
    assert.equal(immutable.status, 422);
    const restore = await post(`/api/objects/${object.object_id}/versions/1/restore`, { expected_revision: 1 }, { "x-owner-token": object.owner_token });
    assert.equal(restore.status, 422);

    const share = await fetch(`${url}/s/${object.read_token}`);
    assert.equal(share.status, 200);
    const shared = await share.json();
    assert.equal(shared.kind, "thread_grant");
    assert.ok(!("owner" in shared.payload), "public payload must strip owner identity");
    assert.ok(Array.isArray(shared.transcript));
    assert.equal(shared.transcript.length, 1, "post-grant runs are excluded");
    assert.equal(shared.transcript[0].question, "older question");
    assert.equal(shared.transcript[0].answer, "older answer");
    assert.ok(!("run_id" in shared.transcript[0]), "run internals stripped");
    assert.ok(!("owner" in shared.transcript[0]), "owner stripped from transcript rows");

    const capShare = await post("/api/objects", { kind: "cap_scenario", title: "c", payload: scenario }, { "x-dime-owner": owner });
    const capObject = await capShare.json();
    const capShared = await (await fetch(`${url}/s/${capObject.read_token}`)).json();
    assert.equal(capShared.kind, "cap_scenario");
    assert.ok(!("transcript" in capShared), "non-grant kinds carry no transcript");
  }
  finally {
    server.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("objects route contract: cap_scenario persists typed mechanism signing inputs", async () => {
  const { server, root } = fixture();
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  const owner = "client-typed-cap-owner";
  const typed = {
    team: "BOS",
    season: "2026-27",
    exception_state: { ntmle_used: 10000000, operating_mode: "over_cap" },
    moves: [
      {
        kind: "signing",
        player: "Minimum Example",
        amount: 1357763,
        years: 2,
        mechanism: "minimum",
        years_of_service: 0,
        salary_schedule: [1357763, 2294370],
      },
      {
        kind: "signing",
        player: "Exception Example",
        amount: 4000000,
        years: 1,
        mechanism: "ntmle",
        unlikely_bonus: 0,
        prior_salary: 2500000,
        signing_date: "2026-07-06",
        exception_state: { ntmle_used: 10000000 },
      },
    ],
  };
  try {
    const created = await fetch(url + "/api/objects", {
      method: "POST",
      headers: { "content-type": "application/json", "x-dime-owner": owner },
      body: JSON.stringify({ kind: "cap_scenario", title: "Mechanism plan", payload: typed }),
    });
    assert.equal(created.status, 201);
    const object = await created.json();
    assert.deepEqual(object.payload, typed);
    const patched = await fetch(url + "/api/objects/" + object.object_id, {
      method: "PATCH",
      headers: { "content-type": "application/json", "x-owner-token": object.owner_token },
      body: JSON.stringify({ payload: { ...typed, title: "drift" } }),
    });
    assert.equal(patched.status, 422);
  }
  finally {
    server.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("objects route contract: board kind validates intent payload", async () => {
  const { server, root } = fixture();
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  const owner = "client-board-owner";
  const post = (path, payload, headers = {}) => fetch(url + path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(payload) });
  const intent = {
    season: "2026-27",
    rows: [{ player_id: 1628369 }, { player_id: 1627759 }],
    columns: [{ metric_id: "ppg" }, { metric_id: "ts_pct" }],
    template_id: "scoring-guards",
  };
  try {
    for (const bad of [
      { kind: "board", title: "t" },
      { kind: "board", title: "t", payload: {} },
      { kind: "board", title: "t", payload: { ...intent, rows: [] } },
      { kind: "board", title: "t", payload: { ...intent, columns: [] } },
      { kind: "board", title: "t", payload: { ...intent, rows: [{}] } },
      { kind: "board", title: "t", payload: { ...intent, rows: [{ player_id: "abc" }] } },
      { kind: "board", title: "t", payload: { ...intent, columns: [{}] } },
      { kind: "board", title: "t", payload: { ...intent, cells: {} } },
      { kind: "board", title: "t", payload: { ...intent, extra: 1 } },
    ]) {
      const response = await post("/api/objects", bad, { "x-dime-owner": owner });
      assert.equal(response.status, 422, JSON.stringify(bad));
    }
    const created = await post("/api/objects", { kind: "board", title: "Scoring guards", payload: intent }, { "x-dime-owner": owner });
    assert.equal(created.status, 201);
    const object = await created.json();
    const share = await fetch(`${url}/s/${object.read_token}`);
    assert.equal(share.status, 200);
    const shared = await share.json();
    assert.equal(shared.kind, "board");
    assert.equal(shared.payload.rows.length, 2);
    assert.equal(shared.payload.columns.length, 2);
    assert.equal(shared.payload.cells, undefined, "cells never persist — evaluated output is re-computed at open time");
  }
  finally {
    server.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("objects route contract: board pins validate references and resolve in the share payload", async () => {
  const { server, root } = fixture();
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  const owner = "client-pin-owner";
  const post = (path, payload, headers = {}) => fetch(url + path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(payload) });
  const intent = {
    season: "2026-27",
    rows: [{ player_id: 1628369 }],
    columns: [{ metric_id: "ppg" }],
  };
  try {
    const scenario = await post("/api/objects", { kind: "cap_scenario", title: "scenario", payload: { team: "BOS", season: "2026-27", moves: [{ kind: "waive", player: "Fixture Player" }] } }, { "x-dime-owner": owner });
    assert.equal(scenario.status, 201);
    const scenarioObject = await scenario.json();
    const otherOwnerScenario = await post("/api/objects", { kind: "cap_scenario", title: "alien", payload: { team: "BOS", season: "2026-27", moves: [{ kind: "waive", player: "Fixture Player" }] } }, { "x-dime-owner": "client-other-owner" });
    const alienObject = await otherOwnerScenario.json();
    const trade = await post("/api/objects", { kind: "trade_scenario", title: "trade", payload: { season: "2026-27", legs: [{ from: "BOS", to: "DAL", players: ["Fixture Player"] }] } }, { "x-dime-owner": owner });
    const tradeObject = await trade.json();

    for (const bad of [
      { kind: "board", title: "t", payload: { ...intent, pins: [{}] } },
      { kind: "board", title: "t", payload: { ...intent, pins: [{ kind: "cap_scenario" }] } },
      { kind: "board", title: "t", payload: { ...intent, pins: [{ kind: "cap_scenario", object_id: "x", extra: 1 }] } },
      { kind: "board", title: "t", payload: { ...intent, pins: [{ kind: "board", object_id: scenarioObject.object_id }] } },
      { kind: "board", title: "t", payload: { ...intent, pins: [{ kind: "cap_scenario", object_id: "obj-nonexistent" }] } },
      { kind: "board", title: "t", payload: { ...intent, pins: [{ kind: "trade_scenario", object_id: scenarioObject.object_id }] } },
      { kind: "board", title: "t", payload: { ...intent, pins: [{ kind: "cap_scenario", object_id: alienObject.object_id }] } },
    ]) {
      const response = await post("/api/objects", bad, { "x-dime-owner": owner });
      assert.equal(response.status, 422, JSON.stringify(bad));
    }

    const pinned = {
      ...intent,
      pins: [
        { kind: "cap_scenario", object_id: scenarioObject.object_id, note: "summer sheet" },
        { kind: "trade_scenario", object_id: tradeObject.object_id },
      ],
    };
    const created = await post("/api/objects", { kind: "board", title: "Pinned board", payload: pinned }, { "x-dime-owner": owner });
    assert.equal(created.status, 201);
    const object = await created.json();

    const share = await fetch(`${url}/s/${object.read_token}`);
    assert.equal(share.status, 200);
    const shared = await share.json();
    assert.equal(shared.kind, "board");
    assert.equal(shared.pins.length, 2);
    assert.equal(shared.pins[0].status, "ok");
    assert.equal(shared.pins[0].kind, "cap_scenario");
    assert.equal(shared.pins[0].title, "scenario");
    assert.equal(shared.pins[0].note, "summer sheet");
    assert.equal(shared.pins[0].payload.team, "BOS");
    assert.equal(shared.pins[1].kind, "trade_scenario");
    assert.equal(shared.pins[1].note, undefined);

    const patch = await fetch(`${url}/api/objects/${object.object_id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", "x-owner-token": object.owner_token },
      body: JSON.stringify({ payload: { ...intent, pins: [{ kind: "cap_scenario", object_id: alienObject.object_id }] } }),
    });
    assert.equal(patch.status, 422, "cross-owner pin rejected on update too");
  }
  finally {
    server.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("objects route contract: archived pin targets resolve honestly in the share payload", async () => {
  const { server, root } = fixture();
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  const owner = "client-archive-pin-owner";
  const post = (path, payload, headers = {}) => fetch(url + path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(payload) });
  const intent = { season: "2026-27", rows: [{ player_id: 1628369 }], columns: [{ metric_id: "ppg" }] };
  try {
    const scenario = await post("/api/objects", { kind: "cap_scenario", title: "doomed", payload: { team: "BOS", season: "2026-27", moves: [{ kind: "waive", player: "Fixture Player" }] } }, { "x-dime-owner": owner });
    const scenarioObject = await scenario.json();
    const board = await post("/api/objects", { kind: "board", title: "b", payload: { ...intent, pins: [{ kind: "cap_scenario", object_id: scenarioObject.object_id }] } }, { "x-dime-owner": owner });
    const boardObject = await board.json();
    const archive = await fetch(`${url}/api/objects/${scenarioObject.object_id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", "x-owner-token": scenarioObject.owner_token },
      body: JSON.stringify({ archived: true }),
    });
    assert.equal(archive.status, 200);
    const share = await fetch(`${url}/s/${boardObject.read_token}`);
    const shared = await share.json();
    assert.equal(shared.pins.length, 1);
    assert.equal(shared.pins[0].status, "archived");
    assert.equal(shared.pins[0].payload, undefined, "archived pins do not expose payloads");
  }
  finally {
    server.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("artifact_ref mint captures a snapshot that survives run-store loss", async () => {
  const root = mkdtempSync(join(tmpdir(), "dime-objects-"));
  const env = {
    ...process.env,
    DIME_CONVERSATION_STORE: join(root, "chat.sqlite"),
    DIME_PROJECT_STORE: join(root, "projects.sqlite"),
    DIME_WORKSPACE_STORE: join(root, "workspaces.sqlite"),
    DIME_OBJECT_STORE: join(root, "objects.sqlite"),
    DIME_PI_SOURCES_DIR: join(root, "pi-sources"),
  };
  const runId = "run-" + "d".repeat(32);
  const owner = "client-snap-owner";
  const thread = "thread-snap";
  const { ProductStore } = await import("./dist/product-store.js");
  const store = new ProductStore(env.DIME_CONVERSATION_STORE, env.DIME_PI_SOURCES_DIR);
  store.append({ owner, thread }, "q", "a", runId);
  store.saveSources(runId, [{
    ref: "ref-1",
    callId: "call-1",
    tool: "sql_exec",
    response: {
      content: [],
      structuredContent: { rows: [{ player: "Snap Player", pts: 31 }], meta: { season: "2025-26" } },
    },
  }], [{
    ref: "ref-1",
    callId: "call-1",
    tool: "sql_exec",
    response: {
      content: [],
      structuredContent: { rows: [{ player: "Snap Player", pts: 31 }], meta: { season: "2025-26" } },
    },
  }], {
    blocks: [{ text: "answer" }],
    artifacts: [{ kind: "player_card", title: "Snap Player card", sources: [{ ref: "ref-1", rows: [0] }] }],
  });
  const data = { close: async () => {}, call: async () => ({ ok: true, runs: [] }) };
  const analyst = createAnalyst({ env, resolveModel: () => { throw new Error("No provider required"); }, saveChat: async () => {}, saveRun: async () => {} });
  const server = createProductServer({ env, data, analyst, manifest: {} });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  const { rmSync: rm, unlinkSync } = await import("node:fs");
  try {
    const created = await fetch(`${url}/api/objects`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-dime-owner": owner },
      body: JSON.stringify({ kind: "artifact_ref", title: "snap card", payload: { run_id: runId, thread, artifact_index: 0 } }),
    });
    assert.equal(created.status, 201, await created.clone().text());
    const object = await created.json();
    const first = await (await fetch(`${url}/s/${object.read_token}`)).json();
    assert.equal(first.artifact.title, "Snap Player card");
    assert.equal(first.evidence.length, 1);
    assert.equal(first.evidence[0].rows[0].player, "Snap Player");
    const board = await fetch(url + "/api/objects", {
      method: "POST",
      headers: { "content-type": "application/json", "x-dime-owner": owner },
      body: JSON.stringify({ kind: "board", title: "Scouting", payload: {
        season: "2026-27", rows: [{ player_id: 1628369 }], columns: [{ metric_id: "ppg" }],
        pins: [{ kind: "artifact_ref", object_id: object.object_id }],
      } }),
    });
    assert.equal(board.status, 201);
    const boardView = await (await fetch(url + "/s/" + (await board.json()).read_token)).json();
    assert.equal(boardView.pins[0].artifact.title, "Snap Player card");
    assert.equal(boardView.pins[0].payload, undefined);
    assert.ok(!JSON.stringify(boardView).includes(thread));
    unlinkSync(join(env.DIME_PI_SOURCES_DIR, runId + ".json"));
    const second = await (await fetch(`${url}/s/${object.read_token}`)).json();
    assert.equal(second.unavailable, undefined);
    assert.equal(second.artifact.title, "Snap Player card");
    assert.equal(second.evidence[0].rows[0].player, "Snap Player");
    const forkResponse = await fetch(`${url}/api/fork`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-dime-owner": "client-snap-recipient" },
      body: JSON.stringify({ read_token: object.read_token }),
    });
    assert.equal(forkResponse.status, 201, await forkResponse.clone().text());
    const forked = await forkResponse.json();
    assert.ok(forked.read_token, "artifact fork returns its public token for workspace hydration");
    assert.equal(forked.forked_from, object.object_id);
    const forkShare = await (await fetch(`${url}/s/${forked.read_token}`)).json();
    assert.equal(forkShare.artifact.title, "Snap Player card");
    assert.equal(forkShare.evidence[0].rows[0].player, "Snap Player");
  } finally {
    server.close();
    rm(root, { recursive: true, force: true });
  }
});

test("fork route: read_token fork copies pinned state; kinds error honestly; object_id path requires owner token", async () => {
  const { server, root } = fixture();
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  const post = (path, payload, headers = {}) => fetch(url + path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(payload) });
  try {
    const created = await (await post("/api/objects", { kind: "cap_scenario", title: "t", payload: scenario }, { "x-dime-owner": "author" })).json();
    const shareState = { ...scenario, moves: [...scenario.moves, { kind: "sign", label: "extra", amount: 5 }] };
    const patched = await fetch(`${url}/api/objects/${created.object_id}`, { method: "PATCH", headers: { "content-type": "application/json", "x-owner-token": created.owner_token }, body: JSON.stringify({ payload: shareState }) });
    assert.equal(patched.status, 200);
    await (await post(`/api/objects/${created.object_id}/pin-share`, {}, { "x-owner-token": created.owner_token, "x-dime-owner": "author" })).json();
    const further = { ...scenario, moves: [...shareState.moves, { kind: "sign", label: "later", amount: 9 }] };
    await fetch(`${url}/api/objects/${created.object_id}`, { method: "PATCH", headers: { "content-type": "application/json", "x-owner-token": created.owner_token }, body: JSON.stringify({ payload: further }) });
    const forkResponse = await post("/api/fork", { read_token: created.read_token }, { "x-dime-owner": "recipient" });
    assert.equal(forkResponse.status, 201);
    const forked = await forkResponse.json();
    assert.equal(forked.forked_from, created.object_id);
    const copy = await (await fetch(`${url}/api/objects/${forked.object_id}`, { headers: { "x-owner-token": forked.owner_token } })).json();
    assert.equal(copy.payload.moves.length, shareState.moves.length, "the fork copies the pinned capture, not the later edit");
    const unauth = await post("/api/fork", { object_id: created.object_id }, { "x-dime-owner": "recipient" });
    assert.notEqual(unauth.status, 201, "object_id forking requires the owner token");
    const board = await (await post("/api/objects", { kind: "board", title: "b", payload: { season: "2026-27", rows: [{ player_id: 1 }], columns: [{ metric_id: "pts" }] } }, { "x-dime-owner": "author" })).json();
    const boardFork = await post("/api/fork", { read_token: board.read_token }, { "x-dime-owner": "recipient" });
    assert.equal(boardFork.status, 422, "board forking errors honestly in v1");
    const body = await boardFork.json();
    assert.match(JSON.stringify(body), /not supported/);
  } finally {
    server.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("share resolution serves the pinned capture with newer_exists disclosure", async () => {
  const { server, root } = fixture();
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  const post = (path, payload, headers = {}) => fetch(url + path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(payload) });
  try {
    const created = await (await post("/api/objects", { kind: "cap_scenario", title: "t", payload: scenario }, { "x-dime-owner": "author" })).json();
    const unpinned = await (await fetch(`${url}/s/${created.read_token}`)).json();
    assert.equal(unpinned.pinned, undefined, "unpinned shares resolve live without pin markers");
    await post(`/api/objects/${created.object_id}/pin-share`, {}, { "x-owner-token": created.owner_token, "x-dime-owner": "author" });
    const pinned1 = await (await fetch(`${url}/s/${created.read_token}`)).json();
    assert.equal(pinned1.pinned, true);
    assert.ok(typeof pinned1.pinned_at === "string");
    assert.equal(pinned1.newer_exists, false);
    await fetch(`${url}/api/objects/${created.object_id}`, { method: "PATCH", headers: { "content-type": "application/json", "x-owner-token": created.owner_token }, body: JSON.stringify({ payload: { ...scenario, moves: [...scenario.moves, { kind: "sign", label: "later", amount: 1 }] } }) });
    const pinned2 = await (await fetch(`${url}/s/${created.read_token}`)).json();
    assert.equal(pinned2.newer_exists, true, "edits after the pin are disclosed");
    assert.equal(pinned2.payload.moves.length, scenario.moves.length, "the link still serves the pinned capture");
  } finally {
    server.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("report kind validates sections and pin ownership at write time", async () => {
  const { server, root } = fixture();
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  const post = (path, payload, headers = {}) => fetch(url + path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(payload) });
  try {
    const scen = await (await post("/api/objects", { kind: "cap_scenario", title: "s", payload: scenario }, { "x-dime-owner": "author" })).json();
    const valid = await post("/api/objects", { kind: "report", title: "r", payload: { sections: [{ kind: "text", body: "the plan" }, { kind: "pin", object_id: scen.object_id, note: "base case" }] } }, { "x-dime-owner": "author" });
    assert.equal(valid.status, 201, "valid report mints");
    const sincePin = await post("/api/objects", { kind: "report", title: "r2", payload: { sections: [{ kind: "pin", object_id: scen.object_id, since: "2026-11-28T15:00:00.000Z" }] } }, { "x-dime-owner": "author" });
    assert.equal(sincePin.status, 201, "pin sections accept the since provenance stamp");
    const basisCap = await post("/api/objects", { kind: "cap_scenario", title: "c", payload: { team: "BOS", season: "2026-27", moves: [{ kind: "signing", amount: 1 }], basis: { warehouse_revision: "2026-11-28T15:00:00.000Z", evaluated_at: "2026-11-28T15:01:00.000Z" } } }, { "x-dime-owner": "author" });
    assert.equal(basisCap.status, 201, "cap scenarios accept the evaluation basis");
    const basisTrade = await post("/api/objects", { kind: "trade_scenario", title: "t", payload: { season: "2026-27", legs: [{ from: "BOS", to: "ATL" }], basis: { warehouse_revision: "2026-11-28T15:00:00.000Z" } } }, { "x-dime-owner": "author" });
    assert.equal(basisTrade.status, 201, "trade scenarios accept the evaluation basis");
    const badBasis = await post("/api/objects", { kind: "cap_scenario", title: "c2", payload: { team: "BOS", season: "2026-27", moves: [{ kind: "signing", amount: 1 }], basis: { warehouse_revision: "2026-11-28T15:00:00.000Z", editorial: "you should reconsider" } } }, { "x-dime-owner": "author" });
    assert.equal(badBasis.status, 422, "the basis contract rejects anything beyond arithmetic provenance");
    for (const bad of [
      { sections: [] },
      { sections: [{ kind: "pin" }] },
      { sections: [{ kind: "text" }] },
      { sections: [{ kind: "text", body: "x", bogus: 1 }] },
      { sections: [{ kind: "pin", object_id: "obj-nonexistent0000000000000000000a" }] },
    ]) {
      const response = await post("/api/objects", { kind: "report", title: "r", payload: bad }, { "x-dime-owner": "author" });
      assert.equal(response.status, 422, JSON.stringify(bad));
    }
    const otherOwner = await post("/api/objects", { kind: "report", title: "r", payload: { sections: [{ kind: "pin", object_id: scen.object_id }] } }, { "x-dime-owner": "someone-else" });
    assert.equal(otherOwner.status, 422, "cross-owner pin composition rejected");
    const frozenPin = await post("/api/objects", { kind: "report", title: "fr", payload: { sections: [{ kind: "pin", object_id: scen.object_id, captured: { object_id: scen.object_id, kind: "cap_scenario", title: "summer sheet", payload: { team: "BOS" }, captured_at: "2026-11-28T15:00:00.000Z" } }] } }, { "x-dime-owner": "someone-else" });
    assert.equal(frozenPin.status, 201, "self-contained frozen pins compose across ownership");
    const frozenMissing = await post("/api/objects", { kind: "report", title: "fr2", payload: { sections: [{ kind: "pin", object_id: "obj-gone000000000000000000000000a", captured: { object_id: "obj-gone000000000000000000000000a", kind: "cap_scenario", title: "summer sheet", payload: { team: "BOS" }, captured_at: "2026-11-28T15:00:00.000Z" } }] } }, { "x-dime-owner": "someone-else" });
    assert.equal(frozenMissing.status, 201, "frozen pins survive the source disappearing entirely");
    const forkable = await post("/api/fork", { read_token: scen.read_token }, { "x-dime-owner": "recipient" });
    assert.equal(forkable.status, 201);
  } finally {
    server.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("report share resolution: pinned serves the transitive capture, unpinned resolves live", async () => {
  const { server, root } = fixture();
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  const post = (path, payload, headers = {}) => fetch(url + path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(payload) });
  const patch = (id, payload, token) => fetch(`${url}/api/objects/${id}`, { method: "PATCH", headers: { "content-type": "application/json", "x-owner-token": token }, body: JSON.stringify({ payload }) });
  try {
    const scen = await (await post("/api/objects", { kind: "cap_scenario", title: "s", payload: scenario }, { "x-dime-owner": "author" })).json();
    const report = await (await post("/api/objects", { kind: "report", title: "r", payload: { sections: [{ kind: "text", body: "intro" }, { kind: "pin", object_id: scen.object_id }] } }, { "x-dime-owner": "author" })).json();
    const unpinned = await (await fetch(`${url}/s/${report.read_token}`)).json();
    const liveSection = unpinned.payload.sections[1];
    assert.equal(liveSection.status, "ok", "unpinned reports resolve pin sections live");
    assert.equal(liveSection.captured.kind, "cap_scenario");
    const edited = { ...scenario, moves: [...scenario.moves, { kind: "sign", label: "late", amount: 7 }] };
    await patch(scen.object_id, edited, scen.owner_token);
    await post(`/api/objects/${report.object_id}/pin-share`, {}, { "x-owner-token": report.owner_token, "x-dime-owner": "author" });
    const pinned1 = await (await fetch(`${url}/s/${report.read_token}`)).json();
    assert.equal(pinned1.payload.sections[1].captured.payload.moves.length, edited.moves.length, "the capture embeds share-time state");
    const edited2 = { ...scenario, moves: [...edited.moves, { kind: "sign", label: "later", amount: 8 }] };
    await patch(scen.object_id, edited2, scen.owner_token);
    const pinned2 = await (await fetch(`${url}/s/${report.read_token}`)).json();
    assert.equal(pinned2.payload.sections[1].captured.payload.moves.length, edited.moves.length, "the pinned capture does not follow post-share edits");
    assert.equal(pinned2.newer_exists, false, "the report itself has not edited — scenario edits do not dirty the report's own chain");
  } finally {
    server.close();
    rmSync(root, { recursive: true, force: true });
  }
});


test("objects route contract: notebook payloads persist, share and fork", async () => {
  const { server, root } = fixture();
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  const owner = "client-notebook-owner";
  const post = (path, payload, headers = {}) => fetch(url + path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(payload) });
  const notebook = {
    cells: [
      {
        id: "cell-sql",
        kind: "sql",
        source: "SELECT TEAM, WINS FROM silver_standings ORDER BY WINS DESC",
        result: {
          tables: ["silver_standings"],
          columns: ["TEAM", "WINS"],
          rows: [["OKC", 68], ["BOS", 61]],
          ms: 14,
          capped: true,
          total_rows: 30,
          offset: 0,
          limit: 25
        },
        ran_at: new Date().toISOString()
      },
      { id: "cell-ask", kind: "ask", source: "What stands out?", result: { answer: "OKC leads the page." }, ran_at: new Date().toISOString() }
    ]
  };
  try {
    for (const bad of [
      { kind: "notebook", title: "bad", payload: {} },
      { kind: "notebook", title: "bad", payload: { cells: [{ id: "x", kind: "python", source: "" }] } },
      { kind: "notebook", title: "bad", payload: { cells: [{ id: "x", kind: "sql", source: "SELECT 1", result: { tables: ["not a table"] } }] } },
      { kind: "notebook", title: "bad", payload: { cells: [{ id: "x", kind: "ask", source: "Why?", result: { tables: ["silver_standings"] } }] } },
      { kind: "notebook", title: "bad", payload: { cells: [{ id: "x", kind: "sql", source: "SELECT 1", result: { rows: [[{ nested: true }]] } }] } },
      { kind: "notebook", title: "bad", payload: { ...notebook, extra: true } }
    ]) {
      const response = await post("/api/objects", bad, { "x-dime-owner": owner });
      assert.equal(response.status, 422, JSON.stringify(bad));
    }
    const payroll = { kind: "payroll", group: "review", output: "total", player: "Name", salary: "Cap hit", units: "dollars",
      filters: { Team: "BOS" }, threshold: 15000, included: ["Bennett", "Adams"] };
    const savePlan = (fields, kind = "sql") => post("/api/objects", {
      kind: "notebook", title: "Salary review", payload: {
        cells: [{ id: "plan", kind, source: "SELECT SUM(Salary) FROM Contracts", analysis: fields }],
      },
    }, { "x-dime-owner": owner });
    for (const invalid of [{ threshold: -1 }, { units: "unknown" }, { included: [] }, { included: ["A", "A"] }, { filters: { Team: null } }, { sql: "SELECT 42" }])
      assert.equal((await savePlan({ ...payroll, ...invalid })).status, 422);
    assert.equal((await savePlan(payroll, "markdown")).status, 422);
    const savedPlan = await savePlan(payroll);
    assert.equal(savedPlan.status, 201);
    const saved = await savedPlan.json();
    const request = await fetch(url + "/api/objects/" + saved.object_id, { headers: { "x-owner-token": saved.owner_token } });
    assert.equal(request.status, 200);
    assert.deepEqual((await request.json()).payload.cells[0].analysis, payroll);

    const view = { label: "Player", metric: "FG%", order: "Highest", limit: 10, page: 0, search: "",
      filters: [{ column: "Year", value: 2026 }, { column: "Team", value: "DC" }], percentage: "fraction" };
    const comparison = { kind: "research", group: "dc-shooting", output: "difference", unit: "", selected: ["Élan", "Alba"], view };
    for (const invalid of [{ group: "a/b" }, { selected: ["Alba", "Alba"] }, { selected: ["Alba"] }, { output: "room" },
      { selected: ["A", "B", "C", "D", "E"], output: "rows" }, { unit: "unknown" }, { view: { ...view, filters: [...view.filters, view.filters[0]] } },
      { view: { ...view, percentage: "unknown" } }, { view: { ...view, page: -1 } }, { view: { ...view, limit: 20 } }])
      assert.equal((await savePlan({ ...comparison, ...invalid })).status, 422);
    assert.equal((await savePlan(comparison, "ask")).status, 422);
    const analysisResponse = await savePlan(comparison);
    assert.equal(analysisResponse.status, 201);
    const analysisObject = await analysisResponse.json();
    const reopened = await fetch(url + "/api/objects/" + analysisObject.object_id, { headers: { "x-owner-token": analysisObject.owner_token } });
    assert.deepEqual((await reopened.json()).payload.cells[0].analysis, comparison);
    const note = "Full note. ".repeat(2909);
    const withNote = text => ({ kind: "notebook", title: "Film notes", payload: {
      cells: [{ id: "film", kind: "sql", source: "SELECT notes FROM film", result: { columns: ["notes"], rows: [[text]] } }]
    } });
    const savedNote = await post("/api/objects", withNote(note), { "x-dime-owner": owner });
    assert.equal(savedNote.status, 201);
    const film = await savedNote.json();
    const shareFilm = await post(`/api/objects/${film.object_id}/pin-share`, {}, { "x-dime-owner": owner, "x-owner-token": film.owner_token });
    assert.equal(shareFilm.status, 200);
    const notes = await (await fetch(url + "/s/" + film.read_token)).json();
    assert.equal(notes.payload.cells[0].result.rows[0][0], note);
    assert.equal((await post("/api/objects", withNote("x".repeat(32001)), { "x-dime-owner": owner })).status, 422);
    const created = await post("/api/objects", { kind: "notebook", title: "Playoff notebook", payload: notebook }, { "x-dime-owner": owner });
    assert.equal(created.status, 201);
    const object = await created.json();
    assert.ok(object.object_id);

    const patch = await fetch(`${url}/api/objects/${object.object_id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", "x-dime-owner": owner, "x-owner-token": object.owner_token },
      body: JSON.stringify({ title: "Playoff notebook v2", payload: notebook })
    });
    assert.equal(patch.status, 200);

    assert.equal((await fetch(`${url}/s/${object.read_token}`)).status, 404);
    assert.equal((await post("/api/fork", { read_token: object.read_token }, { "x-dime-owner": "fork-owner" })).status, 404);
    const pinned = await post(`/api/objects/${object.object_id}/pin-share`, {}, { "x-dime-owner": owner, "x-owner-token": object.owner_token });
    assert.equal(pinned.status, 200);
    const sharedResponse = await fetch(`${url}/s/${object.read_token}`);
    assert.equal(sharedResponse.status, 200);
    const shared = await sharedResponse.json();
    assert.equal(shared.kind, "notebook");
    assert.equal(shared.payload.cells.length, 2);
    assert.deepEqual(shared.payload.cells[0].result.tables, ["silver_standings"]);
    assert.equal(shared.payload.cells[0].result.total_rows, 30);

    const forkedResponse = await post("/api/fork", { read_token: object.read_token }, { "x-dime-owner": "fork-owner" });
    assert.equal(forkedResponse.status, 201);
    const forked = await forkedResponse.json();
    assert.ok(forked.object_id);
    assert.equal(forked.forked_from, object.object_id);
  }
  finally {
    server.close();
    rmSync(root, { recursive: true, force: true });
  }
});
test("restoring a notebook retains its dashboard and history without reviving old share links", async () => {
  const { server, root } = fixture();
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const headers = { "x-dime-owner": "archive-analyst", "content-type": "application/json" };
  const payload = { cells: [{ id: "scout", kind: "markdown", source: "Rim protection", dashboard: { title: "Scout", display: "auto" } }] };
  try {
    const response = await fetch(base + "/api/objects", {
      method: "POST", headers, body: JSON.stringify({ kind: "notebook", title: "Scouting", payload }),
    });
    assert.equal(response.status, 201);
    const minted = await response.json();
    const path = base + "/api/objects/" + minted.object_id;
    const link = base + "/s/" + minted.read_token;
    const owner = { ...headers, "x-owner-token": minted.owner_token };
    const edit = (patch) => fetch(path, { method: "PATCH", headers: owner, body: JSON.stringify(patch) });
    const versions = async () => (await fetch(path + "/versions", { headers: owner })).json();
    const list = async query => (await (await fetch(base + "/api/objects?kind=notebook" + query, { headers })).json()).objects;
    assert.equal((await fetch(path + "/pin-share", { method: "POST", headers: owner, body: "{}" })).status, 200);
    const history = await versions();
    assert.equal((await edit({ archived: true, expected_revision: 9 })).status, 409);
    assert.equal((await edit({ archived: true, expected_revision: 1 })).status, 200);
    assert.equal((await edit({ pinned: true, expected_revision: 1 })).status, 409);
    assert.deepEqual(await list(""), []);
    const [book] = await list("&include_archived=true");
    assert.equal(book.archived, true);
    assert.equal(book.dashboard_cells, 1);
    assert.deepEqual((await (await fetch(link)).json()).payload, {});
    const restore = await edit({ archived: false, expected_revision: book.revision });
    assert.equal(restore.status, 200);
    const restored = await restore.json();
    assert.equal(restored.archived, false);
    assert.deepEqual(restored.payload, payload);
    assert.deepEqual(await versions(), history);
    assert.equal((await fetch(link)).status, 404);
    assert.notEqual(restored.read_token, minted.read_token);
    assert.equal((await list(""))[0].object_id, minted.object_id);
    await edit({ archived: true });
    assert.equal((await edit({ title: "Stale tab", expected_revision: book.revision })).status, 409);
    assert.equal((await list("&include_archived=true"))[0].title, "Scouting");
  } finally {
    server.close();
    rmSync(root, { recursive: true, force: true });
  }
});
