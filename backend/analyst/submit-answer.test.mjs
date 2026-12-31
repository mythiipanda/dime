import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  validateAnswerSubmission,
  createSubmitAnswerTool,
  resolveSalvagedArtifacts,
  validateRewrittenSubmissionArtifacts,
} from "./dist/submit-tool.js";
import { ProductStore } from "./dist/product-store.js";
import { Type } from "typebox";
import { mkdir, writeFile } from "node:fs/promises";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import { createAnalystSession } from "./dist/runtime.js";
import { createPiExecution } from "./dist/pi-execution.js";
import { createAnalyst } from "./dist/analyst.js";
import { priorSourceTool } from "./dist/pi-context.js";
import { sourceResult } from "./dist/python-tools.js";
import { appendAuditGapDisclosure, auditGapDisclosure, auditGapSignature, packagingOnlyAuditGaps } from "./dist/pi-runtime-policy.js";
import { createSubmissionAuditState, createSubmissionPreAudit } from "./dist/pi-submit-audit.js";
import { auditAnswerNumbers } from "./dist/verify-answer.js";
import { attachVerdict } from "./test-helpers/verdict-oracle.mjs";

function makeSourceRecord(ref, { rows = [], isError = false, error, tool = "sql_exec", meta } = {}) {
  const result = error !== undefined ? { rows, error } : meta !== undefined ? { rows, meta } : { rows };
  return {
    ref,
    callId: "call-" + ref,
    tool,
    response: {
      content: [{ type: "text", text: JSON.stringify(result) }],
      structuredContent: result,
      isError,
    },
  };
}

test("validateAnswerSubmission accepts valid blocks and anchors", () => {
  const sources = new Map([
    ["src-1", makeSourceRecord("src-1", { rows: [{ player: "Luka Doncic", pts: 33.9 }, { player: "SGA", pts: 30.1 }] })],
    ["src-2", makeSourceRecord("src-2", { rows: [{ team: "DAL", pace: 100.5 }] })],
  ]);

  const submission = {
    blocks: [
      {
        text: "Luka Doncic led the league in scoring.",
        anchors: [{ ref: "src-1", row: 0, columns: ["player", "pts"] }],
      },
      {
        text: "Dallas played at a 100.5 pace.",
        anchors: [{ ref: "src-2", row: 0, columns: ["team", "pace"] }],
      },
    ],
  };

  const validated = validateAnswerSubmission(submission, ref => sources.get(ref));
  assert.equal(validated.blocks.length, 2);
  assert.equal(validated.blocks[0].text, "Luka Doncic led the league in scoring.");
  assert.equal(validated.blocks[0].anchors[0].ref, "src-1");
  assert.equal(validated.blocks[0].anchors[0].row, 0);
  assert.deepEqual(validated.blocks[0].anchors[0].columns, ["player", "pts"]);
});

test("validateAnswerSubmission allows blocks without anchors", () => {
  const sources = new Map();
  const submission = {
    blocks: [
      { text: "Introductory context without anchors.", anchors: [] },
    ],
  };
  const validated = validateAnswerSubmission(submission, ref => sources.get(ref));
  assert.equal(validated.blocks.length, 1);
  assert.equal(validated.blocks[0].anchors.length, 0);
});

test("validateAnswerSubmission rejects non-existent source ref", () => {
  const sources = new Map();
  const submission = {
    blocks: [
      {
        text: "Claim with missing source.",
        anchors: [{ ref: "missing-ref", row: 0, columns: ["col"] }],
      },
    ],
  };
  assert.throws(
    () => validateAnswerSubmission(submission, ref => sources.get(ref)),
    /Unknown source ref: missing-ref/
  );
});

test("validateAnswerSubmission rejects error source ref", () => {
  const sources = new Map([
    ["err-1", makeSourceRecord("err-1", { isError: true, error: "Syntax error" })],
  ]);
  const submission = {
    blocks: [
      {
        text: "Claim referencing failed query.",
        anchors: [{ ref: "err-1", row: 0, columns: ["col"] }],
      },
    ],
  };
  assert.throws(
    () => validateAnswerSubmission(submission, ref => sources.get(ref)),
    /Source ref is an error result: err-1/
  );
});

test("validateAnswerSubmission rejects row index out of bounds", () => {
  const sources = new Map([
    ["src-1", makeSourceRecord("src-1", { rows: [{ id: 1 }] })],
  ]);
  const submission = {
    blocks: [
      {
        text: "Claim referencing row 5.",
        anchors: [{ ref: "src-1", row: 5, columns: ["id"] }],
      },
    ],
  };
  assert.throws(
    () => validateAnswerSubmission(submission, ref => sources.get(ref)),
    /out of bounds \(length: 1\) for ref: src-1/
  );
});

test("validateAnswerSubmission rejects column that does not exist on row", () => {
  const sources = new Map([
    ["src-1", makeSourceRecord("src-1", { rows: [{ player: "Luka", pts: 33.9 }] })],
  ]);
  const submission = {
    blocks: [
      {
        text: "Claim referencing non-existent column.",
        anchors: [{ ref: "src-1", row: 0, columns: ["player", "rebounds"] }],
      },
    ],
  };
  assert.throws(
    () => validateAnswerSubmission(submission, ref => sources.get(ref)),
    /Column 'rebounds' does not exist on row 0 for ref: src-1/
  );
});

test("validateAnswerSubmission rejects empty blocks or empty text", () => {
  const sources = new Map();
  assert.throws(
    () => validateAnswerSubmission({ blocks: [] }, ref => sources.get(ref)),
    /Invalid answer submission schema/
  );
  assert.throws(
    () => validateAnswerSubmission({ blocks: [{ text: "", anchors: [] }] }, ref => sources.get(ref)),
    /Invalid answer submission schema/
  );
});

test("createSubmitAnswerTool executes and calls onAccept", async () => {
  const source = makeSourceRecord("src-1", { rows: [{ stat: "reb", value: 10 }] });
  let accepted = null;
  const tool = createSubmitAnswerTool(
    () => [source],
    sub => { accepted = sub; }
  );

  const submission = {
    blocks: [
      { text: "10 rebounds recorded.", anchors: [{ ref: "src-1", row: 0, columns: ["stat", "value"] }] },
    ],
  };

  const result = await tool.execute("call-1", submission);
  assert.equal(accepted?.blocks.length, 1);
  assert.equal(accepted.blocks[0].text, "10 rebounds recorded.");
  assert.deepEqual(result.content, [{ type: "text", text: "Answer submitted with 1 block(s)." }]);
  assert.equal(result.details, undefined);
});

test("a narration-only resubmission never displaces the substantive canonical submission or its artifacts", async () => {
  const source = makeSourceRecord("src-1", { rows: [{ stat: "reb", value: 10 }] });
  const accepted = [];
  const tool = createSubmitAnswerTool(
    () => [source],
    sub => { accepted.push(sub); }
  );
  const substantive = {
    blocks: [{ text: "The fixture big recorded 10 rebounds, the decisive figure in this synthetic window.", anchors: [{ ref: "src-1", row: 0, columns: ["stat", "value"] }] }],
    artifacts: [{ kind: "table", title: "Canonical rebound board", columns: [{ key: "stat", label: "Stat" }, { key: "value", label: "Value" }], rows: [["reb", 10]] }]
  };
  await tool.execute("submit-substantive", substantive);
  const metaResult = await tool.execute("submit-meta", {
    blocks: [{ text: "The answer was already submitted successfully in the previous turn. The analysis covered: rebounding dominance, rotation context, and the fixture window." }]
  });
  assert.equal(accepted.length, 1, "the meta narration is not accepted as a replacement");
  assert.match(accepted[0].blocks[0].text, /10 rebounds/);
  assert.equal(accepted[0].artifacts?.[0]?.title, "Canonical rebound board");
  assert.match(metaResult.content[0].text, /remains canonical/i);
});

test("a substantive resubmission still replaces the prior answer", async () => {
  const source = makeSourceRecord("src-1", { rows: [{ stat: "reb", value: 10 }] });
  const accepted = [];
  const tool = createSubmitAnswerTool(
    () => [source],
    sub => { accepted.push(sub); }
  );
  await tool.execute("submit-first", { blocks: [{ text: "The first synthetic answer records 10 rebounds in the audited window." }] });
  await tool.execute("submit-second", { blocks: [{ text: "The revised synthetic answer still records 10 rebounds and adds the rotation context." }] });
  assert.equal(accepted.length, 2);
  assert.match(accepted.at(-1).blocks[0].text, /revised synthetic answer/);
});

test("answer scope includes cited prior rows, card evidence and fresh results only when no references exist", async t => {
  const dir = await mkdtemp(join(tmpdir(), "dime-cited-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = new ProductStore(join(dir, "chats.sqlite3"), join(dir, "sources"));
  const identity = { owner: "analyst", thread: "contracts" };
  const earlier = makeSourceRecord("earlier", { rows: [{ salary: 42 }] });
  const extra = makeSourceRecord("unrelated", { rows: [{ other: 10 }] });
  const card = makeSourceRecord("card", { rows: [{ name: "Sky" }] });
  const unused = makeSourceRecord("intermediate", { rows: [{ salary: 84 }] });
  const fresh = makeSourceRecord("new", { rows: [{ salary: 109 }] });
  function save(n, sources, visible, submission) {
    const run = "run-" + String(n).repeat(32);
    store.saveSources(run, sources, visible, submission);
    store.append(identity, "Show values " + n, "Result " + n, run);
    return run;
  }
  const prior = [earlier, extra];
  save(1, prior, prior);
  const all = [...prior, card, unused];
  const answer = save(2, [card, unused], all, {
    blocks: [{ text: "42", anchors: [{ ref: "earlier", row: 0, columns: ["salary"] }] }],
    artifacts: [{ kind: "player_card", sourceRef: "card", sourceRow: 0 }],
  });
  const standalone = save(3, [fresh], [...all, fresh], { blocks: [{ text: "Summary" }] });
  const noEvidence = save(4, [], [...all, fresh], { blocks: [{ text: "How can I help?" }] });
  const refs = (run, scope) => store.readSources(identity, run, scope).sources.map(row => row.ref);
  assert.deepEqual(refs(answer, "answer"), ["earlier", "card"]);
  assert.deepEqual(refs(standalone, "answer"), ["new"]);
  assert.deepEqual(refs(noEvidence, "answer"), []);
  assert.deepEqual(refs(answer), all.map(row => row.ref));
  assert.deepEqual(store.priorSources(identity).map(row => row.ref), [...all, fresh].map(row => row.ref));
  assert.throws(() => store.readSources({ ...identity, owner: "other" }, answer, "answer"), /Source not found/);
  assert.throws(() => store.readSources({ ...identity, thread: "other" }, answer, "answer"), /Source not found/);
});

test("ProductStore persists and reads submission in pi-sources artifact", async () => {
  const tempDir = await mkdtemp(join(tmpdir(), "dime-r625-test-"));
  try {
    const dbPath = join(tempDir, "conversations.sqlite3");
    const sourcesDir = join(tempDir, "sources");
    const store = new ProductStore(dbPath, sourcesDir);

    const runId = "run-" + "a".repeat(32);
    const source = makeSourceRecord("src-test", { rows: [{ val: 42 }] });
    const submission = {
      blocks: [
        { text: "The answer is 42.", anchors: [{ ref: "src-test", row: 0, columns: ["val"] }] },
      ],
    };

    store.saveSources(runId, [source], [source], submission);

    const identity = { owner: "user-1", thread: "thread-1" };
    store.append(identity, "What is the answer?", "The answer is 42.", runId);

    const read = store.readSources(identity, runId);
    assert.equal(read.run_id, runId);
    assert.equal(read.sources.length, 1);
    assert.equal(read.sources[0].ref, "src-test");
    assert.deepEqual(read.submission, submission);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test("ProductStore backward compatibility reads legacy artifact without submission", async () => {
  const dir = await mkdtemp(join(tmpdir(), "store-backcompat-"));
  try {
    const dbPath = join(dir, "conversations.sqlite3");
    const sourcesDir = join(dir, "sources");
    await mkdir(sourcesDir, { recursive: true });

    const store = new ProductStore(dbPath, sourcesDir);

    const runId = "run-" + "b".repeat(32);
    const legacyArtifact = {
      run_id: runId,
      source_refs: ["legacy-ref-1"],
      sources: [
        {
          ref: "legacy-ref-1",
          callId: "call-1",
          tool: "sql_exec",
          response: {
            content: [{ type: "text", text: JSON.stringify({ rows: [{ val: 123 }] }) }],
            structuredContent: { rows: [{ val: 123 }] },
            isError: false,
          },
        },
      ],
    };

    // Write legacy JSON without submission
    await writeFile(join(sourcesDir, `${runId}.json`), JSON.stringify(legacyArtifact), "utf-8");

    const identity = { owner: "test-owner", thread: "thread-1" };
    store.append(identity, "Legacy question?", "Legacy answer.", runId);

    // Read through store
    const loaded = store.readSources(identity, runId);
    assert.equal(loaded.run_id, runId);
    assert.equal(loaded.sources.length, 1);
    assert.equal(loaded.sources[0].ref, "legacy-ref-1");
    assert.equal(loaded.submission, undefined);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("ProductStore enforces owner and thread isolation on readSources", async () => {
  const dir = await mkdtemp(join(tmpdir(), "store-isolation-"));
  try {
    const dbPath = join(dir, "conversations.sqlite3");
    const sourcesDir = join(dir, "sources");
    const store = new ProductStore(dbPath, sourcesDir);

    const runId = "run-" + "c".repeat(32);
    const source = makeSourceRecord("src-1", { rows: [{ pts: 30 }] });
    const submission = {
      blocks: [{ text: "Player scored 30.", anchors: [{ ref: "src-1", row: 0, columns: ["pts"] }] }],
    };

    store.saveSources(runId, [source], [source], submission);

    // Append only under Alice on thread-alpha
    store.append({ owner: "alice", thread: "thread-alpha" }, "Q", "A", runId);

    // Alice on thread-alpha can read
    const readByAlice = store.readSources({ owner: "alice", thread: "thread-alpha" }, runId);
    assert.equal(readByAlice.run_id, runId);
    assert.equal(readByAlice.submission?.blocks[0].text, "Player scored 30.");

    // Bob on thread-alpha cannot read Alice's run
    assert.throws(
      () => store.readSources({ owner: "bob", thread: "thread-alpha" }, runId),
      /Source not found/
    );

    // Alice on thread-beta cannot read thread-alpha run
    assert.throws(
      () => store.readSources({ owner: "alice", thread: "thread-beta" }, runId),
      /Source not found/
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("Pi session fixture validates current and prior refs, rejects invalid selectors, and permits revision", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "pi-session-fixture-"));
  const agentDir = join(cwd, "agent");
  await mkdir(agentDir, { recursive: true });

  const currentRecord = makeSourceRecord("current", { rows: [{ pts_total: 2484, gp_total: 76 }] });
  const priorRecord = makeSourceRecord("prior-owned", { rows: [{ PPG: 32.7, TS_PCT: 0.637 }] });
  const failedRecord = makeSourceRecord("failed", { isError: true, error: "table not found" });

  const sourcesMap = new Map([
    ["current", currentRecord],
    ["prior-owned", priorRecord],
    ["failed", failedRecord],
  ]);

  let submitted;
  const accepted = [];
  const rejected = [];

  const submitTool = createSubmitAnswerTool(
    () => Array.from(sourcesMap.values()),
    (sub) => {
      submitted = structuredClone(sub);
      accepted.push(submitted);
    }
  );

  const runtime = await ModelRuntime.create({
    authPath: join(agentDir, "auth.json"),
    modelsPath: null,
    allowModelNetwork: false,
    refreshOnCreate: false,
  });

  const requests = [];
  const code = `
    const invalid = [
      { ref: "unknown", row: 0, columns: ["pts_total"] },
      { ref: "failed", row: 0, columns: ["pts_total"] },
      { ref: "current", row: 99, columns: ["pts_total"] },
      { ref: "current", row: 0, columns: ["missing"] },
      { ref: "current", row: -1, columns: ["pts_total"] }
    ];
    const rejections = [];
    for (const anchor of invalid) {
      try {
        await tools.submit_answer({ blocks: [{ text: "claim", anchors: [anchor] }] });
        rejections.push(false);
      } catch (e) {
        rejections.push(true);
      }
    }
    // Valid selector with false assertion accepted by tool (selectors do not verify truth)
    await tools.submit_answer({
      blocks: [{ text: "He scored 9999 points.", anchors: [{ ref: "current", row: 0, columns: ["pts_total"] }] }]
    });
    // Revision with multiple blocks and current + prior refs
    await tools.submit_answer({
      blocks: [
        { text: "He scored 2484 points in 76 games.", anchors: [{ ref: "current", row: 0, columns: ["pts_total", "gp_total"] }] },
        { text: "He averaged 32.7 points and TS was 0.637.", anchors: [{ ref: "prior-owned", row: 0, columns: ["PPG", "TS_PCT"] }] }
      ]
    });
    return { rejections, done: true };
  `;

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
      requests.push(structuredClone(context));
      const first = requests.length === 1;
      const message = {
        role: "assistant",
        api: model.api,
        provider: model.provider,
        model: model.id,
        content: first
          ? [{ type: "toolCall", id: "submit-fixture", name: "codemode", arguments: { code } }]
          : [{ type: "text", text: "Unanchored trailing prose must not replace submitted answer" }],
        stopReason: first ? "toolUse" : "stop",
        timestamp: Date.now(),
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
      };
      const stream = createAssistantMessageEventStream();
      stream.push({ type: "done", reason: message.stopReason, message });
      stream.end();
      return stream;
    },
  });

  const session = await createAnalystSession({
    cwd,
    agentDir,
    model: runtime.getModel("fixture", "fixture"),
    modelRuntime: runtime,
    tools: [submitTool, priorSourceTool([priorRecord])],
  });

  try {
    assert.deepEqual(session.getActiveToolNames(), ["codemode", "submit_answer", "load_skill"]);
    assert.deepEqual(new Set(session.getCallableToolNames()), new Set(["submit_answer", "read_source", "load_skill"]));

    await session.prompt("Run synthetic submission fixture");
    assert.equal(requests.length, 2);
    assert.equal(accepted.length, 2);
    const secondReq = JSON.stringify(requests[1]);
    assert.ok(secondReq.includes("true,true,true,true,true"));

    // Revision submission is final
    assert.equal(submitted.blocks.length, 2);
    assert.equal(submitted.blocks[0].anchors[0].ref, "current");
    assert.equal(submitted.blocks[1].anchors[0].ref, "prior-owned");
  } finally {
    await session.abort();
    session.dispose();
    await rm(cwd, { recursive: true, force: true });
  }
});

test("createPiExecution canonical text overrides trailing prose, retains sources, and handles fallback", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "pi-exec-fixture-"));
  const agentDir = join(cwd, "agent");
  await mkdir(agentDir, { recursive: true });

  const currentRecord = makeSourceRecord("src-current", { rows: [{ pts: 33.9, player: "Luka" }] });
  const failedRecord = makeSourceRecord("src-failed", { isError: true, error: "table not found" });

  const runtime = await ModelRuntime.create({
    authPath: join(agentDir, "auth.json"),
    modelsPath: null,
    allowModelNetwork: false,
    refreshOnCreate: false,
  });

  let mode = "canonical";
  let execRequests = 0;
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
      if (mode === "canonical") {
        if (execRequests === 1) {
          const code = `
            await tools.query_tool({ q: "points" });
            await tools.fail_tool({});
            await tools.submit_answer({
              blocks: [
                { text: "Luka led scoring with 33.9 PPG.", anchors: [{ ref: "src-current", row: 0, columns: ["pts", "player"] }] },
                { text: "Conclusion block without anchors.", anchors: [] }
              ]
            });
            return { done: true };
          `;
          const msg = {
            role: "assistant",
            api: model.api,
            provider: model.provider,
            model: model.id,
            content: [{ type: "toolCall", id: "call-1", name: "codemode", arguments: { code } }],
            stopReason: "toolUse",
            timestamp: Date.now(),
            usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
          };
          const stream = createAssistantMessageEventStream();
          stream.push({ type: "done", reason: "toolUse", message: msg });
          stream.end();
          return stream;
        } else {
          // Trailing prose from assistant
          const msg = {
            role: "assistant",
            api: model.api,
            provider: model.provider,
            model: model.id,
            content: [{ type: "text", text: "Trailing model text that MUST be overridden by canonical text." }],
            stopReason: "stop",
            timestamp: Date.now(),
            usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
          };
          const stream = createAssistantMessageEventStream();
          stream.push({ type: "done", reason: "stop", message: msg });
          stream.end();
          return stream;
        }
      } else {
        // Fallback mode: no submit_answer called
        const msg = {
          role: "assistant",
          api: model.api,
          provider: model.provider,
          model: model.id,
          content: [{ type: "text", text: "Plain fallback prose without tool call." }],
          stopReason: "stop",
          timestamp: Date.now(),
          usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        };
        const stream = createAssistantMessageEventStream();
        stream.push({ type: "done", reason: "stop", message: msg });
        stream.end();
        return stream;
      }
    },
  });

  const mockBridge = {
    tools: [
      {
        name: "query_tool",
        label: "Query Tool",
        description: "Run query",
        parameters: Type.Object({ q: Type.String() }),
        async execute() {
          return {
            content: [{ type: "text", text: JSON.stringify({ rows: [{ pts: 33.9, player: "Luka" }] }) }],
            structuredContent: { ref: "src-current", tool: "query_tool", isError: false, result: { rows: [{ pts: 33.9, player: "Luka" }] } },
          };
        },
      },
      {
        name: "fail_tool",
        label: "Fail Tool",
        description: "Fail query",
        parameters: Type.Object({}),
        async execute() {
          return {
            content: [{ type: "text", text: "table not found" }],
            structuredContent: { ref: "src-failed", tool: "fail_tool", isError: true, result: { error: "table not found" } },
          };
        },
      },
    ],
    results: new Map([
      ["src-current", currentRecord],
      ["src-failed", failedRecord],
    ]),
    pid: 12345,
    close: async () => {},
  };

  const pi = createPiExecution({
    resolveRuntime: async () => ({ runtime, model: runtime.getModel("fixture", "fixture") }),
    connectTools: async () => mockBridge,
  });

  // An accepted submission ends the turn without a closing generation.
  const events = [];
  for await (const event of pi.stream({
    q: "Who led scoring?",
    history: [],
    model: "fixture:fixture",
    cwd,
    agentDir,
    bridge: { python: "fake", cwd, env: {} },
  })) {
    events.push(event);
  }

  const answerEvent = events.find((e) => e.type === "answer");
  assert.ok(answerEvent);
  assert.equal(execRequests, 1, "the host should finish when the submission is accepted");
  const expectedCanonical = "Luka led scoring with 33.9 PPG.\n\nConclusion block without anchors.";
  assert.equal(answerEvent.text, expectedCanonical);
  assert.notEqual(answerEvent.text, "Trailing model text that MUST be overridden by canonical text.");
  assert.ok(answerEvent.submission);
  assert.equal(answerEvent.submission.blocks.length, 2);

  // Retains source records in emitted events
  const sourceEvents = events.filter((e) => e.type === "source");
  assert.equal(sourceEvents.length, 2);
  assert.ok(sourceEvents.some((e) => e.record.ref === "src-current"));
  assert.ok(sourceEvents.some((e) => e.record.ref === "src-failed"));

  // Test 2: Fallback mode when model does not call submit_answer
  mode = "fallback";
  execRequests = 0;
  const fallbackEvents = [];
  for await (const event of pi.stream({
    q: "Who led scoring?",
    history: [],
    model: "fixture:fixture",
    cwd,
    agentDir,
    bridge: { python: "fake", cwd, env: {} },
  })) {
    fallbackEvents.push(event);
  }

  const fallbackAnswer = fallbackEvents.find((e) => e.type === "answer");
  assert.ok(fallbackAnswer);
  assert.equal(fallbackAnswer.text, "Plain fallback prose without tool call.");
  assert.equal(fallbackAnswer.submission, undefined);

  await rm(cwd, { recursive: true, force: true });
});

