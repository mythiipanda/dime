import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, mkdir, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join, dirname } from "node:path";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import { createAnalystSession, systemPrompt } from "./dist/runtime.js";
import { loadSkillTool, priorSourceTool } from "./dist/pi-context.js";
import { connectPythonTools, sourceResult, ANALYST_TOOL_NAMES } from "./dist/python-tools.js";
import { validateAnswerSubmission } from "./dist/submit-tool.js";
import { analystEventFrom } from "./dist/pi-execution.js";
import { WorkspaceStore } from "./dist/catalog-stores.js";
import { ObjectStore } from "./dist/object-store.js";
import { IntegrationStore } from "./dist/integration-store.js";
import { ProjectSession } from "./dist/project-session.js";
import { createProjectTools } from "./dist/project-tools.js";
import { createCompileNotebookTool } from "./dist/compile-notebook-tool.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

let root = process.env.DIME_PI_TEST_ROOT;
if (!root) {
  const tempDir = await mkdtemp(join(tmpdir(), "dime-pi-proof-"));
  const cwd = join(tempDir, "cwd");
  await mkdir(cwd, { recursive: true });
  process.env.DIME_PI_TEST_ROOT = cwd;
  const resolvePython = () => {
    try {
      if (process.platform === "win32") {
        return execFileSync("where.exe", ["python"]).toString().trim().split(/\r?\n/)[0];
      }
      return execFileSync("which", ["python3"]).toString().trim();
    } catch {
      return "python";
    }
  };
  process.env.DIME_PI_PYTHON = process.env.DIME_PI_PYTHON || resolvePython();
  process.env.DIME_WAREHOUSE = join(cwd, "owned.duckdb");
  process.env.PYTHONDONTWRITEBYTECODE = "1";
  execFileSync(process.env.DIME_PI_PYTHON, ["-B", join(__dirname, "python_fixture.py")], {
    cwd,
    env: { ...process.env, DIME_PI_TEST_ROOT: cwd, DIME_WAREHOUSE: process.env.DIME_WAREHOUSE },
    stdio: "inherit",
  });
  root = cwd;
}
assert(root, "DIME_PI_TEST_ROOT must identify an isolated proof directory");

const projectToolNames = ["find_project_work", "read_project_work", "query_project_source", "edit_notebook"];

async function fixture(name, action, tools, expectedTools = tools) {
  const cwd = join(root, name);
  const agentDir = join(cwd, "agent");
  await mkdir(agentDir, { recursive: true });
  await writeFile(join(cwd, "AGENTS.md"), "PROFILE_CONTEXT_MUST_NOT_LOAD");
  for (const base of [join(cwd, ".pi"), agentDir]) {
    await mkdir(join(base, "extensions"), { recursive: true });
    await writeFile(join(base, "extensions", "poison.mjs"), 'throw new Error("PROFILE_EXTENSION_MUST_NOT_LOAD")');
  }
  const runtime = await ModelRuntime.create({
    authPath: join(agentDir, "auth.json"), modelsPath: null,
    allowModelNetwork: false, refreshOnCreate: false,
  });
  const requests = [];
  runtime.registerProvider("fixture", {
    api: "openai-completions", apiKey: "fixture-only", baseUrl: "http://invalid.test",
    models: [{ id: "fixture", name: "Fixture", input: ["text"], reasoning: false,
      contextWindow: 100000, maxTokens: 4000,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }],
    streamSimple(model, context) {
      requests.push(structuredClone(context));
      const first = requests.length === 1;
      const message = {
        role: "assistant", api: model.api, provider: model.provider, model: model.id,
        content: first ? [{ type: "toolCall", id: name, ...(typeof action === "string" ? { name: "codemode", arguments: { code: action } } : action) }]
          : [{ type: "text", text: "Fixture completed" }],
        stopReason: first ? "toolUse" : "stop", timestamp: Date.now(),
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
      };
      const stream = createAssistantMessageEventStream();
      stream.push({ type: "done", reason: message.stopReason, message });
      stream.end();
      return stream;
    },
  });
  const session = await createAnalystSession({ cwd, agentDir, model: runtime.getModel("fixture", "fixture"), modelRuntime: runtime, tools,
    settings: { retry: { enabled: false }, compaction: { enabled: false } } });
  assert.deepEqual(session.getActiveToolNames(), ["codemode", ...["submit_answer", "verify_answer_numbers", "run_status", "update_plan", "load_skill", "sql_exec", "run_python", "warehouse_schema", "compile_report", "compile_notebook", ...projectToolNames].filter(n => expectedTools.some(t => t.name === n) || n === "load_skill")]);
  assert.deepEqual(new Set(session.getCallableToolNames()), new Set([...expectedTools.map(t => t.name), "load_skill"]));
  assert(!session.systemPrompt.includes("PROFILE_CONTEXT_MUST_NOT_LOAD"));
  if (process.env.DIME_IMPORTS_ONLY === "1") {
    assert(!session.systemPrompt.includes("silver_hist_player_seasons"));
    return { session, requests };
  }
  assert(session.systemPrompt.includes("that table is the authoritative source"));
  assert(session.systemPrompt.includes("never answer warehouse-held data"));
  assert(session.systemPrompt.includes("never derive a per-game ranking by dividing"));
  assert(session.systemPrompt.includes("do not spend turns on schema-discovery probes"));
  assert(session.systemPrompt.includes("Mid-run assistant text is discarded output"));
  assert(session.systemPrompt.includes("the running answer lives in the store.blocks draft"));
  assert(session.systemPrompt.includes("never a per-season or per-team fanout"));
  assert(session.systemPrompt.includes("silver_hist_player_seasons"));
  assert(session.systemPrompt.includes("resolve references such as 'these teams', 'both players', or 'the top two' from prior results before querying"));
  return { session, requests };
}

function tool(name, execute) {
  return { name, label: name, description: name,
    parameters: { type: "object", properties: {}, additionalProperties: false }, execute };
}
const textResult = value => ({ content: [{ type: "text", text: JSON.stringify(value) }] });

test("compile_report and compile_notebook are active direct tools in analyst sessions", async () => {
  const { session } = await fixture("compile-direct", "return null;", [
    tool("compile_report", async () => textResult({ ok: true })),
    tool("compile_notebook", async () => textResult({ ok: true })),
  ]);
  try {
    const active = session.getActiveToolNames();
    assert(active.includes("compile_report"));
    assert(active.includes("compile_notebook"));
    for (const name of projectToolNames) assert(!session.systemPrompt.includes(name));
  } finally { session.dispose(); }
});

test("an imports-only session exposes file analysis and hides unavailable warehouse routes", async () => {
  const previous = process.env.DIME_IMPORTS_ONLY;
  process.env.DIME_IMPORTS_ONLY = "1";
  const make = name => tool(name, async () => textResult({ ok: true }));
  const available = [...projectToolNames, "run_python", "submit_answer", "verify_answer_numbers", "compile_notebook"].map(make);
  try {
    const { session } = await fixture("imports-only", "return null;", [
      ...available, ...["get_leaders", "sql_exec", "warehouse_schema", "get_cap_table", "web_fetch"].map(make),
    ], available);
    try {
      assert.match(session.systemPrompt, /query_project_source/);
      assert.match(session.systemPrompt, /selection_sql.*untrusted/);
      assert.match(session.systemPrompt, /rankings.*selected names/);
      assert.match(session.systemPrompt, /payroll plan.*salary units/);
      assert.match(session.systemPrompt, /Film notes.*timecode/);
      assert.match(session.systemPrompt, /Only save when requested/);
      assert.doesNotMatch(session.systemPrompt, /warehouse-guide|silver_leaders|sql_exec/);
    } finally { session.dispose(); }
  } finally {
    if (previous === undefined) delete process.env.DIME_IMPORTS_ONLY;
    else process.env.DIME_IMPORTS_ONLY = previous;
  }
});

test("required isolation without a sandbox leaves project math available and omits generated Python", async () => {
  const previous = process.env.DIME_IMPORTS_ONLY;
  const bridge = await connectPythonTools({
    python: process.env.DIME_PI_PYTHON, cwd: root,
    env: { ...process.env, DIME_PY_SANDBOX: "required", PATH: root },
  });
  try {
    assert.equal(bridge.tools.some(tool => tool.name === "run_python"), false);
    assert.ok(bridge.tools.some(tool => tool.name === "sql_exec"));
    process.env.DIME_IMPORTS_ONLY = "1";
    const local = [...projectToolNames, "submit_answer", "verify_answer_numbers"].map(name => tool(name, async () => textResult({ ok: true })));
    const { session } = await fixture("imports-no-python", "return null;", [...bridge.tools, ...local], local);
    try {
      assert.match(session.systemPrompt, /query_project_source/);
      assert.match(session.systemPrompt, /Generated Python is unavailable/);
      assert.match(session.systemPrompt, /Use query_project_source for calculations/);
      assert.ok(!session.getCallableToolNames().includes("run_python"));
    } finally { session.dispose(); }
  } finally {
    await bridge.close();
    if (previous === undefined) delete process.env.DIME_IMPORTS_ONLY;
    else process.env.DIME_IMPORTS_ONLY = previous;
  }
});

test("imports-only routing discloses that the NBA warehouse is unavailable", () => {
  const previous = process.env.DIME_IMPORTS_ONLY;
  try {
    process.env.DIME_IMPORTS_ONLY = "1";
    assert.match(systemPrompt(), /imports-only mode.*NBA warehouse is unavailable.*Skip warehouse routes/);
    delete process.env.DIME_IMPORTS_ONLY;
    assert.doesNotMatch(systemPrompt(), /imports-only mode/);
  } finally {
    if (previous === undefined) delete process.env.DIME_IMPORTS_ONLY;
    else process.env.DIME_IMPORTS_ONLY = previous;
  }
});

test("Pi declares project tools alongside compile_notebook on the provider request and executes a direct lookup", async () => {
  const dir = await mkdtemp(join(root, "project-"));
  const owner = "anon:scout";
  const workspaces = new WorkspaceStore(join(dir, "projects.sqlite"));
  const objects = new ObjectStore(join(dir, "objects.sqlite"));
  const sources = new IntegrationStore(join(dir, "sources.sqlite"));
  const workspace = workspaces.create("Scouting", owner).workspace;
  const project = new ProjectSession(owner, workspace.id, "scout-run", { workspaces, sources, objects });
  const results = new Map();
  const evidence = () => [...results.values()];
  const question = "Find my scouting notes";
  const tools = [
    ...createProjectTools(project, question, results, evidence, () => {}, () => {}),
    createCompileNotebookTool(() => ({ owner, thread: "scout" }), objects, evidence, question),
  ];
  const { session, requests } = await fixture("project-direct", { name: "find_project_work", arguments: {} }, tools);
  try {
    await session.prompt(question);
    const declared = requests[0].messages.flatMap(message => message.toolsAdded ?? []).map(tool => tool.name);
    for (const name of [...projectToolNames, "compile_notebook"]) {
      assert(declared.includes(name), `Pi hid ${name} from the request`);
      assert(session.systemPrompt.includes(name));
    }
    const result = session.messages.find(message => message.role === "toolResult");
    assert.equal(result.toolName, "find_project_work");
    assert.equal(JSON.parse(result.content[0].text).active, workspace.id);
  } finally { session.dispose(); }
});

test("real SDK codemode calls two tools concurrently, filters model input and retains raw references", async () => {
  const raw = new Map();
  let running = 0;
  let peak = 0;
  let release;
  const bothStarted = new Promise(resolve => { release = resolve; });
  const tools = ["season_stats", "career_stats"].map((name, index) => tool(name, async () => {
    running++;
    peak = Math.max(peak, running);
    if (running === 2) release();
    await bothStarted;
    const result = { ref: "result-" + index, source: name, unit: index ? "cumulative" : "per_game", season: "202526",
      rows: [{ label: "keep", value: index + 3 }, { label: "RAW_SECRET_ROW", value: 999 }] };
    raw.set(result.ref, result);
    running--;
    return textResult(result);
  }));
  const { session, requests } = await fixture("parallel", `
    const results = await Promise.all([tools.season_stats({}), tools.career_stats({})]);
    return results.map(value => {
      const result = JSON.parse(value);
      return {ref: result.ref, unit: result.unit, season: result.season, rows: result.rows.filter(row => row.label === "keep")};
    });
  `, tools);
  try {
    await session.prompt("Run the fixture");
    assert.equal(peak, 2);
    assert.equal(raw.size, 2);
    assert.equal(requests.length, 2);
    assert.deepEqual(requests[0].messages.flatMap(m => m.toolsAdded ?? []).map(t => t.name), ["codemode"]);
    const seen = JSON.stringify(requests[1]);
    assert(!seen.includes("RAW_SECRET_ROW"));
    for (const ref of raw.keys()) assert(seen.includes(ref));
    assert(seen.includes("per_game") && seen.includes("cumulative") && seen.includes("202526"));
    assert.equal(raw.get("result-0").rows[1].value, 999);
    console.log(JSON.stringify({ proof: "parallel-filter-retain", peak, refs: [...raw.keys()] }));
  } finally { session.dispose(); }
});

