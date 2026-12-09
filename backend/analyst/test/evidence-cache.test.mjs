import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { test } from "node:test";
import { existsSync, mkdtempSync, readFileSync, writeFileSync, utimesSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { createEvidenceCache, evidenceCacheEligible, evidenceCacheFor, evidenceCacheKey, warehouseFingerprint } from "../dist/evidence-cache.js";
import { canonicalArgsKey } from "../dist/pi-execution.js";

function tmp() {
    return mkdtempSync(join(tmpdir(), "evidence-cache-test-"));
}

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function spawnNodeModule(script, args, timeoutMs = 8000) {
    const child = spawn(process.execPath, ["--input-type=module", "-e", script, ...args], { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    child.stdout.on("data", chunk => {
        stdout += chunk;
    });
    child.stderr.on("data", chunk => {
        stderr += chunk;
    });
    const exit = new Promise(resolve => {
        const timer = setTimeout(() => {
            timedOut = true;
            child.kill("SIGKILL");
        }, timeoutMs);
        child.once("error", error => {
            clearTimeout(timer);
            resolve({ code: null, signal: null, stdout, stderr: `${stderr}${error.message}`, timedOut });
        });
        child.once("exit", (code, signal) => {
            clearTimeout(timer);
            resolve({ code, signal, stdout, stderr, timedOut });
        });
    });
    return { child, exit };
}

async function stopSpawned(spawned) {
    for (const item of spawned) {
        if (item.child.exitCode === null && item.child.signalCode === null && !item.child.killed)
            item.child.kill("SIGKILL");
    }
    await Promise.all(spawned.map(item => item.exit));
}

async function waitForFiles(files, spawned) {
    const deadline = Date.now() + 5000;
    while (!files.every(file => existsSync(file))) {
        const exited = spawned.find(item => item.child.exitCode !== null || item.child.signalCode !== null);
        if (exited)
            throw new Error(`child exited before readiness barrier: ${exited.child.exitCode ?? exited.child.signalCode}`);
        if (Date.now() > deadline)
            throw new Error("timed out waiting for child readiness barrier");
        await sleep(5);
    }
}

test("cache hit returns a byte-identical payload", () => {
    const dir = tmp();
    const cache = createEvidenceCache(join(dir, "cache.sqlite3"));
    const response = { content: [{ type: "text", text: JSON.stringify({ rows: [{ player: "A", pts: 30 }], ok: true }) }], structuredContent: { rows: [{ player: "A", pts: 30 }] }, isError: false };
    const key = evidenceCacheKey("rev1", "sql_exec", canonicalArgsKey({ sql: "select 1" }));
    cache.store(key, "rev1", "sql_exec", { args: { sql: "select 1" }, response });
    const hit = cache.lookup(key);
    assert.ok(hit);
    assert.equal(JSON.stringify(hit.response), JSON.stringify(response));
    assert.deepEqual(hit.args, { sql: "select 1" });
    rmSync(dir, { recursive: true, force: true });
});

test("canonical arg keys are insensitive to object key order", () => {
    const a = canonicalArgsKey({ season: "2024-25", team: "DEN", limit: 5 });
    const b = canonicalArgsKey({ limit: 5, team: "DEN", season: "2024-25" });
    assert.equal(a, b);
    assert.equal(evidenceCacheKey("rev", "get_comps", a), evidenceCacheKey("rev", "get_comps", b));
    const c = canonicalArgsKey({ season: "2024-25", team: "DEN", limit: 6 });
    assert.notEqual(evidenceCacheKey("rev", "get_comps", a), evidenceCacheKey("rev", "get_comps", c));
});

test("warehouse fingerprint changes when the file is rewritten, invalidating old keys", () => {
    const dir = tmp();
    const warehouse = join(dir, "warehouse.duckdb");
    writeFileSync(warehouse, Buffer.alloc(1024, 1));
    const first = warehouseFingerprint(warehouse);
    assert.ok(first);
    writeFileSync(warehouse, Buffer.alloc(1024, 2));
    utimesSync(warehouse, new Date(Date.now() + 5000), new Date(Date.now() + 5000));
    const second = warehouseFingerprint(warehouse);
    assert.ok(second);
    assert.notEqual(first, second);
    const keyBefore = evidenceCacheKey(first, "sql_exec", canonicalArgsKey({ sql: "select 1" }));
    const keyAfter = evidenceCacheKey(second, "sql_exec", canonicalArgsKey({ sql: "select 1" }));
    assert.notEqual(keyBefore, keyAfter);
    const cache = createEvidenceCache(join(dir, "cache.sqlite3"));
    cache.store(keyBefore, first, "sql_exec", { response: { content: [] } });
    assert.ok(cache.lookup(keyBefore));
    assert.equal(cache.lookup(keyAfter), undefined);
    rmSync(dir, { recursive: true, force: true });
});

test("fingerprint is stable for an unchanged file and missing files yield none", () => {
    const dir = tmp();
    const warehouse = join(dir, "warehouse.duckdb");
    writeFileSync(warehouse, "abc");
    assert.equal(warehouseFingerprint(warehouse), warehouseFingerprint(warehouse));
    assert.equal(warehouseFingerprint(join(dir, "missing.duckdb")), undefined);
    assert.equal(warehouseFingerprint(undefined), undefined);
    rmSync(dir, { recursive: true, force: true });
});

test("eviction bounds the entry count by least-recently-hit", () => {
    const dir = tmp();
    const cache = createEvidenceCache(join(dir, "cache.sqlite3"), 3);
    for (let i = 0; i < 5; i += 1)
        cache.store(`k${i}`, "rev", "sql_exec", { response: { content: [{ type: "text", text: `r${i}` }] } });
    assert.equal(cache.lookup("k0"), undefined);
    assert.equal(cache.lookup("k1"), undefined);
    assert.ok(cache.lookup("k2"));
    assert.ok(cache.lookup("k4"));
    cache.store("k5", "rev", "sql_exec", { response: { content: [] } });
    assert.ok(cache.lookup("k2"), "recently hit entry survives eviction");
    rmSync(dir, { recursive: true, force: true });
});

test("non-deterministic and state-bearing tools are excluded, warehouse reads are eligible", () => {
    for (const tool of ["run_python", "web_search", "web_fetch", "get_today", "get_morning_briefing", "get_team_daily_brief", "get_news_feed", "get_warehouse_freshness", "get_watchlist", "get_playoff_sim"])
        assert.equal(evidenceCacheEligible(tool), false, `${tool} excluded`);
    for (const tool of ["get_leaders", "get_standings", "get_injuries", "get_scouting_report"])
        assert.equal(evidenceCacheEligible(tool), false, `network tool ${tool} excluded`);
    for (const tool of ["sql_exec", "warehouse_schema", "get_comps", "get_cap_table", "get_head_to_head", "get_salary_history"])
        assert.equal(evidenceCacheEligible(tool), true, `${tool} eligible`);
});

test("oversized entries are not stored", () => {
    const dir = tmp();
    const cache = createEvidenceCache(join(dir, "cache.sqlite3"));
    const big = { content: [{ type: "text", text: "x".repeat(2_100_000) }] };
    cache.store("big", "rev", "sql_exec", { response: big });
    assert.equal(cache.lookup("big"), undefined);
    rmSync(dir, { recursive: true, force: true });
});

test("concurrent processes sharing one cache persist every exact payload and exit cleanly", async () => {
    const dir = tmp();
    const db = join(dir, "cache.sqlite3");
    const workers = 4;
    const perWorker = 25;
    const cacheModule = JSON.stringify(new URL("../dist/evidence-cache.js", import.meta.url).href);
    const script = `
import { createEvidenceCache } from ${cacheModule};
import { existsSync, writeFileSync } from "node:fs";
const [db, ready, start, workerText, workersText, countText] = process.argv.slice(1);
const worker = Number(workerText);
const workers = Number(workersText);
const count = Number(countText);
const cache = createEvidenceCache(db);
writeFileSync(ready, String(process.pid));
while (!existsSync(start))
    await new Promise(resolve => setTimeout(resolve, 5));
for (let i = 0; i < count; i += 1) {
    const key = "mp-" + worker + "-" + i;
    cache.store(key, "rev", "sql_exec", {
        args: { worker, i },
        response: {
            content: [{ type: "text", text: "exact-" + worker + "-" + i }],
            structuredContent: { worker, i },
            isError: false
        }
    });
    const hit = cache.lookup(key);
    if (!hit || !hit.response || hit.response.structuredContent.worker !== worker || hit.response.structuredContent.i !== i)
        throw new Error("own exact payload was not preserved");
    const peer = (worker + 1) % workers;
    for (let j = Math.max(0, i - 2); j <= i; j += 1)
        cache.lookup("mp-" + peer + "-" + j);
}
`;
    const start = join(dir, "start");
    const spawned = [];
    try {
        for (let worker = 0; worker < workers; worker += 1) {
            const ready = join(dir, `ready-${worker}`);
            spawned.push(spawnNodeModule(script, [db, ready, start, String(worker), String(workers), String(perWorker)]));
        }
        await waitForFiles(spawned.map((_, worker) => join(dir, `ready-${worker}`)), spawned);
        writeFileSync(start, "go");
        const results = await Promise.all(spawned.map(item => item.exit));
        for (const result of results) {
            assert.equal(result.timedOut, false, "cache worker timed out");
            assert.equal(result.signal, null, "cache worker was killed by a signal");
            assert.equal(result.code, 0, result.stderr);
        }
        const raw = new DatabaseSync(db);
        const rows = raw.prepare("SELECT cache_key, payload FROM evidence_cache ORDER BY cache_key").all();
        raw.close();
        const expectedKeys = [];
        for (let worker = 0; worker < workers; worker += 1) {
            for (let i = 0; i < perWorker; i += 1)
                expectedKeys.push(`mp-${worker}-${i}`);
        }
        assert.deepEqual(rows.map(row => row.cache_key), expectedKeys.sort());
        assert.equal(rows.length, workers * perWorker);
        for (const row of rows) {
            const match = /^mp-(\d+)-(\d+)$/.exec(row.cache_key);
            assert.ok(match, `unexpected cache key ${row.cache_key}`);
            const worker = Number(match[1]);
            const i = Number(match[2]);
            const payload = JSON.parse(row.payload);
            assert.deepEqual(payload.args, { worker, i });
            assert.equal(payload.response.content[0].text, `exact-${worker}-${i}`);
            assert.deepEqual(payload.response.structuredContent, { worker, i });
            assert.equal(payload.response.isError, false);
        }
    }
    finally {
        await stopSpawned(spawned);
        rmSync(dir, { recursive: true, force: true });
    }
});

test("exclusive-cache contention does not wedge exact lookups or stores after release", async () => {
    const dir = tmp();
    const db = join(dir, "cache.sqlite3");
    const cacheModule = JSON.stringify(new URL("../dist/evidence-cache.js", import.meta.url).href);
    const schema = "CREATE TABLE IF NOT EXISTS evidence_cache (cache_key TEXT PRIMARY KEY, revision TEXT NOT NULL, tool TEXT NOT NULL, payload TEXT NOT NULL, bytes INTEGER NOT NULL, created_at INTEGER NOT NULL, last_hit_at INTEGER NOT NULL, hits INTEGER NOT NULL DEFAULT 0)";
    const lockerScript = `
import { existsSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
const [db, ready, release] = process.argv.slice(1);
const handle = new DatabaseSync(db);
handle.exec(${JSON.stringify(schema)});
handle.exec("BEGIN EXCLUSIVE");
writeFileSync(ready, "locked");
while (!existsSync(release))
    await new Promise(resolve => setTimeout(resolve, 5));
handle.exec("ROLLBACK");
handle.close();
`;
    const workerScript = `
import { createEvidenceCache } from ${cacheModule};
import { existsSync, writeFileSync } from "node:fs";
const [db, workerReady, go, attempt] = process.argv.slice(1);
const cache = createEvidenceCache(db);
cache.store("seed-key", "rev", "sql_exec", { response: { content: [{ type: "text", text: "seed-exact" }], structuredContent: { phase: "seed" }, isError: false } });
writeFileSync(workerReady, "ready");
while (!existsSync(go))
    await new Promise(resolve => setTimeout(resolve, 5));
writeFileSync(attempt, "attempting");
const seed = cache.lookup("seed-key");
if (!seed || seed.response.structuredContent.phase !== "seed")
    throw new Error("lookup across cache contention lost the seeded payload");
cache.store("busy-key", "rev", "sql_exec", { response: { content: [{ type: "text", text: "busy-exact" }], structuredContent: { phase: "busy" }, isError: false } });
const busy = cache.lookup("busy-key");
if (!busy || busy.response.structuredContent.phase !== "busy")
    throw new Error("store across cache contention lost the exact payload");
`;
    const lockReady = join(dir, "lock-ready");
    const release = join(dir, "release");
    const workerReady = join(dir, "worker-ready");
    const go = join(dir, "go");
    const attempt = join(dir, "attempt");
    const worker = spawnNodeModule(workerScript, [db, workerReady, go, attempt]);
    const spawned = [worker];
    let locker;
    try {
        await waitForFiles([workerReady], spawned);
        locker = spawnNodeModule(lockerScript, [db, lockReady, release]);
        spawned.push(locker);
        await waitForFiles([lockReady], spawned);
        writeFileSync(go, "go");
        await waitForFiles([attempt], spawned);
        writeFileSync(release, "release");
        const results = await Promise.all(spawned.map(item => item.exit));
        for (const result of results) {
            assert.equal(result.timedOut, false, "busy-cache process timed out");
            assert.equal(result.signal, null, "busy-cache process was killed by a signal");
            assert.equal(result.code, 0, result.stderr);
        }
        const raw = new DatabaseSync(db);
        const rows = raw.prepare("SELECT cache_key, payload FROM evidence_cache ORDER BY cache_key").all();
        raw.close();
        assert.deepEqual(rows.map(row => row.cache_key), ["busy-key", "seed-key"]);
        assert.equal(JSON.parse(rows[0].payload).response.structuredContent.phase, "busy");
        assert.equal(JSON.parse(rows[1].payload).response.structuredContent.phase, "seed");
    }
    finally {
        await stopSpawned(spawned);
        rmSync(dir, { recursive: true, force: true });
    }
});

test("corrupt rows are ignored without hiding valid rows or wedging later lookups", () => {
    const dir = tmp();
    const db = join(dir, "cache.sqlite3");
    const cache = createEvidenceCache(db);
    const response = { content: [{ type: "text", text: "good-exact" }], structuredContent: { rows: [1, 2, 3] }, isError: false };
    cache.store("good", "rev", "sql_exec", { args: { sql: "select 1" }, response });
    const raw = new DatabaseSync(db);
    const insert = raw.prepare("INSERT OR REPLACE INTO evidence_cache (cache_key, revision, tool, payload, bytes, created_at, last_hit_at, hits) VALUES (?,?,?,?,?,?,?,0)");
    insert.run("bad-json", "rev", "sql_exec", "{not-json", 9, 1, 1);
    insert.run("missing-response", "rev", "sql_exec", JSON.stringify({ args: {} }), 20, 1, 1);
    insert.run("scalar", "rev", "sql_exec", JSON.stringify("scalar"), 10, 1, 1);
    raw.close();
    assert.equal(cache.lookup("bad-json"), undefined);
    assert.equal(cache.lookup("missing-response"), undefined);
    assert.equal(cache.lookup("scalar"), undefined);
    const hit = cache.lookup("good");
    assert.ok(hit);
    assert.deepEqual(hit.args, { sql: "select 1" });
    assert.deepEqual(hit.response, response);
    assert.equal(cache.lookup("bad-json"), undefined);
    rmSync(dir, { recursive: true, force: true });
});

test("stale cache schemas fail open instead of throwing through cache operations", () => {
    const dir = tmp();
    const db = join(dir, "cache.sqlite3");
    const cache = createEvidenceCache(db);
    cache.store("before", "rev", "sql_exec", { response: { content: [{ type: "text", text: "before" }] } });
    const raw = new DatabaseSync(db);
    raw.exec("DROP TABLE evidence_cache");
    raw.exec("CREATE TABLE evidence_cache (cache_key TEXT PRIMARY KEY, payload TEXT NOT NULL)");
    raw.close();
    assert.equal(cache.lookup("before"), undefined);
    assert.doesNotThrow(() => cache.store("after", "rev", "sql_exec", { response: { content: [] } }));
    assert.equal(cache.lookup("after"), undefined);
    rmSync(dir, { recursive: true, force: true });
});

test("poisoned cache paths are rejected by the best-effort factory", () => {
    const dir = tmp();
    const garbage = join(dir, "garbage.sqlite3");
    writeFileSync(garbage, "this is not sqlite");
    assert.equal(evidenceCacheFor(garbage), undefined);
    const stale = join(dir, "stale.sqlite3");
    const raw = new DatabaseSync(stale);
    raw.exec("CREATE TABLE evidence_cache (cache_key TEXT PRIMARY KEY, payload TEXT NOT NULL)");
    raw.close();
    assert.equal(evidenceCacheFor(stale), undefined);
    rmSync(dir, { recursive: true, force: true });
});

test("concurrent fingerprint processes agree while racing sidecar creation", async () => {
    const dir = tmp();
    const warehouse = join(dir, "warehouse.duckdb");
    writeFileSync(warehouse, Buffer.alloc(256 * 1024, 7));
    const cacheModule = JSON.stringify(new URL("../dist/evidence-cache.js", import.meta.url).href);
    const script = `
import { warehouseFingerprint } from ${cacheModule};
import { existsSync, writeFileSync } from "node:fs";
const [warehouse, ready, start, output] = process.argv.slice(1);
writeFileSync(ready, String(process.pid));
while (!existsSync(start))
    await new Promise(resolve => setTimeout(resolve, 5));
const first = warehouseFingerprint(warehouse);
const second = warehouseFingerprint(warehouse);
if (!first || first !== second)
    throw new Error("fingerprint was absent or unstable inside one process");
writeFileSync(output, first);
`;
    const workers = 4;
    const start = join(dir, "start");
    const spawned = [];
    try {
        for (let worker = 0; worker < workers; worker += 1) {
            spawned.push(spawnNodeModule(script, [warehouse, join(dir, `ready-${worker}`), start, join(dir, `fingerprint-${worker}`)]));
        }
        await waitForFiles(spawned.map((_, worker) => join(dir, `ready-${worker}`)), spawned);
        writeFileSync(start, "go");
        const results = await Promise.all(spawned.map(item => item.exit));
        for (const result of results) {
            assert.equal(result.timedOut, false, "fingerprint worker timed out");
            assert.equal(result.signal, null, "fingerprint worker was killed by a signal");
            assert.equal(result.code, 0, result.stderr);
        }
        const fingerprints = [];
        for (let worker = 0; worker < workers; worker += 1)
            fingerprints.push(readFileSync(join(dir, `fingerprint-${worker}`), "utf8"));
        assert.equal(new Set(fingerprints).size, 1);
        assert.match(fingerprints[0], /^[0-9a-f]{64}$/);
    }
    finally {
        await stopSpawned(spawned);
        rmSync(dir, { recursive: true, force: true });
    }
});
