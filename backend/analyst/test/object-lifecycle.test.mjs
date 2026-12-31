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

test("regrant rotates owner token for the matching owner namespace only", async () => {
    const { server, root } = fixture();
    try {
        const base = await listen(server);
        const created = await call(base, "POST", "/api/objects", { kind: "board", title: "regrant board", payload: BOARD });
        const id = created.json.object_id;
        const originalToken = created.json.owner_token;
        assert.ok(id && originalToken);

        const regranted = await call(base, "POST", `/api/objects/${id}/regrant`, {});
        assert.equal(regranted.status, 200);
        assert.ok(regranted.json.owner_token, "regrant must return a fresh owner_token");
        assert.notEqual(regranted.json.owner_token, originalToken, "regrant rotates rather than replaying");

        const fetchedWithNew = await call(base, "GET", `/api/objects/${id}`, undefined, { ...OWNER, "x-owner-token": regranted.json.owner_token });
        assert.equal(fetchedWithNew.status, 200, "rotated token must authenticate");
        const fetchedWithOld = await call(base, "GET", `/api/objects/${id}`, undefined, { ...OWNER, "x-owner-token": originalToken });
        assert.equal(fetchedWithOld.status, 403, "rotation invalidates the prior token");

        const stranger = await call(base, "POST", `/api/objects/${id}/regrant`, {}, { "content-type": "application/json", "x-dime-owner": "someone-else" });
        assert.equal(stranger.status, 403, "a different owner namespace must not regrant");
    }
    finally {
        server.close();
        rmSync(root, { recursive: true, force: true });
    }
});

test("a notebook link can only publish the reviewed version and can be retired without archiving", async () => {
    const { server, root } = fixture();
    try {
        const base = await listen(server);
        const created = await call(base, "POST", "/api/objects", { kind: "notebook", title: "Payroll", payload: { cells: [] } });
        assert.equal(created.status, 201);
        const { object_id, owner_token, read_token } = created.json;
        const auth = { ...OWNER, "x-owner-token": owner_token };
        const path = `/api/objects/${object_id}`;
        const get = () => call(base, "GET", path, undefined, auth);
        const read = () => call(base, "GET", `/s/${read_token}`);
        const publish = (revision, seq) => call(base, "POST", path + "/pin-share",
            { expected_revision: revision, expected_shared_version_seq: seq }, auth);
        const retire = (seq, headers = auth) => call(base, "DELETE",
            path + "/pin-share?expected_shared_version_seq=" + seq, undefined, headers);
        assert.equal((await publish(1, undefined)).status, 422);
        assert.equal((await publish(0, null)).status, 422);
        const first = await publish(1, null);
        assert.equal(first.status, 200);
        const seq = first.json.shared_version_seq;
        await call(base, "PATCH", path, { title: "Private edits", expected_revision: 1 }, auth);
        assert.equal((await publish(1, seq)).status, 409);
        assert.equal((await publish(2, null)).status, 409);
        assert.equal((await read()).json.title, "Payroll");
        assert.equal((await get()).json.shared_revision, 1);
        const updated = await publish(2, seq);
        assert.equal(updated.status, 200);
        const latest = updated.json.shared_version_seq;
        assert.equal((await get()).json.shared_version_seq, latest);
        const live = await read();
        assert.equal(live.json.title, "Private edits");
        const copyFrom = expected_shared_version_seq => call(base, "POST", "/api/fork", { read_token, expected_shared_version_seq });
        assert.equal((await copyFrom(seq)).status, 409);
        assert.equal(live.json.shared_version_seq, latest);
        assert.equal((await copyFrom(latest)).status, 201);
        assert.equal((await call(base, "POST", "/api/fork", { read_token })).status, 201);
        assert.equal((await read()).json.newer_exists, false);
        assert.equal((await retire(0)).status, 422);
        assert.equal((await retire(seq)).status, 409);
        assert.equal((await retire(latest, OWNER)).status, 401);
        assert.equal((await retire(latest)).status, 200);
        assert.equal((await read()).status, 404);
        assert.equal((await call(base, "POST", "/api/fork", { read_token })).status, 404);
        const privateBook = (await get()).json;
        assert.equal(privateBook.shared_version_seq, null);
        assert.equal(privateBook.archived, false);
        assert.notEqual(privateBook.read_token, read_token);
        assert.equal((await publish(2, latest)).status, 409);
        assert.equal((await publish(2, null)).status, 200);
        assert.equal((await read()).status, 404);
        assert.equal((await call(base, "GET", `/s/${privateBook.read_token}`)).status, 200);
    } finally {
        server.close();
        rmSync(root, { recursive: true, force: true });
    }
});

