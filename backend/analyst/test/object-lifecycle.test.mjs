import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAnalyst } from "../dist/analyst.js";
import { createProductServer } from "../dist/http.js";

function fixture() {
    const root = mkdtempSync(join(tmpdir(), "dime-objlife-"));
    const env = { ...process.env, DIME_CONVERSATION_STORE: join(root, "chat.sqlite"), DIME_PROJECT_STORE: join(root, "projects.sqlite"), DIME_WORKSPACE_STORE: join(root, "workspaces.sqlite"), DIME_OBJECT_STORE: join(root, "objects.sqlite") };
    const analyst = createAnalyst({ env, resolveModel: () => { throw new Error("No provider required"); }, saveChat: async () => {}, saveRun: async () => {} });
    const data = { close: async () => {}, call: async () => ({ ok: true }) };
    const server = createProductServer({ env, data, analyst, manifest: {} });
    return { server, root };
}

async function listen(server) {
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    return `http://127.0.0.1:${server.address().port}`;
}

const OWNER = { "content-type": "application/json", "x-dime-owner": "lifecycle-owner" };
const BOARD = { season: "2026-27", rows: [{ player_id: 1 }], columns: [{ metric_id: "pts" }] };

async function call(base, method, path, body, headers = OWNER) {
    const response = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, json: JSON.parse(await response.text()) };
}

test("object lifecycle: create, rename, share, fork, archive end-to-end", async () => {
    const { server, root } = fixture();
    try {
        const base = await listen(server);
        const created = await call(base, "POST", "/api/objects", { kind: "board", title: "v1 board", payload: BOARD });
        assert.ok(created.status === 200 || created.status === 201, JSON.stringify(created.json).slice(0, 200));
        const id = created.json.object?.object_id ?? created.json.object_id ?? created.json.id;
        assert.ok(id, `create must return an object id: ${JSON.stringify(created.json).slice(0, 160)}`);
        const ownerToken = created.json.owner_token;
        assert.ok(ownerToken, "create must return an owner_token");
        const AUTH = { ...OWNER, "x-owner-token": ownerToken };
        const authCall = (method, path, body) => call(base, method, path, body, AUTH);

        const renamed = await authCall("PATCH", `/api/objects/${id}`, { title: "renamed board" });
        assert.equal(renamed.status, 200);

        const fetched = await authCall("GET", `/api/objects/${id}`, undefined);
        assert.equal(fetched.status, 200);
        assert.equal(JSON.stringify(fetched.json).includes("renamed board"), true, "rename must persist");

        const pinned = await authCall("POST", `/api/objects/${id}/pin-share`, {});
        assert.ok(pinned.status === 200 || pinned.status === 201, `pin-share: ${pinned.status} ${JSON.stringify(pinned.json).slice(0, 120)}`);

        const scenario = await call(base, "POST", "/api/objects", { kind: "cap_scenario", title: "forkable", payload: { team: "BOS", season: "2026-27", moves: [{ kind: "waive", player: "x" }] } });
        const forkTarget = scenario.json.object_id;
        const forkToken = scenario.json.owner_token;
        
        assert.ok(scenario.status === 200 || scenario.status === 201, `cap_scenario create: ${scenario.status} ${JSON.stringify(scenario.json).slice(0, 140)}`);
        const forked = await call(base, "POST", "/api/fork", { object_id: forkTarget }, { ...OWNER, "x-owner-token": forkToken });
        assert.ok(forked.status === 200 || forked.status === 201, `fork: ${forked.status} ${JSON.stringify(forked.json).slice(0, 140)}`);
        const boardFork = await authCall("POST", "/api/fork", { object_id: id });
        assert.equal(boardFork.status, 422, "board fork must be rejected with typed 422");
        assert.ok(JSON.stringify(boardFork.json.detail).includes("kind_not_forkable"));

        const comparison = await authCall("POST", "/api/objects", { kind: "comparison_board", title: "comparison", payload: { entity_type: "player", season: "2025-26", entities: [{ id: "p1", kind: "player", player_id: 1628369 }] } });
        assert.ok(comparison.status === 200 || comparison.status === 201, `comparison create: ${comparison.status} ${JSON.stringify(comparison.json).slice(0, 160)}`);
        const comparisonFork = await call(base, "POST", "/api/fork", { object_id: comparison.json.object_id }, { ...OWNER, "x-owner-token": comparison.json.owner_token });
        assert.ok(comparisonFork.status === 200 || comparisonFork.status === 201, `comparison fork: ${comparisonFork.status} ${JSON.stringify(comparisonFork.json).slice(0, 160)}`);
        const mixed = await authCall("POST", "/api/objects", { kind: "comparison_board", title: "mixed", payload: { entity_type: "player", season: "2025-26", entities: [{ id: "l1", kind: "lineup", group_id: "x" }] } });
        assert.equal(mixed.status, 422, "mixed comparison entity kinds must be rejected");

        const archived = await authCall("PATCH", `/api/objects/${id}`, { archived: true });
        assert.equal(archived.status, 200);

        const listed = await authCall("GET", "/api/objects?kind=board", undefined);
        assert.equal(listed.status, 200);
        const ids = JSON.stringify(listed.json);
        assert.equal(ids.includes(id), false, "archived object must not appear in listings");
    } finally {
        server.close();
        rmSync(root, { recursive: true, force: true });
    }
});

