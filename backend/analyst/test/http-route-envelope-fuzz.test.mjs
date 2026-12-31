import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { Readable } from "node:stream";
import { body } from "../dist/http-router.js";
import { join } from "node:path";
import { createAnalyst } from "../dist/analyst.js";
import { createProductServer } from "../dist/http.js";

function fixture(allowedOrigins) {
    const root = mkdtempSync(join(tmpdir(), "dime-envelope-fuzz-"));
    const env = { ...process.env, DIME_CONVERSATION_STORE: join(root, "chat.sqlite"), DIME_PROJECT_STORE: join(root, "projects.sqlite"), DIME_WORKSPACE_STORE: join(root, "workspaces.sqlite") };
    if (allowedOrigins !== undefined) env.CORS_ALLOWED_ORIGINS = allowedOrigins;
    const analyst = createAnalyst({ env, resolveModel: () => { throw new Error("No provider required"); }, saveChat: async () => {}, saveRun: async () => {} });
    const data = { close: async () => {}, call: async () => ({ ok: true }) };
    const server = createProductServer({ env, data, analyst, manifest: {} });
    return { server, root };
}

async function listen(server) {
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    return `http://127.0.0.1:${server.address().port}`;
}

function assertEnvelope(status, rawText, label) {
    assert.ok(status !== 500, `${label}: status ${status} must never be 500; body: ${rawText.slice(0, 140)}`);
    assert.ok(!/\n\s+at\s+\S+\s+\(/.test(rawText), `${label}: stack frame leaked into response body`);
    assert.ok(!/node:internal/.test(rawText), `${label}: internal path leaked into response body`);
    if (status >= 400) {
        const parsed = JSON.parse(rawText);
        assert.ok("detail" in parsed, `${label}: error envelope missing detail key (status ${status})`);
    }
}

const garbageJson = fc.oneof(
    { depthFactor: 0.3, maxDepth: 4 },
    fc.constant(null),
    fc.integer(),
    fc.double({ noNaN: false }),
    fc.boolean(),
    fc.string({ maxLength: 300 }),
    fc.constant(""),
    fc.constant("\0\0"),
    fc.constant("💯".repeat(100)),
    fc.array(fc.oneof(fc.string(), fc.constant(null), fc.integer()), { maxLength: 10 }),
    fc.dictionary(fc.string({ maxLength: 12 }), fc.oneof(fc.string({ maxLength: 60 }), fc.constant(null), fc.integer(), fc.boolean(), fc.array(fc.integer(), { maxLength: 4 })), { maxKeys: 8 }),
    fc.constant({ team: null }), fc.constant({ team: 42 }), fc.constant({ team: [] }),
    fc.constant({ legs: "not-an-array" }),
    fc.constant({ moves: [null, null] }),
    fc.constant({ team: "BOS", moves: "x" }),
    fc.constant({ __proto__: { team: "BOS" }, team: "ok" })
);

const postRoutes = [
    "/api/cap/projection",
    "/api/cap/scenario",
    "/api/trade/check",
    "/api/trade/legs",
    "/api/trade/partners",
    "/api/boards/fill",
    "/api/boards/seed",
    "/api/workspaces",
    "/api/projects",
    "/api/v2/branches",
    "/api/objects",
    "/api/objects/garbage-id/pin-share",
    "/api/objects/garbage-id/rotate-share",
    "/api/fork",
    "/api/sql/rerun",
    "/api/watchlist"
];

test("POST routes never 500 and always emit detail envelopes on garbage JSON bodies", async () => {
    const { server, root } = fixture();
    try {
        const base = await listen(server);
        for (const route of postRoutes) {
            await fc.assert(fc.asyncProperty(garbageJson, async (input) => {
                const response = await fetch(base + route, {
                    method: "POST",
                    headers: { "content-type": "application/json" },
                    body: JSON.stringify(input)
                });
                const text = await response.text();
                assertEnvelope(response.status, text, `POST ${route}`);
            }), { numRuns: 25 });
        }
    } finally {
        server.close();
        rmSync(root, { recursive: true, force: true });
    }
});

test("malformed JSON bodies yield 422 json_invalid, never 500", async () => {
    const { server, root } = fixture();
    try {
        const base = await listen(server);
        const malformed = fc.oneof(
            fc.constant("{"),
            fc.constant('{"team":'),
            fc.constant('{"team":"BOS",}'),
            fc.constant("[1,2"),
            fc.constant("not json at all"),
            fc.constant('{"a": "b"} trailing'),
            fc.string({ minLength: 1, maxLength: 40 }).filter(s => { try { JSON.parse(s); return false; } catch { return true; } })
        );
        for (const route of ["/api/cap/projection", "/api/trade/check",
    "/api/trade/legs", "/api/projects"]) {
            await fc.assert(fc.asyncProperty(malformed, async (raw) => {
                const response = await fetch(base + route, {
                    method: "POST",
                    headers: { "content-type": "application/json" },
                    body: raw
                });
                const text = await response.text();
                assertEnvelope(response.status, text, `malformed ${route}`);
                assert.equal(response.status, 422, `malformed JSON must be 422 on ${route}, got ${response.status}`);
            }), { numRuns: 15 });
        }
    } finally {
        server.close();
        rmSync(root, { recursive: true, force: true });
    }
});

test("GET path params with adversarial segments never 500", async () => {
    const { server, root } = fixture();
    try {
        const base = await listen(server);
        const segment = fc.oneof(
            fc.string({ maxLength: 60 }),
            fc.constant(".."),
            fc.constant("%2e%2e"),
            fc.constant("a".repeat(500)),
            fc.constant("💯💯"),
            fc.constant("'; DROP TABLE silver_salaries;--"),
            fc.constant("\0")
        );
        for (const route of ["/api/warehouse/tables/", "/api/datasets/"]) {
            await fc.assert(fc.asyncProperty(segment, async (seg) => {
                const response = await fetch(base + route + encodeURIComponent(seg));
                const text = await response.text();
                assertEnvelope(response.status, text, `GET ${route}${seg.slice(0, 20)}`);
            }), { numRuns: 20 });
        }
    } finally {
        server.close();
        rmSync(root, { recursive: true, force: true });
    }
});

test("integration and imported SQL requests require an explicit origin even if wildcard preflight succeeds", async t => {
    const origin = "http://127.0.0.1:4217";
    for (const { allowed, cors, status, access } of [
        { allowed: "http://localhost:3000, " + origin, cors: origin, status: 200, access: 200 },
        { allowed: "http://localhost:3000", cors: null, status: 400, access: 403 },
        { allowed: "*", cors: "*", status: 200, access: 403 },
    ]) {
        const { server, root } = fixture(allowed);
        t.after(() => {
            server.close();
            rmSync(root, { recursive: true, force: true });
        });
        const base = await listen(server);
        const preflight = await fetch(base + "/api/integrations", {
            method: "OPTIONS",
            headers: { origin, "access-control-request-method": "POST", "access-control-request-headers": "x-dime-owner" },
        });
        assert.equal(preflight.status, status);
        assert.equal(preflight.headers.get("access-control-allow-origin"), cors);
        assert.equal(preflight.headers.get("access-control-allow-headers"), "x-dime-owner");
        const post = (path, payload) => fetch(base + path, {
            method: "POST", headers: { origin, "x-dime-owner": "fixture", "content-type": "application/json" },
            body: JSON.stringify(payload),
        });
        assert.equal((await post("/api/integrations", { action: "connections" })).status, access);
        assert.equal((await post("/api/sql/rerun", { sql: "SELECT * FROM src_" + "a".repeat(32) })).status, access);
    }
});

test("wrong-method on existing routes yields 405 JSON envelope, unknown paths 404", async () => {
    const { server, root } = fixture();
    try {
        const base = await listen(server);
        for (const method of ["DELETE", "PUT", "PATCH"]) {
            const response = await fetch(base + "/api/health", { method });
            const text = await response.text();
            assert.equal(response.status, 405, `${method} /api/health`);
            assertEnvelope(response.status, text, `${method} /api/health`);
        }
        const missing = await fetch(base + "/api/definitely-not-a-route");
        assert.equal(missing.status, 404);
        assertEnvelope(missing.status, await missing.text(), "GET unknown");
    } finally {
        server.close();
        rmSync(root, { recursive: true, force: true });
    }
});

test("trade assets query params with adversarial values never 500", async () => {
    const { server, root } = fixture();
    try {
        const base = await listen(server);
        const param = fc.oneof(
            fc.string({ maxLength: 80 }),
            fc.constant(""),
            fc.constant("BOS"),
            fc.constant("💯"),
            fc.constant("x".repeat(2000)),
            fc.constant("\0\0")
        );
        await fc.assert(fc.asyncProperty(param, param, async (team, season) => {
            const response = await fetch(base + "/api/trade/assets?team=" + encodeURIComponent(team) + "&season=" + encodeURIComponent(season));
            const text = await response.text();
            assertEnvelope(response.status, text, `trade/assets team=${team.slice(0, 12)}`);
        }), { numRuns: 25 });
    } finally {
        server.close();
        rmSync(root, { recursive: true, force: true });
    }
});

test("non-empty malformed season yields exactly 422 detail envelope on product GET routes", async () => {
    const { server, root } = fixture();
    try {
        const base = await listen(server);
        const routes = ["/api/cap/sheet?team=BOS", "/api/trade/assets?team=BOS",
            "/api/draft?team=BOS", "/api/morning?team=BOS", "/api/compare?players=a,b",
            "/api/movers", "/api/briefing", "/api/today", "/api/matchups", "/api/awards",
            "/api/scout-dossier?team=BOS"];
        for (const route of routes) {
            const response = await fetch(base + route + (route.includes("?") ? "&" : "?") + "season=garbage");
            const text = await response.text();
            assert.equal(response.status, 422, `${route}: malformed season must be 422, got ${response.status}: ${text.slice(0, 120)}`);
            assertEnvelope(response.status, text, `season ${route}`);
            const parsed = JSON.parse(text);
            assert.ok(JSON.stringify(parsed.detail).includes("season_format"), `${route}: detail must name season_format`);
        }
    } finally {
        server.close();
        rmSync(root, { recursive: true, force: true });
    }
});

test("well-formed and empty seasons pass through to the data layer on product GET routes", async () => {
    const { server, root } = fixture();
    try {
        const base = await listen(server);
        for (const season of ["2025-26", "1998-99", ""]) {
            const response = await fetch(base + "/api/cap/sheet?team=BOS&season=" + season);
            assert.equal(response.status, 200, `season '${season}' must reach the data layer, got ${response.status}`);
        }
    } finally {
        server.close();
        rmSync(root, { recursive: true, force: true });
    }
});

test("era-comps numeric params reject non-integers with 422, never NaN passthrough", async () => {
    const { server, root } = fixture();
    try {
        const base = await listen(server);
        for (const bad of ["abc", "1.5.2", "NaN", "", "💯"]) {
            const response = await fetch(base + "/api/history/era-comps?player_id=" + encodeURIComponent(bad));
            const text = await response.text();
            assert.equal(response.status, 422, `player_id='${bad}' must be 422, got ${response.status}`);
            assertEnvelope(response.status, text, `era-comps player_id=${bad}`);
        }
        for (const bad of ["abc", "0", "26", "-3"]) {
            const response = await fetch(base + "/api/history/era-comps?k=" + encodeURIComponent(bad));
            assert.equal(response.status, 422, `k='${bad}' must be 422, got ${response.status}`);
        }
    } finally {
        server.close();
        rmSync(root, { recursive: true, force: true });
    }
});

test("parallel mixed requests: no 500s, envelopes hold, server consistent after burst", async () => {
    const { server, root } = fixture();
    try {
        const base = await listen(server);
        const paths = [
            "/api/cap/sheet?team=BOS",
            "/api/trade/assets?team=BOS",
            "/api/cap/sheet?team=garbage💯",
            "/api/trade/assets?team=",
            "/api/movers",
            "/api/cap/sheet?season=not-a-season",
        ];
        const burst = [];
        for (let rep = 0; rep < 8; rep++) {
            for (const path of paths) {
                burst.push(fetch(base + path).then(async response => ({
                    path, status: response.status, text: await response.text(),
                })));
            }
        }
        const results = await Promise.all(burst);
        assert.equal(results.length, 48);
        for (const { path, status, text } of results) {
            assertEnvelope(status, text, `parallel ${path.slice(0, 40)}`);
        }
        const byPath = new Map();
        for (const { path, status, text } of results) {
            const key = `${status}:${text.length}`;
            if (!byPath.has(path)) byPath.set(path, new Set());
            byPath.get(path).add(key);
        }
        for (const [path, variants] of byPath) {
            assert.equal(variants.size, 1, `${path}: parallel responses diverged across reps: ${[...variants].join(" | ")}`);
        }
        const after = await fetch(base + "/api/cap/sheet?team=BOS");
        assertEnvelope(after.status, await after.text(), "post-burst cap/sheet");
    } finally {
        server.close();
        rmSync(root, { recursive: true, force: true });
    }
});


test("20-route beta stress: all product GET routes parallel valid+edge inputs, zero 500s, deterministic", async () => {
    const { server, root } = fixture();
    try {
        const base = await listen(server);
        const routes = [
            ["/api/cap/sheet?team=BOS", "/api/cap/sheet?team=💯", "/api/cap/sheet?team="],
            ["/api/trade/assets?team=BOS", "/api/trade/assets?team=xx", "/api/trade/assets"],
            ["/api/movers", "/api/movers?season=bad"],
            ["/api/briefing?team=BOS", "/api/briefing?team="],
            ["/api/morning", "/api/morning?season=x"],
            ["/api/today", "/api/today?season=9999-00"],
            ["/api/draft", "/api/draft?season=bad"],
            ["/api/draft/prospects", "/api/draft/prospects?season=💯"],
            ["/api/awards", "/api/awards?season="],
            ["/api/matchups", "/api/matchups?team=BOS"],
            ["/api/scout-dossier?player=", "/api/scout-dossier"],
            ["/api/compare?a=&b=", "/api/compare"],
            ["/api/shots/chart?player=x", "/api/shots/chart"],
            ["/api/history/career?player=x", "/api/history/career"],
            ["/api/history/era-comps?player=", "/api/history/era-comps"],
            ["/api/history/leaders?season=bad", "/api/history/leaders"],
            ["/api/home", "/api/home?x=1"],
            ["/api/datasets/freshness", "/api/datasets/freshness?z="],
            ["/api/warehouse/tables", "/api/warehouse/basis"],
            ["/api/watchlist", "/api/debate-card"],
        ];
        const flat = routes.flat();
        const burst = [];
        for (let rep = 0; rep < 4; rep++) {
            for (const path of flat) {
                burst.push(fetch(base + path).then(async response => ({
                    path, status: response.status, text: await response.text(),
                })));
            }
        }
        const results = await Promise.all(burst);
        assert.equal(results.length, flat.length * 4);
        for (const { path, status, text } of results) {
            assertEnvelope(status, text, `stress ${path.slice(0, 44)}`);
        }
        const byPath = new Map();
        for (const { path, status, text } of results) {
            const key = `${status}:${text.length}`;
            if (!byPath.has(path)) byPath.set(path, new Set());
            byPath.get(path).add(key);
        }
        for (const [path, variants] of byPath) {
            assert.equal(variants.size, 1, `${path}: parallel responses diverged: ${[...variants].join(" | ")}`);
        }
        const after = await fetch(base + "/api/health");
        assert.equal(after.status, 200, "server unhealthy after 20-route parallel stress");
    } finally {
        server.close();
        rmSync(root, { recursive: true, force: true });
    }
});

test("wave-2 beta surfaces: explorer/notebook/share edge inputs never 500, envelopes typed", async () => {
    const { server, root } = fixture();
    try {
        const base = await listen(server);
        const probes = [
            ["GET", "/api/warehouse/tables/garbage💯", undefined],
            ["GET", "/api/warehouse/tables/silver_player_gamelogs?season=xx", undefined],
            ["GET", "/api/datasets/freshness", undefined],
            ["GET", "/api/objects/nonexistent", undefined],
            ["GET", "/api/s/nonexistent-share", undefined],
            ["POST", "/api/sql/rerun", {}],
            ["POST", "/api/sql/rerun", { sql: "" }],
            ["POST", "/api/sql/rerun", { sql: "DROP TABLE silver_player_gamelogs" }],
            ["POST", "/api/fork", {}],
            ["POST", "/api/fork", { object_id: "nonexistent" }],
            ["POST", "/api/objects/nonexistent/pin-share", {}],
            ["POST", "/api/objects/nonexistent/rotate-share", {}],
        ];
        for (const [method, path, body] of probes) {
            const response = await fetch(base + path, {
                method,
                headers: { "content-type": "application/json" },
                body: body === undefined ? undefined : JSON.stringify(body),
            });
            const text = await response.text();
            assertEnvelope(response.status, text, `${method} ${path.slice(0, 44)}`);
        }
    } finally {
        server.close();
        rmSync(root, { recursive: true, force: true });
    }
});

test("a play log preserves player names across UTF-8 chunk boundaries", async () => {
    const play = { title: "Dončić → Porziņģis", notes: "약한 쪽 도움" };
    const bytes = Buffer.from(JSON.stringify(play));
    for (let cut = 1; cut < bytes.length; cut++) {
        const incoming = Readable.from([bytes.subarray(0, cut), bytes.subarray(cut)]);
        assert.deepEqual(await body(incoming), play, "split at byte " + cut);
    }
});

test("the JSON body limit measures encoded bytes", async () => {
    const max = Number(process.env.DIME_MAX_BODY_BYTES ?? 1_048_576);
    const full = Buffer.from(JSON.stringify("é".repeat(Math.floor((max - 2) / 2))));
    assert.equal(await body(Readable.from([full])), JSON.parse(full.toString()));
    const over = Buffer.concat([full, Buffer.from("  ")]);
    await assert.rejects(body(Readable.from([over])), { status: 413 });
});

test("oversized bodies yield typed 413 payload_too_large, server healthy after", async () => {
    const { server, root } = fixture();
    try {
        const base = await listen(server);
        const big = JSON.stringify({ team: "BOS", pad: "x".repeat(2_000_000) });
        const response = await fetch(base + "/api/trade/check", { method: "POST", headers: { "content-type": "application/json" }, body: big });
        const text = await response.text();
        assert.equal(response.status, 413, `oversized body must be 413, got ${response.status}`);
        assert.ok(JSON.stringify(JSON.parse(text).detail).includes("payload_too_large"));
        const after = await fetch(base + "/api/trade/check", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ team_a: "BOS" }) });
        assertEnvelope(after.status, await after.text(), "post-413 server health");
    } finally {
        server.close();
        rmSync(root, { recursive: true, force: true });
    }
});