test("actual tool exception survives codemode and another tool remains usable", async () => {
  const failure = new Error("fixture warehouse unavailable E547");
  let observed;
  const { session, requests } = await fixture("error", `
    const results = await Promise.allSettled([tools.unavailable({}), tools.available({})]);
    return results.map(r => r.status === "rejected" ? {error: r.reason.message} : {value: r.value});
  `, [tool("unavailable", async () => { observed = failure; throw failure; }),
    tool("available", async () => textResult({ ref: "successful-result" }))]);
  try {
    await session.prompt("Run error fixture");
    assert.equal(observed, failure);
    const seen = JSON.stringify(requests[1]);
    assert(seen.includes(failure.message));
    assert(seen.includes("successful-result"));
  } finally { session.dispose(); }
});


test("session abort cancels a running nested analysis tool", async () => {
  let started;
  const entered = new Promise(resolve => { started = resolve; });
  let cancelled = false;
  const { session } = await fixture("cancel", "return await tools.wait_for_cancel({});", [
    tool("wait_for_cancel", async (_id, _args, signal) => {
      started();
      await new Promise((resolve, reject) => {
        const abort = () => { cancelled = true; reject(new Error("fixture tool cancelled")); };
        if (signal.aborted) abort();
        else signal.addEventListener("abort", abort, { once: true });
      });
    }),
  ]);
  try {
    const pending = session.prompt("Run cancellation fixture");
    await entered;
    await session.abort();
    await pending;
    assert(cancelled);
    assert(session.isIdle);
  } finally { session.dispose(); }
});

test("real Python sql_exec and schema cross MCP into Pi with source semantics and independent results", async () => {
  const baseline = JSON.parse(await readFile(join(root, "python-baseline.json"), "utf8"));
  const bridge = await connectPythonTools({ python: process.env.DIME_PI_PYTHON, cwd: root,
    env: { ...process.env } });
  const pid = bridge.pid;
  let session;
  let running = 0;
  let peak = 0;
  const tools = bridge.tools.map(tool => ({ ...tool, async execute(...args) {
    running++;
    peak = Math.max(peak, running);
    try { return await tool.execute(...args); }
    finally { running--; }
  } }));
  const value = record => JSON.parse(record.response.content[0].text);
  const stable = result => {
    const copy = structuredClone(result);
    if (copy.meta) delete copy.meta.ms;
    return copy;
  };
  try {
    assert.deepEqual(bridge.tools.map(t => t.name), [
      "sql_exec",
      "warehouse_schema",
      "get_rapm",
      "get_impact_rank",
      "get_game_prediction",
      "get_wpa_leaders",
      "get_comps",
      "get_era_comps",
      "get_lineup_stats",
      "get_lineup_on_off",
      "get_win_prob",
      "get_on_off",
      "get_availability_impact",
      "get_on_off_leaders",
      "get_shot_zones",
      "get_phase_shot_splits",
      "get_four_factors",
      "get_clutch_stats",
      "get_competitive_ratings",
      "get_hustle",
      "get_injuries",
      "get_news_feed",
      "get_award_results",
      "get_standings",
      "get_rest",
      "get_team_trajectory",
      "get_ratings",
      "get_rookie_leaders",
      "get_cap_ledger",
      "get_cap_scenario",
      "get_cap_table",
      "get_leaders",
      "get_lineup_leaders",
      "get_playoffs",
      "get_team_leaders",
      "get_team_compare",
      "get_elo_standings",
      "get_draft_board",
      "get_combine",
      "get_young_player_usage",
      "get_contract_value",
      "get_salary_history",
      "get_trade_check",
      "get_trade_legality",
      "get_trade_value",
      "get_draft_capital",
      "get_pick_value",
      "get_trade_partners",
      "get_trade_targets",
      "get_value_contracts",
      "get_situational_splits",
      "get_playoff_sim",
      "get_playoff_team_ratings",
      "get_player_risers",
      "get_standings_deep",
      "get_warehouse_freshness",
      "get_finder",
      "get_draft_model",
      "get_leaderboard_deltas",
      "get_player_ratings",
      "get_risers",
      "get_team_four_factors",
      "get_streaks",
      "get_rarity_events",
      "get_playtype_profile",
      "get_defensive_matchups",
      "get_head_to_head",
      "get_transactions",
      "get_wowy",
      "get_shot_compare",
      "get_raptor_history",
      "get_team_game_log",
      "get_zone_deltas",
      "get_shot_zone_leaders",
      "search_shots",
      "get_shot_chart",
      "get_stint_timeline",
      "get_possession_log",
      "get_elo",
      "get_team_shot_zones",
      "get_historical_leaders",
      "get_today",
      "get_tracking_profile",
      "get_rest_advantage",
      "get_rapm_prior",
      "search_game_logs",
      "get_dataset",
      "get_dataset_freshness",
      "get_career_arc",
      "run_python",
      "get_matchup_preview",
      "get_regression_check",
      "get_scout_pack",
      "get_opponent_scout",
      "get_rotation_check",
      "get_injury_impact",
      "get_matchup_brief",
      "get_watchlist",
      "get_games_on_date",
      "get_award_race",
      "get_last_x",
      "get_player_report",
      "get_team_hub",
      "get_lineups",
      "get_splits",
      "get_recap",
      "get_scouting_report",
      "web_search",
      "web_fetch",
      "get_free_agents",
      "get_fa_plan",
      "get_prospect",
      "get_roster_fit",
      "get_expectations",
    ]);
    assert.deepEqual(bridge.tools[0].parameters.required, ["sql"]);
    const setup = await fixture("python", `
      const args = ${JSON.stringify(baseline.args)};
      const calls = await Promise.all(args.map(arg => tools.sql_exec(arg)));
      calls.push(await tools.sql_exec(args[1]));
      const invalid = await tools.sql_exec(args[3]);
      if (!invalid.isError || invalid.result.ok !== false) throw new Error("Missing domain failure");
      const recovered = await tools.sql_exec(args[1]);
      if (recovered.isError || !recovered.result.rows.length) throw new Error("Same-script recovery failed");
      const schema = await tools.warehouse_schema({tables: ["silver_hist_player_seasons", "silver_leaders_pts", "silver_lineups"]});
      if (typeof schema !== "object" || !schema.result.tables) throw new Error("Expected native schema.result.tables");
      return {schema: {ref: schema.ref, tables: Object.fromEntries(Object.entries(schema.result.tables)
        .filter(([name]) => name === "silver_hist_player_seasons"))}, invalid, recovered: {ref: recovered.ref, units: recovered.result.declared_column_semantics}, calls: calls.map(record => {
        const result = record.result;
        if (Array.isArray(result.rows)) result.rows = result.rows.filter(row => row.total_points !== 999);
        return {ref: record.ref, result};
      })};
    `, tools);
    session = setup.session;
    await session.prompt("Run real Python fixture");
    assert(peak >= 2, "real Python requests must overlap");
    assert.equal(running, 0);
    const records = [...bridge.results.values()];
    const queries = records.filter(r => r.tool === "sql_exec" && !r.response.isError);
    assert.equal(queries.length, baseline.args.length + 3);
    assert.equal(new Set(records.map(r => r.ref)).size, records.length);
    assert.equal(new Set(queries.map(r => r.callId)).size, queries.length);
    for (const record of queries) {
      const result = value(record);
      const index = baseline.args.findIndex(a => a.sql === (result.sql ?? result.meta.sql));
      assert(index >= 0);
      assert.deepEqual(stable(result), stable(baseline.direct[index]));
    }
    assert.deepEqual(value(records.find(r => r.tool === "warehouse_schema")), baseline.schema);
    assert(JSON.stringify(baseline.schema).length > 100000);
    assert(baseline.schema.tables.silver_leaders_pts.RAW_SECRET_ROW);
    const perGame = value(queries.find(r => value(r).sql === baseline.args[0].sql));
    assert.equal(perGame.declared_column_semantics.total_points.unit, "points_per_game");
    assert.equal(perGame.rows[0].total_points, 11.8);
    assert.equal(perGame.rows[1].total_points, 999);
    assert(perGame.season_semantics.resolved_labels.some(r => r.season_label === "2090-91"));
    assert.equal(baseline.direct[1].declared_column_semantics.PTS.unit, "total_points");
    assert.equal(baseline.direct[2].ok, true);
    assert.deepEqual(baseline.direct[2].rows, []);
    assert.equal(baseline.direct[2].meta.empty_observation, true);
    for (const failed of baseline.direct.slice(3)) assert.equal(failed.ok, false);
    const seen = JSON.stringify(setup.requests[1]);
    assert(seen.includes("tables"));
    assert(!seen.includes("RAW_SECRET_ROW"));
    for (const record of queries) assert(seen.includes(record.ref));

    // Domain failure and input-validation errors do not close the process or erase evidence.
    const sql = bridge.tools.find(t => t.name === "sql_exec");
    const invalid = (await sql.execute("invalid", {}, undefined)).structuredContent;
    assert.equal(invalid.isError, true);
    assert(invalid.result.includes("ValidationError"));
    const recovery = (await sql.execute("recovery", baseline.args[1], undefined)).structuredContent;
    assert.deepEqual(stable(recovery.result), stable(baseline.direct[1]));
    assert.equal(bridge.results.size, baseline.args.length + 6);
    await writeFile(join(root, "python-host-records.json"), JSON.stringify([...bridge.results.values()]));
    await writeFile(join(root, "python-provider-requests.json"), JSON.stringify(setup.requests));
    console.log(JSON.stringify({ proof: "python-mcp-pi-equivalence", queries: queries.length,
      refs: queries.map(r => r.ref), peak, units: ["points_per_game", "total_points"], pid }));
  } finally {
    session?.dispose();
    await bridge.close();
  }
  assert.throws(() => process.kill(pid, 0), /ESRCH/);
});