test("createPiExecution steers a substantial unsubmitted answer through submit_answer, once", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "pi-turn-end-steer-"));
  const agentDir = join(cwd, "agent");
  await mkdir(agentDir, { recursive: true });

  const runtime = await ModelRuntime.create({
    authPath: join(agentDir, "auth.json"),
    modelsPath: null,
    allowModelNetwork: false,
    refreshOnCreate: false,
  });

  const longText = "MEM went 56-26 in the 2021-22 regular season. The early split was 30-10 and the late split 26-16, with the defensive rating tightening after the deadline and the rotation settling. The roster's top-eight minute share concentrated on the closing five.";
  const canonical = "MEM's 2021-22 record: 56-26.";

  let execRequests = 0;
  let submitOnSteer = true;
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
      let msg;
      if (execRequests === 1) {
        msg = {
          role: "assistant",
          api: model.api,
          provider: model.provider,
          model: model.id,
          content: [{ type: "text", text: longText }],
          stopReason: "stop",
          timestamp: Date.now(),
          usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        };
      } else if (execRequests === 2 && submitOnSteer) {
        const code = `await tools.submit_answer({ blocks: [{ text: ${JSON.stringify(canonical)}, anchors: [] }] }); return { done: true };`;
        msg = {
          role: "assistant",
          api: model.api,
          provider: model.provider,
          model: model.id,
          content: [{ type: "toolCall", id: "call-sub", name: "codemode", arguments: { code } }],
          stopReason: "toolUse",
          timestamp: Date.now(),
          usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        };
      } else {
        msg = {
          role: "assistant",
          api: model.api,
          provider: model.provider,
          model: model.id,
          content: [{ type: "text", text: submitOnSteer ? "Submitted." : longText }],
          stopReason: "stop",
          timestamp: Date.now(),
          usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        };
      }
      const stream = createAssistantMessageEventStream();
      stream.push({ type: "done", reason: msg.stopReason === "toolUse" ? "toolUse" : "stop", message: msg });
      stream.end();
      return stream;
    },
  });

  const mockBridge = {
    tools: [],
    results: new Map(),
    pid: 12345,
    close: async () => {},
  };

  const pi = createPiExecution({
    resolveRuntime: async () => ({ runtime, model: runtime.getModel("fixture", "fixture") }),
    connectTools: async () => mockBridge,
  });

  const run = async () => {
    const events = [];
    for await (const event of pi.stream({
      q: "What was MEM's record in 2021-22?",
      history: [],
      model: "fixture:fixture",
      sources: [makeSourceRecord("prior-mem", { rows: [{ team: "MEM", season: "2021-22", wins: 56, losses: 26 }] })],
      cwd,
      agentDir,
      bridge: { python: "fake", cwd, env: {} },
    })) {
      events.push(event);
    }
    return events;
  };

  let events = await run();
  assert.equal(execRequests, 2, "one steer to submit, then stop after acceptance");
  const steerCall = events.find((e) => e.type === "tool_call" && e.name === "turn_end_steer");
  assert.ok(steerCall, "turn_end_steer record should be emitted");
  const answer = events.find((e) => e.type === "answer");
  assert.ok(answer.submission, "answer should carry the submission");
  assert.equal(answer.text, canonical);

  submitOnSteer = false;
  execRequests = 0;
  events = await run();
  assert.equal(execRequests, 3);
  const steers = events.filter((e) => e.type === "tool_call" && e.name === "turn_end_steer");
  assert.equal(steers.length, 1, "steer fires exactly once");
  const giveUps = events.filter((e) => e.type === "tool_call" && e.name === "give_up_correction_steer");
  assert.equal(giveUps.length, 1, "give-up correction fires exactly once");
  const plain = events.find((e) => e.type === "answer");
  assert.equal(plain.submission, undefined);
  assert.equal(plain.text, longText);

  await rm(cwd, { recursive: true, force: true });
});

test("createPiExecution reprompts once when a sourceless data ask ends in plain text with zero data calls", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "pi-zero-evidence-"));
  const agentDir = join(cwd, "agent");
  await mkdir(agentDir, { recursive: true });

  const runtime = await ModelRuntime.create({
    authPath: join(agentDir, "auth.json"),
    modelsPath: null,
    allowModelNetwork: false,
    refreshOnCreate: false,
  });

  const longText = "Giannis Antetokounmpo leads the league in restricted-area frequency at 41.2 percent of his shot diet, with Shai Gilgeous-Alexander and Anthony Edwards rounding out the top three on sustained rim pressure across the 2024-25 season, while Denver's Nikola Jokic trails the group on lower drive volume.";
  const canonical = "Top guards by ts% in 2024-25: Giannis leads restricted-area frequency at 41.2%.";
  const bridgeResults = new Map();
  const fakeSqlExec = {
    name: "sql_exec",
    label: "SQL",
    description: "Run SQL",
    parameters: { type: "object", properties: {} },
    async execute(callId) {
      const record = makeSourceRecord("fake-ev-1", { rows: [{ player: "Giannis", ts_pct: 41.2 }] });
      bridgeResults.set(record.ref, record);
      return sourceResult(record);
    },
  };

  let execRequests = 0;
  let mode = "reprompt";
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
      seenContexts.push(JSON.stringify(context));
      let msg;
      if (execRequests === 1) {
        msg = { role: "assistant", api: model.api, provider: model.provider, model: model.id, content: [{ type: "text", text: longText }], stopReason: "stop", timestamp: Date.now(), usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } };
      } else if (execRequests === 2) {
        msg = { role: "assistant", api: model.api, provider: model.provider, model: model.id, content: [{ type: "text", text: longText }], stopReason: "stop", timestamp: Date.now(), usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } };
      } else if (execRequests === 3 && mode === "reprompt") {
        const code = `await tools.sql_exec({ sql: "select player, ts_pct from silver_leaders where season='2024-25' and pos='guard' order by ts_pct desc limit 10", intent: "rank top guards by ts% in 2024-25" }); await tools.submit_answer({ blocks: [{ text: ${JSON.stringify(canonical)}, anchors: [{ ref: "fake-ev-1", row: 0, columns: ["ts_pct"] }] }], artifacts: [{ kind: "table", title: "Leaders", columns: [{ key: "ts_pct", label: "TS%", numeric: true }], rows: [{ player: "Giannis", ts_pct: 41.2 }] }] }); return { done: true };`;
        msg = { role: "assistant", api: model.api, provider: model.provider, model: model.id, content: [{ type: "toolCall", id: "call-sub", name: "codemode", arguments: { code } }], stopReason: "toolUse", timestamp: Date.now(), usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } };
      } else {
        msg = { role: "assistant", api: model.api, provider: model.provider, model: model.id, content: [{ type: "text", text: "Submitted." }], stopReason: "stop", timestamp: Date.now(), usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } };
      }
      const stream = createAssistantMessageEventStream();
      stream.push({ type: "done", reason: msg.stopReason === "toolUse" ? "toolUse" : "stop", message: msg });
      stream.end();
      return stream;
    },
  });

  const mockBridge = { tools: [fakeSqlExec], results: bridgeResults, pid: 12345, close: async () => {} };
  const pi = createPiExecution({
    resolveRuntime: async () => ({ runtime, model: runtime.getModel("fixture", "fixture") }),
    connectTools: async () => mockBridge,
  });

  const run = async (extra = {}) => {
    const events = [];
    for await (const event of pi.stream({
      q: "Rank the top guards by ts% in 2024-25",
      history: [],
      model: "fixture:fixture",
      sources: [],
      cwd,
      agentDir,
      bridge: { python: "fake", cwd, env: {} },
      ...extra,
    })) {
      events.push(event);
    }
    return events;
  };

  let events = await run();
  const reprompts = events.filter((e) => e.type === "tool_call" && e.name === "zero_evidence_reprompt");
  assert.equal(reprompts.length, 1, "forced reprompt fires exactly once");
  const repromptContext = seenContexts.find((c) => c.includes("This is a data question and no data tool has been called"));
  assert.ok(repromptContext, "reprompt text reaches the model context");
  
  assert.match(repromptContext, /call sql_exec with .*SHOW TABLES/);
  assert.ok(repromptContext.includes("nothing has failed"), "reprompt corrects the false-failure belief");
  const zeIdx = events.findIndex((e) => e.type === "tool_call" && e.name === "zero_evidence_reprompt");
  const steerIdx = events.findIndex((e) => e.type === "tool_call" && e.name === "turn_end_steer");
  if (steerIdx !== -1)
    assert.ok(zeIdx < steerIdx, "zero-evidence reprompt fires before turn_end_steer on data asks with no evidence");
  const answer = events.find((e) => e.type === "answer");
  assert.equal(answer.text, canonical);

  mode = "land";
  execRequests = 0;
  bridgeResults.clear();
  events = await run({ runTimeoutMs: 1 });
  const reprompts2 = events.filter((e) => e.type === "tool_call" && e.name === "zero_evidence_reprompt");
  assert.equal(reprompts2.length, 0, "reprompt skipped when budget cannot allow it");
  assert.equal(events.some(e => e.type === "answer"), false, "budget exhaustion must not publish unsupported prose");
  assert.deepEqual(events.filter(e => e.type === "failure").map(e => e.kind), ["no_evidence"]);

  await rm(cwd, { recursive: true, force: true });
});

test("createPiExecution rejects a zero-evidence submit_answer on a data ask", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "pi-zero-evidence-submit-"));
  const agentDir = join(cwd, "agent");
  await mkdir(agentDir, { recursive: true });

  const runtime = await ModelRuntime.create({
    authPath: join(agentDir, "auth.json"),
    modelsPath: null,
    allowModelNetwork: false,
    refreshOnCreate: false,
  });

  const canonical = "Top guards by ts% in 2024-25: Giannis leads restricted-area frequency at 41.2%.";
  const bridgeResults = new Map();
  const fakeSqlExec = {
    name: "sql_exec",
    label: "SQL",
    description: "Run SQL",
    parameters: { type: "object", properties: {} },
    async execute(callId) {
      const record = makeSourceRecord("fake-ev-1", { rows: [{ player: "Giannis", ts_pct: 41.2 }] });
      bridgeResults.set(record.ref, record);
      return sourceResult(record);
    },
  };

  let execRequests = 0;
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
      let msg;
      if (execRequests === 1) {
        const code = `await tools.submit_answer({ blocks: [{ text: "Giannis leads restricted-area frequency at 41.2% among top guards." }], omitted: ["who leads"] }); return { done: true };`;
        msg = { role: "assistant", api: model.api, provider: model.provider, model: model.id, content: [{ type: "toolCall", id: "call-sub", name: "codemode", arguments: { code } }], stopReason: "toolUse", timestamp: Date.now(), usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } };
      } else if (execRequests === 2) {
        const code = `await tools.sql_exec({ sql: "select player, ts_pct from silver_leaders where season='2024-25' and pos='guard' order by ts_pct desc limit 10", intent: "rank top guards by ts% in 2024-25" }); await tools.submit_answer({ blocks: [{ text: ${JSON.stringify(canonical)}, anchors: [{ ref: "fake-ev-1", row: 0, columns: ["ts_pct"] }] }] }); return { done: true };`;
        msg = { role: "assistant", api: model.api, provider: model.provider, model: model.id, content: [{ type: "toolCall", id: "call-sub2", name: "codemode", arguments: { code } }], stopReason: "toolUse", timestamp: Date.now(), usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } };
      } else {
        msg = { role: "assistant", api: model.api, provider: model.provider, model: model.id, content: [{ type: "text", text: "Done." }], stopReason: "stop", timestamp: Date.now(), usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } };
      }
      const stream = createAssistantMessageEventStream();
      stream.push({ type: "done", reason: msg.stopReason === "toolUse" ? "toolUse" : "stop", message: msg });
      stream.end();
      return stream;
    },
  });

  const mockBridge = { tools: [fakeSqlExec], results: bridgeResults, pid: 12345, close: async () => {} };
  const pi = createPiExecution({
    resolveRuntime: async () => ({ runtime, model: runtime.getModel("fixture", "fixture") }),
    connectTools: async () => mockBridge,
  });

  const events = [];
  for await (const event of pi.stream({
    q: "Rank the top guards by ts% in 2024-25",
    history: [],
    model: "fixture:fixture",
    sources: [],
    cwd,
    agentDir,
    bridge: { python: "fake", cwd, env: {} },
  })) {
    events.push(event);
  }

  const audits = events.filter((e) => e.type === "tool_result" && e.name === "submit_answer_audit" && e.status === "fail");
  assert.ok(audits.some((e) => String(e.error).includes("no_evidence_on_data_ask")), "audit rejects a zero-evidence submit");
  const answer = events.find((e) => e.type === "answer");
  assert.equal(answer.text, canonical, "resubmission after a data call lands");

  await rm(cwd, { recursive: true, force: true });
});

