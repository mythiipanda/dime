import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { thinNarrationContentFree } from "./dist/submit-tool.js";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import { createPiExecution } from "./dist/pi-execution.js";
import { sourceResult } from "./dist/python-tools.js";

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function tableArtifact(rows) {
  return {
    kind: "table",
    title: "Leaders",
    columns: [{ key: "player", label: "Player" }, { key: "pct", label: "FG%" }],
    rows: rows.map(([player, pct]) => ({ player, pct })),
  };
}

const RICH_ROWS = [
  ["Shai Gilgeous-Alexander", 54.7],
  ["Jalen Brunson", 50.2],
  ["DeMar DeRozan", 47.7],
];

test("thinNarrationContentFree fires on content-free short narration with rich artifacts", () => {
  assert.equal(thinNarrationContentFree({
    blocks: [{ text: "Verification complete.", anchors: [] }],
    artifacts: [tableArtifact(RICH_ROWS)],
  }), true);
  assert.equal(thinNarrationContentFree({
    blocks: [{ text: "Guard analysis table and interpretation", anchors: [] }],
    artifacts: [tableArtifact(RICH_ROWS)],
  }), true);
});

test("thinNarrationContentFree passes narration quoting artifact figures or names", () => {
  assert.equal(thinNarrationContentFree({
    blocks: [{ text: "Shai Gilgeous-Alexander leads at 54.7%.", anchors: [] }],
    artifacts: [tableArtifact(RICH_ROWS)],
  }), false);
  assert.equal(thinNarrationContentFree({
    blocks: [{ text: "DeRozan? No — DeMar DeRozan is the volume leader.", anchors: [] }],
    artifacts: [tableArtifact(RICH_ROWS)],
  }), false);
});

test("thinNarrationContentFree passes when no artifacts or artifacts lack substance", () => {
  assert.equal(thinNarrationContentFree({ blocks: [{ text: "Short.", anchors: [] }] }), false);
  assert.equal(thinNarrationContentFree({
    blocks: [{ text: "Short.", anchors: [] }],
    artifacts: [{ kind: "table", title: "T", columns: [], rows: [] }],
  }), false);
  assert.equal(thinNarrationContentFree({
    blocks: [{ text: "Short.", anchors: [] }],
    artifacts: [{ kind: "player_card", title: "x", ref: "src-1", row: 0, metrics: [] }],
  }), false);
});

test("thinNarrationContentFree passes narration at or over 200 chars", () => {
  const long = "A".repeat(210);
  assert.equal(thinNarrationContentFree({
    blocks: [{ text: long, anchors: [] }],
    artifacts: [tableArtifact(RICH_ROWS)],
  }), false);
});

test("property: any headline value quoted in the narration suppresses the thin flag, for generated values", () => {
  const rnd = mulberry32(42);
  for (let i = 0; i < 200; i++) {
    const pct = Math.round(rnd() * 6000) / 100;
    const rows = [["Alpha Player", pct], ["Beta Player", 40 + rnd() * 10], ["Gamma Player", 30 + rnd() * 5]];
    const artifact = tableArtifact(rows);
    const quoting = thinNarrationContentFree({
      blocks: [{ text: `Lead: Alpha Player at ${pct}.`, anchors: [] }],
      artifacts: [artifact],
    });
    assert.equal(quoting, false, `quoting ${pct} must suppress (iter ${i})`);
    const empty = thinNarrationContentFree({
      blocks: [{ text: "Done.", anchors: [] }],
      artifacts: [artifact],
    });
    assert.equal(empty, true, `empty narration must flag (iter ${i})`);
  }
});

test("property: comma-formatted thousands in narration match raw artifact numbers", () => {
  const artifact = tableArtifact([["Alpha Player", 1273], ["Beta Player", 1100], ["Gamma Player", 980]]);
  assert.equal(thinNarrationContentFree({
    blocks: [{ text: "Alpha Player attempted 1,273 shots.", anchors: [] }],
    artifacts: [artifact],
  }), false);
});