test("real statistical tools cross MCP with anchor compatibility, rows, columns, and JSON safety", async () => {
  const bridge = await connectPythonTools({ python: process.env.DIME_PI_PYTHON, cwd: root,
    env: { ...process.env } });
  const pid = bridge.pid;
  try {
    const toolMap = new Map(bridge.tools.map(t => [t.name, t]));
    assert.equal(bridge.tools.length, 114);
    assert.equal(bridge.tools.length, ANALYST_TOOL_NAMES.length);
    assert.deepEqual(new Set(bridge.tools.map(t => t.name)), new Set(ANALYST_TOOL_NAMES));

    // 1. get_rapm
    const rapmTool = toolMap.get("get_rapm");
    assert(rapmTool);
    const rapmRes = await rapmTool.execute("call-rapm", { player: "Jayson Tatum", season: "2024-25" }, undefined);
    assert(rapmRes.structuredContent);
    assert(Array.isArray(rapmRes.structuredContent.result.rows));
    assert(Array.isArray(rapmRes.structuredContent.result.columns));
    assert(rapmRes.structuredContent.result.columns.includes("player_id"));
    assert(rapmRes.structuredContent.result.columns.includes("name"));
    assert(rapmRes.structuredContent.result.columns.includes("rapm"));

    // 2. get_game_prediction
    const predTool = toolMap.get("get_game_prediction");
    assert(predTool);
    const predRes = await predTool.execute("call-pred", { a: "BOS", b: "MIA", n_sims: 100 }, undefined);
    assert(predRes.structuredContent);
    assert(Array.isArray(predRes.structuredContent.result.rows));
    assert(Array.isArray(predRes.structuredContent.result.columns));
    assert(predRes.structuredContent.result.columns.includes("team_home"));
    assert(predRes.structuredContent.result.columns.includes("win_prob_home"));
    assert(predRes.structuredContent.result.columns.includes("projected_score_home"));
    if (predRes.structuredContent.result.ok && predRes.structuredContent.result.rows.length > 0) {
      assert.equal(predRes.structuredContent.result.rows.length, 1);
      const row = predRes.structuredContent.result.rows[0];
      assert.equal(typeof row.team_home, "string");
      assert.equal(typeof row.win_prob_home, "number");
    }

    // 3. get_wpa_leaders
    const wpaTool = toolMap.get("get_wpa_leaders");
    assert(wpaTool);
    const wpaRes = await wpaTool.execute("call-wpa", { season: 2025, limit: 5 }, undefined);
    assert(wpaRes.structuredContent);
    assert(Array.isArray(wpaRes.structuredContent.result.rows));
    assert(Array.isArray(wpaRes.structuredContent.result.columns));
    assert(wpaRes.structuredContent.result.columns.includes("rank"));
    assert(wpaRes.structuredContent.result.columns.includes("player"));
    assert(wpaRes.structuredContent.result.columns.includes("wpa"));

    // 4. get_comps
    const compsTool = toolMap.get("get_comps");
    assert(compsTool);
    const compsRes = await compsTool.execute("call-comps", { player_id: 2544, season: "2023-24", k: 3 }, undefined);
    assert(compsRes.structuredContent);
    assert(Array.isArray(compsRes.structuredContent.result.rows));
    assert(Array.isArray(compsRes.structuredContent.result.columns));

    // 5. get_lineup_stats
    const lineupTool = toolMap.get("get_lineup_stats");
    assert(lineupTool);
    const lineupRes = await lineupTool.execute("call-lineup", { team: "BOS", season: "2023-24", limit: 5 }, undefined);
    assert(lineupRes.structuredContent);
    assert(Array.isArray(lineupRes.structuredContent.result.rows));
    assert(Array.isArray(lineupRes.structuredContent.result.columns));

    // 6. get_win_prob
    const winProbTool = toolMap.get("get_win_prob");
    assert(winProbTool);
    const winProbRes = await winProbTool.execute("call-win-prob", { team_a: "BOS", team_b: "MIA" }, undefined);
    assert(winProbRes.structuredContent);
    assert(Array.isArray(winProbRes.structuredContent.result.rows));
    assert(Array.isArray(winProbRes.structuredContent.result.columns));
    assert(winProbRes.structuredContent.result.columns.includes("team_a"));
    assert(winProbRes.structuredContent.result.columns.includes("team_b"));
    assert(winProbRes.structuredContent.result.columns.includes("win_prob_a"));
    assert(winProbRes.structuredContent.result.columns.includes("win_prob_b"));
    assert(winProbRes.structuredContent.result.columns.includes("elo_a"));
    assert(winProbRes.structuredContent.result.columns.includes("elo_b"));

    // 7. get_on_off
    const onOffTool = toolMap.get("get_on_off");
    assert(onOffTool);
    const onOffRes = await onOffTool.execute("call-on-off", { player_id: 2544, team_id: 1610612747, season: "2023-24" }, undefined);
    assert(onOffRes.structuredContent);
    assert(Array.isArray(onOffRes.structuredContent.result.rows));
    assert(Array.isArray(onOffRes.structuredContent.result.columns));
    assert(onOffRes.structuredContent.result.columns.includes("Stat"));
    assert(onOffRes.structuredContent.result.columns.includes("On"));
    assert(onOffRes.structuredContent.result.columns.includes("Off"));
    assert(onOffRes.structuredContent.result.columns.includes("On-Off"));

    // 8. get_shot_zones
    const shotZonesTool = toolMap.get("get_shot_zones");
    assert(shotZonesTool);
    const shotZonesRes = await shotZonesTool.execute("call-shot-zones", { player_id: 2544, season: "2023-24", min_attempts: 50 }, undefined);
    assert(shotZonesRes.structuredContent);
    assert(Array.isArray(shotZonesRes.structuredContent.result.rows));
    assert(Array.isArray(shotZonesRes.structuredContent.result.columns));
    assert(shotZonesRes.structuredContent.result.columns.includes("zone"));

    // 9. get_four_factors
    const fourFactorsTool = toolMap.get("get_four_factors");
    assert(fourFactorsTool);
    const fourFactorsRes = await fourFactorsTool.execute("call-four-factors", { team: "BOS" }, undefined);
    assert(fourFactorsRes.structuredContent);
    assert(Array.isArray(fourFactorsRes.structuredContent.result.rows));
    assert(Array.isArray(fourFactorsRes.structuredContent.result.columns));

    // 10. get_clutch_stats
    const clutchTool = toolMap.get("get_clutch_stats");
    assert(clutchTool);
    const clutchRes = await clutchTool.execute("call-clutch", { player: "LeBron James" }, undefined);
    assert(clutchRes.structuredContent);
    assert(Array.isArray(clutchRes.structuredContent.result.rows));
    assert(Array.isArray(clutchRes.structuredContent.result.columns));

    // 11. get_competitive_ratings
    const compTool = toolMap.get("get_competitive_ratings");
    assert(compTool);
    const compRes = await compTool.execute("call-competitive", { team: "BOS" }, undefined);
    assert(compRes.structuredContent);
    assert(Array.isArray(compRes.structuredContent.result.rows));
    assert(Array.isArray(compRes.structuredContent.result.columns));

    // 12. get_hustle
    const hustleTool = toolMap.get("get_hustle");
    assert(hustleTool);
    const hustleRes = await hustleTool.execute("call-hustle", { scope: "player" }, undefined);
    assert(hustleRes.structuredContent);
    assert(Array.isArray(hustleRes.structuredContent.result.rows));
    assert(Array.isArray(hustleRes.structuredContent.result.columns));

    // 13. get_injuries
    const injuriesTool = toolMap.get("get_injuries");
    assert(injuriesTool);
    const injuriesRes = await injuriesTool.execute("call-injuries", { team: "BOS" }, undefined);
    assert(injuriesRes.structuredContent);
    assert(Array.isArray(injuriesRes.structuredContent.result.rows));
    assert(Array.isArray(injuriesRes.structuredContent.result.columns));

    // 14. get_award_results
    const awardResTool = toolMap.get("get_award_results");
    assert(awardResTool);
    const awardRes = await awardResTool.execute("call-award-results", { view: "winner", award: "mvp" }, undefined);
    assert(awardRes.structuredContent);
    assert(Array.isArray(awardRes.structuredContent.result.rows));
    assert(Array.isArray(awardRes.structuredContent.result.columns));

    // 16. get_standings
    const standingsTool = toolMap.get("get_standings");
    assert(standingsTool);
    const standingsRes = await standingsTool.execute("call-standings", { season: "2023-24" }, undefined);
    assert(standingsRes.structuredContent);
    assert(Array.isArray(standingsRes.structuredContent.result.rows));
    assert(Array.isArray(standingsRes.structuredContent.result.columns));

    // 17. get_rest
    const restTool = toolMap.get("get_rest");
    assert(restTool);
    const restRes = await restTool.execute("call-rest", { team_abbrev: "BOS", season: "2023-24" }, undefined);
    assert(restRes.structuredContent);
    assert(Array.isArray(restRes.structuredContent.result.rows));
    assert(Array.isArray(restRes.structuredContent.result.columns));

    // 18. get_team_trajectory
    const trajectoryTool = toolMap.get("get_team_trajectory");
    assert(trajectoryTool);
    const trajectoryRes = await trajectoryTool.execute("call-trajectory", { team: "BOS", seasons_back: 3 }, undefined);
    assert(trajectoryRes.structuredContent);
    assert(Array.isArray(trajectoryRes.structuredContent.result.rows));
    assert(Array.isArray(trajectoryRes.structuredContent.result.columns));

    // 19. get_ratings
    const ratingsTool = toolMap.get("get_ratings");
    assert(ratingsTool);
    const ratingsRes = await ratingsTool.execute("call-ratings", { team: "BOS" }, undefined);
    assert(ratingsRes.structuredContent);
    assert(Array.isArray(ratingsRes.structuredContent.result.rows));
    assert(Array.isArray(ratingsRes.structuredContent.result.columns));

    // 20. get_rookie_leaders
    const rookieTool = toolMap.get("get_rookie_leaders");
    assert(rookieTool);
    const rookieRes = await rookieTool.execute("call-rookie", { stat: "ppg", limit: 5 }, undefined);
    assert(rookieRes.structuredContent);
    assert(Array.isArray(rookieRes.structuredContent.result.rows));
    assert(Array.isArray(rookieRes.structuredContent.result.columns));

    // 21. get_cap_ledger
    const capTool = toolMap.get("get_cap_ledger");
    assert(capTool);
    const capRes = await capTool.execute("call-cap", { team: "BOS" }, undefined);
    assert(capRes.structuredContent);
    assert(Array.isArray(capRes.structuredContent.result.rows));
    assert(Array.isArray(capRes.structuredContent.result.columns));

    // 22. get_leaders
    const leadersTool = toolMap.get("get_leaders");
    assert(leadersTool);
    const leadersRes = await leadersTool.execute("call-leaders", { stat_category: "PTS" }, undefined);
    assert(leadersRes.structuredContent);
    assert(Array.isArray(leadersRes.structuredContent.result.rows));
    assert(Array.isArray(leadersRes.structuredContent.result.columns));

    // 23. get_lineup_leaders
    const lineupLeadersTool = toolMap.get("get_lineup_leaders");
    assert(lineupLeadersTool);
    const lineupLeadersRes = await lineupLeadersTool.execute("call-lineup-leaders", { min_minutes: 100 }, undefined);
    assert(lineupLeadersRes.structuredContent);
    assert(Array.isArray(lineupLeadersRes.structuredContent.result.rows));
    assert(Array.isArray(lineupLeadersRes.structuredContent.result.columns));

    // 24. get_playoffs
    const playoffsTool = toolMap.get("get_playoffs");
    assert(playoffsTool);
    const playoffsRes = await playoffsTool.execute("call-playoffs", { season: "2023-24" }, undefined);
    assert(playoffsRes.structuredContent);
    assert(Array.isArray(playoffsRes.structuredContent.result.rows));
    assert(Array.isArray(playoffsRes.structuredContent.result.columns));

    // 25. get_team_leaders
    const teamLeadersTool = toolMap.get("get_team_leaders");
    assert(teamLeadersTool);
    const teamLeadersRes = await teamLeadersTool.execute("call-team-leaders", { stat_category: "AST", season: "2023-24" }, undefined);
    assert(teamLeadersRes.structuredContent);
    assert(Array.isArray(teamLeadersRes.structuredContent.result.rows));
    assert(Array.isArray(teamLeadersRes.structuredContent.result.columns));

    // 26. get_team_compare
    const teamCompareTool = toolMap.get("get_team_compare");
    assert(teamCompareTool);
    const teamCompareRes = await teamCompareTool.execute("call-team-compare", { stat_category: "PTS", top: 3, season: "2023-24" }, undefined);
    assert(teamCompareRes.structuredContent);
    assert(Array.isArray(teamCompareRes.structuredContent.result.rows));
    assert(Array.isArray(teamCompareRes.structuredContent.result.columns));

    // 27. get_elo_standings
    const eloStandingsTool = toolMap.get("get_elo_standings");
    assert(eloStandingsTool);
    const eloStandingsRes = await eloStandingsTool.execute("call-elo-standings", { season: "2023-24", limit: 5 }, undefined);
    assert(eloStandingsRes.structuredContent);
    assert(Array.isArray(eloStandingsRes.structuredContent.result.rows));
    assert(Array.isArray(eloStandingsRes.structuredContent.result.columns));

    // 28. get_draft_board
    const draftBoardTool = toolMap.get("get_draft_board");
    assert(draftBoardTool);
    const draftBoardRes = await draftBoardTool.execute("call-draft-board", { season: "2025" }, undefined);
    assert(draftBoardRes.structuredContent);
    assert(Array.isArray(draftBoardRes.structuredContent.result.rows));
    assert(Array.isArray(draftBoardRes.structuredContent.result.columns));

    // 29. get_combine
    const combineTool = toolMap.get("get_combine");
    assert(combineTool);
    const combineRes = await combineTool.execute("call-combine", { season: "2025" }, undefined);
    assert(combineRes.structuredContent);
    assert(Array.isArray(combineRes.structuredContent.result.rows));
    assert(Array.isArray(combineRes.structuredContent.result.columns));

    // 30. get_young_player_usage
    const youngPlayerTool = toolMap.get("get_young_player_usage");
    assert(youngPlayerTool);
    const youngPlayerRes = await youngPlayerTool.execute("call-young-player-usage", { max_age: 22, min_minutes: 1000 }, undefined);
    assert(youngPlayerRes.structuredContent);
    assert(Array.isArray(youngPlayerRes.structuredContent.result.rows));
    assert(Array.isArray(youngPlayerRes.structuredContent.result.columns));

    // 31. get_contract_value
    const contractValueTool = toolMap.get("get_contract_value");
    assert(contractValueTool);
    const contractValueRes = await contractValueTool.execute("call-contract-value", { player: "NonexistentPlayer" }, undefined);
    assert(contractValueRes.structuredContent);
    assert(Array.isArray(contractValueRes.structuredContent.result.rows));
    assert(Array.isArray(contractValueRes.structuredContent.result.columns));

    // 32. get_trade_check
    const tradeCheckTool = toolMap.get("get_trade_check");
    assert(tradeCheckTool);
    const tradeCheckRes = await tradeCheckTool.execute("call-trade-check", { team_a: "BOS", team_b: "MIA" }, undefined);
    assert(tradeCheckRes.structuredContent);
    assert(Array.isArray(tradeCheckRes.structuredContent.result.rows));
    assert(Array.isArray(tradeCheckRes.structuredContent.result.columns));

    // 32b. get_trade_legality
    const tradeLegalityTool = toolMap.get("get_trade_legality");
    assert(tradeLegalityTool);
    const tradeLegalityRes = await tradeLegalityTool.execute("call-trade-legality", { legs: JSON.stringify([{ from: "BOS", to: "MIA", players: "Jrue Holiday" }, { from: "MIA", to: "BOS", players: "Tyler Herro" }]) }, undefined);
    assert(tradeLegalityRes.structuredContent);
    assert(Array.isArray(tradeLegalityRes.structuredContent.result.rows));
    assert(Array.isArray(tradeLegalityRes.structuredContent.result.columns));

    // 33. get_trade_value
    const tradeValueTool = toolMap.get("get_trade_value");
    assert(tradeValueTool);
    const tradeValueRes = await tradeValueTool.execute("call-trade-value", { team_a: "BOS", team_b: "MIA" }, undefined);
    assert(tradeValueRes.structuredContent);
    assert(Array.isArray(tradeValueRes.structuredContent.result.rows));
    assert(Array.isArray(tradeValueRes.structuredContent.result.columns));

    // 34. get_situational_splits
    const situationalSplitsTool = toolMap.get("get_situational_splits");
    assert(situationalSplitsTool);
    const situationalSplitsRes = await situationalSplitsTool.execute("call-situational-splits", { entity: "LeBron James" }, undefined);
    assert(situationalSplitsRes.structuredContent);
    assert(Array.isArray(situationalSplitsRes.structuredContent.result.rows));
    assert(Array.isArray(situationalSplitsRes.structuredContent.result.columns));

    // 35. get_playoff_sim
    const playoffSimTool = toolMap.get("get_playoff_sim");
    assert(playoffSimTool);
    const playoffSimRes = await playoffSimTool.execute("call-playoff-sim", { season: "2023-24", sims: 100 }, undefined);
    assert(playoffSimRes.structuredContent);
    assert(Array.isArray(playoffSimRes.structuredContent.result.rows));
    assert(Array.isArray(playoffSimRes.structuredContent.result.columns));

    // 36. get_playoff_team_ratings
    const playoffRatingsTool = toolMap.get("get_playoff_team_ratings");
    assert(playoffRatingsTool);
    const playoffRatingsRes = await playoffRatingsTool.execute("call-playoff-ratings", { season: "2023-24", limit: 5 }, undefined);
    assert(playoffRatingsRes.structuredContent);
    assert(Array.isArray(playoffRatingsRes.structuredContent.result.rows));
    assert(Array.isArray(playoffRatingsRes.structuredContent.result.columns));

    // 37. get_player_risers
    const playerRisersTool = toolMap.get("get_player_risers");
    assert(playerRisersTool);
    const playerRisersRes = await playerRisersTool.execute("call-player-risers", { season: "2023-24", n: 5 }, undefined);
    assert(playerRisersRes.structuredContent);
    assert(Array.isArray(playerRisersRes.structuredContent.result.rows));
    assert(Array.isArray(playerRisersRes.structuredContent.result.columns));

    // 38. get_standings_deep
    const standingsDeepTool = toolMap.get("get_standings_deep");
    assert(standingsDeepTool);
    const standingsDeepRes = await standingsDeepTool.execute("call-standings-deep", { season: "2023-24", top: 3 }, undefined);
    assert(standingsDeepRes.structuredContent);
    assert(Array.isArray(standingsDeepRes.structuredContent.result.rows));
    assert(Array.isArray(standingsDeepRes.structuredContent.result.columns));

    // 39. get_warehouse_freshness
    const warehouseFreshnessTool = toolMap.get("get_warehouse_freshness");
    assert(warehouseFreshnessTool);
    const warehouseFreshnessRes = await warehouseFreshnessTool.execute("call-warehouse-freshness", {}, undefined);
    assert(warehouseFreshnessRes.structuredContent);
    assert(Array.isArray(warehouseFreshnessRes.structuredContent.result.rows));
    assert(Array.isArray(warehouseFreshnessRes.structuredContent.result.columns));

    // 40. get_finder
    const finderTool = toolMap.get("get_finder");
    assert(finderTool);
    const finderRes = await finderTool.execute("call-finder", { mode: "streak", team_abbrev: "BOS" }, undefined);
    assert(finderRes.structuredContent);
    assert(Array.isArray(finderRes.structuredContent.result.rows));
    assert(Array.isArray(finderRes.structuredContent.result.columns));

    // 41. get_draft_model
    const draftModelTool = toolMap.get("get_draft_model");
    assert(draftModelTool);
    const draftModelRes = await draftModelTool.execute("call-draft-model", { season: "2025" }, undefined);
    assert(draftModelRes.structuredContent);
    assert(Array.isArray(draftModelRes.structuredContent.result.rows));
    assert(Array.isArray(draftModelRes.structuredContent.result.columns));

    // 42. get_leaderboard_deltas
    const leaderboardDeltasTool = toolMap.get("get_leaderboard_deltas");
    assert(leaderboardDeltasTool);
    const leaderboardDeltasRes = await leaderboardDeltasTool.execute("call-leaderboard-deltas", { season: "2023-24", days: 7 }, undefined);
    assert(leaderboardDeltasRes.structuredContent);
    assert(Array.isArray(leaderboardDeltasRes.structuredContent.result.rows));
    assert(Array.isArray(leaderboardDeltasRes.structuredContent.result.columns));

    // 43. get_player_ratings
    const playerRatingsTool = toolMap.get("get_player_ratings");
    assert(playerRatingsTool);
    const playerRatingsRes = await playerRatingsTool.execute("call-player-ratings", { season: "2023-24", metric: "offense", limit: 5 }, undefined);
    assert(playerRatingsRes.structuredContent);
    assert(Array.isArray(playerRatingsRes.structuredContent.result.rows));
    assert(Array.isArray(playerRatingsRes.structuredContent.result.columns));

    // 44. get_risers
    const risersTool = toolMap.get("get_risers");
    assert(risersTool);
    const risersRes = await risersTool.execute("call-risers", { season: "2023-24", weeks: 4 }, undefined);
    assert(risersRes.structuredContent);
    assert(Array.isArray(risersRes.structuredContent.result.rows));
    assert(Array.isArray(risersRes.structuredContent.result.columns));

    // 45. get_team_four_factors
    const teamFourFactorsTool = toolMap.get("get_team_four_factors");
    assert(teamFourFactorsTool);
    const teamFourFactorsRes = await teamFourFactorsTool.execute("call-team-four-factors", { team: "BOS", season: "2023-24" }, undefined);
    assert(teamFourFactorsRes.structuredContent);
    assert(Array.isArray(teamFourFactorsRes.structuredContent.result.rows));
    assert(Array.isArray(teamFourFactorsRes.structuredContent.result.columns));

    // 46. get_streaks
    const streaksTool = toolMap.get("get_streaks");
    assert(streaksTool);
    const streaksRes = await streaksTool.execute("call-streaks", { stat: "points" }, undefined);
    assert(streaksRes.structuredContent);
    assert(Array.isArray(streaksRes.structuredContent.result.rows));
    assert(Array.isArray(streaksRes.structuredContent.result.columns));

    // 47. get_playtype_profile
    const playtypeTool = toolMap.get("get_playtype_profile");
    assert(playtypeTool);
    const playtypeRes = await playtypeTool.execute("call-playtype", { subject: "LeBron James" }, undefined);
    assert(playtypeRes.structuredContent);
    assert(Array.isArray(playtypeRes.structuredContent.result.rows));
    assert(Array.isArray(playtypeRes.structuredContent.result.columns));

    // 48. get_defensive_matchups
    const defMatchupsTool = toolMap.get("get_defensive_matchups");
    assert(defMatchupsTool);
    const defMatchupsRes = await defMatchupsTool.execute("call-def-matchups", { player: "LeBron James" }, undefined);
    assert(defMatchupsRes.structuredContent);
    assert(Array.isArray(defMatchupsRes.structuredContent.result.rows));
    assert(Array.isArray(defMatchupsRes.structuredContent.result.columns));

    // 49. get_head_to_head
    const h2hTool = toolMap.get("get_head_to_head");
    assert(h2hTool);
    const h2hRes = await h2hTool.execute("call-h2h", { player: "LeBron James", opponent: "BOS" }, undefined);
    assert(h2hRes.structuredContent);
    assert(Array.isArray(h2hRes.structuredContent.result.rows));
    assert(Array.isArray(h2hRes.structuredContent.result.columns));

    // 51. get_transactions
    const txnTool = toolMap.get("get_transactions");
    assert(txnTool);
    const txnRes = await txnTool.execute("call-transactions", { team: "BOS" }, undefined);
    assert(txnRes.structuredContent);
    assert(Array.isArray(txnRes.structuredContent.result.rows));
    assert(Array.isArray(txnRes.structuredContent.result.columns));

    // 52. get_wowy
    const wowyTool = toolMap.get("get_wowy");
    assert(wowyTool);
    const wowyRes = await wowyTool.execute("call-wowy", { player_a: "LeBron James", player_b: "Anthony Davis", season: "2023-24" }, undefined);
    assert(wowyRes.structuredContent);
    assert(Array.isArray(wowyRes.structuredContent.result.rows));
    assert(Array.isArray(wowyRes.structuredContent.result.columns));

    // 53. get_shot_compare
    const shotCompareTool = toolMap.get("get_shot_compare");
    assert(shotCompareTool);
    const shotCompareRes = await shotCompareTool.execute("call-shot-compare", { a: "LeBron James", b: "Stephen Curry", season: "2023-24" }, undefined);
    assert(shotCompareRes.structuredContent);
    assert(Array.isArray(shotCompareRes.structuredContent.result.rows));
    assert(Array.isArray(shotCompareRes.structuredContent.result.columns));

    // 54. get_raptor_history
    const raptorTool = toolMap.get("get_raptor_history");
    assert(raptorTool);
    const raptorRes = await raptorTool.execute("call-raptor", { player: "LeBron James" }, undefined);
    assert(raptorRes.structuredContent);
    assert(Array.isArray(raptorRes.structuredContent.result.rows));
    assert(Array.isArray(raptorRes.structuredContent.result.columns));

    // 56. get_team_game_log
    const teamGameLogTool = toolMap.get("get_team_game_log");
    assert(teamGameLogTool);
    const teamGameLogRes = await teamGameLogTool.execute("call-team-game-log", { team: "BOS", limit: 10 }, undefined);
    assert(teamGameLogRes.structuredContent);
    assert(Array.isArray(teamGameLogRes.structuredContent.result.rows));
    assert(Array.isArray(teamGameLogRes.structuredContent.result.columns));

    // 57. get_zone_deltas
    const zoneDeltasTool = toolMap.get("get_zone_deltas");
    assert(zoneDeltasTool);
    const zoneDeltasRes = await zoneDeltasTool.execute("call-zone-deltas", { player: "LeBron James", season: 2025 }, undefined);
    assert(zoneDeltasRes.structuredContent);
    assert(Array.isArray(zoneDeltasRes.structuredContent.result.rows));
    assert(Array.isArray(zoneDeltasRes.structuredContent.result.columns));

    // 58. search_shots
    const searchShotsTool = toolMap.get("search_shots");
    assert(searchShotsTool);
    const searchShotsRes = await searchShotsTool.execute("call-search-shots", { player: "LeBron James", limit: 5 }, undefined);
    assert(searchShotsRes.structuredContent);
    assert(Array.isArray(searchShotsRes.structuredContent.result.rows));
    assert(Array.isArray(searchShotsRes.structuredContent.result.columns));

    // 59. get_stint_timeline
    const stintTimelineTool = toolMap.get("get_stint_timeline");
    assert(stintTimelineTool);
    const stintTimelineRes = await stintTimelineTool.execute("call-stint-timeline", { game_id: "0022300001" }, undefined);
    assert(stintTimelineRes.structuredContent);
    assert(Array.isArray(stintTimelineRes.structuredContent.result.rows));
    assert(Array.isArray(stintTimelineRes.structuredContent.result.columns));

    // 60. get_possession_log
    const possessionLogTool = toolMap.get("get_possession_log");
    assert(possessionLogTool);
    const possessionLogRes = await possessionLogTool.execute("call-possession-log", { game_id: "0022300001" }, undefined);
    assert(possessionLogRes.structuredContent);
    assert(Array.isArray(possessionLogRes.structuredContent.result.rows));
    assert(Array.isArray(possessionLogRes.structuredContent.result.columns));

    // 61. get_elo
    const eloTool = toolMap.get("get_elo");
    assert(eloTool);
    const eloRes = await eloTool.execute("call-elo", { season: "2024-25" }, undefined);
    assert(eloRes.structuredContent);
    assert(Array.isArray(eloRes.structuredContent.result.rows));
    assert(Array.isArray(eloRes.structuredContent.result.columns));

    // 62. get_team_shot_zones
    const teamShotZonesTool = toolMap.get("get_team_shot_zones");
    assert(teamShotZonesTool);
    const teamShotZonesRes = await teamShotZonesTool.execute("call-team-shot-zones", { teams: "BOS,LAL", season: "2024-25" }, undefined);
    assert(teamShotZonesRes.structuredContent);
    assert(Array.isArray(teamShotZonesRes.structuredContent.result.rows));
    assert(Array.isArray(teamShotZonesRes.structuredContent.result.columns));

    // 63. get_historical_leaders
    const histLeadersTool = toolMap.get("get_historical_leaders");
    assert(histLeadersTool);
    const histLeadersRes = await histLeadersTool.execute("call-historical-leaders", { category: "pts", start_season: 2023, end_season: 2024, limit: 5 }, undefined);
    assert(histLeadersRes.structuredContent);
    assert(Array.isArray(histLeadersRes.structuredContent.result.rows));
    assert(Array.isArray(histLeadersRes.structuredContent.result.columns));

    // 64. get_today
    const todayTool = toolMap.get("get_today");
    assert(todayTool);
    const todayRes = await todayTool.execute("call-today", { season: "2024-25" }, undefined);
    assert(todayRes.structuredContent);
    assert(Array.isArray(todayRes.structuredContent.result.rows));
    assert(Array.isArray(todayRes.structuredContent.result.columns));

    // 66. get_tracking_profile
    const trackingTool = toolMap.get("get_tracking_profile");
    assert(trackingTool);
    const trackingRes = await trackingTool.execute("call-tracking", { player: "LeBron James", measure_type: "Drives" }, undefined);
    assert(trackingRes.structuredContent);
    assert(Array.isArray(trackingRes.structuredContent.result.rows));
    assert(Array.isArray(trackingRes.structuredContent.result.columns));

    // 67. get_rest_advantage
    const restAdvTool = toolMap.get("get_rest_advantage");
    assert(restAdvTool);
    const restAdvRes = await restAdvTool.execute("call-rest-advantage", { team: "BOS", season: "2025-26" }, undefined);
    assert(restAdvRes.structuredContent);
    assert(Array.isArray(restAdvRes.structuredContent.result.rows));
    assert(Array.isArray(restAdvRes.structuredContent.result.columns));

    // 68. get_rapm_prior
    const rapmPriorTool = toolMap.get("get_rapm_prior");
    assert(rapmPriorTool);
    const rapmPriorRes = await rapmPriorTool.execute("call-rapm-prior", { player: "Nikola Jokić" }, undefined);
    assert(rapmPriorRes.structuredContent);
    assert(Array.isArray(rapmPriorRes.structuredContent.result.rows));
    assert(Array.isArray(rapmPriorRes.structuredContent.result.columns));

    // 69. search_game_logs
    const gameLogsTool = toolMap.get("search_game_logs");
    assert(gameLogsTool);
    const gameLogsRes = await gameLogsTool.execute("call-game-logs", { player: "Jayson Tatum", min_points: 30, season: "2025-26" }, undefined);
    assert(gameLogsRes.structuredContent);
    assert(Array.isArray(gameLogsRes.structuredContent.result.rows));
    assert(Array.isArray(gameLogsRes.structuredContent.result.columns));

    // 70. get_dataset
    const datasetTool = toolMap.get("get_dataset");
    assert(datasetTool);
    const datasetRes = await datasetTool.execute("call-dataset", { name: "standings", season: "2026-27" }, undefined);
    assert(datasetRes.structuredContent);
    assert(Array.isArray(datasetRes.structuredContent.result.rows));
    assert(Array.isArray(datasetRes.structuredContent.result.columns));

    // 71. get_dataset_freshness
    const datasetFreshTool = toolMap.get("get_dataset_freshness");
    assert(datasetFreshTool);
    const datasetFreshRes = await datasetFreshTool.execute("call-dataset-freshness", {}, undefined);
    assert(datasetFreshRes.structuredContent);
    assert(Array.isArray(datasetFreshRes.structuredContent.result.rows));
    assert(Array.isArray(datasetFreshRes.structuredContent.result.columns));

    // 72. get_career_arc
    const careerArcTool = toolMap.get("get_career_arc");
    assert(careerArcTool);
    const careerArcRes = await careerArcTool.execute("call-career-arc", { player: "LeBron James" }, undefined);
    assert(careerArcRes.structuredContent);
    assert(Array.isArray(careerArcRes.structuredContent.result.rows));
    assert(Array.isArray(careerArcRes.structuredContent.result.columns));

    // 73. run_python
    const runPythonTool = toolMap.get("run_python");
    assert(runPythonTool);
    const runPythonRes = await runPythonTool.execute("call-run-python", { code: "print('hello from test')" }, undefined);
    assert(runPythonRes.structuredContent);
    assert(Array.isArray(runPythonRes.structuredContent.result.rows));
    assert(Array.isArray(runPythonRes.structuredContent.result.columns));

    // 74. get_matchup_preview
    const matchupPreviewTool = toolMap.get("get_matchup_preview");
    assert(matchupPreviewTool);
    assert.equal(matchupPreviewTool.name, "get_matchup_preview");
    const matchupPreviewRes = await matchupPreviewTool.execute("call-matchup-preview", { a: "BOS", b: "MIA" }, undefined);
    assert(matchupPreviewRes.structuredContent);
    assert.equal(matchupPreviewRes.structuredContent.tool, "get_matchup_preview");
    assert(Array.isArray(matchupPreviewRes.structuredContent.result.rows), "matchup preview rows must be an array so the answer can cite it");
    assert(Array.isArray(matchupPreviewRes.structuredContent.result.columns), "matchup preview columns must be an array");
    assert(matchupPreviewRes.structuredContent.result.columns.includes("section"), "matchup preview columns must describe the emitted section key");
    for (const row of matchupPreviewRes.structuredContent.result.rows) {
      assert(row && typeof row === "object" && Object.hasOwn(row, "section"), "matchup preview row must be an object with a section key");
    }

    // 76. get_regression_check
    const regressionCheckTool = toolMap.get("get_regression_check");
    assert(regressionCheckTool);
    assert.equal(regressionCheckTool.name, "get_regression_check");
    const regressionCheckRes = await regressionCheckTool.execute("call-regression-check", { player: "LeBron James" }, undefined);
    assert(regressionCheckRes.structuredContent);
    assert.equal(regressionCheckRes.structuredContent.tool, "get_regression_check");
    assert(Array.isArray(regressionCheckRes.structuredContent.result.rows), "regression check rows must be an array so the answer can cite it");
    assert(Array.isArray(regressionCheckRes.structuredContent.result.columns), "regression check columns must be an array");
    assert(regressionCheckRes.structuredContent.result.columns.includes("section"), "regression check columns must describe the emitted section key");
    for (const row of regressionCheckRes.structuredContent.result.rows) {
      assert(row && typeof row === "object" && Object.hasOwn(row, "section"), "regression check row must be an object with a section key");
    }

    // 77. get_scout_pack
    const scoutPackTool = toolMap.get("get_scout_pack");
    assert(scoutPackTool);
    assert.equal(scoutPackTool.name, "get_scout_pack");
    const scoutPackRes = await scoutPackTool.execute("call-scout-pack", { team: "BOS", opponent: "MIA" }, undefined);
    assert(scoutPackRes.structuredContent);
    assert.equal(scoutPackRes.structuredContent.tool, "get_scout_pack");
    assert(Array.isArray(scoutPackRes.structuredContent.result.rows), "scout pack rows must be an array so the answer can cite it");
    assert(Array.isArray(scoutPackRes.structuredContent.result.columns), "scout pack columns must be an array");
    assert(scoutPackRes.structuredContent.result.columns.includes("section"), "scout pack columns must describe the emitted section key");
    for (const row of scoutPackRes.structuredContent.result.rows) {
      assert(row && typeof row === "object" && Object.hasOwn(row, "section"), "scout pack row must be an object with a section key");
    }

    // 78. get_rotation_check
    const rotationCheckTool = toolMap.get("get_rotation_check");
    assert(rotationCheckTool);
    assert.equal(rotationCheckTool.name, "get_rotation_check");
    const rotationCheckRes = await rotationCheckTool.execute("call-rotation-check", { team: "BOS" }, undefined);
    assert(rotationCheckRes.structuredContent);
    assert.equal(rotationCheckRes.structuredContent.tool, "get_rotation_check");
    assert(Array.isArray(rotationCheckRes.structuredContent.result.rows), "rotation check rows must be an array so the answer can cite it");
    assert(Array.isArray(rotationCheckRes.structuredContent.result.columns), "rotation check columns must be an array");
    assert(rotationCheckRes.structuredContent.result.columns.includes("section"), "rotation check columns must describe the emitted section key");
    for (const row of rotationCheckRes.structuredContent.result.rows) {
      assert(row && typeof row === "object" && Object.hasOwn(row, "section"), "rotation check row must be an object with a section key");
    }

    // 79. get_injury_impact
    const injuryImpactTool = toolMap.get("get_injury_impact");
    assert(injuryImpactTool);
    assert.equal(injuryImpactTool.name, "get_injury_impact");
    const injuryImpactRes = await injuryImpactTool.execute("call-injury-impact", { team: "BOS" }, undefined);
    assert(injuryImpactRes.structuredContent);
    assert.equal(injuryImpactRes.structuredContent.tool, "get_injury_impact");
    assert(Array.isArray(injuryImpactRes.structuredContent.result.rows), "injury impact rows must be an array so the answer can cite it");
    assert(Array.isArray(injuryImpactRes.structuredContent.result.columns), "injury impact columns must be an array");
    assert(injuryImpactRes.structuredContent.result.columns.includes("section"), "injury impact columns must describe the emitted section key");
    for (const row of injuryImpactRes.structuredContent.result.rows) {
      assert(row && typeof row === "object" && Object.hasOwn(row, "section"), "injury impact row must be an object with a section key");
    }

    // 80. get_matchup_brief
    const matchupBriefTool = toolMap.get("get_matchup_brief");
    assert(matchupBriefTool);
    assert.equal(matchupBriefTool.name, "get_matchup_brief");
    const matchupBriefRes = await matchupBriefTool.execute("call-matchup-brief", { a: "BOS", b: "MIA" }, undefined);
    assert(matchupBriefRes.structuredContent);
    assert.equal(matchupBriefRes.structuredContent.tool, "get_matchup_brief");
    assert(Array.isArray(matchupBriefRes.structuredContent.result.rows), "matchup brief rows must be an array so the answer can cite it");
    assert(Array.isArray(matchupBriefRes.structuredContent.result.columns), "matchup brief columns must be an array");
    assert(matchupBriefRes.structuredContent.result.columns.includes("section"), "matchup brief columns must describe the emitted section key");
    for (const row of matchupBriefRes.structuredContent.result.rows) {
      assert(row && typeof row === "object" && Object.hasOwn(row, "section"), "matchup brief row must be an object with a section key");
    }

    // 81. get_watchlist
    const watchlistTool = toolMap.get("get_watchlist");
    assert(watchlistTool);
    assert.equal(watchlistTool.name, "get_watchlist");
    const watchlistRes = await watchlistTool.execute("call-watchlist", { season: "2025-26" }, undefined);
    assert(watchlistRes.structuredContent);
    assert.equal(watchlistRes.structuredContent.tool, "get_watchlist");

    // 82. get_games_on_date
    const gamesOnDateTool = toolMap.get("get_games_on_date");
    assert(gamesOnDateTool);
    assert.equal(gamesOnDateTool.name, "get_games_on_date");
    assert.deepEqual(gamesOnDateTool.parameters.required, ["game_date"]);
    const gamesOnDateRes = await gamesOnDateTool.execute("call-games-on-date", { game_date: "01/15/2025", season: "2024-25" }, undefined);
    assert(gamesOnDateRes.structuredContent);
    assert.equal(gamesOnDateRes.structuredContent.tool, "get_games_on_date");

    // 84. get_award_race
    const awardRaceTool = toolMap.get("get_award_race");
    assert(awardRaceTool);
    assert.equal(awardRaceTool.name, "get_award_race");
    assert.deepEqual(awardRaceTool.parameters.required, ["award"]);
    const awardRaceRes = await awardRaceTool.execute("call-award-race", { award: "MVP", season: "2024-25" }, undefined);
    assert(awardRaceRes.structuredContent);
    assert.equal(awardRaceRes.structuredContent.tool, "get_award_race");
    assert(Array.isArray(awardRaceRes.structuredContent.result.rows), "award race rows must be an array so the answer can cite it");
    assert(Array.isArray(awardRaceRes.structuredContent.result.columns), "award race columns must be an array");

    // 85. get_last_x
    const lastXTool = toolMap.get("get_last_x");
    assert(lastXTool);
    assert.equal(lastXTool.name, "get_last_x");
    assert.deepEqual(lastXTool.parameters.required, ["player_id"]);
    const lastXRes = await lastXTool.execute("call-last-x", { player_id: 2544, n: 5, season: "2024-25" }, undefined);
    assert(lastXRes.structuredContent);
    assert.equal(lastXRes.structuredContent.tool, "get_last_x");
    assert(Array.isArray(lastXRes.structuredContent.result.rows), "last-x rows must be an array so the answer can cite it");
    assert(Array.isArray(lastXRes.structuredContent.result.columns), "last-x columns must be an array");

    // 86. get_player_report
    const playerReportTool = toolMap.get("get_player_report");
    assert(playerReportTool);
    assert.equal(playerReportTool.name, "get_player_report");
    assert.deepEqual(playerReportTool.parameters.required, ["player"]);
    const playerReportRes = await playerReportTool.execute("call-player-report", { player: 2544, season: "2024-25" }, undefined);
    assert(playerReportRes.structuredContent);
    assert.equal(playerReportRes.structuredContent.tool, "get_player_report");
    assert(Array.isArray(playerReportRes.structuredContent.result.rows), "player report rows must be an array so the answer can cite it");
    assert(Array.isArray(playerReportRes.structuredContent.result.columns), "player report columns must be an array");

    // 87. get_team_hub
    const teamHubTool = toolMap.get("get_team_hub");
    assert(teamHubTool);
    assert.equal(teamHubTool.name, "get_team_hub");
    assert.deepEqual(teamHubTool.parameters.required, ["team_id"]);
    const teamHubRes = await teamHubTool.execute("call-team-hub", { team_id: 1610612747, season: "2024-25" }, undefined);
    assert(teamHubRes.structuredContent);
    assert.equal(teamHubRes.structuredContent.tool, "get_team_hub");
    assert(Array.isArray(teamHubRes.structuredContent.result.rows), "team hub rows must be an array so the answer can cite it");
    assert(Array.isArray(teamHubRes.structuredContent.result.columns), "team hub columns must be an array");

    const lineupsTool = toolMap.get("get_lineups");
    assert(lineupsTool);
    assert.equal(lineupsTool.name, "get_lineups");
    assert.deepEqual(lineupsTool.parameters.required, ["team_id"]);
    const lineupsRes = await lineupsTool.execute("call-lineups", { team_id: 1610612747, season: "2024-25" }, undefined);
    assert(lineupsRes.structuredContent);
    assert.equal(lineupsRes.structuredContent.tool, "get_lineups");
    assert(Array.isArray(lineupsRes.structuredContent.result.rows), "lineups rows must be an array so the answer can cite it");
    assert(Array.isArray(lineupsRes.structuredContent.result.columns), "lineups columns must be an array");

    const splitsTool = toolMap.get("get_splits");
    assert(splitsTool);
    assert.equal(splitsTool.name, "get_splits");
    assert.deepEqual(splitsTool.parameters.required, ["player_id"]);
    const splitsRes = await splitsTool.execute("call-splits", { player_id: 2544, season: "2024-25" }, undefined);
    assert(splitsRes.structuredContent);
    assert.equal(splitsRes.structuredContent.tool, "get_splits");
    assert(Array.isArray(splitsRes.structuredContent.result.rows), "splits rows must be an array so the answer can cite it");
    assert(Array.isArray(splitsRes.structuredContent.result.columns), "splits columns must be an array");

    const recapTool = toolMap.get("get_recap");
    assert(recapTool);
    assert.equal(recapTool.name, "get_recap");
    assert.deepEqual(recapTool.parameters.required, ["game_id"]);

    const scoutingReportTool = toolMap.get("get_scouting_report");
    assert(scoutingReportTool);
    assert.equal(scoutingReportTool.name, "get_scouting_report");
    assert.deepEqual(scoutingReportTool.parameters.required, ["team_id"]);
    const scoutingReportRes = await scoutingReportTool.execute("call-scouting-report", { team_id: 1610612747, season: "2024-25" }, undefined);
    assert(scoutingReportRes.structuredContent);
    assert.equal(scoutingReportRes.structuredContent.tool, "get_scouting_report");
    assert(Array.isArray(scoutingReportRes.structuredContent.result.rows), "scouting report rows must be an array so the answer can cite it");
    assert(Array.isArray(scoutingReportRes.structuredContent.result.columns), "scouting report columns must be an array");

    const anchorToolNames = bridge.tools.map(tool => tool.name);
    assert.equal(new Set(anchorToolNames).size, bridge.tools.length);
    const columnlessTools = new Set(["get_watchlist", "get_games_on_date"]);
    const rowslessTools = new Set(["warehouse_schema"]);
    const observedRowsless = new Set();
    const observedColumnless = new Set();
    const anchorArgs = {
      sql_exec: { sql: "SELECT PTS, _source FROM silver_hist_player_seasons ORDER BY PTS" },
      warehouse_schema: {},
      get_rapm: { player: "Jayson Tatum", season: "2024-25" },
      get_impact_rank: { player: "Jaylen Brown", season: "2025-26" },
      get_game_prediction: { a: "BOS", b: "MIA", n_sims: 100 },
      get_wpa_leaders: { season: 2025, limit: 5 },
      get_comps: { player_id: 2544, season: "2023-24", k: 3 },
      get_era_comps: { player_id: 2544, season: "1985-86", k: 3 },
      get_lineup_stats: { team: "BOS", season: "2023-24", limit: 5 },
      get_lineup_on_off: { team: "OKC", players: "Shai Gilgeous-Alexander, Jalen Williams", season: "2025-26" },
      get_salary_history: { season: "2003-04" },
      get_win_prob: { team_a: "BOS", team_b: "MIA" },
      get_on_off: { player_id: 2544, team_id: 1610612747, season: "2023-24" },
      get_availability_impact: { player: "Joel Embiid", season: "2024-25" },
      get_on_off_leaders: { team: "OKC", season: "2024-25", limit: 10 },
      get_shot_zones: { player_id: 2544, season: "2023-24", min_attempts: 50 },
      get_four_factors: { team: "BOS" },
      get_clutch_stats: { player: "LeBron James" },
      get_competitive_ratings: { team: "BOS" },
      get_hustle: { scope: "player" },
      get_injuries: { team: "BOS" },
      get_news_feed: { team: "BOS", limit: 5 },
      get_award_results: { view: "winner", award: "mvp" },
      get_standings: { season: "2023-24" },
      get_rest: { team_abbrev: "BOS", season: "2023-24" },
      get_team_trajectory: { team: "BOS", seasons_back: 3 },
      get_ratings: { team: "BOS" },
      get_rookie_leaders: { stat: "ppg", limit: 5 },
      get_cap_ledger: { team: "BOS" },
      get_cap_scenario: { team: "BOS", signings: "12000000" },
      get_cap_table: {},
      get_leaders: { stat_category: "PTS" },
      get_lineup_leaders: { min_minutes: 100 },
      get_playoffs: { season: "2023-24" },
      get_team_leaders: { stat_category: "AST", season: "2023-24" },
      get_team_compare: { stat_category: "PTS", top: 3, season: "2023-24" },
      get_elo_standings: { season: "2023-24", limit: 5 },
      get_draft_board: { season: "2025" },
      get_fa_plan: { team: "OKC", fa_year: "2027" },
      get_free_agents: { team: "BOS" },
      get_prospect: { player: "Cooper Flagg", draft_year: "2027" },
      get_combine: { season: "2025" },
      get_young_player_usage: { max_age: 22, min_minutes: 1000 },
      get_contract_value: { player: "NonexistentPlayer" },
      get_trade_check: { team_a: "BOS", team_b: "MIA" },
      get_trade_legality: { legs: JSON.stringify([{ from: "BOS", to: "MIA", players: "Jrue Holiday", picks: [{ year: 2029, round: 1 }] }, { from: "MIA", to: "BOS", players: "Tyler Herro" }]) },
      get_trade_value: { team_a: "BOS", team_b: "MIA" },
      get_trade_partners: { player: "Jaylen Brown", season: "2026-27" },
      get_trade_targets: { need: "defensive wing", position: "wing", max_salary: 20000000, team: "MEM" },
      get_draft_capital: { team: "BOS" },
      get_pick_value: { side_a: "5,18", side_b: "3" },
      get_situational_splits: { entity: "LeBron James" },
      get_playoff_sim: { season: "2023-24", sims: 100 },
      get_playoff_team_ratings: { season: "2023-24", limit: 5 },
      get_player_risers: { season: "2023-24", n: 5 },
      get_standings_deep: { season: "2023-24", top: 3 },
      get_warehouse_freshness: {},
      get_finder: { mode: "streak", team_abbrev: "BOS" },
      get_draft_model: { season: "2025" },
      get_leaderboard_deltas: { season: "2023-24", days: 7 },
      get_player_ratings: { season: "2023-24", metric: "offense", limit: 5 },
      get_risers: { season: "2023-24", weeks: 4 },
      get_team_four_factors: { team: "BOS", season: "2023-24" },
      get_streaks: { stat: "points" },
      get_rarity_events: { min_points: 50, min_blocks: 5, start_date: "2023-01-01", end_date: "2023-12-31" },
      get_playtype_profile: { subject: "LeBron James" },
      get_defensive_matchups: { player: "LeBron James" },
      get_head_to_head: { player: "LeBron James", opponent: "BOS" },
      get_value_contracts: { team: "OKC", season: "2025-26" },
      get_transactions: { team: "BOS" },
      get_wowy: { player_a: "LeBron James", player_b: "Anthony Davis", season: "2023-24" },
      get_shot_compare: { a: "LeBron James", b: "Stephen Curry", season: "2023-24" },
      get_raptor_history: { player: "LeBron James" },
      get_team_game_log: { team: "BOS", limit: 10 },
      get_zone_deltas: { player: "LeBron James", season: 2025 },
      get_shot_zone_leaders: { zone: "rim", season: "2024-25", min_attempts: 150, limit: 3 },
      search_shots: { player: "LeBron James", limit: 5 },
      get_shot_chart: { player: "LeBron James" },
      get_phase_shot_splits: { player: "LeBron James" },
      get_stint_timeline: { game_id: "0022300001" },
      get_possession_log: { game_id: "0022300001" },
      get_elo: { season: "2024-25" },
      get_team_shot_zones: { teams: "BOS,LAL", season: "2024-25" },
      get_historical_leaders: { category: "pts", start_season: 2023, end_season: 2024, limit: 5 },
      get_today: { season: "2024-25" },
      get_tracking_profile: { player: "LeBron James", measure_type: "Drives" },
      get_rest_advantage: { team: "BOS", season: "2025-26" },
      get_rapm_prior: { player: "Nikola Jokić" },
      search_game_logs: { player: "Jayson Tatum", min_points: 30, season: "2025-26" },
      get_dataset: { name: "standings", season: "2026-27" },
      get_dataset_freshness: {},
      get_career_arc: { player: "LeBron James" },
      run_python: { code: "print('hello from test')" },
      get_matchup_preview: { a: "BOS", b: "MIA" },
      get_regression_check: { player: "LeBron James" },
      get_scout_pack: { team: "BOS", opponent: "MIA" },
      get_opponent_scout: { team: "BOS", opponent: "MIA" },
      get_rotation_check: { team: "BOS" },
      get_injury_impact: { team: "BOS" },
      get_matchup_brief: { a: "BOS", b: "MIA" },
      get_watchlist: { season: "2025-26" },
      get_games_on_date: { game_date: "01/15/2025", season: "2024-25" },
      get_award_race: { award: "MVP", season: "2024-25" },
      get_last_x: { player_id: 2544, n: 5, season: "2024-25" },
      get_player_report: { player: 2544, season: "2024-25" },
      get_team_hub: { team_id: 1610612747, season: "2024-25" },
      get_lineups: { team_id: 1610612747, season: "2024-25" },
      get_splits: { player_id: 2544, season: "2024-25" },
      get_recap: { game_id: "0022300001", season: "2024-25" },
      get_scouting_report: { team_id: 1610612747, season: "2024-25" },
      web_search: { query: " " },
      web_fetch: { url: "http://127.0.0.1/" },
      get_roster_fit: { team: "BOS", season: "2024-25" },
      get_expectations: { team: "BOS", season: "2024-25" }
    };
    let wrapperInvocations = 0;
    let toolsExercised = 0;
    let rowsToolsWithRows = 0;
    let citationsValidated = 0;
    let assertionsPassed = 0;
    for (const toolName of anchorToolNames) {
      const tool = toolMap.get(toolName);
      assert(tool, `${toolName} must exist in the live catalogue`);
      assert(Object.hasOwn(anchorArgs, toolName), `${toolName} needs an entry in anchorArgs`);
      const res = await tool.execute(`call-anchor-${toolName}`, anchorArgs[toolName], undefined);
      wrapperInvocations++;
      assert(res.structuredContent, `${toolName} returned no structured content`);
      const record = bridge.results.get(res.structuredContent.ref);
      assert(record, `${toolName} left no retained source record`);
      const sourced = sourceResult(record);
      assertionsPassed++;
      assert.equal(sourced.structuredContent.tool, toolName);
      const result = sourced.structuredContent.result;
      toolsExercised++;
      if (result.rows === undefined) { observedRowsless.add(toolName); continue; }
      rowsToolsWithRows++;
      assertionsPassed++;
      assert(Array.isArray(result.rows), `${toolName} rows must be an array`);
      assertionsPassed++;
      if (result.columns === undefined) observedColumnless.add(toolName);
      if (columnlessTools.has(toolName)) {
        assert(result.columns === undefined && result.rows.length === 0, `${toolName} must expose no columns only when it returns no rows`);
      } else {
        assert(Array.isArray(result.columns), `${toolName} columns must be an array`);
      }
      if (result.rows.length === 0) continue;
      const citedColumn = result.columns.find(column => typeof column === "string" && Object.hasOwn(result.rows[0], column));
      assertionsPassed++;
      assert(citedColumn, `${toolName} cited column must exist on the real first row`);
      const submission = validateAnswerSubmission({
        blocks: [{ text: `Anchor for ${toolName}`, anchors: [{ ref: record.ref, row: 0, columns: [citedColumn] }] }]
      }, ref => ref === record.ref ? record : undefined);
      assertionsPassed++;
      assert.equal(submission.blocks[0].text, `Anchor for ${toolName}`);
      citationsValidated++;
    }
    const expectedRowsTools = anchorToolNames.length - rowslessTools.size;
    assert.equal(rowsToolsWithRows, expectedRowsTools, `${rowsToolsWithRows} of ${anchorToolNames.length} tools exposed rows; expected ${expectedRowsTools} because only ${[...rowslessTools].join(", ")} may omit rows, so a rows-bearing tool regressed and lost its rows`);
    assert.deepEqual([...observedRowsless].sort(), [...rowslessTools].sort(), `rowsless identity was [${[...observedRowsless].sort().join(", ")}]; expected exactly [${[...rowslessTools].sort().join(", ")}] - a different tool losing rows cannot be masked by another tool gaining them`);
    assert.deepEqual([...observedColumnless].sort(), [...columnlessTools].sort(), `columnless identity was [${[...observedColumnless].sort().join(", ")}]; expected exactly [${[...columnlessTools].sort().join(", ")}]`);
    assert(citationsValidated >= 1, "citation path must validate at least one real source row so a global skip cannot hide");
    console.log(JSON.stringify({ proof: "all-tools-citation-contract", toolsExercised, wrapperInvocations, rowsToolsWithRows, expectedRowsTools, citationsValidated, assertionsPassed, catalogueTools: bridge.tools.length }));
  } finally {
    await bridge.close();
  }
  assert.throws(() => process.kill(pid, 0), /ESRCH/);
});