test("notebook recipients keep saved values and provenance without local workspace references", async () => {
    const { server, root } = fixture();
    try {
        const base = await listen(server);
        const project = "6".repeat(32);
        const source = "3".repeat(32);
        const table = `src_${source}_v2`;
        const result = {
            columns: ["Assists"], rows: [[6]], tables: [table],
            sources: [{ title: "Box score", id: source, project_id: project, table, revision: 2,
                row_count: 5, updated_at: "2026-01-02T00:00:00Z" }],
        };
        const projectLink = `/sources?project=${project}&source=${source}&sourceRevision=2`;
        const external = "https://stats.example.org/sources?project=external&source=clip";
        const payload = { cells: [
            { id: "one", kind: "sql", source: `SELECT Assists FROM ${table}`, result,
                dashboard: { title: "First quarter", display: "metric" } },
            { id: "two", kind: "markdown",
                source: `[Film note · version 2](/sources?source=${source}&sourceRevision=2&project=${project})` },
            { id: "three", kind: "markdown", source: `[Film](${projectLink}) [Match](http://127.0.0.1:3000${projectLink}) [Public](${external})` },
            { id: "four", kind: "markdown", source: `Source https://localhost:3000${projectLink}` },
        ] };
        const saved = await call(base, "POST", "/api/objects", { kind: "notebook", title: "Assist review", payload });
        const { object_id, read_token, owner_token } = saved.json;
        const auth = { ...OWNER, "x-owner-token": owner_token };
        const path = `/api/objects/${object_id}`;
        assert.equal((await call(base, "POST", path + "/pin-share", {}, auth)).status, 200);
        const shared = (await call(base, "GET", `/s/${read_token}`)).json;
        assert.doesNotMatch(JSON.stringify(shared), new RegExp(project + "|" + source));
        const [stats, note] = shared.payload.cells;
        assert.equal(stats.result.sources[0].title, "Box score");
        assert.equal(stats.result.sources[0].revision, 2);
        assert.deepEqual(stats.result.rows, [[6]]);
        assert.equal(stats.result.tables[0], stats.result.sources[0].table);
        assert.equal(stats.source, `SELECT Assists FROM ${stats.result.tables[0]}`);
        assert.equal(note.source, "Film note · version 2");
        assert.equal(shared.payload.cells[2].source, `Film · version 2 Match · version 2 [Public](${external})`);
        assert.equal(shared.payload.cells[3].source, "Source Project source · version 2");
        const recipient = { ...OWNER, "x-dime-owner": "recipient" };
        const fork = await call(base, "POST", "/api/fork", { read_token }, recipient);
        assert.equal(fork.status, 201);
        const copy = await call(base, "GET", "/api/objects/" + fork.json.object_id, undefined,
            { ...recipient, "x-owner-token": fork.json.owner_token });
        assert.deepEqual(copy.json.payload, shared.payload);
        assert.deepEqual((await call(base, "GET", path, undefined, auth)).json.payload, payload);
    } finally {
        server.close();
        rmSync(root, { recursive: true, force: true });
    }
});