test("createAnalyst downstream verification remains unassessed and preserves submission carry", async () => {
  const dir = await mkdtemp(join(tmpdir(), "analyst-downstream-"));
  try {
    const dbPath = join(dir, "conversations.sqlite3");
    const sourcesDir = join(dir, "sources");
    const privateDir = join(dir, "private");
    const warehousePath = join(dir, "warehouse.duckdb");
    const statePath = join(dir, "state.duckdb");
    const store = new ProductStore(dbPath, sourcesDir);

    const testEnv = {
      ...process.env,
      DIME_CONVERSATION_STORE: dbPath,
      DIME_PI_SOURCES_DIR: sourcesDir,
      DIME_PI_PRIVATE_DIR: privateDir,
      DIME_WAREHOUSE: warehousePath,
      DIME_STATE_DB: statePath,
    };

    const submission = {
      blocks: [
        {
          text: "Downstream test statement.",
          anchors: [{ ref: "src-1", row: 0, columns: ["stat"] }],
        },
      ],
    };

    const mockExecute = {
      async *stream() {
        yield {
          type: "source",
          record: makeSourceRecord("src-1", { rows: [{ stat: 42 }] }),
        };
        yield {
          type: "answer",
          text: "Downstream test statement.",
          submission,
        };
        yield { type: "closed" };
      },
    };

    const analyst = createAnalyst({
      env: testEnv,
      resolveModel: () => ({
        id: "fixture",
        name: "Fixture",
        provider: "fixture",
        api: "openai-completions",
        reasoning: false,
        input: ["text"],
        contextWindow: 100000,
        maxTokens: 4000,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      }),
      store,
      execution: mockExecute,
      saveChat: async () => {},
      saveRun: async () => {},
    });

    const observed = [];
    for await (const event of analyst.stream({
      q: "synthetic downstream question",
      thread: "thread-1",
      client: "test-client",
    })) {
      observed.push(event);
    }

    const final = observed.find((e) => e.type === "final_answer");
    assert.ok(final);
    // Unassessed status preserved - truth is not verified
    assert.equal(final.data.carry.verification, "unassessed");
    assert.equal(final.data.carry.answer_status, "unassessed");
    assert.deepEqual(final.data.carry.source_refs, ["src-1"]);
    assert.deepEqual(final.data.carry.submission, submission);

    // Stored sources also include the submission
    const runId = final.data.carry.run_id;
    const loaded = store.readSources({ owner: "test-client", thread: "thread-1" }, runId);
    assert.deepEqual(loaded.submission, submission);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("validateAnswerSubmission permits omitted anchors and normalizes shot_chart pct from 0-1 to 0-100", () => {
  const validated = validateAnswerSubmission({
    blocks: [{ text: "Empirical Bayes ridge estimate without SQL row anchors." }],
    artifacts: [
      {
        kind: "shot_chart",
        title: "Zone Profile",
        zones: [
          { x: 0, y: 2, att: 180, pct: 0.68 },
          { x: 22, y: 1, att: 90, pct: 0.425 },
          { x: -20, y: 6, att: 4, pct: 0 },
        ],
      },
    ],
  }, () => undefined);
  assert.deepEqual(validated.blocks[0].anchors, []);
  assert.equal(validated.artifacts[0].zones[0].pct, 68);
  assert.equal(validated.artifacts[0].zones[1].pct, 42.5);
  assert.equal(validated.artifacts[0].zones[2].pct, 0);
});

test("validateAnswerSubmission accepts valid typed artifacts for every known kind", () => {
  const artifacts = [
    {
      kind: "table",
      title: "Top scorers",
      columns: [
        { key: "player", label: "Player" },
        { key: "ppg", label: "PPG", numeric: true },
        { key: "gp", label: "GP", numeric: true },
      ],
      rows: [
        { player: "Player One", ppg: 30.1, gp: 72 },
        { player: "Player Two", ppg: null, gp: 68 },
      ],
      footnote: "n=2 fixture rows · season 2025-26",
    },
    {
      kind: "table",
      title: "Array rows",
      columns: [
        { key: "player", label: "Player" },
        { key: "ppg", label: "PPG", numeric: true },
      ],
      rows: [["Player One", 30.1], ["Player Two", ""]],
    },
    {
      kind: "compare",
      title: "Head to head",
      aName: "Player One",
      bName: "Player Two",
      rows: [
        { label: "Points per game", a: 30.1, b: 27.4 },
        { label: "True shooting", a: 61.2, b: 59.8 },
      ],
    },
    {
      kind: "chart",
      title: "Scoring trend",
      unit: "PPG",
      xLabels: ["G1-5", "G6-10"],
      series: [
        { name: "Player One", values: [31.2, null], tone: "accent" },
        { name: "Baseline", values: [33.9, 33.9], tone: "muted" },
      ],
      footnote: "Fixture values.",
    },
    {
      kind: "shot_chart",
      title: "Shot diet",
      zones: [
        { x: 0, y: 0, att: 380, pct: 0.684 },
        { x: 22, y: 5, att: 40, pct: 0.395 },
      ],
      footnote: "Fixture zones.",
    },
    {
      kind: "scatter",
      title: "Usage vs efficiency",
      xLabel: "Usage rate",
      yLabel: "True shooting",
      xMid: 20,
      yMid: 57.5,
      points: [
        { label: "Player One", x: 29.5, y: 61.2, highlight: true },
        { label: "League average", x: 20, y: 57.5, labelFew: true },
      ],
    },
  ];
  const validated = validateAnswerSubmission({ blocks: [{ text: "Fixture answer." }], artifacts }, () => undefined);
  assert.equal(validated.artifacts.length, artifacts.length);
  assert.deepEqual(validated.artifacts[0], artifacts[0]);
  assert.deepEqual(validated.artifacts[1], artifacts[1]);
  assert.deepEqual(validated.artifacts[2], artifacts[2]);
  assert.deepEqual(validated.artifacts[3], artifacts[3]);
  assert.equal(validated.artifacts[4].zones[0].pct, 68.4);
  assert.equal(validated.artifacts[4].zones[1].pct, 39.5);
  assert.deepEqual(validated.artifacts[5], artifacts[5]);
});

test("validateAnswerSubmission rejects divergent values for one entity metric", () => {
  const artifacts = [
    { kind: "compare", title: "Head to head", aName: "Luka Dončić", bName: "Player Two", rows: [{ label: "True shooting", a: 60.6, b: 59.8 }] },
    { kind: "scatter", title: "Usage vs efficiency", xLabel: "Usage rate", yLabel: "True shooting", points: [{ label: "Luka Doncic", x: 31, y: 59.5 }] },
  ];
  assert.throws(
    () => validateAnswerSubmission({ blocks: [{ text: "Fixture answer." }], artifacts }, () => undefined),
    /Inconsistent artifact values for Luka Dončić True shooting/
  );
});

test("validateAnswerSubmission treats ratio and percent forms as equivalent", () => {
  const artifacts = [
    { kind: "compare", title: "Head to head", aName: "Player One", bName: "Player Two", rows: [{ label: "True shooting", a: 61.2, b: 59.8 }] },
    { kind: "scatter", title: "Usage vs efficiency", xLabel: "Usage rate", yLabel: "True shooting", points: [{ label: "Player One", x: 31, y: 0.612 }] },
  ];
  const validated = validateAnswerSubmission({ blocks: [{ text: "Fixture answer." }], artifacts }, () => undefined);
  assert.equal(validated.artifacts.length, 2);
});

test("chart rolling averages validate as line-only trailing overlays", () => {
  const base = {
    kind: "chart",
    title: "Scoring trend",
    unit: "PPG",
    xLabels: ["G1", "G2", "G3"],
    series: [{ name: "Player One", values: [20, 24, 25], rollingAverageWindow: 2 }],
  };
  const validated = validateAnswerSubmission({ blocks: [{ text: "Fixture answer." }], artifacts: [base] }, () => undefined);
  assert.equal(validated.artifacts[0].series[0].rollingAverageWindow, 2);
  assert.throws(
    () => validateAnswerSubmission({ blocks: [{ text: "Fixture answer." }], artifacts: [{ ...base, variant: "bar" }] }, () => undefined),
    /rollingAverageWindow applies only to line charts/
  );
});

test("percentile chart artifacts carry aligned exact values and honest gaps", () => {
  const artifact = {
    kind: "chart",
    title: "Creation first profile",
    variant: "percentile",
    unit: "Percentile",
    xLabels: ["Scoring", "Playmaking", "Rebounding"],
    xLabel: "Percentile vs wings",
    series: [{
      name: "Player One",
      values: [86, 74, null],
      valueLabels: ["24.6 pts", "7.2 ast", null],
      tone: "accent",
    }],
    marks: [{ value: 50, label: "Wing median" }],
    footnote: "n=68 qualified wings · rebounding unavailable",
  };
  const validated = validateAnswerSubmission({ blocks: [{ text: "Fixture answer." }], artifacts: [artifact] }, () => undefined);
  assert.deepEqual(validated.artifacts[0], artifact);
});

test("validateAnswerSubmission rejects malformed typed artifacts with actionable errors", () => {
  const cases = [
    [{ kind: "table", title: "Bad", rows: [] }, /Invalid table artifact at artifacts\[0\].*\/rows: must not have fewer than 1 items/i],
    [{ kind: "table", title: "Bad", columns: [], rows: [{}] }, /Invalid table artifact.*\/columns: must not have fewer than 1 items/i],
    [{ kind: "table", title: "Bad", columns: [{ key: "player", label: "Player" }], rows: [{ other: "x" }] }, /missing column 'player'/],
    [{ kind: "table", title: "Bad", columns: [{ key: "ppg", label: "PPG" }], rows: [[1, 2]] }, /expected 1 cell\(s\)/],
    [{ kind: "table", title: "Bad", columns: [{ key: "ppg", label: "PPG" }], rows: [[{}]] }, /string, (finite )?number or null/],
    [{ kind: "table", title: "Bad", columns: [{ key: "ppg", label: "PPG" }], rows: [{ ppg: 30 }], subtitle: "x" }, /must not have additional properties|additional propert/i],
    [{ kind: "compare", title: "Bad", aName: "A", bName: "B", rows: [] }, /Invalid compare artifact/],
    [{ kind: "compare", title: "Bad", aName: "A", bName: "B", rows: [{ label: "PPG", a: "30", b: 27 }] }, /\/rows\/0\/a: must be number/i],
    [{ kind: "chart", title: "Bad", series: [] }, /Invalid chart artifact.*\/series: must not have fewer than 1 items/i],
    [{ kind: "chart", title: "Bad", series: [{ name: "A", values: [] }] }, /\/series\/0\/values: must not have fewer than 1 items/i],
    [{ kind: "chart", title: "Bad", series: [{ name: "A", values: [null] }] }, /every series value is null/],
    [{ kind: "chart", title: "Bad", series: [{ name: "A", values: [1], tone: "neon" }] }, /\/series\/0\/tone/i],
    [{ kind: "chart", title: "Bad", series: [{ name: "A", values: [1, 2], valueLabels: ["1 pt"] }] }, /valueLabels must align one-to-one/i],
    [{ kind: "chart", title: "Bad", variant: "percentile", xLabels: ["Scoring"], series: [{ name: "A", values: [72] }] }, /require valueLabels/i],
    [{ kind: "chart", title: "Bad", variant: "percentile", xLabels: ["Scoring"], series: [{ name: "A", values: [72], valueLabels: ["24 pts"] }, { name: "B", values: [60], valueLabels: ["20 pts"] }] }, /exactly one series/i],
    [{ kind: "chart", title: "Bad", variant: "percentile", xLabels: ["Scoring"], series: [{ name: "A", values: [104], valueLabels: ["24 pts"] }] }, /within 0 to 100/i],
    [{ kind: "shot_chart", title: "Bad", zones: [] }, /Invalid shot_chart artifact.*\/zones: must not have fewer than 1 items/i],
    [{ kind: "shot_chart", title: "Bad", zones: [{ x: 0, y: 0, att: 10 }] }, /\/zones\/0: must have required properties pct/i],
    [{ kind: "shot_chart", title: "Bad", zones: [{ x: 0, y: 0, att: -3, pct: 50 }] }, /\/zones\/0\/att: must be >= 0/i],
    [{ kind: "scatter", title: "Bad", xLabel: "USG", yLabel: "TS", points: [] }, /Invalid scatter artifact.*\/points: must not have fewer than 1 items/i],
    [{ kind: "scatter", title: "Bad", xLabel: "USG", yLabel: "TS", points: [{ label: "A", y: 60 }] }, /\/points\/0: must have required properties x/i],
    [{ kind: "scatter", title: "Bad", xLabel: "USG", yLabel: "TS", xMid: "20", points: [{ label: "A", x: 1, y: 2 }] }, /\/xMid: must be number/i],
    [{ kind: "scatter", title: "Bad", xLabel: "USG", yLabel: "TS", points: [{ label: "A", x: 1, y: 2, labelFew: "yes" }] }, /\/points\/0\/labelFew: must be boolean/i],
  ];
  for (const [artifact, pattern] of cases) {
    assert.throws(
      () => validateAnswerSubmission({ blocks: [{ text: "Fixture" }], artifacts: [artifact] }, () => undefined),
      error => {
        assert.match(error.message, pattern);
        assert.match(error.message, /visual-artifacts skill/);
        return true;
      },
      `expected rejection for ${JSON.stringify(artifact)}`
    );
  }
  assert.throws(
    () => validateAnswerSubmission({
      blocks: [{ text: "ok" }, { text: "never reached" }],
      artifacts: [
        { kind: "future_kind", title: "Future", payload: { nested: true } },
        { kind: "compare", title: "Bad", aName: "A", bName: "B", rows: [{ label: "X", a: 1 }] },
      ],
    }, () => undefined),
    /Invalid compare artifact at artifacts\[1\]/
  );
});

test("shot_chart zones carry region metadata and canonicalize delta_pp", () => {
  const validated = validateAnswerSubmission({
    blocks: [{ text: "Shot diet" }],
    artifacts: [
      {
        kind: "shot_chart",
        title: "Zone efficiency vs league",
        zones: [
          { x: 0, y: 4, att: 380, makes: 260, pct: 68.4, delta_pp: 8.1, league_pct: 60.3, zone: "rim", label: "rim-C" },
          { x: -14, y: 14, att: 120, makes: 56, pct: 46.5, delta: -3.4, league_pct: 49.9, zone: "long_mid", label: "long_mid-L" },
        ],
      },
    ],
  }, () => undefined);
  const zone = validated.artifacts[0].zones[0];
  assert.equal(zone.label, "rim-C");
  assert.equal(zone.zone, "rim");
  assert.equal(zone.makes, 260);
  assert.equal(zone.delta, 8.1);
  assert.equal(zone.delta_pp, undefined);
  assert.equal(zone.league_pct, 60.3);
  assert.equal(zone.pct, 68.4);
});

function playerCardInput(overrides = {}) {
  return { kind: "player_card", title: "Player snapshot", ref: "card-source", row: 0, nameColumn: "player", teamColumn: "team",
    metrics: [{ column: "pts", label: "Points" }, { column: "missed", label: "Missed" }, { column: "impact", label: "Impact" }], ...overrides };
}

function playerCardSource() {
  const source = makeSourceRecord("card-source", { rows: [{ player: "Alex Example", team: "Fixture City", pts: 24.6, missed: 0, impact: null }] });
  source.response.structuredContent.declared_column_semantics = { pts: { unit: "points/game" }, missed: { unit: "games" } };
  source.response.structuredContent.meta = { season: "fixture-season", sql: "SELECT player, team, pts FROM fixture WHERE player = ?" };
  return source;
}

test("player cards resolve identity, exact values and declared units from one source row", () => {
  const source = playerCardSource(), input = playerCardInput();
  const original = structuredClone(input);
  const result = validateAnswerSubmission({ blocks: [{ text: "Fixture only" }], artifacts: [input] }, ref => ref === source.ref ? source : undefined);
  const card = result.artifacts[0];
  assert.equal(card.playerName, "Alex Example");
  assert.equal(card.team, "Fixture City");
  assert.equal(card.sourceRef, source.ref);
  assert.equal(card.sourceRow, 0);
  assert.deepEqual(card.metrics, [{ column: "pts", label: "Points", value: 24.6, unit: "points/game" }, { column: "missed", label: "Missed", value: 0, unit: "games" }, { column: "impact", label: "Impact", value: null }]);
  assert.equal(card.provenance.origin, "undeclared");
  assert.equal(card.provenance.season, "fixture-season");
  assert.equal(card.provenance.sql, "SELECT player, team, pts FROM fixture WHERE player = ?");
  assert.deepEqual(input, original);
});

test("player cards resolve floorprint metrics with exact signed values, declared units and absent-null discipline", () => {
  const source = makeSourceRecord("impact-source", { rows: [{ player: "Alex Example", team: "Fixture City", floorprint: 4.429065293338363, floorprint_offense: 3.7537322883938593, floorprint_defense: 0.6753330049445044, floorprint_lineup: null, lineup_reliability: 0.32 }] });
  source.response.structuredContent.declared_column_semantics = {
    floorprint: { unit: "points_per_100_vs_average" },
    floorprint_offense: { unit: "points_per_100_vs_average" },
    floorprint_defense: { unit: "points_per_100_vs_average" },
    floorprint_lineup: { unit: "points_per_100_vs_average" },
    lineup_reliability: { unit: "fraction_0_1" },
  };
  source.response.structuredContent.meta = { source: "warehouse", dataset: "warehouse", warehouse_id: "fixture-warehouse", season: "2024-25" };
  const input = { kind: "player_card", title: "Player snapshot", ref: "impact-source", row: 0, nameColumn: "player", teamColumn: "team",
    metrics: [
      { column: "floorprint", label: "Floorprint" },
      { column: "floorprint_offense", label: "Offense" },
      { column: "floorprint_defense", label: "Defense" },
      { column: "floorprint_lineup", label: "Lineup component" },
      { column: "lineup_reliability", label: "Lineup reliability" },
    ] };
  const card = validateAnswerSubmission({ blocks: [{ text: "Fixture only" }], artifacts: [input] }, ref => ref === source.ref ? source : undefined).artifacts[0];
  assert.equal(card.metrics[0].value, 4.429065293338363);
  assert.equal(card.metrics[0].unit, "points_per_100_vs_average");
  assert.equal(card.metrics[2].value, 0.6753330049445044);
  assert.equal(card.metrics[3].value, null);
  assert.equal(card.metrics[3].unit, "points_per_100_vs_average");
  assert.equal(card.metrics[4].value, 0.32);
  assert.equal(card.provenance.origin, "warehouse");
  assert.equal(card.provenance.season, "2024-25");
});

test("player card provenance resolves warehouse, live and undeclared metadata honestly", () => {
  const validate = source => validateAnswerSubmission({ blocks: [{ text: "Fixture" }], artifacts: [playerCardInput()] }, () => source).artifacts[0].provenance;
  const warehouse = playerCardSource();
  warehouse.response.structuredContent.meta = {
    season: "2026-27", source: "warehouse", dataset: "warehouse",
    warehouse_id: "fixture-warehouse", as_of: "2026-06-18",
    sql: "SELECT player, team, pts FROM fixture WHERE player = ?"
  };
  assert.deepEqual(validate(warehouse), {
    capability: "sql_exec", origin: "warehouse", live_sources: [],
    warehouse_id: "fixture-warehouse", dataset: "warehouse",
    season: "2026-27", as_of: "2026-06-18",
    sql: "SELECT player, team, pts FROM fixture WHERE player = ?"
  });

  const live = playerCardSource();
  live.response.structuredContent.meta = {
    season: "2026-27", source: "nba_api_plydsh", fetched_at: "2026-06-18T12:00:00Z", cached: false,
    sql: "SELECT player, team, pts FROM fixture WHERE player = ?"
  };
  assert.deepEqual(validate(live), {
    capability: "sql_exec", origin: "live", live_sources: ["nba_api"],
    dataset: "nba_api_plydsh", season: "2026-27", as_of: "2026-06-18T12:00:00Z",
    sql: "SELECT player, team, pts FROM fixture WHERE player = ?"
  });
  live.response.structuredContent.meta.source = "espn+nba_api+warehouse";
  assert.deepEqual(validate(live).live_sources, ["nba_api", "espn"]);

  const undeclared = playerCardSource();
  assert.equal(validate(undeclared).origin, "undeclared");
  assert.deepEqual(validate(undeclared).live_sources, []);
  assert.equal(validate(undeclared).warehouse_id, undefined);
});

test("player card provenance pins fallback outcomes and composite lineage gaps", () => {
  const validate = source => validateAnswerSubmission({ blocks: [{ text: "Fixture" }], artifacts: [playerCardInput()] }, () => source).artifacts[0].provenance;

  const served = playerCardSource();
  served.response.structuredContent.meta = {
    season: "2026-27", source: "nba_api_plydsh", warehouse_id: "fixture-warehouse",
    cached: false, fetched_at: "2026-06-18T12:00:00Z",
    live_fallback: { outcome: "served", live_source: "nba_api" },
  };
  const servedProvenance = validate(served);
  assert.equal(servedProvenance.origin, "live");
  assert.equal(servedProvenance.warehouse_id, undefined);
  assert.deepEqual(servedProvenance.live_sources, ["nba_api"]);

  const stale = playerCardSource();
  stale.response.structuredContent.meta = {
    season: "2026-27", source: "nba_api_plydsh", warehouse_id: "fixture-warehouse",
    cached: true, stale: true,
    live_fallback: { outcome: "stale", live_source: "nba_api" },
  };
  const staleProvenance = validate(stale);
  assert.equal(staleProvenance.origin, "warehouse");
  assert.equal(staleProvenance.warehouse_id, "fixture-warehouse");
  assert.deepEqual(staleProvenance.live_sources, []);

  const composite = playerCardSource();
  composite.response.structuredContent.meta = {
    season: "2026-27", source: "nba_api+warehouse", warehouse_id: "fixture-warehouse",
  };
  const compositeProvenance = validate(composite);
  assert.equal(compositeProvenance.origin, "undeclared");
  assert.equal(compositeProvenance.warehouse_id, undefined);
  assert.deepEqual(compositeProvenance.live_sources, []);
});

test("player cards reject forged values, units, row joins and invalid selectors", () => {
  const source = playerCardSource();
  const validate = artifact => validateAnswerSubmission({ blocks: [{ text: "Fixture only" }], artifacts: [artifact] }, () => source);
  for (const overrides of [
    { row: -1 }, { row: 0.5 }, { row: 1 }, { nameColumn: "missing" }, { nameColumn: "pts" }, { teamColumn: "missing" },
    { playerName: "Forged" }, { provenance: { origin: "warehouse" } }, { metrics: [] },
    { metrics: Array.from({ length: 7 }, () => ({ column: "pts", label: "Points" })) },
    { metrics: [{ column: "pts", label: "Points", value: 99 }] },
    { metrics: [{ column: "pts", label: "Points", unit: "%" }] },
    { metrics: [{ column: "pts", label: "Points", row: 1 }] },
    { metrics: [{ column: "player", label: "Wrong type" }] },
    { metrics: [{ column: "missing", label: "Missing" }] },
  ]) assert.throws(() => validate(playerCardInput(overrides)));
  assert.throws(() => validateAnswerSubmission({ blocks: [{ text: "Fixture" }], artifacts: [playerCardInput()] }, () => undefined), /Unknown player_card source/);
  source.response.isError = true;
  assert.throws(() => validate(playerCardInput()), /successful source/);
});

test("player cards use source units fallback and refuse non-finite or string metrics", () => {
  const source = playerCardSource();
  source.response.structuredContent.units = { impact: "points/100 possessions" };
  const validate = () => validateAnswerSubmission({ blocks: [{ text: "Fixture" }], artifacts: [playerCardInput()] }, () => source);
  assert.equal(validate().artifacts[0].metrics[2].unit, "points/100 possessions");
  for (const value of ["24.6", Infinity, NaN, {}, undefined]) {
    source.response.structuredContent.rows[0].pts = value;
    assert.throws(validate);
  }
});

test("player card sections resolve values and provenance from their own source rows", () => {
  const header = playerCardSource();
  const contract = makeSourceRecord("contract-src", { rows: [{ salary: 30000000, contract_type: "DVET-EXT" }] });
  contract.response.structuredContent.meta = { season: "2026-27", source: "bref_contracts" };
  const injury = makeSourceRecord("injury-src", { rows: [{ status: "Questionable", detail: "Ankle" }] });
  injury.response.structuredContent.meta = { season: "2026-27", source: "espn" };
  const sources = new Map([[header.ref, header], [contract.ref, contract], [injury.ref, injury]]);
  const input = playerCardInput({
    sections: [
      { label: "Contract", ref: "contract-src", row: 0,
        metrics: [{ column: "salary", label: "Salary" }],
        fields: [{ column: "contract_type", label: "Deal" }] },
      { label: "Availability", ref: "injury-src", row: 0,
        fields: [{ column: "status", label: "Status" }, { column: "detail", label: "Detail" }] },
    ],
  });
  const result = validateAnswerSubmission({ blocks: [{ text: "Fixture" }], artifacts: [input] }, ref => sources.get(ref));
  const card = result.artifacts[0];
  assert.equal(card.sections.length, 2);
  const [contractSection, injurySection] = card.sections;
  assert.equal(contractSection.label, "Contract");
  assert.equal(contractSection.sourceRef, "contract-src");
  assert.deepEqual(contractSection.metrics, [{ column: "salary", label: "Salary", value: 30000000 }]);
  assert.deepEqual(contractSection.fields, [{ column: "contract_type", label: "Deal", value: "DVET-EXT" }]);
  assert.equal(contractSection.provenance.season, "2026-27");
  assert.equal(contractSection.provenance.dataset, "bref_contracts");
  assert.equal(contractSection.provenance.capability, "sql_exec");
  assert.deepEqual(injurySection.fields, [{ column: "status", label: "Status", value: "Questionable" }, { column: "detail", label: "Detail", value: "Ankle" }]);
  assert.equal(injurySection.metrics, undefined);
  assert.equal(injurySection.provenance.dataset, "espn");
});

test("player card sections reject bad selectors, forged values and empty sections", () => {
  const header = playerCardSource();
  const other = makeSourceRecord("other-src", { rows: [{ val: 5, status: "ok" }] });
  const sources = new Map([[header.ref, header], [other.ref, other]]);
  const validate = input => validateAnswerSubmission({ blocks: [{ text: "Fixture" }], artifacts: [input] }, ref => sources.get(ref));
  for (const sections of [
    [],
    Array.from({ length: 7 }, () => ({ label: "S", ref: "other-src", row: 0, metrics: [{ column: "val", label: "V" }] })),
    [{ label: "S", ref: "other-src", row: 0 }],
    [{ label: "S", ref: "other-src", row: 0, metrics: [], fields: [] }],
    [{ label: "S", ref: "missing-src", row: 0, metrics: [{ column: "val", label: "V" }] }],
    [{ label: "S", ref: "other-src", row: 3, metrics: [{ column: "val", label: "V" }] }],
    [{ label: "S", ref: "other-src", row: 0, metrics: [{ column: "missing", label: "V" }] }],
    [{ label: "S", ref: "other-src", row: 0, metrics: [{ column: "status", label: "V" }] }],
    [{ label: "S", ref: "other-src", row: 0, fields: [{ column: "val", label: "F" }] }],
    [{ label: "S", ref: "other-src", row: 0, fields: [{ column: "status", label: "F", value: "forged" }] }],
    [{ label: "S", ref: "other-src", row: 0, metrics: [{ column: "val", label: "V" }], provenance: { origin: "warehouse" } }],
  ]) assert.throws(() => validate(playerCardInput({ sections })));
});

function teamCardInput(overrides = {}) {
  return { kind: "team_card", title: "Team snapshot", ref: "team-src", row: 0, nameColumn: "team_name",
    metrics: [{ column: "wins", label: "W" }, { column: "losses", label: "L" }, { column: "net_rating", label: "Net Rtg" }], ...overrides };
}

function teamCardSource() {
  const source = makeSourceRecord("team-src", { rows: [{ team_name: "Example City Club", wins: 42, losses: 22, net_rating: 4.1 }] });
  source.response.structuredContent.declared_column_semantics = { net_rating: { unit: "points/100 possessions" } };
  source.response.structuredContent.meta = {
    season: "2026-27", source: "warehouse", dataset: "warehouse",
    warehouse_id: "fixture-team-warehouse", as_of: "2026-06-18",
    sql: "SELECT team_name, wins, losses, net_rating FROM fixture_team"
  };
  return source;
}

test("team cards resolve identity, metrics and sections with per-section provenance", () => {
  const header = teamCardSource();
  const cap = makeSourceRecord("cap-src", { rows: [{ total_salary: 187000000, apron_room: -12000000, cap_status: "Above first apron" }] });
  cap.response.structuredContent.units = {
    total_salary: "usd_dollars",
    apron_room: "usd_dollars",
  };
  cap.response.structuredContent.meta = { season: "2026-27", source: "orojas119/nba-salary-cap (estimated)", warehouse_id: "configured-runtime" };
  const fourFactors = makeSourceRecord("4f-src", { rows: [{ efg_pct: 0.56, rank_efg: 4, tov_pct: 0.128 }] });
  fourFactors.response.structuredContent.meta = { season: "2026-27", source: "nba_four_factors" };
  const picks = makeSourceRecord("picks-src", { rows: [{ pick_summary: "Own 2027-2032" }] });
  picks.response.structuredContent.meta = { season: "2026-27", source: "picks" };
  const sources = new Map([header, cap, fourFactors, picks].map(s => [s.ref, s]));
  const input = teamCardInput({
    sections: [
      { label: "Payroll", ref: "cap-src", row: 0,
        metrics: [{ column: "total_salary", label: "Payroll" }, { column: "apron_room", label: "Apron room" }],
        fields: [{ column: "cap_status", label: "Cap status" }] },
      { label: "Four factors", ref: "4f-src", row: 0,
        metrics: [{ column: "efg_pct", label: "eFG%" }, { column: "rank_efg", label: "eFG rank" }] },
      { label: "Draft capital", ref: "picks-src", row: 0,
        fields: [{ column: "pick_summary", label: "Picks" }] },
    ],
  });
  const result = validateAnswerSubmission({ blocks: [{ text: "Fixture" }], artifacts: [input] }, ref => sources.get(ref));
  const card = result.artifacts[0];
  assert.equal(card.kind, "team_card");
  assert.equal(card.teamName, "Example City Club");
  assert.equal(card.sourceRef, "team-src");
  assert.deepEqual(card.metrics[2], { column: "net_rating", label: "Net Rtg", value: 4.1, unit: "points/100 possessions" });
  assert.deepEqual(card.provenance, {
    capability: "sql_exec", origin: "warehouse", live_sources: [],
    warehouse_id: "fixture-team-warehouse", dataset: "warehouse",
    season: "2026-27", as_of: "2026-06-18",
    sql: "SELECT team_name, wins, losses, net_rating FROM fixture_team"
  });
  assert.equal(card.sections.length, 3);
  const [capSection, fourFactorSection, pickSection] = card.sections;
  assert.deepEqual(capSection.metrics, [{ column: "total_salary", label: "Payroll", value: 187000000, unit: "usd_dollars" }, { column: "apron_room", label: "Apron room", value: -12000000, unit: "usd_dollars" }]);
  assert.deepEqual(capSection.fields, [{ column: "cap_status", label: "Cap status", value: "Above first apron" }]);
  assert.equal(capSection.provenance.origin, "warehouse");
  assert.equal(capSection.provenance.warehouse_id, "configured-runtime");
  assert.equal(capSection.provenance.dataset, "orojas119/nba-salary-cap (estimated)");
  assert.equal(fourFactorSection.metrics[1].value, 4);
  assert.equal(fourFactorSection.provenance.dataset, "nba_four_factors");
  assert.equal(pickSection.fields[0].value, "Own 2027-2032");
});

test("team cards reject forged values, bad rows and invalid selectors", () => {
  const source = teamCardSource();
  const other = makeSourceRecord("other-src", { rows: [{ val: 5, note: "ok" }] });
  const sources = new Map([[source.ref, source], [other.ref, other]]);
  const validate = input => validateAnswerSubmission({ blocks: [{ text: "Fixture" }], artifacts: [input] }, ref => sources.get(ref));
  for (const overrides of [
    { row: -1 }, { row: 1 }, { nameColumn: "missing" }, { nameColumn: "wins" }, { teamName: "Forged" },
    { metrics: [] }, { metrics: [{ column: "wins", label: "W", value: 42 }] },
    { metrics: [{ column: "team_name", label: "Name" }] },
    { sections: [{ label: "S", ref: "other-src", row: 0 }] },
    { sections: [{ label: "S", ref: "missing-src", row: 0, metrics: [{ column: "val", label: "V" }] }] },
    { sections: [{ label: "S", ref: "other-src", row: 0, fields: [{ column: "val", label: "F" }] }] },
    { sections: [{ label: "S", ref: "other-src", row: 0, metrics: [{ column: "note", label: "V" }] }] },
    { sections: [{ label: "S", ref: "other-src", row: 0, metrics: [{ column: "val", label: "V", unit: "%" }] }] },
  ]) assert.throws(() => validate(teamCardInput(overrides)));
});
test("priorSubmissions returns thread submissions in order and compactPriorSubmissions bounds them", async () => {
  const dir = await mkdtemp(join(tmpdir(), "prior-subs-"));
  try {
    const store = new ProductStore(join(dir, "conversations.sqlite3"), join(dir, "sources"));
    const identity = { owner: "owner-a", thread: "thread-a" };
    const source = makeSourceRecord("src-a", { rows: [{ v: 1 }] });
    const submission1 = { blocks: [{ text: "First answer." }], artifacts: [{ kind: "table", title: "T1", columns: [{ key: "v", label: "V" }], rows: Array.from({ length: 30 }, (_, i) => ({ v: i })) }] };
    const submission2 = { blocks: [{ text: "Second answer." }] };
    store.saveSources("run-" + "a".repeat(32), [source], [source], submission1);
    store.append(identity, "Q1", "A1", "run-" + "a".repeat(32));
    store.saveSources("run-" + "b".repeat(32), [source], [source]);
    store.append(identity, "Q2", "A2", "run-" + "b".repeat(32));
    store.saveSources("run-" + "c".repeat(32), [source], [source], submission2);
    store.append(identity, "Q3", "A3", "run-" + "c".repeat(32));

    const priors = store.priorSubmissions(identity);
    assert.equal(priors.length, 2);
    assert.equal(priors[0].run_id, "run-" + "a".repeat(32));
    assert.equal(priors[1].run_id, "run-" + "c".repeat(32));
    assert.equal(priors[0].submission.blocks[0].text, "First answer.");
    assert.deepEqual(store.priorSubmissions({ owner: "other", thread: "thread-a" }), []);

    const { compactPriorSubmissions } = await import("./dist/pi-execution.js");
    const compact = compactPriorSubmissions(priors);
    assert.equal(compact.length, 2);
    assert.equal(compact[0].run_id, "run-" + "c".repeat(32));
    assert.equal(compact[1].run_id, "run-" + "a".repeat(32));
    const table = compact[1].artifacts[0];
    assert.equal(table.kind, "table");
    assert.equal(table.rows.length, 25);
    assert.equal(table.rows[24], "…6 more");
    const longText = compactPriorSubmissions([{ run_id: "run-x", submission: { blocks: [{ text: "t".repeat(800) }] } }]);
    assert.equal(longText[0].blocks[0].text.length, 501);
    assert(longText[0].blocks[0].text.endsWith("…"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
test("memo artifacts validate section anchors like block anchors", () => {
  const sources = new Map([
    ["cap-source", makeSourceRecord("cap-source", { rows: [{ team: "ORL", payroll: 172400000 }] })],
  ]);
  const memo = {
    kind: "memo",
    title: "Cap & roster strategy",
    sections: [
      { heading: "Cap position", body: "Orlando sits under the first apron.", anchors: [{ ref: "cap-source", row: 0, columns: ["team", "payroll"] }] },
      { heading: "Options", body: "Aggregate mid-tier salary." },
    ],
  };
  const validated = validateAnswerSubmission({ blocks: [{ text: "Fixture only" }], artifacts: [memo] }, ref => sources.get(ref));
  assert.equal(validated.artifacts[0].kind, "memo");
  assert.equal(validated.artifacts[0].sections[0].anchors[0].ref, "cap-source");
});

test("memo artifacts reject anchors to unknown refs, bad rows and missing columns", () => {
  const source = makeSourceRecord("cap-source", { rows: [{ team: "ORL", payroll: 172400000 }] });
  const memo = anchors => ({
    kind: "memo",
    title: "Cap & roster strategy",
    sections: [{ heading: "Cap position", body: "Body.", anchors }],
  });
  const validate = artifact => validateAnswerSubmission({ blocks: [{ text: "Fixture" }], artifacts: [artifact] }, ref => ref === "cap-source" ? source : undefined);
  assert.throws(() => validate(memo([{ ref: "ghost", row: 0, columns: ["team"] }])), /Unknown source ref/);
  assert.throws(() => validate(memo([{ ref: "cap-source", row: 5, columns: ["team"] }])), /out of bounds/);
  assert.throws(() => validate(memo([{ ref: "cap-source", row: 0, columns: ["salary"] }])), /does not exist/);
  assert.throws(() => validate(memo([{ ref: "cap-source", row: 0 }])), /must have required properties columns/);
});

test("strict memo schema rejects mixed sections and extra keys", () => {
  const valid = {
    kind: "memo",
    title: "Cap memo",
    sections: [
      { heading: "Cap position", body: "Under the first apron." },
      { heading: "Options", body: "Aggregate salary carefully." },
    ],
  };
  assert.doesNotThrow(() => validateAnswerSubmission({ blocks: [{ text: "Fixture" }], artifacts: [valid] }, () => undefined));
  assert.throws(() => validateAnswerSubmission({
    blocks: [{ text: "Fixture" }],
    artifacts: [{ ...valid, sections: [valid.sections[0], { heading: "Broken", body: "" }] }],
  }, () => undefined), /Invalid memo artifact/);
  assert.throws(() => validateAnswerSubmission({
    blocks: [{ text: "Fixture" }],
    artifacts: [{ ...valid, sections: [{ ...valid.sections[0], note: "not in schema" }] }],
  }, () => undefined), /Invalid memo artifact/);
  assert.throws(() => validateAnswerSubmission({
    blocks: [{ text: "Fixture" }],
    artifacts: [{ ...valid, model_override: "fabricated" }],
  }, () => undefined), /Invalid memo artifact/);
});

test("fatal audit gaps reject lexical omission and late-budget leniency and never enter rescue", () => {
  const source = makeSourceRecord("fatal-evidence", { rows: [{ rating: 30.5 }] });
  const events = [];
  const rescued = [];
  const preAudit = createSubmissionPreAudit({
    state: createSubmissionAuditState(),
    recordSubmitAttempt: () => {},
    emit: event => events.push(event),
    start: { q: "What happened in the second half?", history: [], model: "fixture:fixture", sources: [], runTimeoutMs: 1000 },
    contextSources: () => [source],
    toolArgsText: [],
    consultedTables: new Set(),
    hasCompileContext: false,
    deliverableCoveredByCompile: () => false,
    dataToolCalls: () => 1,
    connectedResultCount: () => 1,
    startedAt: Date.now() - 900,
    setLastRejected: submission => rescued.push(submission),
    fastPathFacts: () => undefined,
  });
  const baseline = auditAnswerNumbers({ blocks: [{ text: "Efficiency fell 45.3% after halftime." }] }, [source], "What happened in the second half?", "");
  assert.equal(baseline.unsupported_claims.length, 1);
  const rejection = preAudit({ blocks: [{ text: "Efficiency fell 45.3% after halftime." }], omitted: [baseline.unsupported_claims[0]] });
  assert.ok(rejection);
  assert.match(rejection, /fatal correctness gaps/);
  assert.equal(rescued.length, 0, "fatal drafts must not enter the richness/salvage channel");
  assert.equal(events.some(event => event.type === "tool_result" && event.name === "submit_answer_audit" && event.status === "ok"), false);
});

test("uncovered asked sub-questions reject late-budget leniency as substantive gaps", () => {
  const source = makeSourceRecord("apron-evidence", { rows: [{ team: "GSW", payroll: 219763627 }] });
  const events = [];
  const rescued = [];
  const question = "Can Golden State make this trade? Walk me through their exact apron situation.";
  const preAudit = createSubmissionPreAudit({
    state: createSubmissionAuditState(),
    recordSubmitAttempt: () => {},
    emit: event => events.push(event),
    start: { q: question, history: [], model: "fixture:fixture", sources: [], runTimeoutMs: 1000 },
    contextSources: () => [source],
    toolArgsText: [],
    consultedTables: new Set(),
    hasCompileContext: false,
    deliverableCoveredByCompile: () => false,
    dataToolCalls: () => 1,
    connectedResultCount: () => 1,
    startedAt: Date.now() - 900,
    setLastRejected: submission => rescued.push(submission),
    fastPathFacts: () => undefined,
  });
  const rejection = preAudit({ blocks: [{ text: "Golden State can make this trade under salary matching." }] });
  assert.ok(rejection);
  assert.match(rejection, /uncovered_asks/);
  assert.match(rejection, /substantive completeness gaps/);
  assert.equal(rescued.length, 1, "the rejected draft may enter deterministic salvage, where the fatal gate re-audits coverage");
  assert.equal(events.some(event => event.type === "tool_result" && event.name === "submit_answer_audit" && event.status === "ok"), false);
});

test("fatal surrender gaps reject late-budget leniency and never enter rescue", () => {
  const source = makeSourceRecord("surrender-evidence", { rows: [{ rating: 30.5 }] });
  const events = [];
  const rescued = [];
  const preAudit = createSubmissionPreAudit({
    state: createSubmissionAuditState(),
    recordSubmitAttempt: () => {},
    emit: event => events.push(event),
    start: { q: "What was the rating in the second half?", history: [], model: "fixture:fixture", sources: [], runTimeoutMs: 1000 },
    contextSources: () => [source],
    toolArgsText: [],
    consultedTables: new Set(),
    hasCompileContext: false,
    deliverableCoveredByCompile: () => false,
    dataToolCalls: () => 1,
    connectedResultCount: () => 1,
    startedAt: Date.now() - 900,
    setLastRejected: submission => rescued.push(submission),
    fastPathFacts: () => undefined,
  });
  const rejection = preAudit({ blocks: [{ text: "I was not able to retrieve the data." }] });
  assert.ok(rejection);
  assert.match(rejection, /surrender_with_evidence/);
  assert.match(rejection, /fatal correctness gaps/);
  assert.equal(rescued.length, 0);
  assert.equal(events.some(event => event.type === "tool_result" && event.name === "submit_answer_audit" && event.status === "ok"), false);
});

test("nonfatal rejected drafts enter rescue only with structured disclosure", () => {
  const source = makeSourceRecord("nonfatal-evidence", { rows: [{ player: "Giannis", ts: 41.2 }] });
  const rescued = [];
  const preAudit = createSubmissionPreAudit({
    state: createSubmissionAuditState(),
    recordSubmitAttempt: () => {},
    emit: () => {},
    start: { q: "Show a table of Giannis shooting.", history: [], model: "fixture:fixture", sources: [] },
    contextSources: () => [source],
    toolArgsText: [],
    consultedTables: new Set(),
    hasCompileContext: false,
    deliverableCoveredByCompile: () => false,
    dataToolCalls: () => 1,
    connectedResultCount: () => 1,
    startedAt: Date.now(),
    setLastRejected: submission => rescued.push(submission),
    fastPathFacts: () => undefined,
  });
  const rejection = preAudit({ blocks: [{ text: "Giannis shot efficiently." }] });
  assert.ok(rejection);
  assert.equal(rescued.length, 1);
  assert.ok(rescued[0].omitted?.some(item => item.includes("audit disclosure (audit-rejected draft preserved with disclosed gaps)")), JSON.stringify(rescued[0].omitted));
  assert.ok(rescued[0].host_notes?.some(item => item.includes("audit disclosure (audit-rejected draft preserved with disclosed gaps)")), JSON.stringify(rescued[0].host_notes));
});

test("rewritten artifacts are schema-validated and invalid refs are dropped before acceptance", () => {
  const source = makeSourceRecord("rewrite-src", { rows: [{ player: "Luka", pts: 33.9 }] });
  const dictTradeSource = makeSourceRecord("rewrite-trade-dict", { rows: { team_a: { team: "DAL" }, legal: true }, tool: "get_trade_check" });
  const sources = new Map([[source.ref, source], [dictTradeSource.ref, dictTradeSource]]);
  const getSource = ref => sources.get(ref);
  const validTable = {
    kind: "table",
    title: "Scoring",
    columns: [{ key: "player", label: "Player" }, { key: "pts", label: "PTS", numeric: true }],
    rows: [["Luka", 33.9]],
    sources: [{ ref: "rewrite-src", rows: [0] }],
  };
  const validMemo = {
    kind: "memo",
    title: "Scoring memo",
    sections: [{ heading: "Lead", body: "Luka led at 33.9.", anchors: [{ ref: "rewrite-src", row: 0, columns: ["player", "pts"] }] }],
  };
  const validCard = {
    kind: "player_card",
    title: "Luka",
    sourceRef: "rewrite-src",
    sourceRow: 0,
    metrics: [],
  };
  const validVerdict = {
    kind: "trade_verdict",
    title: "Trade",
    sourceRef: "rewrite-src",
    teams: [],
  };
  const validDictVerdict = {
    kind: "trade_verdict",
    title: "Dictionary-shaped trade",
    sourceRef: "rewrite-trade-dict",
    teams: [],
  };
  const result = validateRewrittenSubmissionArtifacts({
    blocks: [{ text: "Fixture" }],
    artifacts: [
      validTable,
      validMemo,
      validCard,
      validVerdict,
      validDictVerdict,
      { kind: "table", title: "Broken", columns: [{ key: "player", label: "Player" }] },
      { kind: "memo", title: "Broken memo", sections: [{ heading: "Valid", body: "Valid." }, { heading: "Broken", body: "" }] },
      { kind: "player_card", title: "Ghost", sourceRef: "ghost", sourceRow: 0, metrics: [] },
      { kind: "player_card", title: "Missing section ref", sourceRef: "rewrite-src", sourceRow: 0, metrics: [], sections: [{ label: "Orphaned", metrics: [] }] },
      { kind: "report_link", title: "Host only", object_id: "obj-1" },
    ],
  }, getSource, ["rewrite-src", "rewrite-trade-dict"]);
  assert.deepEqual(result.submission.artifacts.map(artifact => artifact.kind), ["table", "memo", "player_card", "trade_verdict", "trade_verdict"]);
  assert.equal(result.submission.artifacts[1].sections.length, 1);
  assert.equal(result.dropped.length, 5, JSON.stringify(result.dropped));
  assert.ok(result.dropped.some(entry => entry.includes("report_link")), JSON.stringify(result.dropped));
  assert.ok(result.dropped.some(entry => entry.includes("ghost")), JSON.stringify(result.dropped));
  assert.ok(result.dropped.some(entry => entry.includes("missing a section sourceRef")), JSON.stringify(result.dropped));
});

test("post-preaudit validation drops a fastpath artifact with an invalid ref before acceptance", () => {
  const source = makeSourceRecord("real-ledger", { rows: [{ team: "MEM", payroll: 100 }] });
  const events = [];
  const preAudit = createSubmissionPreAudit({
    state: createSubmissionAuditState(),
    recordSubmitAttempt: () => {},
    emit: event => events.push(event),
    start: { q: "Show a table of Memphis payroll.", history: [], model: "fixture:fixture", sources: [] },
    contextSources: () => [source],
    toolArgsText: [],
    consultedTables: new Set(),
    hasCompileContext: false,
    deliverableCoveredByCompile: () => false,
    dataToolCalls: () => 1,
    connectedResultCount: () => 1,
    startedAt: Date.now(),
    setLastRejected: () => {},
    fastPathFacts: () => ({
      team: "MEM",
      season: "2026-27",
      payroll: 100,
      rosterPayroll: null,
      deadMoney: null,
      cap: null,
      tax: null,
      apron1: null,
      apron2: null,
      roomUnderApron1: null,
      roomUnderApron2: null,
      ref: "ghost-fastpath",
    }),
  });
  const submission = { blocks: [{ text: "Memphis payroll is $100." }], artifacts: [] };
  const rejection = preAudit(submission);
  assert.ok(rejection, "dropping the only fastpath artifact must surface as an audit rejection");
  assert.equal(submission.artifacts.length, 0, JSON.stringify(submission.artifacts));
  const validation = events.find(event => event.type === "tool_result" && event.name === "artifact_postrewrite_validation");
  assert.ok(validation, JSON.stringify(events));
  assert.match(String(validation.result), /Unknown artifact source ref: ghost-fastpath/);
});

test("unknown and empty artifact kinds are dropped while schema-invalid memos are rejected", async () => {
  const source = makeSourceRecord("src-1", { rows: [{ stat: "reb", value: 10 }] });
  let accepted = null;
  const tool = createSubmitAnswerTool(
    () => [source],
    sub => { accepted = sub; }
  );
  const submission = {
    blocks: [{ text: "Done." }],
    artifacts: [
      { kind: "pie", title: "Playstyle pie" },
      { kind: "chart", title: "Empty trend" },
      { kind: "memo", title: "No sections", sections: [] },
      { kind: "table", title: "Rebounds", columns: [{ key: "stat", label: "Stat" }, { key: "value", label: "Value" }], rows: [["reb", 10]] },
    ],
  };
  await assert.rejects(() => tool.execute("call-2", submission), /Invalid memo artifact/);
  assert.equal(accepted, null);
  const warnings = [];
  const validated = validateAnswerSubmission({
    blocks: [{ text: "Done." }],
    artifacts: [
      { kind: "pie", title: "Playstyle pie" },
      { kind: "chart", title: "Empty trend" },
      { kind: "table", title: "Rebounds", columns: [{ key: "stat", label: "Stat" }, { key: "value", label: "Value" }], rows: [["reb", 10]] },
    ],
  }, ref => ref === "src-1" ? source : undefined, undefined, warnings);
  assert.equal(validated.artifacts.length, 1);
  assert.equal(validated.artifacts[0].kind, "table");
  assert.deepEqual(warnings, ['dropped artifact: unknown artifact kind "pie"', 'dropped artifact: "chart" artifact has no series']);
});

test("validateAnswerSubmission drops rejected artifacts but keeps valid ones", () => {
  const warnings = [];
  const validated = validateAnswerSubmission(
    { blocks: [{ text: "x" }], artifacts: [{ kind: "mystery", title: "?" }, { kind: "scatter", title: "ok", xLabel: "USG", yLabel: "TS", points: [{ label: "p", x: 1, y: 2 }] }] },
    () => undefined,
    undefined,
    warnings,
  );
  assert.equal(validated.artifacts.length, 1);
  assert.equal(validated.artifacts[0].kind, "scatter");
  assert.deepEqual(warnings, ['dropped artifact: unknown artifact kind "mystery"']);
});
test("validateAnswerSubmission promotes a markdown table in blocks into a table artifact", () => {
  const text = [
    "Top-10 picks by pre-draft organization type:",
    "",
    "| Org Type | Top-10 Picks | Share |",
    "| --- | ---: | ---: |",
    "| College | 232 | 95.3% |",
    "| Other club | 34 | 14.0% |",
    "| High school | 13 | 5.3% |",
    "",
    "College dominates the pipeline.",
  ].join("\n");
  const validated = validateAnswerSubmission({ blocks: [{ text }] }, () => undefined);
  assert.equal(validated.artifacts.length, 1);
  const table = validated.artifacts[0];
  assert.equal(table.kind, "table");
  assert.equal(table.title, "Top-10 picks by pre-draft organization type:");
  assert.deepEqual(table.columns.map(c => c.key), ["org_type", "top_10_picks", "share"]);
  assert.equal(table.columns[1].numeric, true);
  assert.equal(table.columns[2].numeric, true);
  assert.deepEqual(table.rows[0], { org_type: "College", top_10_picks: 232, share: "95.3%" });
  assert.equal(table.rows.length, 3);
});

test("validateAnswerSubmission does not promote markdown tables when a table artifact already exists", () => {
  const text = "| A | B |\n| --- | --- |\n| 1 | 2 |";
  const artifacts = [{ kind: "table", title: "Given", columns: [{ key: "x", label: "X" }], rows: [{ x: 5 }] }];
  const validated = validateAnswerSubmission({ blocks: [{ text }], artifacts }, () => undefined);
  assert.equal(validated.artifacts.length, 1);
  assert.equal(validated.artifacts[0].title, "Given");
});

test("validateAnswerSubmission leaves blocks without tables artifact-free", () => {
  const validated = validateAnswerSubmission({ blocks: [{ text: "No table here, just prose." }] }, () => undefined);
  assert.equal(validated.artifacts, undefined);
});

test("validateAnswerSubmission promotes multiple markdown tables up to the cap", () => {
  const text = [
    "| Team | Wins |",
    "| --- | ---: |",
    "| OKC | 50 |",
    "",
    "Some words between the tables.",
    "",
    "| Player | PPG |",
    "| --- | ---: |",
    "| SGA | 31.2 |",
  ].join("\n");
  const validated = validateAnswerSubmission({ blocks: [{ text }] }, () => undefined);
  assert.equal(validated.artifacts.length, 2);
  assert.equal(validated.artifacts[0].columns[0].key, "team");
  assert.equal(validated.artifacts[1].columns[0].key, "player");
});

test("createPiExecution formats missing_in_artifacts feedback with the figure named", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "pi-exec-miafmt-"));
  const agentDir = join(cwd, "agent");
  await mkdir(agentDir, { recursive: true });

  const currentRecord = makeSourceRecord("src-cur", { rows: [{ player: "Giannis", ts_pct: 41.2, fga: 359 }] });
  const runtime = await ModelRuntime.create({
    authPath: join(agentDir, "auth.json"),
    modelsPath: null,
    allowModelNetwork: false,
    refreshOnCreate: false,
  });

  let execRequests = 0;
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
      if (execRequests === 1) {
        const code = `
          await tools.query_tool({ q: "x" });
          await tools.submit_answer({
            blocks: [{ text: "Giannis posted 41.2% true shooting across 359 attempts this season, a heavy workload.", anchors: [] }],
            artifacts: [{ kind: "table", title: "TS leaders", columns: [{ key: "player", label: "Player" }, { key: "ts", label: "TS%", numeric: true }], rows: [{ player: "Giannis", ts: 41.2 }] }]
          });
          return { done: true };
        `;
        const msg = {
          role: "assistant", api: model.api, provider: model.provider, model: model.id,
          content: [{ type: "toolCall", id: "call-1", name: "codemode", arguments: { code } }],
          stopReason: "toolUse", timestamp: Date.now(),
          usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        };
        const stream = createAssistantMessageEventStream();
        stream.push({ type: "done", reason: "toolUse", message: msg });
        stream.end();
        return stream;
      }
      const msg = {
        role: "assistant", api: model.api, provider: model.provider, model: model.id,
        content: [{ type: "text", text: "Done." }],
        stopReason: "stop", timestamp: Date.now(),
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
      };
      const stream = createAssistantMessageEventStream();
      stream.push({ type: "done", reason: "stop", message: msg });
      stream.end();
      return stream;
    },
  });

  const mockBridge = {
    tools: [
      {
        name: "query_tool",
        label: "Query Tool",
        description: "Run query",
        parameters: Type.Object({ q: Type.String() }),
        async execute() {
          return {
            content: [{ type: "text", text: JSON.stringify({ rows: [{ player: "Giannis", ts_pct: 41.2, fga: 359 }] }) }],
            structuredContent: { ref: "src-cur", tool: "query_tool", isError: false, result: { rows: [{ player: "Giannis", ts_pct: 41.2, fga: 359 }] } },
          };
        },
      },
    ],
    results: new Map([["src-cur", currentRecord]]),
    pid: 12345,
    close: async () => {},
  };

  const pi = createPiExecution({
    resolveRuntime: async () => ({ runtime, model: runtime.getModel("fixture", "fixture") }),
    connectTools: async () => mockBridge,
  });

  const events = [];
  for await (const event of pi.stream({
    q: "How did Giannis shoot?",
    history: [],
    model: "fixture:fixture",
    cwd,
    agentDir,
    bridge: { python: "fake", cwd, env: {} },
  })) {
    events.push(event);
  }

  const auditFail = events.find((e) => e.type === "tool_result" && e.name === "submit_answer_audit" && e.status === "fail");
  assert.ok(auditFail, "expected an audit rejection");
  assert.ok(String(auditFail.error).includes("missing_in_artifacts"), "missing_in_artifacts fired");
  assert.ok(String(auditFail.error).includes("359"), "the missing figure itself is named in the feedback");
  assert.ok(String(auditFail.error).includes("artifact payload"), "feedback explains the figure must move into an artifact row");
  assert.ok(String(auditFail.error).includes("without removing prose or neighboring rows"), "feedback explicitly blocks repair-by-amputation");
  assert.ok(String(auditFail.error).includes("near ") && String(auditFail.error).includes("Giannis posted"), "feedback names the prose context so the repair target is unambiguous");
  assert.ok(!String(auditFail.error).includes("**"), "markdown debris is stripped from the feedback");

  await rm(cwd, { recursive: true, force: true });
});

test("createPiExecution late-budget leniency accepts a gapped submission instead of bouncing with no recovery room", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "pi-exec-leniency-"));
  const agentDir = join(cwd, "agent");
  await mkdir(agentDir, { recursive: true });

  const currentRecord = makeSourceRecord("src-cur", { rows: [{ player: "Giannis", ts_pct: 41.2, fga: 359 }] });
  const runtime = await ModelRuntime.create({
    authPath: join(agentDir, "auth.json"),
    modelsPath: null,
    allowModelNetwork: false,
    refreshOnCreate: false,
  });

  let execRequests = 0;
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
      if (execRequests === 1) {
        const code = `
          await tools.query_tool({ q: "x" });
          await tools.submit_answer({
            blocks: [{ text: "Giannis posted 41.2% true shooting across 359 attempts this season, a heavy workload.", anchors: [] }],
            artifacts: [{ kind: "table", title: "TS leaders", columns: [{ key: "player", label: "Player" }, { key: "ts", label: "TS%", numeric: true }], rows: [{ player: "Giannis", ts: 41.2 }] }]
          });
          return { done: true };
        `;
        const msg = {
          role: "assistant", api: model.api, provider: model.provider, model: model.id,
          content: [{ type: "toolCall", id: "call-1", name: "codemode", arguments: { code } }],
          stopReason: "toolUse", timestamp: Date.now(),
          usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        };
        const stream = createAssistantMessageEventStream();
        stream.push({ type: "done", reason: "toolUse", message: msg });
        stream.end();
        return stream;
      }
      const msg = {
        role: "assistant", api: model.api, provider: model.provider, model: model.id,
        content: [{ type: "text", text: "Done." }],
        stopReason: "stop", timestamp: Date.now(),
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
      };
      const stream = createAssistantMessageEventStream();
      stream.push({ type: "done", reason: "stop", message: msg });
      stream.end();
      return stream;
    },
  });

  const mockBridge = {
    tools: [
      {
        name: "query_tool",
        label: "Query Tool",
        description: "Run query",
        parameters: Type.Object({ q: Type.String() }),
        async execute() {
          return {
            content: [{ type: "text", text: JSON.stringify({ rows: [{ player: "Giannis", ts_pct: 41.2, fga: 359 }] }) }],
            structuredContent: { ref: "src-cur", tool: "query_tool", isError: false, result: { rows: [{ player: "Giannis", ts_pct: 41.2, fga: 359 }] } },
          };
        },
      },
    ],
    results: new Map([["src-cur", currentRecord]]),
    pid: 12345,
    close: async () => {},
  };

  const pi = createPiExecution({
    resolveRuntime: async () => ({ runtime, model: runtime.getModel("fixture", "fixture") }),
    connectTools: async () => mockBridge,
  });

  const events = [];
  for await (const event of pi.stream({
    q: "How did Giannis shoot?",
    history: [],
    model: "fixture:fixture",
    cwd,
    agentDir,
    runTimeoutMs: 1,
    bridge: { python: "fake", cwd, env: {} },
  })) {
    events.push(event);
  }

  const rejection = events.find((e) => e.type === "tool_result" && e.name === "submit_answer_audit" && e.status === "fail" && String(e.error || "").includes("missing_in_artifacts"));
  assert.ok(!rejection, "late-budget submission must not bounce on gap rejections");
  const leniency = events.find((e) => e.type === "tool_result" && e.name === "submit_answer_audit" && e.status === "ok" && String(e.result || "").includes("late-budget leniency"));
  assert.ok(leniency, "leniency event emitted for observability");
  const answer = events.find((e) => e.type === "answer");
  assert.ok(answer?.submission?.omitted?.some((item) => item.includes("audit disclosure (late-budget leniency)")), "late leniency discloses the accepted gaps");

  await rm(cwd, { recursive: true, force: true });
});

