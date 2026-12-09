import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
    composeDeterministicSubmission,
    createDeterministicCompositionFastPath,
    leaderFastPathRequest,
    leaderFastPathSql,
} from "../dist/fastpath.js";
import { validateAnswerArtifact } from "../dist/artifact-schemas.js";
import { createPiExecution } from "../dist/pi-execution.js";

const lakersQuestion = "Who leads the Lakers in scoring this season and what is their exact points per game?";
const leagueQuestion = "Who leads the league in scoring?";
const historicalQuestion = "Who led the league in rebounding in 2024-25?";

const lakersRows = [
    { RANK: 1, PLAYER: "Luka Dončić", TEAM: "LAL", PPG: 35.8, GP: 19, MIN: 691 },
    { RANK: 2, PLAYER: "Austin Reaves", TEAM: "LAL", PPG: 24.1, GP: 15, MIN: 536 },
];

function leaderDomain(rows, season = "2026-27", category = "PPG") {
    return {
        ok: true,
        rows,
        meta: {
            season,
            stat_category: category,
            qualification: "500+ total minutes",
        },
    };
}

function observeLeader(question, domain, transformSql = sql => sql) {
    const request = leaderFastPathRequest(question);
    assert.ok(request);
    const effectiveSeason = request.season ?? "2026-27";
    const sql = leaderFastPathSql(request, effectiveSeason, "2026-27");
    assert.ok(sql);
    const fp = createDeterministicCompositionFastPath(question);
    fp.observe("sql_exec", { sql: transformSql(sql) }, domain, false, "src-leader");
    return fp;
}

test("leader detection accepts the d396 Lakers shape without pinning a warehouse value", () => {
    const request = leaderFastPathRequest(lakersQuestion);
    assert.equal(request.statCategory, "PPG");
    assert.deepEqual(request.scope, { kind: "team", team: "LAL" });
    assert.equal(request.season, undefined);
});

test("leader detection accepts league-wide and explicit-season shapes", () => {
    const league = leaderFastPathRequest(leagueQuestion);
    assert.equal(league.statCategory, "PPG");
    assert.deepEqual(league.scope, { kind: "league" });
    const historical = leaderFastPathRequest(historicalQuestion);
    assert.equal(historical.statCategory, "RPG");
    assert.equal(historical.season, "2024-25");
    assert.deepEqual(historical.scope, { kind: "league" });
});

test("leader detection rejects qualified, comparative, compound, and ambiguous shapes", () => {
    for (const question of [
        "Who leads the Lakers in scoring among rookies?",
        "Who leads the Lakers in scoring among players with at least 20 games?",
        "Who leads the Lakers in scoring since 2020?",
        "Who leads the Lakers in scoring and rebounding?",
        "Who leads the Lakers in scoring or assists?",
        "Who leads the Lakers in scoring compared with the Celtics?",
        "Who leads the Lakers in scoring, and how does that compare with last season?",
        "Who leads in scoring?",
        "Did Luka Dončić lead the Lakers in scoring this season?",
    ])
        assert.equal(leaderFastPathRequest(question), undefined, question);
});

test("Lakers composition resolves the strict board leader and carries exact provenance", () => {
    const domain = leaderDomain(lakersRows);
    const composition = observeLeader(lakersQuestion, domain).composition();
    assert.equal(composition.class, "player_leader");
    const expected = domain.rows.reduce((best, row) => row.PPG > best.PPG ? row : best, domain.rows[0]);
    assert.equal(composition.leader.player, expected.PLAYER);
    assert.equal(composition.leader.value, expected.PPG);
    const submission = composeDeterministicSubmission(composition);
    assert.equal(submission.blocks[0].text, `In 2026-27, ${expected.PLAYER} leads the Lakers at ${expected.PPG} points per game. Qualification: 500+ total minutes; ${expected.MIN} minutes over ${expected.GP} games.`);
    assert.deepEqual(submission.blocks[0].anchors, [{ ref: "src-leader", row: 0, columns: ["PLAYER", "TEAM", "PPG", "GP", "MIN"] }]);
    validateAnswerArtifact(submission.artifacts[0], 0);
    assert.equal(submission.artifacts[0].rows[0].value, expected.PPG);
    assert.deepEqual(submission.artifacts[0].sources, [{ ref: "src-leader", rows: [0], columns: ["PLAYER", "TEAM", "PPG", "GP", "MIN"] }]);
});

