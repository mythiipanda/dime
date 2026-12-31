import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createAnalyst } from "../dist/analyst.js";
import { createProductServer } from "../dist/http.js";

const identity = { client: "anon:analyst", thread: "payroll" };

async function fixture(t) {
    const root = mkdtempSync(join(tmpdir(), "dime-stop-"));
    const env = {
        DIME_CONVERSATION_STORE: join(root, "chat.sqlite"), DIME_PROJECT_STORE: join(root, "projects.sqlite"),
        DIME_WORKSPACE_STORE: join(root, "workspaces.sqlite"), DIME_OBJECT_STORE: join(root, "objects.sqlite"),
        DIME_INTEGRATION_STORE: join(root, "sources.sqlite"), DIME_PI_SOURCES_DIR: join(root, "sources"),
        DIME_PI_PRIVATE_DIR: join(root, "private"), DIME_RUN_JOURNAL_DIR: join(root, "journal"),
    };
    const turns = new Map(), saved = [];
    const analyst = createAnalyst({
        env, resolveModel: () => ({ provider: "fixture", model: "fixture" }),
        execution: {
            async *stream({ q }, signal) {
                const turn = turns.get(q);
                turn.signal = signal;
                turn.started.resolve();
                yield { type: "status", text: "Reading" };
                // A late provider result must not be persisted after an explicit stop.
                await turn.release.promise;
                if (turn.crash) throw new Error("Fixture interrupted");
                yield { type: "answer", text: "Result for " + q };
                yield { type: "closed" };
            }
        },
        saveChat: async (_thread, role, text) => {
            if (role === "ai") saved.push(text);
            const turn = turns.get(text);
            if (role === "human" && turn?.beforeModel) {
                turn.started.resolve();
                await turn.release.promise;
            }
        },
        saveRun: async (_thread, question) => {
            const turn = turns.get(question);
            if (turn?.saving) {
                turn.saving.resolve();
                await turn.saved.promise;
            }
        },
    });
    const stream = analyst.stream;
    analyst.stream = async function* (input, ...args) {
        try { yield* stream(input, ...args); }
        finally { turns.get(input.q).finished.resolve(); }
    };
    const data = { async call(name) {
        assert.equal(name, "product_runs");
        return { ok: true, runs: [] };
    } };
    const server = createProductServer({ env, analyst, data, manifest: {} });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    t.after(async () => {
        for (const turn of turns.values()) turn.release.resolve();
        server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
        await Promise.all([...turns.values()].map(turn => turn.finished.promise));
        rmSync(root, { recursive: true, force: true });
    });
    const url = "http://127.0.0.1:" + server.address().port;
    const post = (path, body) => fetch(url + path, {
        method: "POST", headers: { "content-type": "application/json", origin: "http://localhost:3000" },
        body: JSON.stringify(body), signal: AbortSignal.timeout(5000)
    });
    const start = async (q, beforeModel = false) => {
        const turn = { beforeModel, started: Promise.withResolvers(), release: Promise.withResolvers(), finished: Promise.withResolvers() };
        turns.set(q, turn);
        const response = await post("/api/v2/chat/stream", { ...identity, q });
        await turn.started.promise;
        return Object.assign(turn, { response, id: response.headers.get("x-dime-run-id") });
    };
    const stop = (id, owner = identity) => post("/api/v2/runs/" + id + "/cancel", owner);
    return { analyst, saved, start, stop, url };
}

test("a reopened chat sees its pending turns and can stop only the selected one", async t => {
    const { start, stop, url } = await fixture(t);
    const pending = async ({ client, thread } = identity) => {
        const response = await fetch(url + "/api/threads/" + thread + "/runs?client=" + encodeURIComponent(client));
        assert.equal(response.status, 200);
        return (await response.json()).pending_runs;
    };
    const first = await start("Scouting");
    const second = await start("Payroll");
    await first.response.body.cancel();
    assert.deepEqual(await pending({ ...identity, thread: "unrelated" }), []);
    assert.deepEqual(await pending({ ...identity, client: "another-client" }), []);
    assert.deepEqual(await pending(), [{ id: first.id, stoppable: true }, { id: second.id, stoppable: true }]);
    assert.equal((await stop(first.id)).status, 200);
    assert.deepEqual(await pending(), [{ id: second.id, stoppable: true }]);
    second.saving = Promise.withResolvers();
    second.saved = Promise.withResolvers();
    second.release.resolve();
    try {
        await second.saving.promise;
        assert.deepEqual(await pending(), [{ id: second.id, stoppable: false }]);
        assert.equal((await stop(second.id)).status, 404);
    } finally {
        second.saved.resolve();
    }
    assert.match(await second.response.text(), /event: final_answer/);
    assert.deepEqual(await pending(), []);
});

