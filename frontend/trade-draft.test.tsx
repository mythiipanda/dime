import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

function freshDom() {
  const dom = new JSDOM("", { url: "http://localhost/" });
  Object.assign(globalThis, { window: dom.window, localStorage: dom.window.localStorage });
}

const legs = [
  { from: "DAL", to: "NYK", players: ["Player One", "Player Two"] },
  { from: "NYK", to: "DAL", players: ["Player Three"] },
];

test("construction key is order-independent across legs and players", async () => {
  freshDom();
  const { constructionKey } = await import("./lib/trade-draft");
  const shuffled = [
    { from: "NYK", to: "DAL", players: ["Player Three"] },
    { from: "DAL", to: "NYK", players: ["Player Two", "Player One"] },
  ];
  assert.equal(constructionKey(legs, "2026-27"), constructionKey(shuffled, "2026-27"), "reordering changes nothing — a trade is a relation");
  assert.notEqual(constructionKey(legs, "2026-27"), constructionKey(legs, "2027-28"), "season is part of identity");
  const different = [legs[0], { from: "NYK", to: "DAL", players: ["Player Four"] }];
  assert.notEqual(constructionKey(legs, "2026-27"), constructionKey(different, "2026-27"), "different contents are a different construction");
});

test("construction key accepts the comma-string player form identically", async () => {
  freshDom();
  const { constructionKey } = await import("./lib/trade-draft");
  const stringForm = [
    { from: "DAL", to: "NYK", players: "Player Two, Player One" },
    { from: "NYK", to: "DAL", players: "Player Three" },
  ];
  assert.equal(constructionKey(legs, "2026-27"), constructionKey(stringForm, "2026-27"), "string and array forms are the same construction");
});