test("league and historical compositions resolve through the same contract", () => {
    const leagueRows = [
        { RANK: 1, PLAYER: "League Scorer", TEAM: "AAA", PPG: 31.4, GP: 62, MIN: 2100 },
        { RANK: 2, PLAYER: "Second Scorer", TEAM: "BBB", PPG: 30.9, GP: 65, MIN: 2200 },
    ];
    const league = observeLeader(leagueQuestion, leaderDomain(leagueRows)).composition();
    assert.equal(league.leader.player, "League Scorer");
    assert.match(composeDeterministicSubmission(league).blocks[0].text, /leads the league at 31\.4 points per game/);
    const reboundRows = [
        { RANK: 1, PLAYER: "Historical Rebounder", TEAM: "CCC", RPG: 13.2, GP: 70, MIN: 2300 },
        { RANK: 2, PLAYER: "Next Rebounder", TEAM: "DDD", RPG: 12.8, GP: 72, MIN: 2350 },
    ];
    const historical = observeLeader(historicalQuestion, leaderDomain(reboundRows, "2024-25", "RPG")).composition();
    assert.equal(historical.leader.season, "2024-25");
    assert.equal(historical.leader.metric, "rebounds_per_game");
    assert.match(composeDeterministicSubmission(historical).blocks[0].text, /Historical Rebounder leads the league at 13\.2 rebounds per game/);
});

test("leader evidence validation rejects ties, wrong scope, wrong season, and custom floors", () => {
    assert.equal(observeLeader(lakersQuestion, leaderDomain([lakersRows[0], { ...lakersRows[1], PPG: lakersRows[0].PPG }])).composition(), undefined);
    assert.equal(observeLeader(lakersQuestion, leaderDomain([{ ...lakersRows[0], TEAM: "BOS" }])).composition(), undefined);
    assert.equal(observeLeader(historicalQuestion, leaderDomain(lakersRows, "2024-25", "RPG"), sql => sql.replace("2024-25", "2023-24")).composition(), undefined);
    assert.equal(observeLeader(lakersQuestion, leaderDomain(lakersRows), sql => sql.replace("l.MIN >= 500", "l.MIN >= 600")).composition(), undefined);
});

function assistantMessage(text = "") {
    return { role: "assistant", content: text ? [{ type: "text", text }] : [], stopReason: "stop" };
}

function validContext(cwd, q) {
    return {
        q,
        history: [],
        model: { provider: "fixture", model: "fixture", apiKey: "synthetic" },
        sources: [],
        cwd,
        agentDir: join(cwd, "agent"),
        bridge: { python: "python", cwd, env: { DIME_WAREHOUSE: join(cwd, "warehouse.duckdb") } }
    };
}

function makeLeaderBridge(domain, failFirstLeader = false) {
    const results = new Map();
    let boardCalls = 0;
    const makeTool = (name, toolDomain) => ({
        name,
        async execute(callId, args) {
            const ref = `${name}_${callId}`;
            const selectedDomain = name === "sql_exec" && typeof args.sql === "string" && args.sql.includes("ORDER BY")
                ? toolDomain
                : name === "sql_exec"
                    ? { ok: true, rows: [{ season: "2026-27" }] }
                    : toolDomain;
            const boardCall = name === "sql_exec" && typeof args.sql === "string" && args.sql.includes("ORDER BY");
            if (boardCall)
                boardCalls += 1;
            const failed = failFirstLeader && boardCall && boardCalls === 1;
            const result = failed ? { ok: false, error: "synthetic leader failure" } : selectedDomain;
            const structuredContent = {
                ref,
                tool: name,
                result,
                evidence: { ref, tool: name, ok: !failed, row_count: Array.isArray(result.rows) ? result.rows.length : 0 },
                isError: failed
            };
            results.set(ref, {
                ref,
                callId,
                tool: name,
                args,
                response: {
                    content: [{ type: "text", text: JSON.stringify(structuredContent) }],
                    structuredContent,
                    isError: failed
                }
            });
            return { content: [], structuredContent };
        }
    });
    return {
        tools: [makeTool("sql_exec", domain)],
        results,
        close: async () => {}
    };
}