test("createPiExecution never salvages a fatally rejected fabricated submission", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "pi-exec-salvage-"));
  const agentDir = join(cwd, "agent");
  await mkdir(agentDir, { recursive: true });

  const currentRecord = makeSourceRecord("src-current", { rows: [{ pts: 33.9, player: "Luka" }] });
  const runtime = await ModelRuntime.create({
    authPath: join(agentDir, "auth.json"),
    modelsPath: null,
    allowModelNetwork: false,
    refreshOnCreate: false,
  });

  const realContent = "Luka Doncic led all scorers with 33.9 points per game in a dominant season, well clear of the field.";
  let execRequests = 0;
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
      if (execRequests === 1) {
        const code = `
          await tools.query_tool({ q: "points" });
          await tools.submit_answer({
            blocks: [
              { text: ${JSON.stringify(realContent)} + " He also scored 99.9 in the finale.", anchors: [] }
            ]
          });
          return { done: true };
        `;
        const msg = {
          role: "assistant",
          api: model.api,
          provider: model.provider,
          model: model.id,
          content: [{ type: "toolCall", id: "call-1", name: "codemode", arguments: { code } }],
          stopReason: "toolUse",
          timestamp: Date.now(),
          usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        };
        const stream = createAssistantMessageEventStream();
        stream.push({ type: "done", reason: "toolUse", message: msg });
        stream.end();
        return stream;
      }
      const echo = execRequests === 2 ? "Submitted." : "Submitted.";
      const msg = {
        role: "assistant",
        api: model.api,
        provider: model.provider,
        model: model.id,
        content: [{ type: "text", text: echo }],
        stopReason: "stop",
        timestamp: Date.now(),
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
      };
      const stream = createAssistantMessageEventStream();
      stream.push({ type: "done", reason: "stop", message: msg });
      stream.end();
      return stream;
    },
  });

  const mockBridge = {
    tools: [
      {
        name: "query_tool",
        label: "Query Tool",
        description: "Run query",
        parameters: Type.Object({ q: Type.String() }),
        async execute() {
          return {
            content: [{ type: "text", text: JSON.stringify({ rows: [{ pts: 33.9, player: "Luka" }] }) }],
            structuredContent: { ref: "src-current", tool: "query_tool", isError: false, result: { rows: [{ pts: 33.9, player: "Luka" }] } },
          };
        },
      },
    ],
    results: new Map([["src-current", currentRecord]]),
    pid: 12345,
    close: async () => {},
  };

  const pi = createPiExecution({
    resolveRuntime: async () => ({ runtime, model: runtime.getModel("fixture", "fixture") }),
    connectTools: async () => mockBridge,
  });

  const events = [];
  for await (const event of pi.stream({
    q: "Who led scoring?",
    history: [],
    model: "fixture:fixture",
    cwd,
    agentDir,
    bridge: { python: "fake", cwd, env: {} },
  })) {
    events.push(event);
  }

  const answerEvent = events.find((e) => e.type === "answer");
  assert.ok(answerEvent);
  assert.ok(!answerEvent.text.includes("99.9"), "fabricated bytes must never ship through rejection salvage");
  assert.ok(!answerEvent.text.includes(realContent), "the fatally rejected draft is not restored by richness");
  const auditRejection = events.find((e) => e.type === "tool_result" && e.name === "submit_answer_audit" && e.status === "fail");
  assert.ok(auditRejection, "the submission must actually have been rejected for this test to exercise the salvage path");
  assert.ok(execRequests >= 2, "model should have continued after the rejection");

  await rm(cwd, { recursive: true, force: true });
});