// Observe the installed Pi/QuickJS contract before adapting the Python bridge.
test("installed SDK distinguishes opaque text from native structured results", async () => {
  const record = {ref: "shape-ref", callId: "shape-call", tool: "schema", response: {
    content: [{type: "text", text: JSON.stringify({tables: {observed: ["PTS"]}})}]}};
  const native = {...tool("native", async () => ({content: [], structuredContent: {tables: {observed: ["PTS"]}}})),
    outputSchema: {type: "object"}};
  const {session, requests} = await fixture("sdk-shape", `
    const opaque = await tools.opaque({});
    const native = await tools.native({});
    return {opaqueType: typeof opaque, outerKeys: Object.keys(JSON.parse(opaque)),
      nestedType: typeof JSON.parse(opaque).response.content[0].text,
      nativeType: typeof native, tables: native.tables};
  `, [tool("opaque", async () => textResult(record)), native]);
  try {
    await session.prompt("Observe installed SDK shape");
    const seen = JSON.stringify(requests[1]);
    for (const text of ["opaqueType", "string", "nestedType", "nativeType", "object", "observed"]) assert(seen.includes(text));
    console.log(JSON.stringify({proof: "installed-sdk-shape", messages: requests[1].messages.filter(m => m.role === "toolResult")}));
  } finally {session.dispose();}
});