function makeSessionFactory(behavior) {
    return async options => {
        behavior.created = true;
        const session = {
            messages: [],
            agent: { state: { messages: [] }, steer() {} },
            sessionManager: { appendMessage() {}, appendCustomEntry() {}, getBranch() { return []; } },
            subscribe() {},
            async prompt(text) {
                behavior.prompted = true;
                await behavior.prompt?.({ options, session, text });
            },
            async abort() {},
            dispose() {}
        };
        return session;
    };
}

async function runLeaderScenario(question, domain, behavior = {}, failFirstLeader = false) {
    const root = mkdtempSync(join(tmpdir(), "dime-leader-fastpath-"));
    try {
        const execution = createPiExecution({
            resolveRuntime: async () => ({ runtime: { fixture: true }, model: { fixture: true } }),
            connectTools: async () => makeLeaderBridge(domain, failFirstLeader),
            createSession: makeSessionFactory(behavior),
            abortGraceMs: 30,
        });
        const events = [];
        for await (const event of execution.stream(validContext(root, question)))
            events.push(event);
        return events;
    }
    finally {
        rmSync(root, { recursive: true, force: true });
    }
}

test("pre-model leader resolution submits deterministically without creating a model session", async () => {
    const behavior = {};
    const events = await runLeaderScenario(lakersQuestion, leaderDomain(lakersRows), behavior);
    const terminal = events.find(event => event.type === "answer" || event.type === "failure" || event.type === "client_abort");
    assert.equal(terminal.type, "answer", JSON.stringify(events));
    assert.equal(terminal.path, "deterministic_composition");
    const expected = lakersRows.reduce((best, row) => row.PPG > best.PPG ? row : best, lakersRows[0]);
    assert.equal(terminal.text, `In 2026-27, ${expected.PLAYER} leads the Lakers at ${expected.PPG} points per game. Qualification: 500+ total minutes; ${expected.MIN} minutes over ${expected.GP} games.`);
    assert.equal(behavior.created, undefined);
    assert.equal(events.filter(event => event.type === "answer").length, 1);
    const leaderSource = events.find(event => event.type === "source" && event.record.tool === "sql_exec" && event.record.args.sql.includes("ORDER BY"));
    assert.match(leaderSource.record.args.sql, /_season = '2026-27'/);
});

test("loop-stop salvages the deterministic leader answer when direct retrieval fails once", async () => {
    const request = leaderFastPathRequest(lakersQuestion);
    const leaderSql = leaderFastPathSql(request, "2026-27", "2026-27");
    const events = await runLeaderScenario(lakersQuestion, leaderDomain(lakersRows), {
        async prompt({ options, session }) {
            const sql = options.tools.find(tool => tool.name === "sql_exec");
            for (let index = 0; index < 6; index += 1)
                await sql.execute(`repeat-${index}`, { sql: leaderSql });
            session.messages.push(assistantMessage());
        }
    }, true);
    const terminals = events.filter(event => event.type === "answer" || event.type === "failure" || event.type === "client_abort");
    assert.equal(terminals.length, 1, JSON.stringify(events));
    assert.equal(terminals[0].type, "answer");
    assert.equal(terminals[0].path, "deterministic_composition");
    const expected = lakersRows.reduce((best, row) => row.PPG > best.PPG ? row : best, lakersRows[0]);
    assert.equal(terminals[0].text, `In 2026-27, ${expected.PLAYER} leads the Lakers at ${expected.PPG} points per game. Qualification: 500+ total minutes; ${expected.MIN} minutes over ${expected.GP} games.`);
});

test("negative leader shapes fall through to the model lane", async () => {
    const behavior = {};
    const events = await runLeaderScenario("Who leads the Lakers in scoring among rookies?", leaderDomain(lakersRows), behavior);
    assert.equal(behavior.created, true);
    assert.equal(events.some(event => event.type === "answer" && event.path === "deterministic_composition"), false);
});