test("createPiExecution salvages final narration when a normal-end run never submits", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "pi-exec-narrsalv-"));
  const agentDir = join(cwd, "agent");
  await mkdir(agentDir, { recursive: true });

  const currentRecord = makeSourceRecord("src-current", { rows: [{ gp: 40, ppg: 18.43 }, { gp: 11, ppg: 10.79 }, { gp: 16, ppg: 10.58 }] });
  const runtime = await ModelRuntime.create({
    authPath: join(agentDir, "auth.json"),
    modelsPath: null,
    allowModelNetwork: false,
    refreshOnCreate: false,
  });

  const narration = "Reconcile the stints: Detroit 11 games at 10.79 points per game, Brooklyn 13 games at 18.43 points per game, Golden State 16 games at 10.58 points per game, for a confirmed total of 40 games matching the season summary row exactly.";
  let execRequests = 0;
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
      const isFirst = execRequests === 1;
      const content = isFirst
        ? [{ type: "toolCall", id: "call-1", name: "codemode", arguments: { code: "await tools.query_tool({ q: 'gp' }); return { done: true };" } }]
        : [{ type: "text", text: narration }];
      const msg = {
        role: "assistant",
        api: model.api,
        provider: model.provider,
        model: model.id,
        content,
        stopReason: isFirst ? "toolUse" : "stop",
        timestamp: Date.now(),
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
      };
      const stream = createAssistantMessageEventStream();
      stream.push({ type: "done", reason: isFirst ? "toolUse" : "stop", message: msg });
      stream.end();
      return stream;
    },
  });

  const mockBridge = {
    tools: [
      {
        name: "query_tool",
        label: "Query Tool",
        description: "Run query",
        parameters: Type.Object({ q: Type.String() }),
        async execute() {
          return {
            content: [{ type: "text", text: JSON.stringify({ rows: [{ gp: 40, ppg: 18.43 }, { gp: 11, ppg: 10.79 }, { gp: 16, ppg: 10.58 }] }) }],
            structuredContent: { ref: "src-current", tool: "query_tool", isError: false, result: { rows: [{ gp: 40, ppg: 18.43 }, { gp: 11, ppg: 10.79 }, { gp: 16, ppg: 10.58 }] } },
          };
        },
      },
    ],
    results: new Map([["src-current", currentRecord]]),
    pid: 12345,
    close: async () => {},
  };

  const pi = createPiExecution({
    resolveRuntime: async () => ({ runtime, model: runtime.getModel("fixture", "fixture") }),
    connectTools: async () => mockBridge,
  });

  const events = [];
  for await (const event of pi.stream({
    q: "Reconcile the stints.",
    history: [],
    model: "fixture:fixture",
    cwd,
    agentDir,
    bridge: { python: "fake", cwd, env: {} },
  })) {
    events.push(event);
  }

  const answerEvent = events.find((e) => e.type === "answer");
  assert.ok(answerEvent, "narration should be salvaged into an accepted answer on normal end");
  assert.equal(answerEvent.text, narration);

  await rm(cwd, { recursive: true, force: true });
});

test("createPiExecution corrects a tool-not-found error with bare registered names", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "pi-notfound-"));
  const agentDir = join(cwd, "agent");
  await mkdir(agentDir, { recursive: true });

  const runtime = await ModelRuntime.create({
    authPath: join(agentDir, "auth.json"),
    modelsPath: null,
    allowModelNetwork: false,
    refreshOnCreate: false,
  });

  const canonical = "Giannis leads at 41.2%.";
  const bridgeResults = new Map();
  const fakeSqlExec = {
    name: "sql_exec",
    label: "sql_exec",
    description: "fake",
    parameters: Type.Object({ sql: Type.String(), intent: Type.Optional(Type.String()) }),
    execute: async () => {
      const record = makeSourceRecord("nf-ev-1", { rows: [{ player: "Giannis", ts_pct: 41.2 }] });
      bridgeResults.set(record.ref, record);
      return sourceResult(record);
    },
  };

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
      seenContexts.push(JSON.stringify(context));
      let msg;
      if (execRequests === 1) {
        msg = { role: "assistant", api: model.api, provider: model.provider, model: model.id, content: [{ type: "toolCall", id: "call-bogus", name: "tools.submit_answer", arguments: { blocks: [{ text: "x" }] } }], stopReason: "toolUse", timestamp: Date.now(), usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } };
      } else if (execRequests === 2) {
        msg = { role: "assistant", api: model.api, provider: model.provider, model: model.id, content: [{ type: "toolCall", id: "call-sql", name: "sql_exec", arguments: { sql: "select 1", intent: "probe" } }], stopReason: "toolUse", timestamp: Date.now(), usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } };
      } else if (execRequests === 3) {
        msg = { role: "assistant", api: model.api, provider: model.provider, model: model.id, content: [{ type: "toolCall", id: "call-sub", name: "submit_answer", arguments: { blocks: [{ text: canonical, anchors: [{ ref: "nf-ev-1", row: 0, columns: ["ts_pct"] }] }], artifacts: [{ kind: "table", title: "Leaders", columns: [{ key: "ts_pct", label: "TS%", numeric: true }], rows: [{ player: "Giannis", ts_pct: 41.2 }] }] } }], stopReason: "toolUse", timestamp: Date.now(), usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } };
      } else {
        msg = { role: "assistant", api: model.api, provider: model.provider, model: model.id, content: [{ type: "text", text: "Done." }], stopReason: "stop", timestamp: Date.now(), usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } };
      }
      const stream = createAssistantMessageEventStream();
      stream.push({ type: "done", reason: msg.stopReason === "toolUse" ? "toolUse" : "stop", message: msg });
      stream.end();
      return stream;
    },
  });

  const mockBridge = { tools: [fakeSqlExec], results: bridgeResults, pid: 12345, close: async () => {} };
  const pi = createPiExecution({
    resolveRuntime: async () => ({ runtime, model: runtime.getModel("fixture", "fixture") }),
    connectTools: async () => mockBridge,
  });

  const events = [];
  let runError = null;
  try {
    for await (const event of pi.stream({
      q: "Rank the top guards by ts% in 2024-25",
      history: [],
      model: "fixture:fixture",
      sources: [],
      cwd,
      agentDir,
      bridge: { python: "fake", cwd, env: {} },
    })) {
      events.push(event);
    }
  } catch (err) {
    runError = err;
  }

  const corrections = events.filter((e) => e.type === "tool_call" && e.name === "tool_not_found_correction");
  const correctionContext = seenContexts.find((c) => c.includes("nothing is missing"));
  assert.equal(runError, null, "run completes after the malformed call");
  assert.ok(corrections.length >= 1, "not-found correction fires at least once, per-occurrence");
  assert.ok(correctionContext, "correction text reaches the model context");
  assert.ok(correctionContext.includes("invocation form was wrong"), "correction frames the error as invocation form, not missing tools");
  assert.ok(correctionContext.includes("tools.submit_answer"), "correction names the malformed invocation");
  assert.ok(correctionContext.includes("no tools.xxx invocation form"), "correction blocks the tools. prefixed form");
  assert.ok(correctionContext.includes("sql_exec"), "correction names the bare registered tools");
  const direct = correctionContext.match(/direct tool_call by bare name for ([^.]+)/)?.[1].split(", ");
  assert.ok(direct?.includes("submit_answer") && direct.includes("sql_exec"));
  assert.ok(!direct.includes("codemode"));
  assert.match(correctionContext, /never JavaScript inside codemode/);
  assert.match(correctionContext, /await tools\.<name>.*never direct tool_calls/);
  assert.ok(!correctionContext.includes("Available right now: tools."), "correction lists only bare names");
  assert.equal(execRequests >= 4, true, "model recovers to bare sql_exec and submit_answer calls after the correction");

  await rm(cwd, { recursive: true, force: true });
});