test("sync mints a draft keyed by construction with the evaluation basis; load restores it", async () => {
  freshDom();
  const calls: { method: string; url: string; body?: unknown }[] = [];
  const previousFetch = globalThis.fetch;
  const stored = { payload: null as unknown };
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    calls.push({ method: String(init?.method ?? "GET"), url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (url.includes("/api/warehouse/basis")) return Response.json({ ok: true, warehouse_revision: "2026-11-28T16:00:00.000Z" });
    if (init?.method === "POST") {
      stored.payload = JSON.parse(String(init.body)).payload;
      return Response.json({ object_id: "obj-trade-1", read_token: "rt", owner_token: "ot" }, { status: 201 });
    }
    if ((init?.method ?? "GET") === "GET") return Response.json({ object_id: "obj-trade-1", payload: stored.payload, archived: false, read_token: "rt" });
    return Response.json({ ok: true });
  };
  try {
    const { syncTradeDraft, loadTradeDraft } = await import("./lib/trade-draft");
    const synced = await syncTradeDraft(legs, "2026-27");
    assert.equal(synced, true);
    const mintBody = calls.find(call => call.method === "POST" && call.url.includes("/api/objects"))?.body as { payload?: { basis?: { warehouse_revision?: string }; legs?: unknown[] } };
    assert.equal(mintBody?.payload?.basis?.warehouse_revision, "2026-11-28T16:00:00.000Z", "the mint stamps the evaluation basis");
    assert.ok(Array.isArray(mintBody?.payload?.legs), "payload carries legs");
    const restored = await loadTradeDraft(legs, "2026-27");
    assert.ok(restored, "the draft reloads by construction identity");
    assert.equal(restored?.legs.length, 2);
    const reordered = await loadTradeDraft([legs[1], legs[0]], "2026-27");
    assert.ok(reordered, "reordered legs find the same draft — edit-then-undo returns to the same object");
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("edits update the same object in place — one live document per construction", async () => {
  freshDom();
  const { constructionKey } = await import("./lib/trade-draft");
  window.localStorage.setItem(`dime_trade_draft:${constructionKey(legs, "2026-27")}`, "obj-trade-1");
  window.localStorage.setItem("dime_object_token:obj-trade-1", "ot");
  const methods: string[] = [];
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    methods.push(String(init?.method ?? "GET") + ":" + String(input).slice(-20));
    return Response.json({ ok: true });
  };
  try {
    const { syncTradeDraft } = await import("./lib/trade-draft");
    await syncTradeDraft(legs, "2026-27");
    const writes = methods.filter(entry => !entry.startsWith("GET"));
    assert.deepEqual(writes.map(entry => entry.split(":")[0]), ["PATCH"], "update in place, never a duplicate object");
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("a temporary save failure keeps the same trade and does not mint a duplicate", async () => {
  freshDom();
  const { adoptTradeDraft, syncTradeDraft } = await import("./lib/trade-draft");
  const previousFetch = globalThis.fetch;
  const writes: string[] = [];
  window.localStorage.setItem("dime_object_token:obj-first", "fixture");
  adoptTradeDraft(legs, "2026-27", "obj-first");
  globalThis.fetch = async (_input, init) => {
    if (init?.method) writes.push(init.method);
    return init?.method === "PATCH" && writes.length === 1 ? new Response(null, { status: 503 }) : Response.json({ ok: true });
  };
  try {
    assert.equal(await syncTradeDraft(legs, "2026-27"), false);
    assert.equal(await syncTradeDraft(legs, "2026-27"), true);
    assert.deepEqual(writes, ["PATCH", "PATCH"]);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("trade autosave does not cross projects or clients or fall back to an old unscoped draft", async () => {
  freshDom();
  const { adoptTradeDraft, loadLastTradeDraft, loadTradeDraft } = await import("./lib/trade-draft");
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ object_id: "obj-fixture", payload: { legs, season: "2026-27" }, archived: false });
  try {
    const project = "a".repeat(32);
    window.localStorage.setItem("dime_trade_last", "legacy");
    window.localStorage.setItem("dime_trade_draft:legacy", "obj-fixture");
    window.localStorage.setItem("dime_object_token:obj-fixture", "fixture");
    window.localStorage.setItem("dime_client", "anon:first");
    window.history.replaceState({}, "", "/trades?project=" + project);
    assert.equal(await loadLastTradeDraft(), null);
    adoptTradeDraft(legs, "2026-27", "obj-fixture");
    assert.equal((await loadLastTradeDraft())?.objectId, "obj-fixture");
    window.history.replaceState({}, "", "/trades?project=" + "b".repeat(32));
    assert.equal(await loadLastTradeDraft(), null);
    assert.equal(await loadTradeDraft(legs, "2026-27"), null);
    window.history.replaceState({}, "", "/trades?project=" + project);
    window.localStorage.setItem("dime_client", "anon:second");
    assert.equal(await loadLastTradeDraft(), null);
    assert.equal(window.localStorage.getItem("dime_trade_last"), "legacy");
  } finally {
    globalThis.fetch = previousFetch;
  }
});
test("a pending trade saves into its original project while the analyst switches workspaces", async () => {
  freshDom();
  const { syncTradeDraft } = await import("./lib/trade-draft");
  const previous = globalThis.fetch;
  const first = "a".repeat(32);
  const second = "b".repeat(32);
  window.localStorage.setItem("dime_client", "anon:first");
  window.history.replaceState({}, "", "/trades?project=" + first);
  const destinations: string[] = [];
  globalThis.fetch = async (input, init) => {
    if (String(input).endsWith("/api/warehouse/basis")) {
      window.history.replaceState({}, "", "/project?project=" + second);
      return Response.json({ warehouse_revision: "2026-11-28T16:00:00.000Z" });
    }
    if (init?.method === "POST") destinations.push(JSON.parse(String(init.body)).project_id);
    return Response.json({ object_id: "obj-bos", read_token: "read", owner_token: "owner" });
  };
  try {
    assert.equal(await syncTradeDraft(legs, "2026-27"), true);
    assert.equal(new URL(window.location.href).searchParams.get("project"), second);
    assert.deepEqual(destinations, [first]);
    assert.equal(window.localStorage.getItem("dime_trade_last:anon:first:" + second), null);
  } finally {
    globalThis.fetch = previous;
  }
});
