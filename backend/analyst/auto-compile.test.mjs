import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Type } from "typebox";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import { createPiExecution } from "./dist/pi-execution.js";
import { ObjectStore } from "./dist/object-store.js";
import { ProjectSession } from "./dist/project-session.js";
import { WorkspaceStore } from "./dist/catalog-stores.js";

function makeSourceRecord(ref, { rows = [], sql } = {}) {
  const result = { rows };
  return {
    ref,
    callId: "call-" + ref,
    tool: "sql_exec",
    args: sql ? { sql } : undefined,
    response: {
      content: [{ type: "text", text: JSON.stringify(result) }],
      structuredContent: result,
      isError: false,
    },
  };
}

async function fixtureRuntime(agentDir, steps) {
  const runtime = await ModelRuntime.create({
    authPath: join(agentDir, "auth.json"),
    modelsPath: null,
    allowModelNetwork: false,
    refreshOnCreate: false,
  });
  let calls = 0;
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
      const step = steps[calls++];
      const msg = {
        role: "assistant",
        api: model.api,
        provider: model.provider,
        model: model.id,
        content: step
          ? [{ type: "toolCall", id: "call-" + calls, name: step.name, arguments: step.args }]
          : [{ type: "text", text: "trailing" }],
        stopReason: step ? "toolUse" : "stop",
        timestamp: Date.now(),
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
      };
      const stream = createAssistantMessageEventStream();
      stream.push({ type: "done", reason: msg.stopReason, message: msg });
      stream.end();
      return stream;
    },
  });
  return runtime;
}

function mockBridgeWith(record) {
  return {
    tools: [
      {
        name: "query_tool",
        label: "Query Tool",
        description: "Run query",
        parameters: Type.Object({ q: Type.String() }),
        async execute() {
          return {
            content: [{ type: "text", text: JSON.stringify({ rows: [{ pts: 33.9, player: "Luka" }] }) }],
            structuredContent: { ref: record.ref, tool: "query_tool", isError: false, result: { rows: [{ pts: 33.9, player: "Luka" }] } },
          };
        },
      },
    ],
    results: new Map([[record.ref, record]]),
    pid: 12345,
    close: async () => {},
  };
}