test("object edge inputs: malformed ids and foreign-owner access never 500", async () => {
    const { server, root } = fixture();
    try {
        const base = await listen(server);
        for (const bad of ["garbage", "obj-xyz", "💯", "obj-" + "0".repeat(31)]) {
            for (const method of ["GET", "PATCH"]) {
                const response = await fetch(`${base}/api/objects/${encodeURIComponent(bad)}`, { method, headers: OWNER, body: method === "PATCH" ? JSON.stringify({ title: "x" }) : undefined });
                const text = await response.text();
                assert.ok(response.status !== 500, `${method} ${bad}: status ${response.status}, body: ${text.slice(0, 100)}`);
                if (response.status >= 400)
                    assert.ok("detail" in JSON.parse(text), `${method} ${bad}: error envelope must carry detail`);
            }
        }
        const noOwner = await fetch(base + "/api/objects", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind: "board", title: "t", payload: BOARD }) });
        assert.equal(noOwner.status, 401);
    } finally {
        server.close();
        rmSync(root, { recursive: true, force: true });
    }
});

test("library listing: search, kind filter, pinning, sorting, pagination contracts", async () => {
    const { server, root } = fixture();
    try {
        const base = await listen(server);
        const owner = { ...OWNER, "x-dime-owner": "library-owner" };
        const libCall = (method, path, body, headers = owner) => call(base, method, path, body, headers);
        const seed = async (title, kind = "board") => {
            const payload = kind === "report" ? { sections: [{ kind: "text", body: title }] } : BOARD;
            const created = await libCall("POST", "/api/objects", { kind, title, payload });
            assert.ok(created.status === 200 || created.status === 201, `seed ${title}: ${created.status}`);
            return { id: created.json.object_id, token: created.json.owner_token };
        };
        const alpha = await seed("Alpha trade board");
        const beta = await seed("beta cap study");
        const gamma = await seed("Gamma draft board");
        const scout = await seed("scout notes", "report");
        const pinAuth = { ...owner, "x-owner-token": beta.token };
        const pinned = await libCall("PATCH", `/api/objects/${beta.id}`, { pinned: true }, pinAuth);
        assert.equal(pinned.status, 200, `pin write: ${pinned.status} ${JSON.stringify(pinned.json).slice(0, 140)}`);

        const all = await libCall("GET", "/api/objects");
        assert.equal(all.status, 200);
        assert.equal(all.json.objects.length, 4);
        assert.equal(all.json.objects[0].object_id, beta.id, "pinned object must sort first");

        const searched = await libCall("GET", "/api/objects?search=board");
        const titles = searched.json.objects.map(o => o.title);
        assert.deepEqual(titles.sort(), ["Alpha trade board", "Gamma draft board"], "case-insensitive substring search on title");

        const none = await libCall("GET", "/api/objects?search=zzzz-no-match");
        assert.equal(none.json.objects.length, 0);

        const byKind = await libCall("GET", "/api/objects?kind=report");
        assert.equal(byKind.json.objects.length, 1);
        assert.equal(byKind.json.objects[0].object_id, scout.id);

        const titleAsc = await libCall("GET", "/api/objects?sort=title&order=asc");
        const nonPinned = titleAsc.json.objects.filter(o => o.object_id !== beta.id).map(o => o.title);
        assert.deepEqual(nonPinned, [...nonPinned].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase())), "title asc ordering");
        assert.equal(titleAsc.json.objects[0].object_id, beta.id, "pinned still first under custom sort");

        const createdAsc = await libCall("GET", "/api/objects?sort=created_at&order=asc");
        const restIds = createdAsc.json.objects.filter(o => o.object_id !== beta.id).map(o => o.object_id);
        assert.deepEqual(restIds, [alpha.id, gamma.id, scout.id], "created_at asc reflects insertion order");

        const page1 = await libCall("GET", "/api/objects?limit=2&offset=0");
        const page2 = await libCall("GET", "/api/objects?limit=2&offset=2");
        assert.equal(page1.json.objects.length, 2);
        assert.equal(page2.json.objects.length, 2);
        const overlap = page1.json.objects.filter(a => page2.json.objects.some(b => b.object_id === a.object_id));
        assert.equal(overlap.length, 0, "pages must not overlap");
        const allIds = [...page1.json.objects, ...page2.json.objects].map(o => o.object_id).sort();
        assert.deepEqual(allIds, [alpha.id, beta.id, gamma.id, scout.id].sort(), "pages cover the full listing");

        for (const bad of ["/api/objects?sort=evil;drop", "/api/objects?order=sideways", "/api/objects?limit=abc"]) {
            const response = await libCall("GET", bad);
            assert.equal(response.status, 422, `${bad}: expected 422, got ${response.status}`);
            assert.ok("detail" in response.json, `${bad}: detail envelope required`);
        }
        const bounded = await libCall("GET", "/api/objects?limit=99999");
        assert.ok(bounded.status === 200 || bounded.status === 422, "oversized limit bounded or rejected, never 500");

        const timings = [];
        for (let i = 0; i < 20; i++) {
            const t0 = performance.now();
            await libCall("GET", "/api/objects?search=board&sort=title&order=asc&limit=50");
            timings.push(performance.now() - t0);
        }
        timings.sort((a, b) => a - b);
        const p95 = timings[Math.floor(timings.length * 0.95)];
        assert.ok(p95 < 100, `library listing p95 ${p95.toFixed(1)}ms must be < 100ms`);
    } finally {
        server.close();
        rmSync(root, { recursive: true, force: true });
    }
});