test("only the requesting client and thread can stop a specific live run, with no late answer or write", async t => {
    const { analyst, saved, start, stop, url } = await fixture(t);
    const first = await start("Guaranteed salaries");
    const other = await start("Including options");
    assert.notEqual(first.id, other.id);
    assert.equal((await stop(first.id, { ...identity, client: "someone-else" })).status, 404);
    assert.equal((await stop(first.id, { ...identity, thread: "other" })).status, 404);
    assert.equal((await stop(first.id, { client: identity.client })).status, 422);
    assert.equal(first.signal.aborted, false);
    const cancelled = await stop(first.id);
    assert.equal(cancelled.status, 200);
    assert.deepEqual(await cancelled.json(), { ok: true });
    assert.equal(first.signal.aborted, true);
    assert.equal(other.signal.aborted, false);
    assert.equal((await stop(first.id)).status, 404);
    const body = await first.response.text();
    assert.deepEqual([...body.matchAll(/^event: (failure|final_answer|graph_end)$/gm)].map(m => m[1]), ["failure", "graph_end"]);
    assert.match(body, /"kind":"cancelled"/);
    first.release.resolve();
    await first.finished.promise;
    assert.equal((await analyst.journal.trace(first.id)).events.at(-1).state, "aborted");
    other.release.resolve();
    assert.match(await other.response.text(), /event: final_answer/);
    assert.equal((await stop(other.id)).status, 404);
    assert.deepEqual(saved, ["Result for Including options"]);
    assert.deepEqual(analyst.store.read({ owner: identity.client, thread: identity.thread }).map(turn => turn.content),
        ["Including options", "Result for Including options"]);
    assert.match(first.response.headers.get("access-control-expose-headers"), /x-dime-run-id/i);
    const spec = await (await fetch(url + "/openapi.json")).json();
    assert.ok(spec.paths["/api/v2/runs/{run_id}/cancel"].post);
});

test("Stop before the first event skips model work and records one aborted outcome", async t => {
    const { analyst, saved, start, stop } = await fixture(t);
    const turn = await start("Still preparing", true);
    assert.equal((await stop(turn.id)).status, 200);
    assert.match(await turn.response.text(), /"kind":"cancelled"/);
    turn.release.resolve();
    await turn.finished.promise;
    assert.equal(turn.signal, undefined);
    assert.deepEqual(saved, []);
    const trace = (await analyst.journal.trace(turn.id)).events.at(-1);
    assert.equal(trace.state, "aborted");
    assert.equal(trace.context.terminal_events, 1);
    assert.equal(trace.payload.terminal_outcome, "client_abort");
});

test("closing a browser stream keeps its threaded run alive for later retrieval", async t => {
    const { saved, start, stop } = await fixture(t);
    const turn = await start("Detached");
    await turn.response.body.cancel();
    turn.release.resolve();
    await turn.finished.promise;
    assert.equal(turn.signal.aborted, false);
    assert.deepEqual(saved, ["Result for Detached"]);
    assert.equal((await stop(turn.id)).status, 404);
});

test("a Stop during journal cleanup cannot replace an already delivered error", async t => {
    const { analyst, start, stop } = await fixture(t);
    const turn = await start("Transport failure");
    const flushing = Promise.withResolvers(), release = Promise.withResolvers();
    const flush = analyst.journal.flush.bind(analyst.journal);
    analyst.journal.flush = async id => {
        flushing.resolve();
        await release.promise;
        return flush(id);
    };
    try {
        turn.crash = true;
        turn.release.resolve();
        await flushing.promise;
        assert.equal((await stop(turn.id)).status, 404);
    } finally {
        release.resolve();
    }
    const body = await turn.response.text();
    assert.match(body, /"kind":"transport"/);
    assert.doesNotMatch(body, /"kind":"cancelled"/);
});
