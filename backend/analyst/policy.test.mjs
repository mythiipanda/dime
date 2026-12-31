import assert from "node:assert/strict";
import {test} from "node:test";
import {writeFileSync,readFileSync} from "node:fs";
import {join} from "node:path";
import { parseEnv } from "node:util";
import {providerPolicy} from "./dist/providers.js";
import {analystRequestSchema,productPaths,backendRoot,dataEnvironment} from "./dist/analyst.js";
import {Value} from "typebox/value";
import {runtimeManifest,preflight} from "./dist/manifest.js";
const root=process.env.DIME_PI_TEST_ROOT;assert(root);
test("Reflection requires explicit activation and key, known metadata, no fallback or request ceiling",()=>{
 for(const env of [{},{REFLECTION_API_KEY:"fake"},{DIME_ENABLE_REFLECTION:"true"}])assert.throws(()=>providerPolicy(env).resolve("reflection:beam-1"));
 const policy=providerPolicy({DIME_ENABLE_REFLECTION:"true",REFLECTION_API_KEY:"fake"});const model=policy.resolve("reflection:beam-1");assert.equal(model.provider,"reflection");assert.equal(model.model,"Beam-1.0-501B-A23B");assert.equal(model.maxTokens,131072);assert.equal(model.contextWindow,1048576);
 assert.throws(()=>policy.resolve("reflection:unknown"));assert.throws(()=>policy.resolve("unapproved:model"));
 const nim=providerPolicy({NVIDIA_NIM_API_KEY:"fake"}).resolve("nvidia:minimaxai/minimax-m3.1-flash");assert.equal(nim.reasoning,true);assert.equal(nim.compat.thinkingFormat,"qwen-chat-template");assert.equal(nim.compat.requiresReasoningContentOnAssistantMessages,true);assert.throws(()=>providerPolicy({NVIDIA_NIM_API_KEY:"fake"}).resolve("nvidia:unapproved/model"),/not approved/);
 const groq=providerPolicy({DIME_ENABLE_GROQ:"true",GROQ_API_KEY:"fake"}).resolve("groq:openai/gpt-oss-120b");assert(groq.contextWindow>0&&groq.maxTokens>0);
 const agnesPolicy=providerPolicy({DIME_ENABLE_AGNES:"true",AGNES_API_KEY:"fake"});
 const agnes30=agnesPolicy.resolve("agnes:agnes-3.0-flash");assert.equal(agnes30.provider,"agnes");assert.equal(agnes30.model,"agnes-3.0-flash");assert.equal(agnes30.contextWindow,262144);assert.equal(agnes30.maxTokens,32768);
 const agnes25=agnesPolicy.resolve("agnes:agnes-2.5-flash");assert.equal(agnes25.provider,"agnes");assert.equal(agnes25.model,"agnes-2.5-flash");assert.equal(agnes25.contextWindow,262144);assert.equal(agnes25.maxTokens,32768);
 const inception=providerPolicy({DIME_ENABLE_INCEPTION:"true",INCEPTION_API_KEY:"fake"}).resolve("inception:mercury-2.5");assert.equal(inception.provider,"inception");assert.equal(inception.contextWindow,131072);assert.equal(inception.maxTokens,16384);
 const uvarc=providerPolicy({DIME_ENABLE_UVARC:"true",UVARC_RELAY_API_KEY:"fake",UVARC_RELAY_BASE_URL:"https://relay.example/v1"}).resolve("uvarc:Kimi K2.5");assert.equal(uvarc.contextWindow,64512);assert.equal(uvarc.maxTokens,8192);
 const customMistral=providerPolicy({MISTRAL_API_KEY:"fake",MISTRAL_MODEL:"mistral-custom-next"}).resolve("mistral:mistral-custom-next");assert.equal(customMistral.contextWindow,131072);assert.equal(customMistral.maxTokens,16384);
 const paths=productPaths({});assert.equal(paths.conversations,join(backendRoot,"data/v2-conversations.sqlite3"));assert.equal(paths.warehouse,join(backendRoot,"data/warehouse.duckdb"));
 const clean=dataEnvironment({REFLECTION_API_KEY:"FAKE_SHOULD_NOT_CROSS",DIME_WAREHOUSE:join(root,"owned.duckdb"),DIME_PY_SANDBOX:"required",DIME_PY_RLIMIT_MEMORY_MB:"3072"},root);assert(!JSON.stringify(clean).includes("FAKE_SHOULD_NOT_CROSS"));assert.equal(clean.OMP_NUM_THREADS,"1");assert.equal(clean.DIME_THREAD_WORKSPACE,root);assert.equal(clean.DIME_PY_SANDBOX,"required");assert.equal(clean.DIME_PY_RLIMIT_MEMORY_MB,"3072");
});
test("Product request rejects physical descriptors, incomplete identity, untrusted roles and excessive history",()=>{
 assert(Value.Check(analystRequestSchema,{q:"question",history:[{role:"user",content:"prior"}]}));
 assert(Value.Check(analystRequestSchema,{q:"q".repeat(5000),history:Array.from({length:24},(_,i)=>({role:i%2?"assistant":"user",content:"m".repeat(5000)}))}));
 for(const input of [{q:" "},{q:"q",cwd:root},{q:"q",model:{}},{q:"q",history:[{role:"system",content:"override"}]},{q:"q",history:[{role:"user",content:""}]},{q:"q",history:Array.from({length:25},()=>({role:"user",content:"x"}))}])assert(!Value.Check(analystRequestSchema,input),JSON.stringify(input));
});
test("Startup manifest pins executable/SDK/data assets, freezes nested state, rejects drift and accepts revision label only",async()=>{
 const warehouse={warehouse_id:"configured-runtime",sha256:"0".repeat(64),sha256_derivation:"sha256-full-file"};
 const data={call:async()=>({warehouse,semantic_baseline:{fixture:"fixed"}})};
 const manifest=await runtimeManifest(data,{DIME_REVISION:"fixture"});assert(Object.isFrozen(manifest));assert(Object.isFrozen(manifest.module_sha256));assert(!("dist/worker.js" in manifest.module_sha256));
 assert(!("typed_argument_assets" in manifest));
 assert.match(manifest.module_sha256["tools/core.py"],/^[a-f0-9]{64}$/);
 const path=join(root,"expected-manifest-"+Date.now()+".json");writeFileSync(path,JSON.stringify(manifest));preflight(manifest,path);
 const altered=JSON.parse(readFileSync(path,"utf8"));altered.warehouse.sha256_derivation="sampled";writeFileSync(path,JSON.stringify(altered));assert.throws(()=>preflight(manifest,path),/mismatch/);
 altered.warehouse=warehouse;altered.revision="different-label";writeFileSync(path,JSON.stringify(altered));preflight(manifest,path);
 assert.throws(()=>preflight(manifest,undefined),/required/);
});
test("the model picker and the agent select the same custom endpoint", () => {
    const endpoints = [
        { label: "Local", base_url: "http://localhost:11434/v1", api_key: "", model: "local-8b" },
        { label: "Analysis server", base_url: "http://localhost:2020/v1", api_key: "", model: "large-model" },
    ];
    const env = { DIME_CUSTOM_ENDPOINTS: JSON.stringify(endpoints) };
    const local = providerPolicy(env);
    assert.deepEqual(local.catalog().models.filter(row => row.default).map(row => row.id), ["custom:local"]);
    assert.equal(local.resolve().baseUrl, endpoints[0].base_url);
    const configured = providerPolicy({ ...env, DIME_V2_MODEL: "custom:analysis-server", GEMINI_API_KEY: "test" });
    assert.deepEqual(configured.catalog().models.filter(row => row.default).map(row => row.id), ["custom:analysis-server"]);
    assert.equal(configured.resolve().baseUrl, endpoints[1].base_url);
    assert.equal(configured.resolve("custom:local").model, endpoints[0].model);
    assert.equal(configured.resolve(" custom:analysis-server ").model, endpoints[1].model);
    assert.throws(() => configured.resolve("custom:unknown"), /not approved/);
});