function makeNondeliveryFixture(script) {
  return async (cwd, agentDir) => {
    const runtime = await ModelRuntime.create({
      authPath: join(agentDir, "auth.json"),
      modelsPath: null,
      allowModelNetwork: false,
      refreshOnCreate: false,
    });
    let execRequests = 0;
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
      streamSimple(model) {
        execRequests++;
        const step = script[Math.min(execRequests - 1, script.length - 1)];
        const msg = {
          role: "assistant",
          api: model.api,
          provider: model.provider,
          model: model.id,
          content: step.content,
          stopReason: step.stopReason,
          timestamp: Date.now(),
          usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        };
        const stream = createAssistantMessageEventStream();
        stream.push({ type: "done", reason: step.stopReason === "toolUse" ? "toolUse" : "stop", message: msg });
        stream.end();
        return stream;
      },
    });
    const mockBridge = { tools: [], results: new Map(), pid: 12345, close: async () => {} };
    const pi = createPiExecution({
      resolveRuntime: async () => ({ runtime, model: runtime.getModel("fixture", "fixture") }),
      connectTools: async () => mockBridge,
    });
    return { pi, runtime };
  };
}

const narrationChunk = "Kentucky leads with three first-round picks in the studied window, followed by Duke with two, while North Carolina at seventeen total selections anchors the second tier and Kansas at thirteen plus Arizona and UCLA at eleven each form the third tier of programs.";
const shortCloser = "The analysis is complete.";

test("nondelivery interception fires on multi-message narration with a short closer", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "pi-nondeliv-"));
  const agentDir = join(cwd, "agent");
  await mkdir(agentDir, { recursive: true });
  const script = [
    { stopReason: "toolUse", content: [{ type: "text", text: narrationChunk }, { type: "toolCall", id: "c1", name: "codemode", arguments: { code: "return { x: 1 };" } }] },
    { stopReason: "stop", content: [{ type: "text", text: " " + narrationChunk }] },
    { stopReason: "stop", content: [{ type: "text", text: shortCloser }] },
    { stopReason: "toolUse", content: [{ type: "toolCall", id: "c2", name: "codemode", arguments: { code: 'await tools.submit_answer({ blocks: [{ text: "Kentucky leads with three first-round picks.", anchors: [] }] }); return { done: true };' } }] },
    { stopReason: "stop", content: [{ type: "text", text: "Submitted." }] },
  ];
  const fixture = makeNondeliveryFixture(script);
  const { pi } = await fixture(cwd, agentDir);
  const events = [];
  for await (const event of pi.stream({
    q: "Which programs produced the most first-round picks?",
    history: [],
    model: "fixture:fixture",
    sources: [],
    cwd,
    agentDir,
    bridge: { python: "fake", cwd, env: {} },
  })) {
    events.push(event);
  }
  const interceptions = events.filter((e) => e.type === "tool_call" && e.name === "nondelivery_interception");
  assert.ok(interceptions.length >= 1, "interception fires on spread narration with short closer");
  await rm(cwd, { recursive: true, force: true });
});

test("nondelivery interception does not fire on clarifying-question endings", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "pi-nondeliv-q-"));
  const agentDir = join(cwd, "agent");
  await mkdir(agentDir, { recursive: true });
  const script = [
    { stopReason: "toolUse", content: [{ type: "text", text: narrationChunk }, { type: "toolCall", id: "c1", name: "codemode", arguments: { code: "return { x: 1 };" } }] },
    { stopReason: "stop", content: [{ type: "text", text: "Which season window did you want for this analysis?" }] },
    { stopReason: "stop", content: [{ type: "text", text: "standing by" }] },
  ];
  const fixture = makeNondeliveryFixture(script);
  const { pi } = await fixture(cwd, agentDir);
  const events = [];
  for await (const event of pi.stream({
    q: "Which programs produced the most first-round picks?",
    history: [],
    model: "fixture:fixture",
    sources: [],
    cwd,
    agentDir,
    bridge: { python: "fake", cwd, env: {} },
  })) {
    events.push(event);
  }
  const interceptions = events.filter((e) => e.type === "tool_call" && e.name === "nondelivery_interception");
  assert.equal(interceptions.length, 0, "no interception when the ending is a user-directed question");
  await rm(cwd, { recursive: true, force: true });
});

test("nondelivery interception skips to salvage when under 45s remain", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "pi-nondeliv-budget-"));
  const agentDir = join(cwd, "agent");
  await mkdir(agentDir, { recursive: true });
  const script = [
    { stopReason: "toolUse", content: [{ type: "text", text: narrationChunk }, { type: "toolCall", id: "c1", name: "codemode", arguments: { code: "return { x: 1 };" } }] },
    { stopReason: "stop", content: [{ type: "text", text: " " + narrationChunk }] },
    { stopReason: "stop", content: [{ type: "text", text: shortCloser }] },
    { stopReason: "stop", content: [{ type: "text", text: shortCloser }] },
  ];
  const fixture = makeNondeliveryFixture(script);
  const { pi } = await fixture(cwd, agentDir);
  const events = [];
  for await (const event of pi.stream({
    q: "Which programs produced the most first-round picks?",
    history: [],
    model: "fixture:fixture",
    sources: [],
    cwd,
    agentDir,
    bridge: { python: "fake", cwd, env: {} },
    runTimeoutMs: 40000,
  })) {
    events.push(event);
  }
  const interceptions = events.filter((e) => e.type === "tool_call" && e.name === "nondelivery_interception");
  assert.equal(interceptions.length, 0, "no interception when under 45s of budget remain");
  await rm(cwd, { recursive: true, force: true });
});

test("nondelivery interception counter is independent of turn_end_steer and give-up shots", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "pi-nondeliv-counters-"));
  const agentDir = join(cwd, "agent");
  await mkdir(agentDir, { recursive: true });
  const script = [
    { stopReason: "toolUse", content: [{ type: "text", text: narrationChunk }, { type: "toolCall", id: "c1", name: "codemode", arguments: { code: "return { x: 1 };" } }] },
    { stopReason: "stop", content: [{ type: "text", text: narrationChunk }] },
    { stopReason: "stop", content: [{ type: "text", text: narrationChunk }] },
    { stopReason: "stop", content: [{ type: "text", text: narrationChunk }] },
    { stopReason: "stop", content: [{ type: "text", text: narrationChunk }] },
    { stopReason: "stop", content: [{ type: "text", text: narrationChunk }] },
  ];
  const fixture = makeNondeliveryFixture(script);
  const { pi } = await fixture(cwd, agentDir);
  const events = [];
  for await (const event of pi.stream({
    q: "Which programs produced the most first-round picks?",
    history: [],
    model: "fixture:fixture",
    sources: [],
    cwd,
    agentDir,
    bridge: { python: "fake", cwd, env: {} },
  })) {
    events.push(event);
  }
  const interceptions = events.filter((e) => e.type === "tool_call" && e.name === "nondelivery_interception");
  assert.equal(interceptions.length, 2, "interception caps at exactly 2 per run");
  const steers = events.filter((e) => e.type === "tool_call" && e.name === "turn_end_steer");
  assert.equal(steers.length, 1, "turn_end_steer still fires its own shot after interceptions");
  const giveUps = events.filter((e) => e.type === "tool_call" && e.name === "give_up_correction_steer");
  assert.equal(giveUps.length, 1, "give_up_correction_steer still fires its own shot after interceptions");
  await rm(cwd, { recursive: true, force: true });
});

test("artifact sources: single-tool selector attaches capability provenance", () => {
  const sources = new Map([
    ["src-1", makeSourceRecord("src-1", { rows: [{ player: "Luka", pts: 33.9 }], meta: { source: "silver_player_stats", season: "2025-26" } })],
  ]);
  const submission = {
    blocks: [{ text: "Luka leads scoring." }],
    artifacts: [{
      kind: "table",
      title: "Scoring leaders",
      columns: [{ key: "player", label: "Player" }, { key: "pts", label: "PTS" }],
      rows: [["Luka", 33.9]],
      sources: [{ ref: "src-1", rows: [0], columns: ["player", "pts"] }],
    }],
  };
  const validated = validateAnswerSubmission(submission, ref => sources.get(ref));
  const artifact = validated.artifacts[0];
  assert.equal(artifact.provenance.capability, "sql_exec");
  assert.equal(artifact.provenance.dataset, "silver_player_stats");
  assert.equal(artifact.provenance.season, "2025-26");
  assert.deepEqual(artifact.sources, [{ ref: "src-1", rows: [0], columns: ["player", "pts"] }]);
});

test("artifact sources: multi-tool merge combines capability labels and keeps uniform fields", () => {
  const sources = new Map([
    ["src-1", makeSourceRecord("src-1", { rows: [{ a: 1 }], tool: "sql_exec", meta: { season: "2025-26" } })],
    ["src-2", makeSourceRecord("src-2", { rows: [{ b: 2 }], tool: "get_standings", meta: { season: "2025-26" } })],
  ]);
  const submission = {
    blocks: [{ text: "Combined." }],
    artifacts: [{
      kind: "table",
      title: "Combined",
      columns: [{ key: "a", label: "A" }],
      rows: [[1]],
      sources: [{ ref: "src-1" }, { ref: "src-2" }],
    }],
  };
  const validated = validateAnswerSubmission(submission, ref => sources.get(ref));
  const artifact = validated.artifacts[0];
  assert.equal(artifact.provenance.capability, "sql_exec + get_standings");
  assert.equal(artifact.provenance.season, "2025-26");
  assert.equal(artifact.provenance.evidence.length, 2);
  assert.equal(artifact.provenance.evidence[0].label, "Source 1");
  assert.equal(artifact.provenance.evidence[1].provenance.capability, "get_standings");
});

test("artifact sources: divergent seasons disclose multiplicity with per-source evidence", () => {
  const sources = new Map([
    ["src-1", makeSourceRecord("src-1", { rows: [{ a: 1 }], meta: { season: "2025-26" } })],
    ["src-2", makeSourceRecord("src-2", { rows: [{ b: 2 }], meta: { season: "2024-25" } })],
  ]);
  const submission = {
    blocks: [{ text: "Two eras." }],
    artifacts: [{
      kind: "table",
      title: "Eras",
      columns: [{ key: "a", label: "A" }],
      rows: [[1]],
      sources: [{ ref: "src-1" }, { ref: "src-2" }],
    }],
  };
  const validated = validateAnswerSubmission(submission, ref => sources.get(ref));
  assert.equal(validated.artifacts[0].provenance.season, "multiple seasons");
  assert.equal(validated.artifacts[0].provenance.capability, "sql_exec");
  assert.deepEqual(validated.artifacts[0].provenance.evidence.map(entry => entry.provenance.season), ["2025-26", "2024-25"]);
});

test("artifact sources: unknown ref rejected", () => {
  const sources = new Map();
  const submission = {
    blocks: [{ text: "x" }],
    artifacts: [{
      kind: "table",
      title: "t",
      columns: [{ key: "a", label: "A" }],
      rows: [[1]],
      sources: [{ ref: "missing" }],
    }],
  };
  assert.throws(
    () => validateAnswerSubmission(submission, ref => sources.get(ref)),
    /Unknown artifact source ref: missing/
  );
});

test("artifact sources: out-of-bounds row and missing column rejected", () => {
  const sources = new Map([
    ["src-1", makeSourceRecord("src-1", { rows: [{ a: 1 }] })],
  ]);
  const base = {
    kind: "table",
    title: "t",
    columns: [{ key: "a", label: "A" }],
    rows: [[1]],
  };
  assert.throws(
    () => validateAnswerSubmission({ blocks: [{ text: "x" }], artifacts: [{ ...base, sources: [{ ref: "src-1", rows: [5] }] }] }, ref => sources.get(ref)),
    /out of bounds/
  );
  assert.throws(
    () => validateAnswerSubmission({ blocks: [{ text: "x" }], artifacts: [{ ...base, sources: [{ ref: "src-1", rows: [0], columns: ["nope"] }] }] }, ref => sources.get(ref)),
    /does not exist on row 0/
  );
  assert.throws(
    () => validateAnswerSubmission({ blocks: [{ text: "x" }], artifacts: [{ ...base, sources: [{ ref: "src-1", columns: ["nope"] }] }] }, ref => sources.get(ref)),
    /does not exist on row 0/
  );
});

test("artifact sources: ref-level selector without rows validates", () => {
  const sources = new Map([
    ["src-1", makeSourceRecord("src-1", { rows: [{ a: 1 }] })],
  ]);
  const submission = {
    blocks: [{ text: "x" }],
    artifacts: [{
      kind: "compare",
      title: "t",
      aName: "A",
      bName: "B",
      rows: [{ label: "pts", a: 1, b: 2 }],
      sources: [{ ref: "src-1" }],
    }],
  };
  const validated = validateAnswerSubmission(submission, ref => sources.get(ref));
  assert.equal(validated.artifacts[0].provenance.capability, "sql_exec");
});

test("artifact sources: malformed selector shape rejected at wire level for typed kinds", () => {
  const sources = new Map([
    ["src-1", makeSourceRecord("src-1", { rows: [{ a: 1 }] })],
  ]);
  const submission = {
    blocks: [{ text: "x" }],
    artifacts: [{
      kind: "table",
      title: "t",
      columns: [{ key: "a", label: "A" }],
      rows: [[1]],
      sources: [{ ref: "src-1", rows: "not-an-array" }],
    }],
  };
  assert.throws(
    () => validateAnswerSubmission(submission, ref => sources.get(ref)),
    /Invalid table artifact/
  );
});

test("artifact sources: memo rejects selectors semantically after wire validation", () => {
  const sources = new Map([
    ["src-1", makeSourceRecord("src-1", { rows: [{ a: 1 }] })],
  ]);
  const submission = {
    blocks: [{ text: "x" }],
    artifacts: [{
      kind: "memo",
      title: "m",
      sections: [{ heading: "h", body: "b" }],
      sources: [{ ref: "ghost" }],
    }],
  };
  assert.throws(
    () => validateAnswerSubmission(submission, ref => sources.get(ref)),
    /Unknown artifact source ref/
  );
});

test("artifact sources: memo carries merged provenance", () => {
  const sources = new Map([
    ["src-1", makeSourceRecord("src-1", { rows: [{ a: 1 }], meta: { source: "silver_x" } })],
  ]);
  const submission = {
    blocks: [{ text: "x" }],
    artifacts: [{
      kind: "memo",
      title: "m",
      sections: [{ heading: "h", body: "b" }],
      sources: [{ ref: "src-1" }],
    }],
  };
  const validated = validateAnswerSubmission(submission, ref => sources.get(ref));
  assert.equal(validated.artifacts[0].provenance.capability, "sql_exec");
  assert.equal(validated.artifacts[0].provenance.dataset, "silver_x");
});

test("artifact sources: single record keeps sql in provenance", () => {
  const sources = new Map([
    ["src-1", makeSourceRecord("src-1", { rows: [{ a: 1 }], meta: { sql: "select 1" } })],
  ]);
  const submission = {
    blocks: [{ text: "x" }],
    artifacts: [{
      kind: "table",
      title: "t",
      columns: [{ key: "a", label: "A" }],
      rows: [[1]],
      sources: [{ ref: "src-1" }],
    }],
  };
  const validated = validateAnswerSubmission(submission, ref => sources.get(ref));
  assert.equal(validated.artifacts[0].provenance.sql, "select 1");
});

test("artifacts without sources carry no provenance", () => {
  const sources = new Map();
  const submission = {
    blocks: [{ text: "x" }],
    artifacts: [{
      kind: "table",
      title: "t",
      columns: [{ key: "a", label: "A" }],
      rows: [[1]],
    }],
  };
  const validated = validateAnswerSubmission(submission, ref => sources.get(ref));
  assert.equal(validated.artifacts[0].provenance, undefined);
});

test("validateAnswerSubmission strips leaked function-call markup from block text", () => {
  const sources = new Map([
    ["src-1", makeSourceRecord("src-1", { rows: [{ player: "Luka Doncic", pts: 33.9 }] })],
  ]);
  const leaked = {
    blocks: [
      {
        text: 'Luka Doncic led the league in scoring at 33.9 points per game.\n<function_calls>\n<invoke name="submit_answer">\n<parameter name="blocks">[{"text":"..."}]</parameter>\n</invoke>\n</function_calls>',
        anchors: [{ ref: "src-1", row: 0, columns: ["player", "pts"] }],
      },
      {
        text: '<invoke name="submit_answer"><parameter name="x">1</parameter></invoke>\nDallas played fast.',
      },
    ],
  };
  const validated = validateAnswerSubmission(leaked, ref => sources.get(ref));
  assert.equal(validated.blocks.length, 2);
  assert.equal(validated.blocks[0].text, "Luka Doncic led the league in scoring at 33.9 points per game.");
  assert.equal(validated.blocks[1].text, "Dallas played fast.");
  for (const block of validated.blocks) {
    assert.ok(!block.text.includes("function_calls"), "no tool-call envelope survives");
    assert.ok(!block.text.includes("<invoke"), "no invoke markup survives");
  }
  assert.equal(validated.blocks[0].anchors[0].ref, "src-1", "anchors survive the strip");
});

test("validateAnswerSubmission keeps legitimate prose mentioning tools intact", () => {
  const submission = {
    blocks: [{ text: "The submission salvaged from the final narration covers the partial answer." }],
  };
  const validated = validateAnswerSubmission(submission, () => undefined);
  assert.equal(validated.blocks[0].text, submission.blocks[0].text, "ordinary prose is never touched");
});

function tradeCheckSource(overrides = {}) {
  const legal = overrides.legal ?? true;
  const issues = overrides.issues ?? [];
  const checks = overrides.checks ?? [{ rule: "salary matching", note: "both sides within band" }];
  const rows = [
    { side: "team_a", team: "DAL", outgoing: 19813044, players: ["P.J. Washington"], payroll: 183593937, allowed_incoming: 28909044, match_rule: "standard TPE matching: 100% of outgoing salary plus applicable cushion", hard_cap: "", over_apron1: false, over_apron2: false, tpe_creation: { amount: 313044, condition: "would generate only if this construction is executed as a non-simultaneous trade" }, legal, issues },
    { side: "team_b", team: "TOR", outgoing: 19500000, players: ["Jakob Poeltl"], payroll: 201188888, allowed_incoming: 28596000, match_rule: "outgoing salary plus $9.096M (below the first apron)", hard_cap: "first apron", over_apron1: false, over_apron2: false, legal, issues }
  ];
  const source = makeSourceRecord("trade-src", { rows, tool: "get_trade_check", meta: { season: "2026-27", source: "fixture-cap" } });
  source.response.structuredContent.legal = legal;
  source.response.structuredContent.issues = issues;
  source.response.structuredContent.checks = checks;
  source.response.structuredContent.verdict = attachVerdict(source.response.structuredContent, "get_trade_check").verdict;
  return source;
}

function tradeCheckDictSource() {
  const rows = {
    team_a: { team: "DAL", out: 19813044, players: ["P.J. Washington"], payroll: 183593937, allowed_in: 28909044, match_rule: "standard TPE matching", hard_cap: "", tpe_creation: { amount: 313044, condition: "non-simultaneous" } },
    team_b: { team: "TOR", out: 19500000, players: ["Jakob Poeltl"], payroll: 201188888, allowed_in: 28596000, match_rule: "outgoing plus $9.096M", hard_cap: "first apron" },
    legal: true, issues: [], checks: [{ rule: "salary matching", note: "fits" }]
  };
  const source = makeSourceRecord("trade-dict-src", { rows, tool: "get_trade_check", meta: { season: "2026-27", source: "fixture-cap" } });
  source.response.structuredContent.verdict = attachVerdict(source.response.structuredContent, "get_trade_check").verdict;
  return source;
}

function tradeLegalitySource() {
  const rows = [
    { team: "DAL", payroll_before: 183593937, payroll_after: 179322417, outgoing: 34270627, incoming: 30000000, players_out: ["Daniel Gafford", "Santi Aldama"], players_in: ["Jalen Johnson"], picks_out: [{ year: 2028, round: 1, protection: "top-3" }, { year: 2029, round: 2, swap: true }], allowed_incoming: 43522627, match_rule: "outgoing plus $9.096M", matching_ok: true, aggregates: true, hard_cap: "second apron", tpe_creation: { amount: 4270627, condition: "non-simultaneous only" } },
    { team: "ATL", payroll_before: 150000000, payroll_after: 154270627, outgoing: 30000000, incoming: 34270627, players_out: ["Jalen Johnson"], players_in: ["Daniel Gafford", "Santi Aldama"], allowed_incoming: 40000000, match_rule: "cap room", matching_ok: true, hard_cap: "first apron" }
  ];
  const source = makeSourceRecord("legality-src", { rows, tool: "get_trade_legality", meta: { season: "2026-27", cap_lines: { cap: 164961000, tax: 200428000, apron1: 209015000, apron2: 221686000 }, cap_lines_source: "silver_cap_room", cap_lines_projected: true } });
  source.response.structuredContent.legal = true;
  source.response.structuredContent.issues = [];
  source.response.structuredContent.checks = [{ rule: "salary matching", note: "fits" }];
  source.response.structuredContent.verdict = attachVerdict(source.response.structuredContent, "get_trade_legality").verdict;
  return source;
}

