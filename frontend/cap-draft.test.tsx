import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { dollarsFromMillions } from "./lib/cap-amount";

test("signings and exceptions preserve whole dollars and reject partial numeric parses", () => {
  assert.equal(dollarsFromMillions("$7.691357M"), 7_691_357);
  assert.equal(dollarsFromMillions(".5"), 500_000);
  assert.equal(dollarsFromMillions("4.25"), 4_250_000);
  for (const text of ["", "0", "1,250,000", "12.5M bad", "0.0000001", "-2", "1e7", "3.1.4", "999999999999999"]) {
    assert.equal(dollarsFromMillions(text), null, text);
  }
});

function freshDom() {
  const dom = new JSDOM("", { url: "http://localhost/" });
  Object.assign(globalThis, { window: dom.window, localStorage: dom.window.localStorage });
}

const moves = [{ kind: "trade_out" as const, player: "Player One", amount: 40000000 }];

test("cap autosave isolates each project and client, including after a project switch during a save", async () => {
  freshDom();
  const { adoptCapDraft, loadLastCapDraft, syncCapDraft } = await import("./lib/cap-draft");
  const previousFetch = globalThis.fetch;
  const first = "/cap?project=" + "a".repeat(32);
  const second = "/cap?project=" + "b".repeat(32);
  const select = (url: string) => window.history.replaceState({}, "", url);
  const writes: string[] = [];
  globalThis.fetch = async (input, init) => {
    if (String(input).includes("/warehouse/basis")) {
      select(second);
      return Response.json({ warehouse_revision: "fixture" });
    }
    if (init?.method && init.method !== "GET") writes.push(init.method);
    return Response.json({ object_id: "obj-first", payload: { team: "BOS", season: "2026-27", moves } });
  };
  try {
    window.localStorage.setItem("dime_client", "anon:first");
    window.localStorage.setItem("dime_object_token:obj-first", "fixture");
    window.localStorage.setItem("dime_cap_draft:BOS:2026-27", "obj-first");
    select(first);
    assert.equal(await loadLastCapDraft("BOS", "2026-27"), null, "unscoped drafts are not adopted automatically");
    adoptCapDraft("BOS", "2026-27", "obj-first");
    assert.deepEqual((await loadLastCapDraft("BOS", "2026-27"))?.moves, moves);
    assert.equal(await syncCapDraft("BOS", "2026-27", moves), false);
    assert.deepEqual(writes, []);
    assert.equal(await loadLastCapDraft("BOS", "2026-27"), null);
    select(first);
    window.localStorage.setItem("dime_client", "anon:second");
    assert.equal(await loadLastCapDraft("BOS", "2026-27"), null);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("opening a saved scenario waits for pending edits to finish on their original object", async () => {
  freshDom();
  const { adoptCapDraft, capDraftObjectFor, openSavedCapDraft, syncCapDraft } = await import("./lib/cap-draft");
  const previousFetch = globalThis.fetch;
  const patches: string[] = [];
  globalThis.fetch = async (input, init) => {
    if (init?.method === "PATCH") patches.push(new URL(String(input)).pathname);
    return Response.json({ warehouse_revision: "fixture" });
  };
  try {
    adoptCapDraft("BOS", "2026-27", "obj-current");
    window.localStorage.setItem("dime_object_token:obj-current", "fixture");
    const first = syncCapDraft("BOS", "2026-27", moves);
    const second = syncCapDraft("BOS", "2026-27", [...moves, { kind: "signing", amount: 2_000_000, label: "Guard" }]);
    const opening = openSavedCapDraft("BOS", "2026-27", "obj-other", "");
    assert.deepEqual(await Promise.all([first, second, opening]), [true, true, true]);
    assert.deepEqual(patches, ["/api/objects/obj-current", "/api/objects/obj-current"]);
    assert.equal(capDraftObjectFor("BOS", "2026-27"), "obj-other");
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("first sync mints a draft object keyed per team+season; reload restores the exact moves", async () => {
  freshDom();
  const calls: { method: string; url: string; body?: unknown }[] = [];
  const previousFetch = globalThis.fetch;
  const stored = { payload: null as unknown };
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    calls.push({ method: String(init?.method ?? "GET"), url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (init?.method === "POST") {
      stored.payload = JSON.parse(String(init.body)).payload;
      return Response.json({ object_id: "obj-draft-1", read_token: "rt", owner_token: "ot" }, { status: 201 });
    }
    if (url.includes("/api/warehouse/basis")) return Response.json({ ok: true, warehouse_revision: "2026-11-28T15:00:00.000Z" });
    if ((init?.method ?? "GET") === "GET") return Response.json({ object_id: "obj-draft-1", payload: stored.payload, archived: false, read_token: "rt" });
    return Response.json({ ok: true });
  };
  try {
    const { syncCapDraft, loadCapDraft } = await import("./lib/cap-draft");
    await syncCapDraft("DAL", "2026-27", moves);
    assert.equal(calls.find(call => call.url.includes("/api/objects") && call.method === "POST")?.method, "POST", "first sync mints");
    const mintBody = calls.find(call => call.method === "POST")?.body as { payload?: { basis?: { warehouse_revision?: string; evaluated_at?: string } } };
    assert.equal(mintBody?.payload?.basis?.warehouse_revision, "2026-11-28T15:00:00.000Z", "the mint stamps the warehouse basis it was evaluated against");
    assert.ok(mintBody?.payload?.basis?.evaluated_at, "the basis carries arithmetic provenance only");
    assert.equal(window.localStorage.getItem("dime_cap_draft:DAL:2026-27"), "obj-draft-1");
    const restored = await loadCapDraft("DAL", "2026-27");
    assert.deepEqual(restored?.moves, moves, "reload recovery restores the working draft exactly");
    assert.equal(restored?.groups, undefined, "no groups minted for ungrouped moves");
    assert.equal(await loadCapDraft("NYK", "2026-27"), null, "identity is per team — no clobbering across teams");
    assert.equal(await loadCapDraft("DAL", "2027-28"), null, "identity is per season too");
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("edits update the same object in place — the draft is one live document", async () => {
  freshDom();
  window.localStorage.setItem("dime_cap_draft:DAL:2026-27", "obj-draft-1");
  window.localStorage.setItem("dime_object_token:obj-draft-1", "ot");
  const methods: string[] = [];
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    methods.push(String(init?.method ?? "GET"));
    return Response.json({ ok: true });
  };
  try {
    const { syncCapDraft } = await import("./lib/cap-draft");
    await syncCapDraft("DAL", "2026-27", [...moves, { kind: "trade_in" as const, player: "Player Two" }]);
    assert.deepEqual(methods.filter(method => method !== "GET"), ["PATCH"], "update in place, never a duplicate object");
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("clearing all moves archives the draft honestly — reload then shows an empty sheet", async () => {
  freshDom();
  window.localStorage.setItem("dime_cap_draft:DAL:2026-27", "obj-draft-1");
  window.localStorage.setItem("dime_object_token:obj-draft-1", "ot");
  const patches: unknown[] = [];
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    if (init?.method === "PATCH") { patches.push(JSON.parse(String(init.body))); return Response.json({ ok: true }); }
    return Response.json({});
  };
  try {
    const { syncCapDraft, loadCapDraft } = await import("./lib/cap-draft");
    await syncCapDraft("DAL", "2026-27", []);
    assert.deepEqual(patches, [{ archived: true }]);
    assert.equal(window.localStorage.getItem("dime_cap_draft:DAL:2026-27"), null, "mapping cleared after archive");
    assert.equal(await loadCapDraft("DAL", "2026-27"), null);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("sync failures never throw into the UI — the session-state draft keeps working offline", async () => {
  freshDom();
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("offline"); };
  try {
    const { syncCapDraft, loadCapDraft } = await import("./lib/cap-draft");
    await syncCapDraft("DAL", "2026-27", moves);
    assert.equal(await loadCapDraft("DAL", "2026-27"), null);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("groups metadata round-trips through sync and reload", async () => {
  freshDom();
  const previousFetch = globalThis.fetch;
  const stored = { payload: null as unknown };
  globalThis.fetch = async (input, init) => {
    if (init?.method === "POST") {
      stored.payload = JSON.parse(String(init.body)).payload;
      return Response.json({ object_id: "obj-draft-g", read_token: "rt", owner_token: "ot" }, { status: 201 });
    }
    if ((init?.method ?? "GET") === "GET") return Response.json({ object_id: "obj-draft-g", payload: stored.payload, archived: false, read_token: "rt" });
    return Response.json({ ok: true });
  };
  try {
    const { syncCapDraft, loadCapDraft } = await import("./lib/cap-draft");
    const grouped = [
      { kind: "trade_out" as const, player: "Player One", group: "trade-test-1" },
      { kind: "trade_in" as const, player: "Player Two", group: "trade-test-1" },
    ];
    const groups = { "trade-test-1": { partner: "NYK", verdict: true, evaluated_at: "2026-11-27T00:00:00.000Z" } };
    await syncCapDraft("MIA", "2026-27", grouped, groups);
    const restored = await loadCapDraft("MIA", "2026-27");
    assert.deepEqual(restored?.moves, grouped, "group-tagged moves survive the round trip");
    assert.deepEqual(restored?.groups, groups, "group metadata survives the round trip");
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("latest edited future-season draft is the reload bootstrap while exact season lookups stay isolated", async () => {
  freshDom();
  const previousFetch = globalThis.fetch;
  const stored = { payload: null as unknown };
  globalThis.fetch = async (input, init) => {
    if (init?.method === "POST") {
      stored.payload = JSON.parse(String(init.body)).payload;
      return Response.json({ object_id: "obj-draft-future", read_token: "rt", owner_token: "ot" }, { status: 201 });
    }
    if ((init?.method ?? "GET") === "GET") return Response.json({ object_id: "obj-draft-future", payload: stored.payload, archived: false, read_token: "rt" });
    return Response.json({ ok: true });
  };
  try {
    const { syncCapDraft, loadCapDraft, loadLastCapDraft } = await import("./lib/cap-draft");
    const futureMoves = [{ kind: "option_decision" as const, player: "Future Option", season: "2029-30", exercise: false }];
    await syncCapDraft("BOS", "2029-30", futureMoves);
    assert.equal(window.localStorage.getItem("dime_cap_draft:BOS:2029-30"), "obj-draft-future");
    assert.equal(await loadCapDraft("BOS", "2026-27"), null, "exact season identity remains isolated");
    const restored = await loadLastCapDraft("BOS", "2026-27");
    assert.equal(restored?.season, "2029-30");
    assert.deepEqual(restored?.moves, futureMoves, "reload recovery can bootstrap the latest future-season working draft");
  } finally {
    globalThis.fetch = previousFetch;
  }
});


test("successful edits refresh the latest-season bootstrap marker", async () => {
  freshDom();
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ ok: true });
  try {
    const { syncCapDraft } = await import("./lib/cap-draft");
    window.localStorage.setItem("dime_cap_draft:BOS:2029-30", "obj-future");
    window.localStorage.setItem("dime_object_token:obj-future", "ot");
    window.localStorage.setItem("dime_cap_last:BOS", "2026-27");
    const moves = [{ kind: "option_decision" as const, player: "Future Option", season: "2029-30", exercise: false }];
    assert.equal(await syncCapDraft("BOS", "2029-30", moves), true);
    assert.equal(window.localStorage.getItem("dime_cap_last:BOS"), "2029-30");
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("a failed object update retains the draft identity instead of minting a duplicate", async () => {
  freshDom();
  window.localStorage.setItem("dime_cap_draft:BOS:2028-29", "obj-existing");
  window.localStorage.setItem("dime_object_token:obj-existing", "ot");
  const counts = { patch: 0, post: 0 };
  const patches: { url: string; body: { payload?: { season?: string; moves?: unknown } } }[] = [];
  let failPatch = true;
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const method = String(init?.method ?? "GET");
    if (method === "PATCH") {
      counts.patch += 1;
      patches.push({ url: String(input), body: JSON.parse(String(init?.body)) });
      return failPatch ? new Response("x", { status: 503 }) : Response.json({ ok: true });
    }
    if (method === "POST") {
      counts.post += 1;
      return Response.json({ object_id: "obj-duplicate", read_token: "rt", owner_token: "ot" }, { status: 201 });
    }
    return Response.json({ ok: true, warehouse_revision: "rev" });
  };
  try {
    const { syncCapDraft } = await import("./lib/cap-draft");
    const moves = [{ kind: "option_decision" as const, player: "Future Option", season: "2028-29", exercise: false }];
    assert.equal(await syncCapDraft("BOS", "2028-29", moves), false);
    assert.equal(window.localStorage.getItem("dime_cap_draft:BOS:2028-29"), "obj-existing", "transient failure keeps the object mapping");
    assert.deepEqual(counts, { patch: 1, post: 0 }, "no duplicate object is minted after a failed update");
    assert.ok(patches[0].url.endsWith("/api/objects/obj-existing"), "the failed update targets the mapped object");
    assert.equal(patches[0].body.payload?.season, "2028-29");
    assert.deepEqual(patches[0].body.payload?.moves, moves, "the failed update carries the pending edits");
    failPatch = false;
    const retryMoves = [...moves, { kind: "option_decision" as const, player: "Second Future Option", season: "2028-29", exercise: false }];
    assert.equal(await syncCapDraft("BOS", "2028-29", retryMoves), true);
    assert.deepEqual(counts, { patch: 2, post: 0 }, "the retry updates the same object in place");
    assert.ok(patches[1].url.endsWith("/api/objects/obj-existing"), "the retry still targets the mapped object");
    assert.deepEqual(patches[1].body.payload?.moves, retryMoves, "the retry carries the latest pending edits to the same object");
  } finally {
    globalThis.fetch = previousFetch;
  }
});

for (const status of [404, 403]) {
  test(`a permanent ${status} object update failure drops the dead mapping and re-mints the draft cleanly`, async () => {
    freshDom();
    window.localStorage.setItem("dime_cap_draft:BOS:2028-29", "obj-missing");
    window.localStorage.setItem("dime_object_token:obj-missing", "ot");
    const counts = { patch: 0, post: 0 };
    const previousFetch = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      const method = String(init?.method ?? "GET");
      if (method === "PATCH") {
        counts.patch += 1;
        return new Response("gone", { status });
      }
      if (method === "POST") {
        counts.post += 1;
        return Response.json({ object_id: "obj-reminted", read_token: "rt", owner_token: "ot" }, { status: 201 });
      }
      return Response.json({ ok: true, warehouse_revision: "rev" });
    };
    try {
      const { syncCapDraft } = await import("./lib/cap-draft");
      const moves = [{ kind: "option_decision" as const, player: "Future Option", season: "2028-29", exercise: false }];
      assert.equal(await syncCapDraft("BOS", "2028-29", moves), true);
      assert.deepEqual(counts, { patch: 1, post: 1 }, "a dead object is replaced once, not retried in a loop");
      assert.equal(window.localStorage.getItem("dime_cap_draft:BOS:2028-29"), "obj-reminted", "the clean object becomes the draft mapping");
    } finally {
      globalThis.fetch = previousFetch;
    }
  });
}
test("a save bound to an open cap sheet finishes in its original project after navigation", async () => {
  freshDom();
  const { syncCapDraft } = await import("./lib/cap-draft");
  const { toolDraftScope } = await import("./lib/tool-draft-scope");
  const projectId = "a".repeat(32);
  const previous = globalThis.fetch;
  const sent: string[] = [];
  window.localStorage.setItem("dime_client", "anon:first");
  const scope = toolDraftScope(projectId);
  globalThis.fetch = async (input, init) => {
    if (String(input).includes("/warehouse/basis")) {
      window.history.replaceState({}, "", "/project?project=" + "b".repeat(32));
      return Response.json({ warehouse_revision: "fixture" });
    }
    if (init?.method === "POST") sent.push(JSON.parse(String(init.body)).project_id);
    return Response.json({ object_id: "obj-original", owner_token: "owner", read_token: "read" });
  };
  try {
    window.history.replaceState({}, "", "/cap?project=" + projectId);
    assert.equal(await syncCapDraft("BOS", "2026-27", moves, {}, { scope, projectId }), true);
    assert.deepEqual(sent, [projectId]);
    window.localStorage.setItem("dime_client", "anon:another");
    assert.equal(await syncCapDraft("BOS", "2026-27", moves, {}, { scope, projectId }), false);
    assert.equal(sent.length, 1);
  } finally {
    globalThis.fetch = previous;
  }
});