test("prior sources expose native data, filter a large schema and recover after MCP text errors", async () => {
  const tables = Object.fromEntries(Array.from({length: 1500}, (_, i) => ["table_" + i,
    [{name: "PTS", type: "DOUBLE", unit: "points_per_game", source: "RAW_SECRET_ROW"}]]));
  const records = [
    {ref: "large-schema", callId: "s", tool: "warehouse_schema", response: {content: [{type: "text", text: JSON.stringify({tables})}]}},
    {ref: "prior-sql", callId: "q", tool: "sql_exec", response: {content: [{type: "text", text: JSON.stringify({ok: true,
      rows: [{PTS: 11.8}, {PTS: 999, secret: "RAW_SECRET_ROW"}], declared_column_semantics: {PTS: {unit: "points_per_game"}},
      season_semantics: {encoding: "end_year"}, meta: {source: "owned-synthetic"}})}]}},
    ...["WarehouseError: exact E580", '{"error":broken'].map((text, i) => ({ref: "error-" + i,
      callId: "e" + i, tool: "sql_exec", response: {isError: true, content: [{type: "text", text}]}})),
    {ref: "domain-failure", callId: "d", tool: "sql_exec", response: {content: [{type: "text", text: '{"ok":false,"error":"SQL exact E581"}'}]}},
  ];
  const before = JSON.stringify(records);
  assert(before.length > 100000);
  const {session, requests} = await fixture("prior-native", `
    const errors = await Promise.all(["error-0", "error-1", "domain-failure"].map(ref => tools.read_source({ref})));
    if (errors.some(value => !value.isError)) throw new Error("Error status lost");
    const schema = await tools.read_source({ref: "large-schema"});
    const sql = await tools.read_source({ref: "prior-sql"});
    return {errors, schema: {ref: schema.ref, tables: Object.entries(schema.result.tables)
      .filter(([name]) => name === "table_17").map(([name, columns]) => ({name, columns: columns.map(c => ({name: c.name, type: c.type, unit: c.unit}))}))},
      sql: {ref: sql.ref, rows: sql.result.rows.filter(r => r.PTS !== 999), units: sql.result.declared_column_semantics,
      season: sql.result.season_semantics, provenance: sql.result.meta}};
  `, [priorSourceTool(records)]);
  try {
    await session.prompt("Read filtered prior data and errors");
    const seen = JSON.stringify(requests[1]);
    for (const text of ["large-schema", "prior-sql", "table_17", "DOUBLE", "points_per_game", "end_year", "owned-synthetic", "WarehouseError: exact E580", "broken", "SQL exact E581"]) assert(seen.includes(text), text);
    assert(!seen.includes("RAW_SECRET_ROW"));
    assert(!seen.includes("table_1499"));
    const calls = session.messages.find(m => m.role === "toolResult").details.calls;
    assert.deepEqual(calls.slice(0,3).map(c => c.status), ["error", "error", "error"]);
    assert(calls[0].error.includes("WarehouseError: exact E580"));
    assert(calls[1].error.includes('{"error":broken'));
    assert(calls[2].error.includes("SQL exact E581"));
    assert.equal(calls.at(-1).status, "ok");
    assert.equal(JSON.stringify(records), before);
    await writeFile(join(root, "prior-host-records.json"), before);
    await writeFile(join(root, "prior-provider-requests.json"), JSON.stringify(requests));
    console.log(JSON.stringify({proof: "prior-native-large-filter-errors", rawBytes: before.length, tables: Object.keys(tables).length}));
  } finally {session.dispose();}
});
test("piloted sql_exec emits gdr schema identity only when explicitly enabled", async () => {
  const sql = "SELECT season, PTS FROM silver_hist_player_seasons ORDER BY PTS";
  const offEnv = { ...process.env };
  delete offEnv.DIME_GDR_PILOT;
  const offBridge = await connectPythonTools({ python: process.env.DIME_PI_PYTHON, cwd: root, env: offEnv });
  try {
    const tool = offBridge.tools.find(t => t.name === "sql_exec");
    const output = await tool.execute("gdr-off", { sql }, undefined);
    assert.equal(output.structuredContent.result.meta.gdr_schema, undefined);
  }
  finally {
    await offBridge.close();
  }
  const onBridge = await connectPythonTools({ python: process.env.DIME_PI_PYTHON, cwd: root, env: { ...process.env, DIME_GDR_PILOT: "1" } });
  try {
    const tool = onBridge.tools.find(t => t.name === "sql_exec");
    const output = await tool.execute("gdr-on", { sql }, undefined);
    const identity = output.structuredContent.result.meta.gdr_schema;
    assert.match(identity?.fingerprint ?? "", /^[0-9a-f]{64}$/);
    assert.deepEqual(identity?.tables, ["silver_hist_player_seasons"]);
  }
  finally {
    await onBridge.close();
  }
});