async function driveStream({ question, compile, record, steps }) {
  const cwd = await mkdtemp(join(tmpdir(), "pi-autocompile-"));
  const agentDir = join(cwd, "agent");
  await mkdir(agentDir, { recursive: true });
  const code = `
    await tools.query_tool({ q: "points" });
    await tools.submit_answer({
      blocks: [
        { text: "Luka led scoring with 33.9 PPG this season.", anchors: [{ ref: "${record.ref}", row: 0, columns: ["pts", "player"] }] }
      ]
    });
    return { done: true };
  `;
  const runtime = await fixtureRuntime(agentDir, steps ?? [{ name: "codemode", args: { code } }]);
  const pi = createPiExecution({
    resolveRuntime: async () => ({ runtime, model: runtime.getModel("fixture", "fixture") }),
    connectTools: async () => mockBridgeWith(record),
  });
  const events = [];
  try {
    for await (const event of pi.stream({
      q: question,
      history: [],
      model: "fixture:fixture",
      cwd,
      agentDir,
      bridge: { python: "fake", cwd, env: {} },
      ...(compile ? { compile } : {}),
    })) {
      events.push(event);
    }
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
  return events;
}

test("saving a dashboard delivers its pins in Ask without requiring a second visual", async t => {
  const root = await mkdtemp(join(tmpdir(), "pi-saved-dashboard-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const owner = "anon:payroll";
  const objects = new ObjectStore(join(root, "objects.sqlite"));
  const workspaces = new WorkspaceStore(join(root, "projects.sqlite"));
  const project_id = workspaces.create("Roster", owner).workspace.id;
  const id = "a".repeat(32), table = "src_" + id + "_v1";
  const sql = "SELECT SUM(Salary) AS payroll FROM " + table;
  const record = makeSourceRecord("total", { sql, rows: [{ payroll: 5150000 }] });
  record.tool = "query_project_source";
  Object.assign(record.response.structuredContent, {
    columns: ["payroll"], tables: [table], ran_at: new Date().toISOString(),
    sources: [{ table, id, project_id, revision: 1, row_count: 3, title: "Roster", updated_at: new Date().toISOString() }],
  });
  const total = "The payroll total is $5,150,000.";
  async function run(question, text, ...actions) {
    const submit = { blocks: [{ text, anchors: [{ ref: record.ref, row: 0, columns: ["payroll"] }] }] };
    const project = new ProjectSession(owner, project_id, "run", { objects, workspaces });
    const events = await driveStream({
      question, record, compile: { identity: { owner, thread: "payroll" }, objects, project, readRunArtifacts: () => null },
      steps: [...actions, { name: "verify_answer_numbers", args: submit }, { name: "submit_answer", args: submit }],
    });
    assert.deepEqual(events.filter(e => e.type === "tool_result" && e.status === "fail"), []);
    const answer = events.find(e => e.type === "answer");
    assert.equal(answer?.path, "submit");
    return answer.submission.artifacts.find(a => a.kind === "notebook_link");
  }
  const cells = [{ kind: "markdown", source: total },
    { kind: "sql", source: sql, dashboard: { title: "Payroll", display: "table" } }];
  const saved = await run("Create a saved dashboard with a payroll table. Reply with just the total.", total,
    { name: "compile_notebook", args: { title: "Payroll", cells } });
  assert.equal(saved.dashboard, true);
  const notebook = objects.get(saved.object_id);
  assert.deepEqual(notebook.payload.cells[1].result.rows, [[5150000]]);
  const read = { name: "read_project_work", args: { kind: "object", id: saved.object_id } };
  const edit = args => ({ name: "edit_notebook", args: { id: saved.object_id, ...args } });
  const changed = await run("Rename this dashboard to July.", "Renamed this dashboard to July.",
    read, edit({ revision: 1, title: "July", changes: [] }));
  assert.deepEqual(changed, { ...saved, title: "July" });
  const plain = await run("Unpin the final cell in this notebook.", "Unpinned the final cell in this notebook.",
    read, edit({ revision: 2, changes: [{ cell_id: notebook.payload.cells[1].id, dashboard: null }] }));
  assert.deepEqual(plain, { kind: "notebook_link", title: "July", object_id: saved.object_id });
  assert.equal(objects.list(owner).length, 1);
});

test("auto-compile mints a notebook when the ask wants one and the model never compiles", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-autocompile-store-"));
  try {
    const store = new ObjectStore(join(root, "objects.sqlite"));
    const record = makeSourceRecord("src-nb", { rows: [{ pts: 33.9, player: "Luka" }], sql: "SELECT player, pts FROM silver_hist_player_seasons WHERE season = 2026 ORDER BY pts DESC" });
    const events = await driveStream({
      question: "Who leads scoring? Put together a notebook I can rerun and build on.",
      compile: {
        identity: { owner: "anon:user", thread: "thread-nb" },
        objects: store,
        readRunArtifacts: () => null,
      },
      record,
    });
    const answer = events.find((e) => e.type === "answer");
    assert.ok(answer, "answer emitted");
    const link = (answer.submission?.artifacts ?? []).find((a) => a && a.kind === "notebook_link");
    assert.ok(link, "notebook_link artifact rides the accepted submission");
    const notebook = store.get(link.object_id);
    assert.equal(notebook.kind, "notebook");
    const cells = notebook.payload.cells;
    assert.ok(cells.some((c) => c.kind === "markdown" && c.source.includes("33.9")), "markdown carries the audited prose");
    assert.ok(cells.some((c) => c.kind === "sql" && c.source.includes("silver_hist_player_seasons")), "sql cell reuses the ran query");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("an explicit notebook request without a selection saves the imported evidence in fallback compilation", async t => {
  const root = await mkdtemp(join(tmpdir(), "pi-import-fallback-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const owner = "anon:analyst";
  const objects = new ObjectStore(join(root, "objects.sqlite"));
  const workspaces = new WorkspaceStore(join(root, "projects.sqlite"));
  const active = workspaces.create("Scouting", owner).workspace;
  const project = new ProjectSession(owner, active.id, "run", { objects, workspaces });
  const id = "a".repeat(32);
  const table = "src_" + id + "_v1";
  const record = makeSourceRecord("imported", { sql: "SELECT player, pts FROM " + table, rows: [{ pts: 33.9, player: "Luka" }] });
  record.tool = "query_project_source";
  const source = { table, id, title: "Points", project_id: active.id, revision: 1, row_count: 1, updated_at: "2026-07-01" };
  Object.assign(record.response.structuredContent, { columns: ["player", "pts"], tables: [table], sources: [source] });
  record.response.content[0].text = JSON.stringify(record.response.structuredContent);
  const events = await driveStream({
    question: "Who leads scoring? Put together a notebook I can rerun.",
    compile: { identity: { owner, thread: "scores" }, objects, project, readRunArtifacts: () => null },
    record,
  });
  const answer = events.find(event => event.type === "answer");
  const link = answer?.submission?.artifacts?.find(item => item.kind === "notebook_link");
  assert.ok(link);
  const cell = objects.get(link.object_id).payload.cells.find(item => item.kind === "sql");
  assert.deepEqual(cell.result?.rows, [["Luka", 33.9]]);
  assert.deepEqual(cell.result?.sources, [source]);
});

test("auto-compile mints a report for write-up asks", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-autocompile-store-"));
  try {
    const store = new ObjectStore(join(root, "objects.sqlite"));
    const record = makeSourceRecord("src-rp", { rows: [{ pts: 33.9, player: "Luka" }] });
    const events = await driveStream({
      question: "Who leads scoring? Turn it into a write-up I can share.",
      compile: {
        identity: { owner: "anon:user", thread: "thread-rp" },
        objects: store,
        readRunArtifacts: () => null,
      },
      record,
    });
    const answer = events.find((e) => e.type === "answer");
    const link = (answer.submission?.artifacts ?? []).find((a) => a && a.kind === "report_link");
    assert.ok(link, "report_link artifact rides the accepted submission");
    const report = store.get(link.object_id);
    assert.equal(report.kind, "report");
    assert.ok(report.payload.sections.some((s) => s.kind === "text" && s.body.includes("33.9")));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("no auto-compile without compile context or without trigger words", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-autocompile-store-"));
  try {
    const store = new ObjectStore(join(root, "objects.sqlite"));
    const record = makeSourceRecord("src-nc", { rows: [{ pts: 33.9, player: "Luka" }], sql: "SELECT 1" });
    const noContext = await driveStream({
      question: "Who leads scoring? Put together a notebook I can rerun.",
      compile: undefined,
      record,
    });
    const answerA = noContext.find((e) => e.type === "answer");
    assert.equal(answerA, undefined, "without compile support the uncovered notebook ask cannot ship unassessed");
    const failureA = noContext.find((e) => e.type === "failure");
    assert.equal(failureA?.kind, "audit_fatal");
    assert.match(failureA?.message ?? "", /notebook I can rerun/);
    assert.ok(noContext.some((e) => e.type === "tool_result" && e.name === "submit_answer_audit" && typeof e.error === "string" && e.error.includes("fatal_terminal_gaps")), "terminal audit records the blocked accepted submission");

    const noTrigger = await driveStream({
      question: "Who leads scoring this season?",
      compile: {
        identity: { owner: "anon:user", thread: "thread-plain" },
        objects: store,
        readRunArtifacts: () => null,
      },
      record,
    });
    const answerB = noTrigger.find((e) => e.type === "answer");
    assert.ok(!(answerB.submission?.artifacts ?? []).some((a) => a && a.kind === "notebook_link"));
    assert.equal(store.list("user").length + store.list("anon:user").length, 0, "nothing minted without triggers");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("asking about an existing notebook does not automatically create another draft", async t => {
  const root = await mkdtemp(join(tmpdir(), "pi-read-notebook-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const owner = "anon:reader";
  const objects = new ObjectStore(join(root, "objects.sqlite"));
  const workspaces = new WorkspaceStore(join(root, "projects.sqlite"));
  const active = workspaces.create("Scouting", owner).workspace;
  const notebook = objects.create({ owner, kind: "notebook", title: "Scores", payload: { cells: [] } });
  workspaces.update(active, { add_object_ids: [notebook.object_id] });
  const project = new ProjectSession(owner, active.id, "read", { objects, workspaces },
    { kind: "notebook", summary: "Scores", entities: { notebook_id: notebook.object_id, changes_saved: true, revision: 1 } });
  const record = makeSourceRecord("scores", { rows: [{ pts: 33.9, player: "Luka" }] });
  const events = await driveStream({
    question: "Who leads scoring in this notebook? Do not create a report.",
    compile: { identity: { owner, thread: "scores" }, objects, project, readRunArtifacts: () => null },
    record,
  });
  assert.deepEqual(objects.list(owner).map(item => item.object_id), [notebook.object_id]);
  assert.ok(events.some(event => event.type === "answer"));
});

test("auto-compile drops sql cells whose rerun population is the stale completed season", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-autocompile-stale-"));
  try {
    const store = new ObjectStore(join(root, "objects.sqlite"));
    const record = makeSourceRecord("src-stale", { rows: [{ pts: 33.9, player: "Luka" }], sql: "select player, pts from silver_hist_player_seasons where season = (select max(season) from silver_hist_player_seasons) order by pts desc limit 10" });
    const events = await driveStream({
      question: "Who leads scoring this season? Put together a notebook I can rerun and build on.",
      compile: {
        identity: { owner: "anon:user", thread: "thread-stale" },
        objects: store,
        readRunArtifacts: () => null,
      },
      record,
    });
    const answer = events.find((e) => e.type === "answer");
    assert.ok(answer, "answer emitted");
    const link = (answer.submission?.artifacts ?? []).find((a) => a && a.kind === "notebook_link");
    if (link) {
      const notebook = store.get(link.object_id);
      assert.ok(!notebook.payload.cells.some((c) => c.kind === "sql" && /max\(season\)/i.test(c.source)), "stale max-season query never reaches the durable notebook");
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