test("chat/stream rejects schema-invalid bodies fast with an error envelope, never a hanging stream", async () => {
    const { server, root } = fixture();
    try {
        const base = await listen(server);
        const invalidBodies = [
            null, 42, "garbage", [], {}, { q: "" }, { q: "   " },
            { q: 42 }, { q: null }, { q: "hi", thread: "t-no-client" },
            { q: "hi", history: [{ role: "system", content: "x" }] },
            { q: "hi", history: [{ role: "user", content: "" }] },
            { q: "hi", unknown_key: 1 }
        ];
        for (const input of invalidBodies) {
            const controller = new AbortController();
            const killer = setTimeout(() => controller.abort(), 8000);
            let response;
            try {
                response = await fetch(base + "/api/v2/chat/stream", {
                    method: "POST",
                    headers: { "content-type": "application/json" },
                    body: JSON.stringify(input),
                    signal: controller.signal
                });
            } finally {
                clearTimeout(killer);
            }
            const text = await response.text();
            assertEnvelope(response.status, text, `POST chat/stream ${JSON.stringify(input)}`);
            assert.notEqual(response.status, 200, `schema-invalid input must never open a stream: ${JSON.stringify(input)}`);
        }
    } finally {
        server.close();
        rmSync(root, { recursive: true, force: true });
    }
});