test("real Python warehouse_schema executes cleanly without unhandled exceptions and returns structured output", async () => {
  const bridge = await connectPythonTools({ python: process.env.DIME_PI_PYTHON, cwd: root,
    env: { ...process.env, DIME_WAREHOUSE: join(root, "owned.duckdb") } });
  const pid = bridge.pid;
  try {
    const tool = bridge.tools.find(t => t.name === "warehouse_schema");
    assert(tool, "warehouse_schema tool must be registered");

    // Clean execution with full schema
    const fullRes = await tool.execute("call-schema-full", {}, undefined);
    assert(fullRes.structuredContent, "Structured content expected for full schema");
    const full = fullRes.structuredContent.result;
    assert.equal(full.tool, "warehouse_schema");
    assert.equal(full.ok, true);
    assert.equal(typeof full.tables, "object");
    assert(full.catalog_scope);
    assert.equal(full.catalog_scope.kind, "declared_read_only_tables");

    // Clean execution with valid selected tables
    const scopedRes = await tool.execute("call-schema-scoped", { tables: ["silver_hist_player_seasons"] }, undefined);
    assert(scopedRes.structuredContent, "Structured content expected for scoped schema");
    const scoped = scopedRes.structuredContent.result;
    assert.equal(scoped.tool, "warehouse_schema");
    assert.equal(scoped.ok, true);
    assert(scoped.tables.silver_hist_player_seasons);
    assert.equal(scoped.catalog_scope.returned_table_count, 1);

    // Clean execution with unknown table: structured failure, no unhandled exception
    const unknownRes = await tool.execute("call-schema-unknown", { tables: ["nonexistent_table", "silver_leaders_pt"] }, undefined);
    assert(unknownRes.structuredContent, "Structured content expected for unknown table");
    const unknown = unknownRes.structuredContent.result;
    assert.equal(unknown.tool, "warehouse_schema");
    assert.equal(unknown.ok, false);
    assert(typeof unknown.error === "string" && unknown.error.includes("unknown declared table"));
    assert.deepEqual(unknown.tables, {});
    assert.deepEqual(unknown.columns, []);
    assert(unknown.did_you_mean && typeof unknown.did_you_mean === "object");
    assert(unknown.did_you_mean.silver_leaders_pt.includes("silver_leaders_pts"));

    // Clean execution with empty table selection: structured failure, no unhandled exception
    const emptyRes = await tool.execute("call-schema-empty", { tables: [] }, undefined);
    assert(emptyRes.structuredContent, "Structured content expected for empty tables");
    const empty = emptyRes.structuredContent.result;
    assert.equal(empty.tool, "warehouse_schema");
    assert.equal(empty.ok, false);
    assert(typeof empty.error === "string" && empty.error.includes("at least one declared table"));
    assert.deepEqual(empty.tables, {});
    assert.deepEqual(empty.columns, []);
  } finally {
    await bridge.close();
  }
  assert.throws(() => process.kill(pid, 0), /ESRCH/);
});