function fakeSqlExec(rows, bridgeResults) {
  return {
    name: "sql_exec",
    label: "SQL",
    description: "Run SQL",
    parameters: { type: "object", properties: {} },
    async execute() {
      const record = {
        ref: "ref-sql-1",
        callId: "call-ref-sql-1",
        tool: "sql_exec",
        response: {
          content: [{ type: "text", text: JSON.stringify({ rows }) }],
          structuredContent: { rows },
          isError: false,
        },
      };
      bridgeResults.set(record.ref, record);
      return sourceResult(record);
    },
  };
}

test("bounce-once: first thin submission is corrected, the second is accepted regardless", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "dime-thinbounce-"));
  const agentDir = join(cwd, "agent");
  await mkdir(agentDir, { recursive: true });
  const runtime = await ModelRuntime.create({
    authPath: join(agentDir, "auth.json"),
    modelsPath: null,
    allowModelNetwork: false,
    refreshOnCreate: false,
  });
  const bridgeResults = new Map();
  const rows = RICH_ROWS.map(([player, pct]) => ({ player, pct }));

  const artifactJson = JSON.stringify(tableArtifact(RICH_ROWS));
  let execRequests = 0;
  const seenContexts = [];
  runtime.registerProvider("fixture", {
    api: "openai-completions",
    apiKey: "synthetic",
    baseUrl: "http://invalid.test",
    models: [
      {
        id: "fixture",
        name: "Fixture",
        input: ["text"],
        reasoning: false,
        contextWindow: 100000,
        maxTokens: 4000,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      },
    ],
    streamSimple(model, context) {
      execRequests++;
      seenContexts.push(JSON.stringify(context.messages?.slice(-3) ?? []));
      let msg;
      if (execRequests <= 4) {
        const thinText = execRequests === 1 ? "Analysis table attached." : `Results in table v${execRequests}.`;
        const submit = `await tools.submit_answer({ blocks: [{ text: "${thinText}", anchors: [] }], artifacts: [${artifactJson}], omitted: [] }); return { done: true };`;
        const code = execRequests === 1
          ? `await tools.sql_exec({ sql: "select 1", intent: "probe" }); ${submit}`
          : submit;
        msg = { role: "assistant", api: model.api, provider: model.provider, model: model.id, content: [{ type: "toolCall", id: "c" + execRequests, name: "codemode", arguments: { code } }], stopReason: "toolUse", timestamp: Date.now(), usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } };
      } else {
        msg = { role: "assistant", api: model.api, provider: model.provider, model: model.id, content: [{ type: "text", text: "Done." }], stopReason: "stop", timestamp: Date.now(), usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } };
      }
      const stream = createAssistantMessageEventStream();
      stream.push({ type: "done", reason: msg.stopReason === "toolUse" ? "toolUse" : "stop", message: msg });
      stream.end();
      return stream;
    },
  });

  const mockBridge = { tools: [fakeSqlExec(rows, bridgeResults)], results: bridgeResults, pid: 12345, close: async () => {} };
  const pi = createPiExecution({
    resolveRuntime: async () => ({ runtime, model: runtime.getModel("fixture", "fixture") }),
    connectTools: async () => mockBridge,
  });

  const events = [];
  for await (const event of pi.stream({
    q: "Which guards were still cashing midrange jumpers in 2024-25?",
    history: [],
    model: "fixture:fixture",
    sources: [],
    cwd,
    agentDir,
    bridge: { python: "fake", cwd, env: {} },
  })) {
    events.push(event);
  }

  const auditFails = events.filter((e) => e.type === "tool_result" && e.name === "submit_answer_audit" && e.status === "fail");
  const thinFails = auditFails.filter((e) => String(e.error).includes("thin_narration"));
  assert.equal(thinFails.length, 1, `exactly one thin-narration bounce per run across ${auditFails.length} audit rejections, saw ${thinFails.length}`);
  assert.equal(String(auditFails[0]?.error).includes("thin_narration"), true, "the thin check fires on the first content-free submission");
  assert.ok(auditFails.slice(1).every((e) => !String(e.error).includes("thin_narration")),
    "no later submission — even another thin one — is ever bounced by the thin gate again");
  const correctionSeen = seenContexts.some((c) => c.includes("headline numbers"));
  assert.ok(correctionSeen, "the correction text reaches the model context");
  await rm(cwd, { recursive: true, force: true });
});