test("trade_verdict resolves the evaluator verdict, never model-written outcomes", () => {
  const source = tradeCheckSource();
  const input = { kind: "trade_verdict", title: "Washington-for-Poeltl works", ref: "trade-src" };
  const original = structuredClone(input);
  const result = validateAnswerSubmission({ blocks: [{ text: "Fixture" }], artifacts: [input] }, ref => ref === source.ref ? source : undefined);
  const verdict = result.artifacts[0];
  assert.equal(verdict.kind, "trade_verdict");
  assert.equal(verdict.legal, true);
  assert.equal(verdict.evaluationTool, "get_trade_check");
  assert.equal(verdict.teams.length, 2);
  const [dal, tor] = verdict.teams;
  assert.equal(dal.team, "DAL");
  assert.deepEqual(dal.playersOut, ["P.J. Washington"]);
  assert.deepEqual(dal.playersIn, ["Jakob Poeltl"]);
  assert.equal(dal.outgoing, 19813044);
  assert.equal(dal.incoming, 19500000);
  assert.equal(dal.tpeCreation.amount, 313044);
  assert.equal(tor.team, "TOR");
  assert.equal(tor.hardCap, "first apron");
  assert.equal(verdict.checks[0].rule, "salary matching");
  assert.equal(verdict.provenance.season, "2026-27");
  assert.equal(verdict.sourceRef, "trade-src");
  assert.deepEqual(input, original);
});

test("trade_verdict still resolves the legacy dict-shaped rows", () => {
  const source = tradeCheckDictSource();
  const result = validateAnswerSubmission({ blocks: [{ text: "Fixture" }], artifacts: [{ kind: "trade_verdict", title: "Legacy", ref: "trade-dict-src" }] }, () => source);
  const verdict = result.artifacts[0];
  assert.equal(verdict.legal, true);
  assert.equal(verdict.teams.length, 2);
  assert.equal(verdict.teams[0].team, "DAL");
  assert.deepEqual(verdict.teams[0].playersOut, ["P.J. Washington"]);
  assert.equal(verdict.teams[0].outgoing, 19813044);
  assert.equal(verdict.teams[0].tpeCreation.amount, 313044);
});

test("trade_verdict resolves the multi-team get_trade_legality shape", () => {
  const source = tradeLegalitySource();
  const result = validateAnswerSubmission({ blocks: [{ text: "Fixture" }], artifacts: [{ kind: "trade_verdict", title: "Aggregation works", ref: "legality-src" }] }, () => source);
  const verdict = result.artifacts[0];
  assert.equal(verdict.legal, true);
  assert.equal(verdict.teams.length, 2);
  assert.equal(verdict.teams[0].payrollAfter, 179322417);
  assert.equal(verdict.teams[0].aggregates, true);
  assert.equal(verdict.teams[0].tpeCreation.amount, 4270627);
  assert.deepEqual(verdict.teams[0].picksOut, [{ year: 2028, round: 1, protection: "top-3" }, { year: 2029, round: 2, swap: true }]);
  assert.equal(verdict.teams[1].picksOut, undefined);
  assert.equal(verdict.teams[1].hardCap, "first apron");
  assert.deepEqual(verdict.decisiveMargin, { team: "ATL", rule: "salary matching", incoming: 34270627, allowedIncoming: 40000000, margin: 5729373 });
});

test("trade_verdict resolves exact cap lines, hard-cap chain and decisive dollar margin", () => {
  const rows = [
    {
      team: "LAL", payroll_before: 201332759, payroll_after: 209989325,
      outgoing: 49800000, outgoing_matching: 49800000, incoming: 58456566,
      players_out: ["Luka Doncic"], players_in: ["Giannis Antetokounmpo"],
      outgoing_player_rows: [{ player: "Luka Doncic", salary: 49800000 }],
      incoming_player_rows: [{ player: "Giannis Antetokounmpo", salary: 58456566 }],
      allowed_incoming: 49800000, match_rule: "100% (above the first apron)", matching_ok: false,
      hard_cap: "first apron", hard_cap_causes: { "first apron": ["expanded salary matching"] },
      hard_cap_violations: ["first apron"], expanded_required: true
    },
    {
      team: "MIA", payroll_before: 206935956, payroll_after: 198279390,
      outgoing: 58456566, incoming: 49800000,
      players_out: ["Giannis Antetokounmpo"], players_in: ["Luka Doncic"],
      outgoing_player_rows: [{ player: "Giannis Antetokounmpo", salary: 58456566 }],
      incoming_player_rows: [{ player: "Luka Doncic", salary: 49800000 }],
      allowed_incoming: 73320707, match_rule: "standard TPE matching: 100% of outgoing salary plus applicable cushion", matching_ok: true,
      hard_cap: ""
    }
  ];
  const meta = { season: "2026-27", cap_lines: { cap: 164961000, tax: 200428000, apron1: 209015000, apron2: 221686000 }, cap_lines_source: "silver_cap_history", cap_lines_projected: false };
  const source = makeSourceRecord("luka-giannis-src", { rows, tool: "get_trade_legality", meta });
  source.response.structuredContent.legal = false;
  source.response.structuredContent.issues = ["LAL cannot use expanded salary matching because post-trade payroll proxy ($209,989,325) would exceed the first apron ($209,015,000); the transaction is prohibited"];
  source.response.structuredContent.verdict = attachVerdict(source.response.structuredContent, "get_trade_legality").verdict;
  const result = validateAnswerSubmission({ blocks: [{ text: "Fixture" }], artifacts: [{ kind: "trade_verdict", title: "Luka-for-Giannis fails", ref: "luka-giannis-src" }] }, () => source);
  const verdict = result.artifacts[0];
  assert.equal(verdict.legal, false);
  assert.deepEqual(verdict.capLines, { cap: 164961000, tax: 200428000, apron1: 209015000, apron2: 221686000, source: "silver_cap_history", projected: false, season: "2026-27" });
  const lal = verdict.teams.find(team => team.team === "LAL");
  assert.equal(lal.apron1Room, -974325);
  assert.equal(lal.matchingMargin, -8656566);
  assert.deepEqual(lal.playersOutDetail, [{ player: "Luka Doncic", salary: 49800000 }]);
  assert.deepEqual(lal.playersInDetail, [{ player: "Giannis Antetokounmpo", salary: 58456566 }]);
  assert.deepEqual(lal.hardCapLines, [{ apron: "first apron", amount: 209015000, room: -974325, violated: true, causes: ["expanded salary matching"] }]);
  assert.deepEqual(verdict.decisiveMargin, { team: "LAL", rule: "first apron hard cap", payrollAfter: 209989325, line: 209015000, margin: -974325, causes: ["expanded salary matching"] });
});

test("trade_verdict derives the same kill-shot margin from two-team check rows", () => {
  const rows = {
    team_a: {
      team: "LAL", out: 49800000, players: ["Luka Doncic"], payroll: 201332759, payroll_after: 209989325,
      outgoing_player_rows: [{ player: "Luka Doncic", salary: 49800000 }],
      incoming_player_rows: [{ player: "Giannis Antetokounmpo", salary: 58456566 }],
      allowed_in: 49800000, match_rule: "100% (above the first apron)", hard_cap: "first apron",
      hard_cap_causes: { "first apron": ["expanded salary matching"] }, hard_cap_violations: ["first apron"],
      expanded_required: true, over_apron1: true, over_apron2: false
    },
    team_b: {
      team: "MIA", out: 58456566, players: ["Giannis Antetokounmpo"], payroll: 206935956, payroll_after: 198279390,
      outgoing_player_rows: [{ player: "Giannis Antetokounmpo", salary: 58456566 }],
      incoming_player_rows: [{ player: "Luka Doncic", salary: 49800000 }],
      allowed_in: 73320707, match_rule: "standard TPE matching: 100% of outgoing salary plus applicable cushion", hard_cap: "",
      expanded_required: false, over_apron1: false, over_apron2: false
    },
    legal: false,
    issues: ["LAL cannot use the Expanded Traded Player Exception because post-trade payroll proxy ($209,989,325) would exceed the first apron ($209,015,000); the transaction is prohibited"],
    checks: [{ rule: "salary matching", note: "LAL 100% (above the first apron)" }]
  };
  const meta = { season: "2026-27", cap_lines: { cap: 164961000, tax: 200428000, apron1: 209015000, apron2: 221686000 }, cap_lines_source: "silver_cap_history", cap_lines_projected: false };
  const source = makeSourceRecord("check-luka-src", { rows, tool: "get_trade_check", meta });
  source.response.structuredContent.verdict = attachVerdict(source.response.structuredContent, "get_trade_check").verdict;
  const result = validateAnswerSubmission({ blocks: [{ text: "Fixture" }], artifacts: [{ kind: "trade_verdict", title: "Luka-for-Giannis fails", ref: "check-luka-src" }] }, () => source);
  const verdict = result.artifacts[0];
  const lal = verdict.teams.find(team => team.team === "LAL");
  assert.equal(lal.payrollAfter, 209989325);
  assert.equal(lal.apron1Room, -974325);
  assert.deepEqual(lal.playersOutDetail, [{ player: "Luka Doncic", salary: 49800000 }]);
  assert.deepEqual(lal.playersInDetail, [{ player: "Giannis Antetokounmpo", salary: 58456566 }]);
  assert.deepEqual(lal.hardCapLines, [{ apron: "first apron", amount: 209015000, room: -974325, violated: true, causes: ["expanded salary matching"] }]);
  assert.deepEqual(verdict.decisiveMargin, { team: "LAL", rule: "first apron hard cap", payrollAfter: 209989325, line: 209015000, margin: -974325, causes: ["expanded salary matching"] });
});

test("trade_verdict rejects illegal verdicts structure intact, not silently legal", () => {
  const source = tradeCheckSource({ legal: false, issues: ["CHA takes back too much"] });
  const result = validateAnswerSubmission({ blocks: [{ text: "Fixture" }], artifacts: [{ kind: "trade_verdict", title: " Booker-for-Allen fails ", ref: "trade-src" }] }, () => source);
  const verdict = result.artifacts[0];
  assert.equal(verdict.legal, false);
  assert.deepEqual(verdict.issues, ["CHA takes back too much"]);
});

test("trade_verdict gate: rejects unknown refs, non-evaluation tools, forged outcomes and malformed sources", () => {
  const source = tradeCheckSource();
  const input = { kind: "trade_verdict", title: "x", ref: "trade-src" };
  assert.throws(() => validateAnswerSubmission({ blocks: [{ text: "Fixture" }], artifacts: [input] }, () => undefined), /not part of this run/);
  const wrongTool = makeSourceRecord("sql-src", { rows: [{ legal: true }], tool: "sql_exec" });
  assert.throws(() => validateAnswerSubmission({ blocks: [{ text: "Fixture" }], artifacts: [{ kind: "trade_verdict", title: "x", ref: "sql-src" }] }, () => wrongTool), /not a trade evaluation/);
  for (const forged of [
    { ...input, legal: true },
    { ...input, teams: [] },
    { ...input, issues: ["invented"] },
    { ...input, outcome: "legal" },
    { kind: "trade_verdict", ref: "trade-src" },
    { kind: "trade_verdict", title: "x" },
  ]) assert.throws(() => validateAnswerSubmission({ blocks: [{ text: "Fixture" }], artifacts: [forged] }, () => source));
  const missingStructure = makeSourceRecord("bare-src", { rows: [{ a: 1 }], tool: "get_trade_check" });
  assert.throws(() => validateAnswerSubmission({ blocks: [{ text: "Fixture" }], artifacts: [{ kind: "trade_verdict", title: "x", ref: "bare-src" }] }, () => missingStructure), /verdict structure/);
  const errored = tradeCheckSource();
  errored.response.isError = true;
  assert.throws(() => validateAnswerSubmission({ blocks: [{ text: "Fixture" }], artifacts: [input] }, () => errored), /errored/);
});

test("resolveSalvagedArtifacts resolves ref-only verdicts against run sources", () => {
  const source = tradeCheckSource();
  const sourceMap = new Map([[source.ref, source]]);
  const raw = [
    { kind: "trade_verdict", title: "Washington-for-Poeltl works", ref: "trade-src" },
    { kind: "table", title: "Numbers", columns: [{ key: "a", label: "A" }], rows: [["x"]] }
  ];
  const { artifacts, dropped } = resolveSalvagedArtifacts(raw, ref => sourceMap.get(ref), [...sourceMap.keys()]);
  assert.equal(dropped, 0);
  assert.equal(artifacts.length, 2);
  const verdict = artifacts[0];
  assert.equal(verdict.kind, "trade_verdict");
  assert.equal(verdict.legal, true);
  assert.equal(verdict.teams.length, 2);
  assert.equal(verdict.teams[0].team, "DAL");
  assert.deepEqual(verdict.teams[0].playersOut, ["P.J. Washington"]);
  assert.equal(artifacts[1].kind, "table", "self-contained artifacts survive untouched");
});

function capScenarioSource(overrides = {}) {
  const summary = {
    team: "MEM", season: "2031-32",
    payroll_before: 140089456, payroll_after: 152089456, delta: 12000000,
    team_salary_before: 140089456, team_salary_after: 152089456, team_salary_unit: "usd_dollars",
    cap_holds_before: 0, cap_holds_after: 0, roster_charges_before: 0, roster_charges_after: 0,
    cap_room: 85763787, cap_room_before: 97763787, committed_payroll_cap_room: 85763787,
    tax_room: 136902789, room_apron1: 149284175, room_apron2: 167554181,
    over_tax: false, over_apron1: false, over_apron2: false, hard_cap: "",
    roster_before: 16, roster_after: 17,
    ...(overrides.summary ?? {})
  };
  const rows = [
    { step: 0, kind: "payroll", detail: "MEM committed payroll", delta: 0, payroll: 140089456 },
    { step: 1, kind: "signing", detail: "sign Nikola Vucevic", delta: 12000000, payroll: 152089456 },
    { step: 2, kind: "post_move", detail: "post-move payroll", delta: 0, payroll: 152089456 }
  ];
  const source = makeSourceRecord("cap-src", { rows, tool: "get_cap_scenario", meta: { season: "2031-32", source: "fixture-cap" } });
  source.response.structuredContent.summary = summary;
  source.response.structuredContent.issues = overrides.issues ?? ["roster would be 17 players - must trim to 15"];
  source.response.structuredContent.restrictions = [
    { threshold: "second apron", status: "trigger", rule: "aggregating salaries, sending cash, or using a sign-and-trade generated exception in a deal hard-caps the team at the second apron" },
    { threshold: "first apron", status: "trigger", rule: "acquiring a sign-and-traded player hard-caps the team at the first apron" }
  ];
  return source;
}

test("cap_summary resolves the evaluator cap position, never model-written numbers", () => {
  const source = capScenarioSource();
  const input = { kind: "cap_summary", title: "Vucevic signing fits with room to spare", ref: "cap-src" };
  const original = structuredClone(input);
  const result = validateAnswerSubmission({ blocks: [{ text: "Fixture" }], artifacts: [input] }, ref => ref === source.ref ? source : undefined);
  const card = result.artifacts[0];
  assert.equal(card.kind, "cap_summary");
  assert.equal(card.team, "MEM");
  assert.equal(card.season, "2031-32");
  assert.equal(card.payrollBefore, 140089456);
  assert.equal(card.payrollAfter, 152089456);
  assert.equal(card.delta, 12000000);
  assert.equal(card.capRoom, 85763787);
  assert.equal(card.capRoomBefore, 97763787);
  assert.equal(card.roomApron1, 149284175);
  assert.equal(card.roomApron2, 167554181);
  assert.equal(card.taxRoom, 136902789);
  assert.equal(card.rosterBefore, 16);
  assert.equal(card.rosterAfter, 17);
  assert.equal(card.overTax, undefined);
  assert.equal(card.hardCap, undefined);
  assert.deepEqual(card.issues, ["roster would be 17 players - must trim to 15"]);
  assert.equal(card.steps.length, 3);
  assert.equal(card.steps[1].detail, "sign Nikola Vucevic");
  assert.equal(card.steps[1].delta, 12000000);
  assert.equal(card.restrictions.length, 2);
  assert.equal(card.evaluationTool, "get_cap_scenario");
  assert.equal(card.sourceRef, "cap-src");
  assert.equal(card.provenance.season, "2031-32");
  assert.deepEqual(input, original);
});

test("cap_summary surfaces apron flags and hard-cap when the evaluator sets them", () => {
  const source = capScenarioSource({ summary: { over_apron1: true, over_tax: true, hard_cap: "first apron" } });
  const result = validateAnswerSubmission({ blocks: [{ text: "Fixture" }], artifacts: [{ kind: "cap_summary", title: "Tight", ref: "cap-src" }] }, () => source);
  const card = result.artifacts[0];
  assert.equal(card.overApron1, true);
  assert.equal(card.overTax, true);
  assert.equal(card.hardCap, "first apron");
  assert.equal(card.overApron2, undefined);
});

test("cap_summary gate: rejects unknown refs, non-evaluation tools, forged numbers and malformed sources", () => {
  const source = capScenarioSource();
  const input = { kind: "cap_summary", title: "x", ref: "cap-src" };
  assert.throws(() => validateAnswerSubmission({ blocks: [{ text: "Fixture" }], artifacts: [input] }, () => undefined), /not part of this run/);
  const wrongTool = makeSourceRecord("sql-src", { rows: [{ payroll: 1 }], tool: "sql_exec" });
  assert.throws(() => validateAnswerSubmission({ blocks: [{ text: "Fixture" }], artifacts: [{ kind: "cap_summary", title: "x", ref: "sql-src" }] }, () => wrongTool), /not a cap scenario evaluation/);
  for (const forged of [
    { ...input, payrollAfter: 1 },
    { ...input, capRoom: 2 },
    { ...input, overApron1: true },
    { ...input, issues: ["invented"] },
    { kind: "cap_summary", ref: "cap-src" },
    { kind: "cap_summary", title: "x" },
  ]) assert.throws(() => validateAnswerSubmission({ blocks: [{ text: "Fixture" }], artifacts: [forged] }, () => source));
  const bare = makeSourceRecord("bare-cap-src", { rows: [{ a: 1 }], tool: "get_cap_scenario" });
  assert.throws(() => validateAnswerSubmission({ blocks: [{ text: "Fixture" }], artifacts: [{ kind: "cap_summary", title: "x", ref: "bare-cap-src" }] }, () => bare), /summary structure/);
  const errored = capScenarioSource();
  errored.response.isError = true;
  assert.throws(() => validateAnswerSubmission({ blocks: [{ text: "Fixture" }], artifacts: [input] }, () => errored), /errored/);
});

test("resolveSalvagedArtifacts drops unresolvable ref artifacts instead of emitting raw refs", () => {
  const sourceMap = new Map();
  const raw = [
    { kind: "trade_verdict", title: "x", ref: "missing-src" },
    { kind: "player_card", title: "y", ref: "missing-src", row: 0, nameColumn: "player", metrics: [{ column: "pts", label: "PTS" }] },
    { kind: "table", title: "Numbers", columns: [{ key: "a", label: "A" }], rows: [["x"]] }
  ];
  const { artifacts, dropped } = resolveSalvagedArtifacts(raw, ref => sourceMap.get(ref), []);
  assert.equal(dropped, 2);
  assert.equal(artifacts.length, 1);
  assert.equal(artifacts[0].kind, "table");
  assert.ok(!artifacts.some(a => a.kind === "trade_verdict"), "no raw ref-only verdict survives salvage");
});

test("extractNarratedSubmissionPayload recovers a narrated submit_answer call", async () => {
  const { extractNarratedSubmissionPayload } = await import("./dist/submit-tool.js");
  const narrated = '**submit_answer call**\n\n```json\n{\n  "blocks": [\n    {\n      "text": "Apron audit for 2027-28: two teams sit over the projected first apron."\n    }\n  ],\n  "artifacts": [],\n  "omitted": ["league-wide cap room chart"]\n}\n```';
  const payload = extractNarratedSubmissionPayload(narrated);
  assert.ok(payload, "fenced narrated payload recovered");
  assert.equal(payload.blocks.length, 1);
  assert.equal(payload.omitted.length, 1);
});

test("extractNarratedSubmissionPayload recovers a bare-json narration with trailing prose", async () => {
  const { extractNarratedSubmissionPayload } = await import("./dist/submit-tool.js");
  const narrated = '{\n  "blocks": [\n    {\n      "text": "Cap room audit answer text."\n    }\n  ]\n}\n\nThat is my submission.';
  const payload = extractNarratedSubmissionPayload(narrated);
  assert.ok(payload, "bare json payload with trailing prose recovered");
  assert.equal(payload.blocks[0].text, "Cap room audit answer text.");
});

test("extractNarratedSubmissionPayload recovers an object-missing lineup payload shape", async () => {
  const { extractNarratedSubmissionPayload } = await import("./dist/submit-tool.js");
  const narrated = '[{"text":"The Lakers most-used lineup is their closing five."}], "artifacts":[{"kind":"table","title":"Lakers lineup ratings","columns":[{"key":"lineup","label":"Lineup"},{"key":"net","label":"Net rating","numeric":true}],"rows":[{"lineup":"Five","net":25.0}]}]';
  const payload = extractNarratedSubmissionPayload(narrated);
  assert.ok(payload, "malformed object wrapper recovered");
  assert.equal(payload.blocks[0].text, "The Lakers most-used lineup is their closing five.");
  assert.equal(payload.artifacts.length, 1);
});