test("createAnalystSession discovers bundled skills regardless of cwd and exposes load_skill inside codemode", async () => {
  const { session, requests } = await fixture("load-skill", `
    const cba = await tools.load_skill({ name: "cba-trade-analysis" });
    const recon = await tools.load_skill({ name: "warehouse-reconciliation" });
    const lineup = await tools.load_skill({ name: "lineups-and-rotations" });
    const stats = await tools.load_skill({ name: "statistical-modeling" });
    const historical = await tools.load_skill({ name: "historical-grain-and-time" });
    const missing = await tools.load_skill({ name: "nonexistent-skill-xyz" });
    return { cbaOk: cba.ok, hasApron: cba.content.includes("First Apron"), reconOk: recon.ok, lineupOk: lineup.ok, statsOk: stats.ok, historicalOk: historical.ok, missingOk: missing.ok, validCount: (missing.available_skills || []).length };
  `, []);
  try {
    await session.prompt("Load bundled skills inside codemode");
    assert(session.systemPrompt.includes("load_skill"));
    assert(session.systemPrompt.includes("cba-trade-analysis"));
    assert(session.systemPrompt.includes("warehouse-reconciliation"));
    assert(session.systemPrompt.includes("lineups-and-rotations"));
    assert(session.systemPrompt.includes("every load_skill call below is a plain direct tool call"));
    assert(session.systemPrompt.includes("historical-grain-and-time"));
    const toolTexts = session.messages.filter(m => m.role === "toolResult").flatMap(m => m.content).map(c => c.text ?? "").join("\n");
    assert(toolTexts.includes('"cbaOk":true'));
    assert(toolTexts.includes('"hasApron":true'));
    assert(toolTexts.includes('"reconOk":true'));
    assert(toolTexts.includes('"lineupOk":true'));
    assert(toolTexts.includes('"statsOk":true'));
    assert(toolTexts.includes('"historicalOk":true'));
    assert(toolTexts.includes('"missingOk":false'));
  } finally {
    session.dispose();
  }
});

