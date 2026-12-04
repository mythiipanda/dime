import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAnalyst } from "../dist/analyst.js";
import { createProductServer } from "../dist/http.js";

function fixture() {
    const root = mkdtempSync(join(tmpdir(), "dime-sharefork-fuzz-"));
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
    fc.constant({ kind: null }),
    fc.constant({ kind: 42 }),
    fc.constant({ kind: "cap_scenario" }),
    fc.constant({ kind: "cap_scenario", payload: "not-an-object" }),
    fc.constant({ kind: "cap_scenario", payload: { team: null } }),
    fc.constant({ kind: "artifact_ref", payload: {} }),
    fc.constant({ kind: "thread_grant", payload: { thread: 42 } }),
    fc.constant({ read_token: null }),
    fc.constant({ read_token: "\0\0" }),
    fc.constant({ object_id: 42 }),
    fc.constant({ object_id: "" }),
    fc.constant({ read_token: "x".repeat(500) }),
    fc.dictionary(fc.string({ maxLength: 12 }), fc.oneof(fc.string({ maxLength: 60 }), fc.constant(null), fc.integer(), fc.boolean()), { maxKeys: 8 })
);

const shareForkRoutes = [
    "/api/objects",
    "/api/fork",
];

test("objects/fork POST routes never 500 and always emit detail envelopes on garbage JSON bodies", async () => {
    const { server, root } = fixture();
    try {
        const base = await listen(server);
        for (const route of shareForkRoutes) {
            await fc.assert(fc.asyncProperty(garbageJson, async (input) => {
                const response = await fetch(base + route, {
                    method: "POST",
                    headers: { "content-type": "application/json" },
                    body: JSON.stringify(input)
                });
                const text = await response.text();
                assertEnvelope(response.status, text, `POST ${route}`);
            }), { numRuns: 30 });
        }
    } finally {
        server.close();
        rmSync(root, { recursive: true, force: true });
    }
});

test("pin-share/rotate-share on adversarial object ids never 500", async () => {
    const { server, root } = fixture();
    try {
        const base = await listen(server);
        const ids = ["../..", "%00", "nonexistent-object", "💯", "x".repeat(500), "..%2f..%2fetc"];
        for (const id of ids) {
            for (const verb of ["pin-share", "rotate-share"]) {
                const response = await fetch(`${base}/api/objects/${encodeURIComponent(id)}/${verb}`, {
                    method: "POST",
                    headers: { "content-type": "application/json" },
                    body: JSON.stringify({})
                });
                const text = await response.text();
                assertEnvelope(response.status, text, `POST /api/objects/${id}/${verb}`);
            }
        }
    } finally {
        server.close();
        rmSync(root, { recursive: true, force: true });
    }
});

test("share read-only enforcement: garbage tokens never leak writes or 500", async () => {
    const { server, root } = fixture();
    try {
        const base = await listen(server);
        const tokens = ["", "forged-token", "x".repeat(500), "\0"];
        for (const token of tokens) {
            const response = await fetch(`${base}/api/objects/shared/${encodeURIComponent(token)}`);
            const text = await response.text();
            assertEnvelope(response.status, text, `GET shared/${token}`);
        }
    } finally {
        server.close();
        rmSync(root, { recursive: true, force: true });
    }
});
