import assert from "node:assert/strict";
import test from "node:test";
import { resolvedRuntime } from "../dist/pi-context.js";
import { providerPolicy } from "../dist/providers.js";

const endpoints = [
    { label: "Local", base_url: "http://127.0.0.1:11434/v1", api_key: "", model: "test" },
    { label: "Lab", base_url: "https://lab.invalid/v1", api_key: "", model: "test" },
    { label: "Ollama", base_url: "http://127.0.0.1:11434/v1", api_key: "ollama", model: "test" },
];

test("explicitly keyless custom endpoints can answer without receiving another provider's credentials", async t => {
    const env = { DIME_CUSTOM_ENDPOINTS: JSON.stringify(endpoints), GEMINI_API_KEY: "unrelated-test-key" };
    const previous = process.env;
    t.after(() => { process.env = previous; });
    process.env = {
        ...previous, OPENAI_API_KEY: "unrelated-test-key", OPENAI_ORG_ID: "other-account",
        OPENAI_CUSTOM_HEADERS: "X-Other-Key: unrelated-test-key",
    };
    const calls = [], leakedHeaders = [];
    t.mock.method(globalThis, "fetch", async (input, init) => {
        const request = new Request(input, init);
        const auth = request.headers.get("authorization");
        calls.push([request.url, auth]);
        if (!auth) leakedHeaders.push(...["openai-organization", "x-other-key"].filter(name => request.headers.has(name)));
        if (request.url.endsWith("/models")) return Response.json({ data: [] });
        const reply = { id: "test", choices: [{ index: 0, delta: { role: "assistant", content: "Ready" }, finish_reason: "stop" }] };
        return new Response("data: " + JSON.stringify(reply) + "\n\ndata: [DONE]\n\n", {
            headers: { "content-type": "text/event-stream" }
        });
    });
    const policy = providerPolicy(env);
    await policy.checkEndpoints();
    for (const id of ["custom:local", "custom:lab", "custom:ollama", "custom:local"]) {
        const { model, runtime } = await resolvedRuntime(policy.resolve(id));
        const message = await runtime.completeSimple(model, {
            messages: [{ role: "user", content: "Local fixture", timestamp: Date.now() }]
        });
        assert.equal(message.content[0]?.text, "Ready", message.errorMessage);
    }
    const expected = (endpoint, path) => [endpoint.base_url + path, endpoint.api_key ? "Bearer " + endpoint.api_key : null];
    assert.deepEqual(calls, [
        ...endpoints.map(item => expected(item, "/models")),
        ...[...endpoints, endpoints[0]].map(item => expected(item, "/chat/completions")),
    ]);
    assert.deepEqual(leakedHeaders, []);
});

test("manual connection checks recover a restarted endpoint without affecting other workspaces", async t => {
    const policy = providerPolicy({ DIME_CUSTOM_ENDPOINTS: JSON.stringify([endpoints[0]]) });
    const other = providerPolicy({ DIME_CUSTOM_ENDPOINTS: JSON.stringify([{ ...endpoints[1], label: "Local" }]) });
    let status = 503;
    const check = t.mock.method(globalThis, "fetch", async () => new Response(null, { status }));
    await Promise.all([policy.checkEndpoints(), policy.checkEndpoints()]);
    assert.equal(check.mock.callCount(), 1);
    const endpoint = () => policy.catalog().models.find(model => model.id === "custom:local");
    assert.equal(endpoint().available, false);
    assert.throws(() => policy.resolve("custom:local"), /HTTP 503/);
    assert.equal(other.resolve("custom:local").baseUrl, endpoints[1].base_url);
    status = 200;
    await policy.checkEndpoints();
    assert.equal(check.mock.callCount(), 2);
    assert.equal(endpoint().available, true);
    assert.equal(endpoint().default, true);
    assert.equal(policy.resolve("custom:local").model, endpoints[0].model);
});

test("empty keys still fail for built-in providers and omitted custom keys do not opt in", async () => {
    const policy = providerPolicy({ DIME_CUSTOM_ENDPOINTS: JSON.stringify([{ ...endpoints[0], api_key: undefined }]) });
    assert.throws(() => policy.resolve("custom:local"), /not approved/);
    assert.throws(() => policy.resolve("gemini:gemini-3.5-flash"), /unavailable/);
    const builtIn = providerPolicy({ GEMINI_API_KEY: "test" }).resolve("gemini:gemini-3.5-flash");
    await assert.rejects(resolvedRuntime({ ...builtIn, apiKey: "" }), /configuration required/);
});