test("the owner duplicates the current notebook while link readers copy its published version", async () => {
    const { server, root } = fixture();
    try {
        const base = await listen(server);
        const note = { id: "cell-1", kind: "markdown", source: "Signed contracts" };
        const published = { title: "Payroll", payload: { cells: [note] } };
        const created = await call(base, "POST", "/api/objects", { kind: "notebook", ...published });
        assert.equal(created.status, 201);
        const { object_id, owner_token, read_token } = created.json;
        const auth = { ...OWNER, "x-owner-token": owner_token };
        const path = `/api/objects/${object_id}`;
        const share = await call(base, "POST", path + "/pin-share", {}, auth);
        assert.equal(share.status, 200);
        const current = { title: "Updated payroll", payload: { cells: [
            { ...note, source: "Signed contracts and options", dashboard: { title: "Notes", display: "auto" } }
        ] } };
        const edit = await call(base, "PATCH", path, { ...current, expected_revision: created.json.revision }, auth);
        assert.equal(edit.status, 200);

        async function copy(input, headers, expected) {
            const fork = await call(base, "POST", "/api/fork", input, headers);
            assert.equal(fork.status, 201);
            const saved = await call(base, "GET", `/api/objects/${fork.json.object_id}`, undefined,
                { ...headers, "x-owner-token": fork.json.owner_token });
            assert.equal(saved.status, 200);
            assert.equal(saved.json.title, expected.title);
            assert.deepEqual(saved.json.payload, expected.payload);
            return saved.json.object_id;
        }
        const duplicate = await copy({ object_id }, auth, current);
        const linked = await copy({ read_token }, OWNER, published);
        await copy({ read_token, object_id }, OWNER, published);
        await copy({ object_id }, { ...auth, "x-dime-owner": "recipient" }, published);
        assert.equal((await call(base, "POST", "/api/fork", { object_id })).status, 401);
        const visible = await call(base, "GET", `/s/${read_token}`);
        assert.equal(visible.json.title, published.title);
        assert.deepEqual(visible.json.payload, published.payload);
        const versions = await call(base, "GET", path + "/versions", undefined, auth);
        assert.equal(versions.json.revision, edit.json.revision);
        const latest = versions.json.versions.find(version => version.revision === edit.json.revision);
        const list = await call(base, "GET", "/api/objects?kind=notebook");
        const from = id => list.json.objects.find(item => item.object_id === id).forked_from_version;
        assert.equal(from(duplicate), latest.seq);
        assert.equal(from(linked), share.json.shared_version_seq);
    } finally {
        server.close();
        rmSync(root, { recursive: true, force: true });
    }
});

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

        const matchup = await authCall("POST", "/api/objects", { kind: "matchup_dossier", title: "BOS LAL dossier", payload: { team_a: "BOS", team_b: "LAL", season: "2025-26" } });
        assert.ok(matchup.status === 200 || matchup.status === 201, `matchup create: ${matchup.status} ${JSON.stringify(matchup.json).slice(0, 160)}`);
        const sameTeam = await authCall("POST", "/api/objects", { kind: "matchup_dossier", title: "invalid dossier", payload: { team_a: "BOS", team_b: "BOS", season: "2025-26" } });
        assert.equal(sameTeam.status, 422, "same-team matchup dossiers must be rejected");
        const matchupFork = await call(base, "POST", "/api/fork", { object_id: matchup.json.object_id }, { ...OWNER, "x-owner-token": matchup.json.owner_token });
        assert.ok(matchupFork.status === 200 || matchupFork.status === 201, `matchup fork: ${matchupFork.status} ${JSON.stringify(matchupFork.json).slice(0, 160)}`);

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
        const beforePin = await libCall("GET", `/api/objects/${beta.id}`, undefined, pinAuth);
        const pinned = await libCall("PATCH", `/api/objects/${beta.id}`, { pinned: true }, pinAuth);
        assert.equal(pinned.status, 200, `pin write: ${pinned.status} ${JSON.stringify(pinned.json).slice(0, 140)}`);

        assert.equal(pinned.json.updated_at, beforePin.json.updated_at, "starring should not change the content date");
        assert.equal(pinned.json.revision, beforePin.json.revision);
        const all = await libCall("GET", "/api/objects");
        assert.equal(all.status, 200);
        assert.equal(all.json.objects.length, 4);
        assert.equal(all.json.objects[0].pinned, 1);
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

test("concurrent saves serialize cleanly and share views leak no owner material", async () => {
    const { server, root } = fixture();
    try {
        const base = await listen(server);
        const owner = { ...OWNER, "x-dime-owner": "concurrency-owner" };
        const cc = (method, path, body, headers = owner) => call(base, method, path, body, headers);
        const created = await cc("POST", "/api/objects", { kind: "board", title: "race target", payload: BOARD });
        const id = created.json.object_id;
        const auth = { ...owner, "x-owner-token": created.json.owner_token };

        const writes = await Promise.all([
            cc("PATCH", `/api/objects/${id}`, { title: "writer-A" }, auth),
            cc("PATCH", `/api/objects/${id}`, { title: "writer-B" }, auth),
            cc("PATCH", `/api/objects/${id}`, { title: "writer-C" }, auth),
            cc("PATCH", `/api/objects/${id}`, { title: "writer-D" }, auth),
            cc("PATCH", `/api/objects/${id}`, { title: "writer-E" }, auth),
        ]);
        for (const write of writes)
            assert.equal(write.status, 200, `concurrent write must succeed: ${write.status}`);
        const final = await cc("GET", `/api/objects/${id}`, undefined, auth);
        assert.ok(["writer-A", "writer-B", "writer-C", "writer-D", "writer-E"].includes(final.json.title), `final title must be one of the writers: ${final.json.title}`);

        const share = await cc("POST", `/api/objects/${id}/pin-share`, {}, auth);
        assert.equal(share.status, 200);
        const readToken = final.json.read_token;
        assert.ok(readToken, "owner view must carry read_token");
        const shared = await call(base, "GET", `/s/${readToken}`, undefined, { "content-type": "application/json" });
        assert.equal(shared.status, 200);
        const body = JSON.stringify(shared.json);
        assert.ok(!body.includes(created.json.owner_token), "share view must never leak the owner_token");
        assert.ok(!/"object_id"/.test(body) || !body.includes(`"object_id":"${id}"`), "share view must not expose the internal object_id");
        for (const key of ["owner", "owner_token_hash", "read_token"])
            assert.equal(shared.json[key], undefined, `share view must not expose ${key}`);

        const writeAttempt = await call(base, "PATCH", `/api/objects/${id}`, { title: "forgery" }, { ...owner, "x-owner-token": readToken });
        assert.ok(writeAttempt.status === 403 || writeAttempt.status === 422, `read_token must be rejected as a write credential: ${writeAttempt.status}`);

        const archived = await cc("PATCH", `/api/objects/${id}`, { archived: true }, auth);
        assert.equal(archived.status, 200);
        const sharedAfterArchive = await call(base, "GET", `/s/${readToken}`, undefined, { "content-type": "application/json" });
        assert.ok([200, 410, 404].includes(sharedAfterArchive.status), "archived share must be a defined state, never 500");
        assert.notEqual(sharedAfterArchive.status, 500);
    } finally {
        server.close();
        rmSync(root, { recursive: true, force: true });
    }
});