test("extractNarratedSubmissionPayload returns undefined for plain prose or malformed json", async () => {
  const { extractNarratedSubmissionPayload } = await import("./dist/submit-tool.js");
  assert.equal(extractNarratedSubmissionPayload("The answer is purely narrative prose with no json at all."), undefined);
  assert.equal(extractNarratedSubmissionPayload('{ "blocks": [ { "text": "unterminated'), undefined);
  assert.equal(extractNarratedSubmissionPayload('{"notblocks": []}'), undefined);
});

test("byte-identical resubmission short-circuits with a slim rejection", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "analyst-idem-submit-"));
  const agentDir = join(cwd, "agent");
  await mkdir(agentDir, { recursive: true });

  const runtime = await ModelRuntime.create({
    authPath: join(agentDir, "auth.json"),
    modelsPath: null,
    allowModelNetwork: false,
    refreshOnCreate: false,
  });

  const bridgeResults = new Map();
  const fakeSqlExec = {
    name: "sql_exec",
    label: "SQL",
    description: "Run SQL",
    parameters: { type: "object", properties: {} },
    async execute(callId) {
      const record = makeSourceRecord("fake-ev-1", { rows: [{ player: "Giannis", ts_pct: 41.2 }] });
      bridgeResults.set(record.ref, record);
      return sourceResult(record);
    },
  };

  let execRequests = 0;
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
      let msg;
      const code = execRequests === 1
        ? `await tools.sql_exec({ sql: "select 1", intent: "probe" }); await tools.submit_answer({ blocks: [{ text: "Giannis leads at 99.9 percent, a figure supported by nothing." }], omitted: [] }); return { done: true };`
        : `await tools.submit_answer({ blocks: [{ text: "Giannis leads at 99.9 percent, a figure supported by nothing." }], omitted: [] }); return { done: true };`;
      if (execRequests <= 4) {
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

  const mockBridge = { tools: [fakeSqlExec], results: bridgeResults, pid: 12345, close: async () => {} };
  const pi = createPiExecution({
    resolveRuntime: async () => ({ runtime, model: runtime.getModel("fixture", "fixture") }),
    connectTools: async () => mockBridge,
  });

  const events = [];
  for await (const event of pi.stream({
    q: "Rank the top guards by ts% in 2024-25",
    history: [],
    model: "fixture:fixture",
    sources: [],
    cwd,
    agentDir,
    bridge: { python: "fake", cwd, env: {} },
  })) {
    events.push(event);
  }

  const failures = events.filter((e) => e.type === "tool_result" && e.name === "submit_answer_audit" && e.status === "fail");
  assert.ok(failures.length >= 2, `expected at least 2 audit rejections, saw ${failures.length}`);
  assert.equal(String(failures[0].error).includes("identical_resubmission"), false,
    "the first rejection runs the full audit with the gap list");
  const resubmissionFailures = failures.slice(1).filter((e) => !String(e.error).includes("fatal_terminal_gaps"));
  assert.ok(resubmissionFailures.length >= 1, `expected at least one byte-identical resubmission rejection, saw ${JSON.stringify(failures.map(e => e.error))}`);
  assert.ok(resubmissionFailures.every((e) => String(e.error).includes("identical_resubmission")),
    "every byte-identical resubmission after the first rejection must short-circuit slim instead of re-injecting the full gap payload");
  assert.ok(!resubmissionFailures.some((e) => String(e.error).includes("unsupported_claims")),
    "the slim path must not re-inject the full gaps payload already in context");

  await rm(cwd, { recursive: true, force: true });
});

test("validateAnswerSubmission coerces string blocks into text blocks", () => {
  const submission = {
    blocks: [
      "First analysis paragraph with the answer.",
      { text: "Second block already shaped.", anchors: [] },
    ],
  };
  const validated = validateAnswerSubmission(submission, () => undefined);
  assert.equal(validated.blocks.length, 2);
  assert.equal(validated.blocks[0].text, "First analysis paragraph with the answer.");
  assert.equal(validated.blocks[1].text, "Second block already shaped.");
});

test("submit_answer tool accepts string blocks through the input schema", async () => {
  let accepted = null;
  const tool = createSubmitAnswerTool(() => [], submission => { accepted = submission; });
  const result = await tool.execute("call-1", { blocks: ["The whole answer in one string block."] });
  assert.match(result.content[0].text, /Answer submitted with 1 block/);
  assert.equal(accepted.blocks[0].text, "The whole answer in one string block.");
});

async function runAuditSequence({ rows, submissions, question = "What happened in the second half?" }) {
  const cwd = await mkdtemp(join(tmpdir(), "pi-audit-econ-"));
  const agentDir = join(cwd, "agent");
  await mkdir(agentDir, { recursive: true });
  const runtime = await ModelRuntime.create({
    authPath: join(agentDir, "auth.json"),
    modelsPath: null,
    allowModelNetwork: false,
    refreshOnCreate: false,
  });
  let execRequests = 0;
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
    streamSimple(model) {
      execRequests++;
      const submission = submissions[execRequests - 1];
      const msg = submission
        ? { role: "assistant", api: model.api, provider: model.provider, model: model.id, content: [{ type: "toolCall", id: "audit-call-" + execRequests, name: "submit_answer", arguments: submission }], stopReason: "toolUse", timestamp: Date.now(), usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } }
        : { role: "assistant", api: model.api, provider: model.provider, model: model.id, content: [{ type: "text", text: "Done." }], stopReason: "stop", timestamp: Date.now(), usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } };
      const stream = createAssistantMessageEventStream();
      stream.push({ type: "done", reason: submission ? "toolUse" : "stop", message: msg });
      stream.end();
      return stream;
    },
  });
  const record = makeSourceRecord("audit-ev-1", { rows });
  const mockBridge = { tools: [], results: new Map([[record.ref, record]]), pid: 12345, close: async () => {} };
  const pi = createPiExecution({
    resolveRuntime: async () => ({ runtime, model: runtime.getModel("fixture", "fixture") }),
    connectTools: async () => mockBridge,
  });
  const events = [];
  for await (const event of pi.stream({
    q: question,
    history: [],
    model: "fixture:fixture",
    sources: [],
    cwd,
    agentDir,
    bridge: { python: "fake", cwd, env: {} },
  })) {
    events.push(event);
  }
  await rm(cwd, { recursive: true, force: true });
  return { events, execRequests };
}

function auditResults(events, status) {
  return events.filter((e) => e.type === "tool_result" && e.name === "submit_answer_audit" && e.status === status);
}

test("audit economy helpers normalize volatile context and classify presentation-only gaps", () => {
  const first = {
    missing_in_artifacts: ["359 — prose-stated figure missing near one context"],
    unsupported_claims: ["45.3% | deficit:not-in-tool-results | fix:drop-claim — first wording"],
    artifact_payload_shape: "derived feedback",
  };
  const second = {
    missing_in_artifacts: ["359 — prose-stated figure missing near different context"],
    unsupported_claims: ["45.3% | deficit:not-in-tool-results | fix:drop-claim — changed wording"],
    artifact_payload_shape: "different derived feedback",
  };
  assert.equal(auditGapSignature(first), auditGapSignature(second));
  assert.equal(packagingOnlyAuditGaps({ missing_in_artifacts: ["359"], artifact_payload_shape: "shape" }), true);
  assert.equal(packagingOnlyAuditGaps({ missing_in_artifacts: ["359"], unsupported_claims: ["45.3%"] }), false);
  const disclosure = auditGapDisclosure(first, "test reason");
  assert.ok(disclosure.includes("audit disclosure (test reason)"));
  assert.ok(disclosure.includes("prose figure(s) not mirrored"));
  const submission = { omitted: ["existing gap"] };
  appendAuditGapDisclosure(submission, first, "test reason");
  assert.equal(submission.omitted.length, 2);
  assert.equal(submission.host_notes.length, 1);
  appendAuditGapDisclosure(submission, first, "test reason");
  assert.equal(submission.omitted.length, 2, "disclosure insertion is idempotent");
});

test("createPiExecution bounds presentation-only audit churn to one repair and discloses the residual", async () => {
  const artifact = { kind: "table", title: "TS leaders", columns: [{ key: "player", label: "Player" }, { key: "ts", label: "TS%", numeric: true }], rows: [{ player: "Giannis", ts: 41.2 }] };
  const { events } = await runAuditSequence({
    rows: [{ player: "Giannis", ts: 41.2, fga: 359, gp: 35 }],
    question: "How did Giannis shoot?",
    submissions: [
      { blocks: [{ text: "Giannis posted 41.2% true shooting across 359 attempts." }], artifacts: [artifact] },
      { blocks: [{ text: "Giannis posted 41.2% true shooting across 359 attempts in 35 games." }], artifacts: [artifact] },
    ],
  });
  const failures = auditResults(events, "fail");
  assert.equal(failures.length, 1, JSON.stringify(failures.map((e) => e.error)));
  const accepted = auditResults(events, "ok").find((e) => String(e.result).includes("artifact packaging gaps survived"));
  assert.ok(accepted, JSON.stringify(events.filter((e) => e.type === "tool_result" && e.name === "submit_answer_audit")));
  const answer = events.find((e) => e.type === "answer");
  assert.ok(answer?.submission?.omitted?.some((item) => item.includes("audit disclosure (artifact packaging gaps survived one repair)")), JSON.stringify(answer?.submission?.omitted));
});

test("createPiExecution never accepts a stalled unsupported-figure repair", async () => {
  const { events } = await runAuditSequence({
    rows: [{ rating: 30.5 }],
    submissions: [
      { blocks: [{ text: "Efficiency dropped 45.3% in the second half." }] },
      { blocks: [{ text: "Efficiency fell 45.3% after halftime." }] },
    ],
  });
  const failures = auditResults(events, "fail");
  assert.equal(failures.length, 2, JSON.stringify(failures.map((e) => e.error)));
  assert.ok(String(failures[0].error).includes("replace the figure; delete it only when the ask does not need it"), String(failures[0].error));
  assert.equal(auditResults(events, "ok").length, 0, "fatal correctness gaps never receive stalled-repair leniency");
  const answer = events.find((e) => e.type === "answer");
  if (answer) assert.ok(!answer.text.includes("45.3%"), "the fabricated figure never ships");
});

test("createPiExecution never exhausts the repair budget into unsupported-figure acceptance", async () => {
  const { events } = await runAuditSequence({
    rows: [{ rating: 30.5 }],
    submissions: [
      { blocks: [{ text: "Efficiency dropped 45.3% in the second half." }] },
      { blocks: [{ text: "Efficiency dropped 46.3% in the second half." }] },
      { blocks: [{ text: "Efficiency dropped 47.3% in the second half." }] },
    ],
  });
  const failures = auditResults(events, "fail");
  assert.equal(failures.length, 3, JSON.stringify(failures.map((e) => e.error)));
  assert.equal(auditResults(events, "ok").length, 0, "fatal correctness gaps never receive cap leniency");
  const answer = events.find((e) => e.type === "answer");
  if (answer) {
    assert.ok(!answer.text.includes("45.3%"), "unsupported figures never ship after the audit cap");
    assert.ok(!answer.text.includes("46.3%"), "unsupported figures never ship after the audit cap");
    assert.ok(!answer.text.includes("47.3%"), "unsupported figures never ship after the audit cap");
  }
});

test("audit circuit breaker accepts with disclosure after three fatal rejections", () => {
  const source = makeSourceRecord("breaker-evidence", { rows: [{ rating: 30.5 }] });
  const events = [];
  const preAudit = createSubmissionPreAudit({
    state: createSubmissionAuditState(),
    recordSubmitAttempt: () => {},
    emit: event => events.push(event),
    start: { q: "What happened in the second half?", history: [], model: "fixture:fixture", sources: [], runTimeoutMs: 100000 },
    contextSources: () => [source],
    toolArgsText: [],
    consultedTables: new Set(),
    hasCompileContext: false,
    deliverableCoveredByCompile: () => false,
    dataToolCalls: () => 1,
    connectedResultCount: () => 1,
    startedAt: Date.now() - 900,
    setLastRejected: () => {},
    fastPathFacts: () => undefined,
  });
  const figures = ["45.3%", "46.3%", "47.3%", "48.3%"];
  const submissions = figures.map(figure => ({ blocks: [{ text: `Efficiency fell ${figure} after halftime.` }], artifacts: [] }));
  const first = preAudit(submissions[0]);
  const second = preAudit(submissions[1]);
  const third = preAudit(submissions[2]);
  assert.ok(first && second && third, "the first three fatal submissions still reject");
  const fourth = preAudit(submissions[3]);
  assert.equal(fourth, null, "the fourth submission is accepted by the circuit breaker");
  const accepted = events.filter(event => event.type === "tool_result" && event.name === "submit_answer_audit" && event.status === "ok");
  assert.equal(accepted.length, 1, "exactly one breaker acceptance event");
  assert.ok(String(accepted[0].result || "").includes("circuit breaker"), "breaker acceptance is disclosed in the audit event");
  const failed = events.filter(event => event.type === "tool_result" && event.name === "submit_answer_audit" && event.status === "fail");
  assert.equal(failed.length, 3, "three rejection events precede the breaker");
  assert.ok((submissions[3].omitted ?? []).some(item => item.includes("circuit breaker")), "the breaker disclosure lands in omitted");
});

test("leaderframe conflicts reject as fatal correctness gaps even under late-budget leniency", () => {
  const rows = [
    { PLAYER: "Luka Doncic", TEAM: "LAL", GP: 17, PPG: 36.3 },
    { PLAYER: "Walker Kessler", TEAM: "LAL", GP: 18, PPG: 13.8 },
  ];
  const source = makeSourceRecord("leaderframe-evidence", { rows });
  source.args = { sql: "SELECT PLAYER, TEAM, GP, PPG FROM silver_player_season WHERE TEAM = 'LAL'" };
  const preAudit = createSubmissionPreAudit({
    state: createSubmissionAuditState(),
    recordSubmitAttempt: () => {},
    emit: () => {},
    start: { q: "Who leads the Lakers in scoring this season and what is their exact points per game?", history: [], model: "fixture:fixture", sources: [], runTimeoutMs: 1000 },
    contextSources: () => [source],
    toolArgsText: [],
    consultedTables: new Set(),
    hasCompileContext: false,
    deliverableCoveredByCompile: () => false,
    dataToolCalls: () => 1,
    connectedResultCount: () => 1,
    startedAt: Date.now() - 900,
    setLastRejected: () => {},
    fastPathFacts: () => undefined,
  });
  const rejection = preAudit({
    blocks: [{ text: "Walker Kessler leads the Lakers in scoring at 13.8 points per game, qualified on at least 20 games played." }],
    artifacts: [],
  });
  assert.ok(rejection);
  assert.match(rejection, /leaderframe_conflicts/);
  assert.match(rejection, /Luka Doncic/);
  assert.match(rejection, /fatal correctness gaps/);
});

test("validateAnswerSubmission hoists a fenced json artifact payload out of block text", () => {
  const scatterPayload = {
    kind: "scatter",
    title: "2025-26 USG% vs TS%",
    xLabel: "USG%",
    yLabel: "TS%",
    points: [
      { label: "Jalen Brunson", x: 28.4, y: 60.1 },
      { label: "Tyrese Maxey", x: 27.1, y: 59.2 },
    ],
  };
  const submission = {
    blocks: [
      { text: "The high-volume rotation breaks into clear efficiency quadrants.\n\n```json\n" + JSON.stringify(scatterPayload, null, 2) + "\n```\n\nBrunson leads the high-usage efficient group." },
    ],
  };
  const validated = validateAnswerSubmission(submission, () => undefined);
  assert.equal(validated.artifacts?.length, 1);
  assert.equal(validated.artifacts?.[0]?.kind, "scatter");
  assert.equal(validated.artifacts?.[0]?.points?.length, 2);
  const allText = validated.blocks.map(block => block.text).join("\n");
  assert.ok(!allText.includes("```json"), "the fence is stripped from the answer text");
  assert.ok(!allText.includes('"points"'), "the payload json does not survive in prose");
  assert.ok(allText.includes("Brunson leads"), "surrounding prose survives");
});

test("validateAnswerSubmission leaves non-artifact and invalid json fences in place", () => {
  const submission = {
    blocks: [
      { text: "Config example:\n\n```json\n{\"gp_min\": 50, \"mpg_min\": 24}\n```\n\nBroken example:\n\n```json\n{\"kind\": \"scatter\", broken\n```" },
    ],
  };
  const validated = validateAnswerSubmission(submission, () => undefined);
  const allText = validated.blocks.map(block => block.text).join("\n");
  assert.ok(allText.includes("gp_min"), "non-artifact json stays in prose");
  assert.ok(allText.includes("broken"), "invalid json stays in prose");
  assert.equal(validated.artifacts, undefined);
});

test("validateAnswerSubmission does not double a fenced artifact already in the artifacts array", () => {
  const chartPayload = {
    kind: "chart",
    title: "Boston net rating by month",
    series: [{ name: "net rating", values: [5.1, 7.2] }],
    xLabels: ["Nov", "Dec"],
  };
  const submission = {
    blocks: [{ text: "Boston improved month over month.\n\n```json\n" + JSON.stringify(chartPayload) + "\n```" }],
    artifacts: [chartPayload],
  };
  const validated = validateAnswerSubmission(submission, () => undefined);
  assert.equal(validated.artifacts?.filter(artifact => artifact.kind === "chart").length, 1);
});

test("validateAnswerSubmission hoists a fenced shot_chart and validates it through the normal pipeline", () => {
  const payload = {
    kind: "shot_chart",
    title: "Boston 2024-25 shot zones",
    zones: [
      { x: 0, y: 0, att: 120, pct: 64.2 },
      { x: 12, y: 5, att: 80, pct: 41.5 },
    ],
  };
  const submission = {
    blocks: [{ text: "Boston finished at the rim and struggled from the right wing.\n\n```json\n" + JSON.stringify(payload) + "\n```" }],
  };
  const validated = validateAnswerSubmission(submission, () => undefined);
  const shotChart = validated.artifacts?.find(artifact => artifact.kind === "shot_chart");
  assert.ok(shotChart, "shot_chart artifact hoisted");
  assert.equal(shotChart.zones.length, 2);
});

test("validateAnswerSubmission keeps a malformed fenced payload in the prose instead of hoisting", () => {
  const payload = { kind: "scatter", title: "Broken scatter" };
  const submission = {
    blocks: [{ text: "Some analysis prose survives.\n\n```json\n" + JSON.stringify(payload) + "\n```" }],
    artifacts: [{ kind: "table", title: "Data", columns: [{ key: "a", label: "A" }], rows: [{ a: 1 }] }],
  };
  const validated = validateAnswerSubmission(submission, () => undefined);
  assert.equal(validated.artifacts?.some(artifact => artifact.kind === "scatter"), false);
  const allText = validated.blocks.map(block => block.text).join("\n");
  assert.ok(allText.includes("Broken scatter"), "the malformed payload stays in the prose, preserving the pre-hoist behavior");
});

test("validateAnswerSubmission maps fenced line/bar kinds onto chart variants", () => {
  const payload = {
    kind: "line",
    title: "DET 2021-22 monthly eFG%",
    xLabels: ["2021-10", "2021-11", "2021-12"],
    series: [{ name: "eFG%", values: [46.4, 46.9, 49.2] }],
  };
  const submission = {
    blocks: [{ text: "Detroit's ball security improved monthly.\n\n```json\n" + JSON.stringify(payload) + "\n```" }],
  };
  const validated = validateAnswerSubmission(submission, () => undefined);
  const chart = validated.artifacts?.find(artifact => artifact.kind === "chart");
  assert.ok(chart, "line kind hoists as a chart");
  assert.equal(chart.variant, "line");
  assert.equal(chart.series.length, 1);
});

test("validateAnswerSubmission leaves a fenced line payload without series untouched", () => {
  const submission = {
    blocks: [{ text: "notes\n\n```json\n{\"kind\": \"line\", \"title\": \"no series here\"}\n```" }],
  };
  const validated = validateAnswerSubmission(submission, () => undefined);
  assert.equal(validated.artifacts, undefined);
  assert.ok(validated.blocks[0].text.includes("no series here"));
});

test("validateAnswerSubmission warns the model when a fenced payload fails validation", () => {
  const warnings = [];
  const payload = { kind: "scatter", title: "Missing everything", xLabel: "USG%" };
  const submission = {
    blocks: [{ text: "Analysis prose survives the round trip.\n\n```json\n" + JSON.stringify(payload) + "\n```" }],
  };
  const validated = validateAnswerSubmission(submission, () => undefined, undefined, warnings);
  assert.equal(validated.artifacts, undefined);
  assert.ok(warnings.some(w => w.includes("scatter") && w.includes("artifacts array")), `expected a corrective diagnostic, got: ${warnings.join(" | ")}`);
  assert.ok(validated.blocks[0].text.includes("Missing everything"), "the invalid fence stays in prose");
});

test("validateAnswerSubmission emits no diagnostic for valid hoisted payloads or non-artifact json", () => {
  const warnings = [];
  const valid = { kind: "scatter", title: "Good", xLabel: "USG%", yLabel: "TS%", points: [{ label: "A", x: 1, y: 2 }] };
  const submission = {
    blocks: [{ text: "Prose.\n\n```json\n" + JSON.stringify(valid) + "\n```\n\n```json\n{\"config\": true}\n```" }],
  };
  validateAnswerSubmission(submission, () => undefined, undefined, warnings);
  assert.equal(warnings.length, 0);
});
