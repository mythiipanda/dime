import assert from "node:assert/strict";
import { test } from "node:test";
import { acquirePythonTools, prefetchPythonTools, closeIdlePrefetches, enableBridgePrefetch, prefetchedBridgeCount } from "../dist/bridge-pool.js";

enableBridgePrefetch();

function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
        a |= 0; a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

let nextBridgeId = 1;
function makeTracker({ failFirstForKeys = new Set() } = {}) {
    const created = [];
    const attemptedKeys = new Set();
    const connect = async (options) => {
        const key = `${options.python}|${options.cwd}|${options.env.DIME_WAREHOUSE ?? ""}`;
        if (failFirstForKeys.has(key) && !attemptedKeys.has(key)) {
            attemptedKeys.add(key);
            throw new Error("spawn failed");
        }
        const bridge = {
            id: nextBridgeId++,
            key,
            closed: false,
            closeCount: 0,
            payload: `results-for:${key}`,
            close() {
                bridge.closed = true;
                bridge.closeCount += 1;
                return Promise.resolve();
            },
        };
        created.push(bridge);
        return bridge;
    };
    return { connect, created };
}

function optionsFor(tag, warehouse) {
    return { python: `py-${tag}`, cwd: `/cwd-${tag}`, env: { DIME_WAREHOUSE: warehouse } };
}

test("exactly one fresh bridge per task, never shared across tasks", async () => {
    for (let seed = 1; seed <= 40; seed++) {
        const rand = mulberry32(seed * 977 + 11);
        const { connect, created } = makeTracker();
        const warehouse = `wh-share-${seed}`;
        const tasks = 2 + Math.floor(rand() * 5);
        const used = [];
        const opts = optionsFor(`share-${seed}`, warehouse);
        prefetchPythonTools(opts, connect);
        for (let t = 0; t < tasks; t++) {
            const bridge = await acquirePythonTools(opts, connect);
            assert.ok(!used.includes(bridge.id), `seed ${seed}: bridge ${bridge.id} served two tasks`);
            used.push(bridge.id);
            await bridge.close();
            prefetchPythonTools(opts, connect);
        }
        assert.equal(used.length, tasks);
        assert.equal(new Set(used).size, tasks, `seed ${seed}: duplicate bridge ids across tasks`);
        await closeIdlePrefetches();
        assert.equal(created.filter(b => !b.closed).length, 0, `seed ${seed}: live bridges after drain`);
    }
});

test("no state leaking between tasks on different warehouses", async () => {
    for (let seed = 1; seed <= 40; seed++) {
        const rand = mulberry32(seed * 331 + 7);
        const { connect } = makeTracker();
        const warehouses = [`wh-a-${seed}`, `wh-b-${seed}`, `wh-c-${seed}`];
        for (let step = 0; step < 12; step++) {
            const wh = warehouses[Math.floor(rand() * warehouses.length)];
            const opts = optionsFor(`leak-${seed}-${wh}`, wh);
            prefetchPythonTools(opts, connect);
            const bridge = await acquirePythonTools(opts, connect);
            assert.equal(bridge.key, `${opts.python}|${opts.cwd}|${wh}`, `seed ${seed}: acquire returned a bridge keyed for different state`);
            await bridge.close();
        }
        await closeIdlePrefetches();
    }
});

test("concurrent acquires for one key never receive the same bridge", async () => {
    for (let seed = 1; seed <= 30; seed++) {
        const { connect } = makeTracker();
        const opts = optionsFor(`race-${seed}`, `wh-race-${seed}`);
        prefetchPythonTools(opts, connect);
        await new Promise(r => setImmediate(r));
        const [b1, b2] = await Promise.all([acquirePythonTools(opts, connect), acquirePythonTools(opts, connect)]);
        assert.notEqual(b1.id, b2.id, `seed ${seed}: same bridge handed to two consumers`);
        await b1.close();
        await b2.close();
        await closeIdlePrefetches();
    }
});

test("no orphaned processes: drain closes every unconsumed spare, accumulation stays bounded", async () => {
    for (let seed = 1; seed <= 40; seed++) {
        const rand = mulberry32(seed * 719 + 3);
        const { connect, created } = makeTracker();
        const keys = new Set();
        const abortEvery = 1 + Math.floor(rand() * 3);
        for (let step = 0; step < 10; step++) {
            const tag = `orph-${seed}-${step % 2}`;
            const wh = `wh-orph-${seed}-${step % 2}`;
            const opts = optionsFor(tag, wh);
            keys.add(`${opts.python}|${opts.cwd}|${wh}`);
            prefetchPythonTools(opts, connect);
            if (step % abortEvery === 0) {
                const bridge = await acquirePythonTools(opts, connect);
                await bridge.close();
            }
            assert.ok(prefetchedBridgeCount() <= keys.size + 4, `seed ${seed}: inflight spares exceed bounded accumulation`);
        }
        await closeIdlePrefetches();
        assert.equal(prefetchedBridgeCount(), 0, `seed ${seed}: inflight entries survive drain`);
        const leaked = created.filter(b => !b.closed);
        assert.equal(leaked.length, 0, `seed ${seed}: ${leaked.length} orphaned bridge processes after drain`);
    }
});