test("thread export: markdown envelope, empty-state honesty, edge ids never 500", async () => {
    const { server, root } = fixture();
    try {
        const base = await listen(server);
        for (const id of ["nonexistent-thread", "💯💯", "a".repeat(300), "%0a%0d", "..", "thread with spaces"]) {
            const response = await fetch(base + `/api/threads/${encodeURIComponent(id)}/export`);
            assert.notEqual(response.status, 500, `export ${id.slice(0, 20)}: never 500`);
            const type = response.headers.get("content-type") ?? "";
            if (response.status === 200) {
                assert.ok(type.includes("text/markdown"), `export content-type must be markdown: ${type}`);
                const text = await response.text();
                assert.ok(text.startsWith("# Dime analysis thread"), "empty export still emits an honest header");
            }
        }
    } finally {
        server.close();
        rmSync(root, { recursive: true, force: true });
    }
});

test("debate-card file: traversal and malformed names rejected, never 500", async () => {
    const { server, root } = fixture();
    try {
        const base = await listen(server);
        for (const name of ["../../../etc/passwd", "..%2f..%2fetc%2fpasswd", "debate_x.html", "debate_.html", "", "debate_a_vs_b_1.html.exe", "%00"]) {
            const response = await fetch(base + `/api/debate-card/file?name=${encodeURIComponent(name)}`);
            assert.ok(response.status === 400 || response.status === 404, `${name}: must be rejected or not-found, got ${response.status}`);
            assert.notEqual(response.status, 500);
        }
    } finally {
        server.close();
        rmSync(root, { recursive: true, force: true });
    }
});

test("notebook revisions are owner-only, immutable and restorable without losing later work", async () => {
    const { server, root } = fixture();
    try {
        const base = await listen(server);
        const payload = { cells: [{ id: "a", kind: "markdown", source: "Opening notes" }] };
        const created = await call(base, "POST", "/api/objects", { kind: "notebook", title: "Draft", payload });
        const path = "/api/objects/" + created.json.object_id;
        const auth = { ...OWNER, "x-owner-token": created.json.owner_token };
        const request = (method, suffix, data) => call(base, method, path + suffix, data, auth);
        assert.equal((await request("GET", "")).json.revision, 1);
        assert.equal((await request("PATCH", "", { title: "Decision", expected_revision: 1 })).json.revision, 2);
        assert.equal((await request("PATCH", "", { pinned: true })).json.revision, 2);
        assert.equal((await request("PATCH", "", { title: "Stale", expected_revision: 1 })).status, 409);
        assert.equal((await request("PATCH", "", { title: "Forged", actor: "agent" })).status, 422);
        assert.equal((await call(base, "GET", path + "/versions")).status, 401);
        assert.equal((await call(base, "GET", path + "/versions/1", undefined, { ...OWNER, "x-owner-token": "wrong" })).status, 403);
        const history = (await request("GET", "/versions")).json;
        assert.equal(history.revision, 2);
        assert.deepEqual(history.versions.map(v => [v.title, v.actor]), [["Decision", "user"], ["Draft", "user"]]);
        assert.ok(!JSON.stringify(history).match(/payload|token|Opening notes/));
        assert.equal((await request("GET", "/versions/2")).json.title, "Decision");
        assert.equal((await request("GET", "/versions/3")).status, 404);
        assert.equal((await request("GET", "/versions/1.5")).status, 422);
        assert.equal((await request("POST", "/versions/1/restore", {})).status, 422);
        const conflict = await request("POST", "/versions/1/restore", { expected_revision: 1 });
        assert.equal(conflict.status, 409);
        assert.equal(conflict.json.revision, 2);
        const restored = await request("POST", "/versions/1/restore", { expected_revision: 2 });
        assert.equal(restored.status, 200);
        assert.equal(restored.json.revision, 3);
        assert.equal(restored.json.title, "Draft");
        assert.deepEqual(restored.json.payload, payload);
        assert.equal((await request("GET", "/versions/2")).json.title, "Decision");
        assert.equal((await request("GET", "/versions/3")).json.trigger, "restore");
    } finally {
        server.close();
        rmSync(root, { recursive: true, force: true });
    }
});