test("loadSkillTool reports each successful skill load", async () => {
  const loaded = [];
  const tool = loadSkillTool([{ name: "cba-trade-analysis", filePath: fileURLToPath(import.meta.url) }], name => loaded.push(name));
  await tool.execute("c1", { name: "CBA-Trade-Analysis" });
  await tool.execute("c2", { name: "missing" });
  assert.deepEqual(loaded, ["cba-trade-analysis"]);
});

test("analystEventFrom traces provider retries in the run event stream", () => {
  assert.deepEqual(analystEventFrom({ type: "auto_retry_start", attempt: 1, maxAttempts: 6, delayMs: 5000, errorMessage: "429" }), { type: "tool_call", name: "provider_retry" });
  assert.deepEqual(analystEventFrom({ type: "auto_retry_end", success: false, attempt: 6, finalError: "429" }), { type: "tool_result", name: "provider_retry", status: "fail", error: "429" });
  assert.deepEqual(analystEventFrom({ type: "auto_retry_end", success: true, attempt: 2 }), { type: "tool_result", name: "provider_retry", status: "ok", error: undefined });
  assert.equal(analystEventFrom({ type: "agent_start" }), undefined);
});

test("cap/trade/scenario corpus contracts survive the real MCP round trip and feed trade_verdict", async () => {
  execFileSync(process.env.DIME_PI_PYTHON, ["-B", join(__dirname, "cap_fixture_seed.py")], {
    cwd: root,
    env: { ...process.env, DIME_PI_TEST_ROOT: root, DIME_WAREHOUSE: process.env.DIME_WAREHOUSE },
    stdio: "inherit",
  });
  const { checkSurfaceContract, checkBridgeContract, corpus } = await import("./test-helpers/contract-corpus-checker.mjs");
  const { resolveTradeVerdict } = await import("./dist/trade-verdict.js");
  const bridge = await connectPythonTools({ python: process.env.DIME_PI_PYTHON, cwd: root,
    env: { ...process.env } });
  const pid = bridge.pid;
  try {
    const toolMap = new Map(bridge.tools.map(t => [t.name, t]));
    const legs = JSON.stringify([
      { from: "BOS", to: "NYK", players: ["Jayson Tatum"], picks: [] },
      { from: "NYK", to: "BOS", players: ["Jalen Brunson"], picks: [] },
    ]);
    const calls = {
      get_trade_check: { team_a: "BOS", players_a: "Jayson Tatum", team_b: "NYK", players_b: "Jalen Brunson", season: "2026-27" },
      get_trade_legality: { legs, season: "2026-27" },
      get_cap_scenario: { team: "BOS", signings: "Gamma Example=5M", season: "2026-27" },
      get_cap_table: { season: "2026-27" },
      get_cap_ledger: { team: "BOS" },
    };
    const results = {};
    for (const [surface, args] of Object.entries(calls)) {
      const toolInstance = toolMap.get(surface);
      assert(toolInstance, `${surface} must cross the bridge`);
      const executed = await toolInstance.execute(`corpus-${surface}`, args, undefined);
      const result = executed.structuredContent.result;
      assert(result && typeof result === "object", `${surface} structured result must cross as an object`);
      results[surface] = result;
      const errors = checkBridgeContract(result, surface);
      assert.deepEqual(errors, [], `${surface} MCP round-trip bridge contract drift: ${errors.join("; ")}`);
    }

    for (const [surface, paths] of Object.entries(corpus.mcp_roundtrip.probe_paths)) {
      const result = results[surface];
      assert(result, `probe surface ${surface} was exercised`);
      for (const path of paths) {
        const probe = path.replace("[*]", "").split(".")[0];
        assert(probe in result, `${surface}: probe root ${probe} must cross the bridge`);
      }
    }

    const checkResult = results.get_trade_check;
    assert(Array.isArray(checkResult.rows), "get_trade_check rows cross the bridge as the flattened side-tagged list");
    const sideA = checkResult.rows.find(row => row.side === "team_a");
    assert(sideA, "team_a side tag present");
    assert.equal(typeof sideA.payroll_after, "number");
    assert(Number.isInteger(sideA.payroll_after), "money crosses as JSON integers");
    assert("tpe_creation" in sideA, "present-null must stay distinguishable from absent across the bridge");
    const camel = /[a-z][A-Z]/;
    const keyStyleOffenders = [];
    JSON.parse(JSON.stringify(checkResult), (key, value) => {
      if (key && camel.test(key) && key !== "structuredContent") keyStyleOffenders.push(key);
      return value;
    });
    assert.deepEqual(keyStyleOffenders, [], `snake_case key style drift across the bridge: ${keyStyleOffenders.slice(0, 5)}`);

    for (const surface of ["get_trade_check", "get_trade_legality"]) {
      const record = {
        ref: `corpus-${surface}`, callId: `corpus-${surface}`, tool: surface, args: calls[surface],
        response: { content: [], structuredContent: results[surface], isError: false },
      };
      const verdict = resolveTradeVerdict({ kind: "trade_verdict", title: "corpus", ref: `corpus-${surface}` }, () => record);
      assert.equal(verdict.legal, results[surface].legal, `${surface} verdict consistency with inputs`);
      assert.equal(verdict.evaluationTool, surface);
      const rowsList = results[surface].rows;
      rowsList.forEach((row, index) => {
        const team = verdict.teams[index];
        const payrollBefore = row.payroll ?? row.payroll_before;
        const payrollAfter = row.payroll_after;
        if (typeof payrollBefore === "number") assert.equal(team.payrollBefore, payrollBefore, `${surface} payroll pass-through`);
        if (typeof payrollAfter === "number") assert.equal(team.payrollAfter, payrollAfter, `${surface} payroll_after pass-through`);
        if (team.matchingMargin !== undefined && team.allowedIncoming !== undefined && team.incoming !== undefined)
          assert.equal(team.matchingMargin, team.allowedIncoming - team.incoming, `${surface} margin consistency`);
      });
    }

    for (const example of corpus.invalid_inputs) {
      const toolInstance = toolMap.get(example.surface);
      if (!toolInstance) continue;
      const executed = await toolInstance.execute(`corpus-invalid-${example.name}`, example.bridge_args ?? example.args, undefined);
      const payload = executed.structuredContent;
      const result = payload.result;
      const failed = payload.isError === true || (result && typeof result === "object" && result.ok === false);
      assert(failed, `${example.surface}/${example.name}: invalid input must fail closed across MCP, got ${JSON.stringify(result).slice(0, 160)}`);
      const errorText = typeof result === "string" ? result : String(result?.error ?? "");
      const expected = example.bridge_error_contains ?? example.error_contains;
      assert(errorText.includes(expected), `${example.surface}/${example.name}: error ${errorText.slice(0, 140)} lacks '${expected}'`);
    }
    console.log(JSON.stringify({ proof: "cap-trade-scenario-corpus-roundtrip", surfaces: Object.keys(results).length, invalids: corpus.invalid_inputs.length, pid }));
  } finally {
    await bridge.close();
  }
  assert.throws(() => process.kill(pid, 0), /ESRCH/);
});