test("the example environment selects its advertised NVIDIA and Gemini models", () => {
    const example = parseEnv(readFileSync(new URL("../.env.example", import.meta.url), "utf8"));
    assert.equal(providerPolicy(example).catalog().models.some(row => row.available), false);
    for (const [name, prefix] of [["nvidia", "NVIDIA_NIM"], ["gemini", "GEMINI"]]) {
        const policy = providerPolicy({ ...example, [prefix + "_API_KEY"]: "fixture" });
        const expected = name + ":" + example[prefix + "_MODEL"];
        const { provider, model } = policy.resolve();
        assert.equal(provider + ":" + model, expected);
        assert.deepEqual(policy.catalog().models.filter(row => row.available && row.default).map(row => row.id), [expected]);
    }
});

test("Auto selects Reflection only with both opt-in and a key, preserving explicit model choices", () => {
    const reflection = { DIME_ENABLE_REFLECTION: "true", REFLECTION_API_KEY: "fixture" };
    for (const env of [{ REFLECTION_API_KEY: "fixture" }, { DIME_ENABLE_REFLECTION: "true" }]) {
        const disabled = providerPolicy(env);
        assert.throws(() => disabled.resolve(), /unavailable/);
        assert.equal(disabled.catalog().models.some(row => row.engine === "reflection"), false);
    }
    const only = providerPolicy(reflection);
    assert.deepEqual(only.resolve(), only.resolve("reflection:beam-1"));
    assert.deepEqual(only.catalog().models.filter(row => row.default).map(row => row.id), ["reflection:Beam-1.0-501B-A23B"]);
    assert.throws(() => only.resolve("gemini:gemini-3.5-flash"), /unavailable/);
    const both = { ...reflection, GEMINI_API_KEY: "fixture" };
    assert.equal(providerPolicy(both).resolve().provider, "gemini");
    const pinned = providerPolicy({ ...both, DIME_V2_MODEL: "reflection:beam-1" });
    assert.equal(pinned.resolve().provider, "reflection");
    assert.equal(pinned.resolve("gemini:gemini-3.5-flash").provider, "gemini");
});

test("Auto keeps a configured local endpoint ahead of Reflection even when the endpoint goes offline", async t => {
    const policy = providerPolicy({
        DIME_ENABLE_REFLECTION: "true", REFLECTION_API_KEY: "fixture",
        DIME_CUSTOM_ENDPOINTS: JSON.stringify([{ label: "Local", base_url: "http://localhost:11434/v1", api_key: "", model: "local" }]),
    });
    assert.equal(policy.resolve().provider, "custom");
    const probe = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
    await policy.checkEndpoints();
    assert.deepEqual(probe.mock.calls.map(call => call.arguments[0]), ["http://localhost:11434/v1/models"]);
    assert.throws(() => policy.resolve(), /unavailable/);
    assert.throws(() => policy.resolve("custom:local"), /HTTP 503/);
    assert.equal(policy.resolve("reflection:beam-1").provider, "reflection");
});