test("failed prefetch falls back to cold start with identical results", async () => {
    for (let seed = 1; seed <= 40; seed++) {
        const rand = mulberry32(seed * 149 + 13);
        const wh = `wh-fail-${seed}`;
        const opts = optionsFor(`fail-${seed}`, wh);
        const key = `${opts.python}|${opts.cwd}|${wh}`;
        const failing = makeTracker({ failFirstForKeys: new Set([key]) });
        prefetchPythonTools(opts, failing.connect);
        await new Promise(r => setImmediate(r));
        const fallback = await acquirePythonTools(opts, failing.connect);
        assert.equal(fallback.payload, `results-for:${key}`, `seed ${seed}: fallback bridge results differ from cold start`);
        const direct = makeTracker();
        const cold = await direct.connect(opts);
        assert.equal(fallback.payload, cold.payload, `seed ${seed}: fallback payload diverges from direct cold connect`);
        await fallback.close();
        await closeIdlePrefetches();
        if (rand() < 0.5) {
            const second = await acquirePythonTools(opts, failing.connect);
            assert.equal(second.payload, `results-for:${key}`, `seed ${seed}: recovery after failure is not a clean cold start`);
            await second.close();
        }
        await closeIdlePrefetches();
    }
});

test("failed prefetch does not poison subsequent prefetches for the same key", async () => {
    const opts = optionsFor("poison", "wh-poison");
    const key = `${opts.python}|${opts.cwd}|wh-poison`;
    const tracker = makeTracker({ failFirstForKeys: new Set([key]) });
    prefetchPythonTools(opts, tracker.connect);
    await new Promise(r => setImmediate(r));
    prefetchPythonTools(opts, tracker.connect);
    const bridge = await acquirePythonTools(opts, tracker.connect);
    assert.equal(bridge.payload, `results-for:${key}`);
    await bridge.close();
    await closeIdlePrefetches();
});

test("randomized concurrent task waves keep process handles exclusive and exactly closed", async () => {
    for (let seed = 1; seed <= 30; seed++) {
        const rand = mulberry32(seed * 421 + 17);
        const { connect, created } = makeTracker();
        const opts = optionsFor(`wave-${seed}`, `wh-wave-${seed}`);
        const expectedKey = `${opts.python}|${opts.cwd}|${opts.env.DIME_WAREHOUSE}`;
        const used = new Set();
        prefetchPythonTools(opts, connect);
        const waves = 3 + Math.floor(rand() * 3);
        for (let wave = 0; wave < waves; wave++) {
            const count = 2 + Math.floor(rand() * 4);
            const batch = [];
            for (let i = 0; i < count; i++)
                batch.push(acquirePythonTools(opts, connect));
            const bridges = await Promise.all(batch);
            assert.equal(bridges.length, count);
            for (const bridge of bridges) {
                assert.equal(bridge.key, expectedKey, `seed ${seed}: wave received a bridge for foreign state`);
                assert.equal(bridge.closeCount, 0, `seed ${seed}: wave received an already-closed process handle`);
                assert.ok(!used.has(bridge.id), `seed ${seed}: process handle ${bridge.id} was reused across tasks`);
                used.add(bridge.id);
            }
            for (const bridge of bridges) {
                if (rand() < 0.4)
                    prefetchPythonTools(opts, connect);
                await bridge.close();
                assert.equal(bridge.closeCount, 1, `seed ${seed}: consumer close did not close its process exactly once`);
            }
            if (rand() < 0.7)
                prefetchPythonTools(opts, connect);
        }
        await closeIdlePrefetches();
        assert.equal(prefetchedBridgeCount(), 0, `seed ${seed}: prefetch entries survived drain`);
        assert.ok(created.length >= used.size, `seed ${seed}: handouts outnumber spawned process handles`);
        assert.equal(new Set(created.map(bridge => bridge.id)).size, created.length, `seed ${seed}: duplicate process handles were spawned`);
        for (const bridge of created)
            assert.equal(bridge.closeCount, 1, `seed ${seed}: spawned process handle ${bridge.id} was closed ${bridge.closeCount} times`);
    }
});
