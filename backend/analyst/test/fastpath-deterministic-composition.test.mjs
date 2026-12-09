import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
    composeDeterministicSubmission,
    createDeterministicCompositionFastPath,
} from "../dist/fastpath.js";
import { createPiExecution } from "../dist/pi-execution.js";
import { validateAnswerArtifact } from "../dist/artifact-schemas.js";

const playerQuestion = "How many points per game did Nikola Jokić average in 2024-25?";
const teamQuestion = "What was the Boston Celtics net rating in 2024-25?";
const capQuestion = "What is the Miami Heat payroll and room below the first apron in 2026-27?";

const playerDomain = {
    ok: true,
    row_count: 1,
    rows: [{ player_name: "Nikola Jokić", _season: "2024-25", pts: 29.6 }],
    declared_column_semantics: { pts: { unit: "points_per_game" } },
};

const percentQuestion = "What was Nikola Jokić's true shooting percentage in 2024-25?";
const percentDomain = {
    ok: true,
    row_count: 1,
    rows: [{ player_name: "Nikola Jokić", _season: "2024-25", ts_pct: 0.618 }],
    declared_column_semantics: { ts_pct: { unit: "fraction_0_1" } },
};

const teamDomain = {
    ok: true,
    row_count: 1,
    rows: [{ team_name: "Boston Celtics", season: 2025, season_type: "regular-season", measure_type: "advanced", per_mode: "pergame", net_rating: 9.4 }],
};

const capDomain = {
    ok: true,
    rows: [{
        team: "MIA",
        payroll: 206935956,
        roster_payroll: 201935956,
        dead_money: 5000000,
        room_under_apron1: 2079044,
        room_under_apron2: 14750044,
    }],
    meta: {
        season: "2026-27",
        cap: 164961000,
        tax: 200428000,
        apron1: 209015000,
        apron2: 221686000,
    },
};

function observeOne(question, domain, tool = "sql_exec", args = { sql: "select stat" }) {
    const fp = createDeterministicCompositionFastPath(question);
    fp.observe(tool, args, domain, false, "src-1");
    return fp;
}

test("player stat deterministic composition is exact and carries provenance", () => {
    const fp = observeOne(playerQuestion, playerDomain);
    const composition = fp.composition();
    assert.deepEqual(composition, {
        class: "player_stat",
        stat: {
            class: "player_stat",
            entity: "Nikola Jokić",
            entityColumn: "player_name",
            season: "2024-25",
            seasonColumn: "_season",
            metric: "points_per_game",
            metricColumn: "pts",
            value: 29.6,
            unit: "points_per_game",
            tool: "sql_exec",
            ref: "src-1",
        },
    });
    const submission = composeDeterministicSubmission(composition);
    assert.equal(submission.blocks.length, 1);
    assert.equal(submission.blocks[0].text, "In 2024-25, Nikola Jokić averaged 29.6 points per game.");
    assert.deepEqual(submission.blocks[0].anchors, [{ ref: "src-1", row: 0, columns: ["player_name", "_season", "pts"] }]);
    assert.deepEqual(submission.host_notes, ["deterministic-composition: player_stat evidence src-1 was complete and verified, so the host composed the submission without another model turn"]);
    assert.equal(submission.artifacts.length, 1);
    validateAnswerArtifact(submission.artifacts[0], 0);
    assert.deepEqual(submission.artifacts[0].rows, [{ entity: "Nikola Jokić", season: "2024-25", value: 29.6 }]);
    assert.deepEqual(submission.artifacts[0].sources, [{ ref: "src-1", rows: [0], columns: ["player_name", "_season", "pts"] }]);
    assert.match(submission.artifacts[0].footnote, /^deterministic-composition provenance:/);
});

test("team stat deterministic composition is exact", () => {
    const fp = observeOne(teamQuestion, teamDomain);
    const composition = fp.composition();
    assert.equal(composition.class, "team_stat");
    assert.equal(composition.stat.metric, "net_rating");
    const submission = composeDeterministicSubmission(composition);
    assert.equal(submission.blocks[0].text, "In 2024-25, the Boston Celtics' net rating was 9.4.");
    assert.deepEqual(submission.artifacts[0].rows, [{ entity: "Boston Celtics", season: "2024-25", value: 9.4 }]);
    assert.deepEqual(submission.blocks[0].anchors, [{ ref: "src-1", row: 0, columns: ["team_name", "season", "season_type", "measure_type", "per_mode", "net_rating"] }]);
    assert.deepEqual(submission.host_notes, ["deterministic-composition: team_stat evidence src-1 was complete and verified, so the host composed the submission without another model turn"]);
});

test("declared fraction percentages compose as exact percent values", () => {
    const question = "What was Nikola Jokić's true shooting percentage in 2024-25?";
    const domain = {
        ok: true,
        row_count: 1,
        rows: [{ player_name: "Nikola Jokić", _season: "2024-25", ts_pct: 0.618 }],
        declared_column_semantics: { ts_pct: { unit: "fraction_0_1" } },
    };
    const composition = observeOne(question, domain).composition();
    const submission = composeDeterministicSubmission(composition);
    assert.equal(submission.blocks[0].text, "In 2024-25, Nikola Jokić's true shooting percentage was 61.8%.");
    assert.deepEqual(submission.artifacts[0].rows, [{ entity: "Nikola Jokić", season: "2024-25", value: 0.618 }]);
});

test("stat prose never rounds the source value", () => {
    const question = "How many points per game did Nikola Jokić average in 2024-25?";
    const domain = {
        ok: true,
        row_count: 1,
        rows: [{ player_name: "Nikola Jokić", _season: "2024-25", pts: 29.55555 }],
        declared_column_semantics: { pts: { unit: "points_per_game" } },
    };
    const composition = observeOne(question, domain).composition();
    assert.equal(composeDeterministicSubmission(composition).blocks[0].text, "In 2024-25, Nikola Jokić averaged 29.55555 points per game.");
    const percentQuestion = "What was Nikola Jokić's true shooting percentage in 2024-25?";
    const percentDomain = {
        ok: true,
        row_count: 1,
        rows: [{ player_name: "Nikola Jokić", _season: "2024-25", ts_pct: 0.577 }],
        declared_column_semantics: { ts_pct: { unit: "fraction_0_1" } },
    };
    const percentComposition = observeOne(percentQuestion, percentDomain).composition();
    assert.equal(composeDeterministicSubmission(percentComposition).blocks[0].text, "In 2024-25, Nikola Jokić's true shooting percentage was 57.7%.");
});

test("an enforced uniform SQL season filter verifies the row season", () => {
    const domain = {
        ok: true,
        row_count: 1,
        rows: [{ player_name: "Nikola Jokić", pts: 29.6 }],
        declared_column_semantics: { pts: { unit: "points_per_game" } },
        meta: { completeness: "complete", scope: { uniform_season: { season_label: "2024-25" } } },
    };
    const composition = observeOne(playerQuestion, domain).composition();
    assert.equal(composition.stat.season, "2024-25");
    assert.equal(composeDeterministicSubmission(composition).blocks[0].text, "In 2024-25, Nikola Jokić averaged 29.6 points per game.");
});

test("bare season stat wording resolves to declared totals", () => {
    const totals = { ...playerDomain, rows: [{ player_name: "Nikola Jokić", _season: "2024-25", pts: 2071 }], declared_column_semantics: { pts: { unit: "total_points" } } };
    const composition = observeOne("How many points did Nikola Jokić score in 2024-25?", totals).composition();
    assert.equal(composition.stat.metric, "total_points");
    assert.equal(composeDeterministicSubmission(composition).blocks[0].text, "In 2024-25, Nikola Jokić recorded 2071 total points.");
});

test("introductory season phrasing remains a direct lookup", () => {
    const composition = observeOne("In 2024-25, how many points per game did Nikola Jokić average?", playerDomain).composition();
    assert.equal(composition.class, "player_stat");
});

test("team per-game stats use the row's declared per-mode basis", () => {
    const question = "How many points per game did the Boston Celtics average in 2024-25?";
    const domain = {
        ok: true,
        row_count: 1,
        rows: [{ team_name: "Boston Celtics", season: 2025, season_type: "regular-season", measure_type: "base", per_mode: "pergame", pts: 116.3 }],
    };
    const composition = observeOne(question, domain).composition();
    assert.equal(composition.stat.unit, "points_per_game");
    assert.equal(composeDeterministicSubmission(composition).blocks[0].text, "In 2024-25, the Boston Celtics averaged 116.3 points per game.");
    assert.deepEqual(composition.stat.contextColumns, ["season_type", "measure_type", "per_mode"]);
});

test("unique city team references match their canonical evidence entity", () => {
    const cityTeam = observeOne("What was Boston's net rating in 2024-25?", teamDomain).composition();
    assert.equal(cityTeam.class, "team_stat");
    const cityCap = observeOne("What is Miami payroll in 2026-27?", capDomain, "get_cap_ledger", { team: "MIA", season: "2026-27" }).composition();
    assert.equal(cityCap.class, "cap_sheet");
    const wizardsDomain = { ...capDomain, rows: [{ ...capDomain.rows[0], team: "WAS" }] };
    const acronymCap = observeOne("What is WAS payroll in 2026-27?", wizardsDomain, "get_cap_ledger", { team: "WAS", season: "2026-27" }).composition();
    assert.equal(acronymCap.class, "cap_sheet");
});

test("cap-sheet composition remains covered by deterministic-composition provenance", () => {
    const fp = observeOne(capQuestion, capDomain, "get_cap_ledger", { team: "MIA", season: "2026-27" });
    const composition = fp.composition();
    assert.equal(composition.class, "cap_sheet");
    const submission = composeDeterministicSubmission(composition);
    assert.match(submission.blocks[0].text, /exactly \$206,935,956/);
    assert.match(submission.blocks[0].text, /\$2,079,044 of room below the first apron/);
    assert.deepEqual(submission.host_notes, ["deterministic-composition: cap_sheet evidence src-1 was complete and verified, so the host composed the submission without another model turn"]);
    assert.match(submission.artifacts[0].footnote, /^deterministic-composition provenance:/);
});

test("strict activation rejects partial, mixed, ambiguous, and unverified evidence", () => {
    const cases = [
        ["two rows", playerQuestion, { ...playerDomain, row_count: 2, rows: [playerDomain.rows[0], playerDomain.rows[0]] }],
        ["zero rows", playerQuestion, { ...playerDomain, row_count: 0, rows: [] }],
        ["missing entity", playerQuestion, { ...playerDomain, rows: [{ _season: "2024-25", pts: 29.6 }] }],
        ["missing season", playerQuestion, { ...playerDomain, rows: [{ player_name: "Nikola Jokić", pts: 29.6 }] }],
        ["season mismatch", playerQuestion, { ...playerDomain, rows: [{ player_name: "Nikola Jokić", _season: "2023-24", pts: 29.6 }] }],
        ["entity mismatch", playerQuestion, { ...playerDomain, rows: [{ player_name: "Jayson Tatum", _season: "2024-25", pts: 26.8 }] }],
        ["playoff row for a regular-season stat ask", playerQuestion, { ...playerDomain, rows: [{ ...playerDomain.rows[0], season_type: "playoffs" }] }],
        ["totals-mode row for a per-game stat ask", playerQuestion, { ...playerDomain, rows: [{ ...playerDomain.rows[0], per_mode: "totals" }] }],
        ["opponent-measure row for a team stat ask", teamQuestion, { ...teamDomain, rows: [{ ...teamDomain.rows[0], measure_type: "opponent" }] }],
        ["near-prefix entity mismatch", "How many points per game did Nikola Jokićć average in 2024-25?", playerDomain],
        ["ambiguous undeclared points basis", playerQuestion, { ...playerDomain, declared_column_semantics: {} }],
        ["undeclared model-controlled per-game alias", playerQuestion, { ok: true, row_count: 1, rows: [{ player_name: "Nikola Jokić", _season: "2024-25", points_per_game: 29.6 }] }],
        ["duplicate metric columns", playerQuestion, { ...playerDomain, rows: [{ ...playerDomain.rows[0], ppg: 29.6 }] }],
        ["truncated result", playerQuestion, { ...playerDomain, truncated: true }],
        ["byte-capped result", playerQuestion, { ...playerDomain, meta: { bytes_capped: true, completeness: "partial" } }],
        ["additional filtered-out rows", playerQuestion, { ...playerDomain, meta: { total_rows: 2, completeness: "complete" } }],
        ["failed domain", playerQuestion, { ...playerDomain, ok: false }],
        ["percentage without declared scale", "What was Nikola Jokić's true shooting percentage in 2024-25?", { ok: true, rows: [{ player_name: "Nikola Jokić", _season: "2024-25", ts_pct: 0.618 }] }],
        ["ambiguous percentage scale label", "What was Nikola Jokić's true shooting percentage in 2024-25?", { ok: true, rows: [{ player_name: "Nikola Jokić", _season: "2024-25", ts_pct: 0.618 }], declared_column_semantics: { ts_pct: { unit: "pct" } } }],
    ];
    for (const [name, question, domain] of cases)
        assert.equal(observeOne(question, domain).composition(), undefined, name);
});

test("strict activation rejects mixed classes and multi-part questions", () => {
    const multiMetric = createDeterministicCompositionFastPath("How many points per game and rebounds per game did Nikola Jokić average in 2024-25?");
    multiMetric.observe("sql_exec", {}, playerDomain, false, "src-1");
    assert.equal(multiMetric.composition(), undefined);
    const mixedEvidence = observeOne(playerQuestion, playerDomain);
    mixedEvidence.observe("sql_exec", {}, teamDomain, false, "src-2");
    assert.equal(mixedEvidence.composition(), undefined);
    const failedAfter = observeOne(playerQuestion, playerDomain);
    failedAfter.observe("sql_exec", {}, { ok: false, error: "synthetic" }, true, "src-2");
    assert.equal(failedAfter.composition(), undefined);
    const comparative = createDeterministicCompositionFastPath("Did Nikola Jokić or Shai Gilgeous-Alexander average more points per game in 2024-25?");
    comparative.observe("sql_exec", {}, playerDomain, false, "src-1");
    assert.equal(comparative.composition(), undefined);
    const yesNo = createDeterministicCompositionFastPath("Did Nikola Jokić average 30 points per game in 2024-25?");
    yesNo.observe("sql_exec", {}, playerDomain, false, "src-1");
    assert.equal(yesNo.composition(), undefined);
    const commaEntities = createDeterministicCompositionFastPath("Nikola Jokić, Shai Gilgeous-Alexander, points per game in 2024-25?");
    commaEntities.observe("sql_exec", {}, playerDomain, false, "src-1");
    assert.equal(commaEntities.composition(), undefined);
    const computedEvidence = createDeterministicCompositionFastPath(playerQuestion);
    computedEvidence.observe("run_python", {}, playerDomain, false, "src-1");
    assert.equal(computedEvidence.composition(), undefined);
    const ranked = createDeterministicCompositionFastPath("Where did Nikola Jokić rank in points per game in 2024-25?");
    ranked.observe("sql_exec", {}, playerDomain, false, "src-1");
    assert.equal(ranked.composition(), undefined);
    const capAndStatQuestion = "What is the Miami Heat payroll and Nikola Jokić points per game in 2024-25?";
    const mixedClass = createDeterministicCompositionFastPath(capAndStatQuestion);
    mixedClass.observe("get_cap_ledger", { team: "MIA" }, capDomain, false, "src-1");
    assert.equal(mixedClass.composition(), undefined);
    const capPlusCoach = createDeterministicCompositionFastPath("What is Miami payroll and who is their coach in 2026-27?");
    capPlusCoach.observe("get_cap_ledger", { team: "MIA" }, capDomain, false, "src-1");
    assert.equal(capPlusCoach.composition(), undefined);
    const twoCapTeams = createDeterministicCompositionFastPath("Compare Miami and Boston payroll in 2026-27");
    twoCapTeams.observe("get_cap_ledger", { team: "MIA" }, capDomain, false, "src-1");
    assert.equal(twoCapTeams.composition(), undefined);
    const wizardsDomain = { ...capDomain, rows: [{ ...capDomain.rows[0], team: "WAS" }] };
    const ordinaryWas = createDeterministicCompositionFastPath("What was the Boston Celtics payroll in 2026-27?");
    ordinaryWas.observe("get_cap_ledger", { team: "WAS" }, wizardsDomain, false, "src-1");
    assert.equal(ordinaryWas.composition(), undefined);
});

test("repeat reads of the same verified row do not count as mixed evidence", () => {
    const fp = observeOne(playerQuestion, playerDomain);
    fp.observe("sql_exec", { sql: "select stat" }, playerDomain, false, "src-cache");
    const composition = fp.composition();
    assert.equal(composition.stat.ref, "src-1");
    assert.equal(composition.stat.value, 29.6);
    const changedValue = observeOne(playerQuestion, playerDomain);
    changedValue.observe("sql_exec", {}, { ...playerDomain, rows: [{ ...playerDomain.rows[0], pts: 29.5 }] }, false, "src-2");
    assert.equal(changedValue.composition(), undefined);
    const percentQuestion = "What was Nikola Jokić's true shooting percentage in 2024-25?";
    const percentBase = {
        ok: true,
        row_count: 1,
        rows: [{ player_name: "Nikola Jokić", _season: "2024-25", ts_pct: 0.618 }],
        declared_column_semantics: { ts_pct: { unit: "fraction_0_1" } },
    };
    const changedUnit = observeOne(percentQuestion, percentBase);
    changedUnit.observe("sql_exec", {}, { ...percentBase, declared_column_semantics: { ts_pct: { unit: "pct_0_100" } } }, false, "src-2");
    assert.equal(changedUnit.composition(), undefined);
});

function assistantMessage(text = "", stopReason = "stop", errorMessage) {
    return {
        role: "assistant",
        content: text ? [{ type: "text", text }] : [],
        stopReason,
        ...(errorMessage ? { errorMessage } : {})
    };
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

function makeBridge(domain, toolName = "sql_exec") {
    const results = new Map();
    const sqlExec = {
        name: toolName,
        async execute(callId, args) {
            const ref = `${toolName}_${callId}`;
            const structuredContent = {
                ref,
                tool: toolName,
                result: domain,
                evidence: { ref, tool: toolName, ok: true, row_count: Array.isArray(domain.rows) ? domain.rows.length : 0 },
                isError: false
            };
            const record = {
                ref,
                callId,
                tool: toolName,
                args: args && typeof args === "object" && !Array.isArray(args) ? args : {},
                response: {
                    content: [{ type: "text", text: JSON.stringify(structuredContent) }],
                    structuredContent,
                    isError: false
                }
            };
            results.set(ref, record);
            return {
                content: [{ type: "text", text: JSON.stringify(domain) }],
                structuredContent
            };
        }
    };
    return { tools: [sqlExec], results, close: async () => {} };
}

function makeSessionFactory(behavior) {
    return async options => {
        const session = {
            messages: [],
            agent: { state: { messages: [] }, steer() {} },
            sessionManager: {
                appendMessage() {},
                appendCustomEntry() {},
                getBranch() { return []; }
            },
            subscribe() {},
            async prompt(text) {
                await behavior.prompt?.({ options, session, text });
                if (!session.messages.some(message => message.role === "assistant"))
                    session.messages.push(assistantMessage());
            },
            async abort() {},
            dispose() {}
        };
        return session;
    };
}

async function runCompositionScenario(question, behavior, options = {}) {
    const root = mkdtempSync(join(tmpdir(), "dime-deterministic-composition-"));
    const eventLoopKeepalive = setTimeout(() => {}, 2000);
    try {
        const execution = createPiExecution({
            resolveRuntime: async () => ({ runtime: { fixture: true }, model: { fixture: true } }),
            connectTools: async () => options.bridge ?? makeBridge(playerDomain),
            createSession: makeSessionFactory(behavior),
            abortGraceMs: 30,
        });
        const context = validContext(root, question);
        if (options.runTimeoutMs !== undefined)
            context.runTimeoutMs = options.runTimeoutMs;
        const events = [];
        for await (const event of execution.stream(context, options.signal))
            events.push(event);
        return events;
    }
    finally {
        clearTimeout(eventLoopKeepalive);
        rmSync(root, { recursive: true, force: true });
    }
}

function terminalEvents(events) {
    return events.filter(event => event.type === "answer" || event.type === "failure" || event.type === "client_abort");
}

test("loop-stop hard-stop emits the composed player answer once when evidence is complete", async () => {
    const events = await runCompositionScenario(playerQuestion, {
        async prompt({ options, session }) {
            const sql = options.tools.find(tool => tool.name === "sql_exec");
            for (let index = 0; index < 6; index += 1)
                await sql.execute(`repeat-${index}`, { sql: "select player_name, _season, pts from silver_hist_player_seasons" });
            session.messages.push(assistantMessage());
        }
    });
    const terminals = terminalEvents(events);
    assert.equal(terminals.length, 1, JSON.stringify(events));
    assert.equal(terminals[0].type, "answer");
    assert.equal(terminals[0].path, "deterministic_composition");
    assert.equal(terminals[0].text, "In 2024-25, Nikola Jokić averaged 29.6 points per game.");
    assert.equal(terminals[0].submission.host_notes[0], "deterministic-composition: player_stat evidence sql_exec_repeat-0 was complete and verified, so the host composed the submission without another model turn");
    assert.equal(events.filter(event => event.type === "tool_result" && event.guard === "repeat_stop").length, 1);
});

test("loop-stop composition survives salvage audit for team and percentage stats", async () => {
    for (const [question, domain, expected] of [
        [teamQuestion, teamDomain, "In 2024-25, the Boston Celtics' net rating was 9.4."],
        [percentQuestion, percentDomain, "In 2024-25, Nikola Jokić's true shooting percentage was 61.8%."],
    ]) {
        const events = await runCompositionScenario(question, {
            async prompt({ options, session }) {
                const sql = options.tools.find(tool => tool.name === "sql_exec");
                for (let index = 0; index < 6; index += 1)
                    await sql.execute(`repeat-${index}`, { sql: "select one verified stat row" });
                session.messages.push(assistantMessage());
            }
        }, { bridge: makeBridge(domain) });
        const terminals = terminalEvents(events);
        assert.equal(terminals.length, 1, JSON.stringify(events));
        assert.equal(terminals[0].type, "answer");
        assert.equal(terminals[0].path, "deterministic_composition");
        assert.equal(terminals[0].text, expected);
    }
});

test("loop-stop composition survives salvage audit for cap-sheet evidence", async () => {
    const events = await runCompositionScenario(capQuestion, {
        async prompt({ options, session }) {
            const cap = options.tools.find(tool => tool.name === "get_cap_ledger");
            for (let index = 0; index < 6; index += 1)
                await cap.execute(`repeat-${index}`, { team: "MIA", season: "2026-27" });
            session.messages.push(assistantMessage());
        }
    }, { bridge: makeBridge(capDomain, "get_cap_ledger") });
    const terminals = terminalEvents(events);
    assert.equal(terminals.length, 1, JSON.stringify(events));
    assert.equal(terminals[0].type, "answer");
    assert.equal(terminals[0].path, "deterministic_composition");
    assert.equal(terminals[0].text, "The MIA payroll for 2026-27 is exactly $206,935,956 on the salary-ledger basis. The first apron for 2026-27 is $209,015,000, leaving MIA $2,079,044 of room below the first apron. Against the second apron of $221,686,000, the room is $14,750,044.");
});

test("loop-stop remains an honest failure when evidence is partial", async () => {
    const partialDomain = { ...playerDomain, row_count: 2, rows: [playerDomain.rows[0], { ...playerDomain.rows[0], pts: 26.8 }] };
    const events = await runCompositionScenario(playerQuestion, {
        async prompt({ options, session }) {
            const sql = options.tools.find(tool => tool.name === "sql_exec");
            for (let index = 0; index < 6; index += 1)
                await sql.execute(`repeat-${index}`, { sql: "select player_name, _season, pts from silver_hist_player_seasons" });
            session.messages.push(assistantMessage());
        }
    }, { bridge: makeBridge(partialDomain) });
    const terminals = terminalEvents(events);
    assert.equal(terminals.length, 1, JSON.stringify(events));
    assert.equal(terminals[0].type, "failure");
    assert.equal(terminals[0].kind, "loop_stop");
    assert.equal(events.some(event => event.type === "answer"), false);
});

test("budget abort rescue composes before the terminal outcome without another model turn", async () => {
    const controller = new AbortController();
    const events = await runCompositionScenario(playerQuestion, {
        async prompt({ options, session }) {
            const sql = options.tools.find(tool => tool.name === "sql_exec");
            await sql.execute("budget-evidence", { sql: "select player_name, _season, pts from silver_hist_player_seasons" });
            await new Promise(resolve => setTimeout(resolve, 30));
            controller.abort();
            session.messages.push(assistantMessage());
        }
    }, { signal: controller.signal, runTimeoutMs: 5 });
    const terminals = terminalEvents(events);
    assert.equal(terminals.length, 1, JSON.stringify(events));
    assert.equal(terminals[0].type, "answer");
    assert.equal(terminals[0].path, "deterministic_composition");
    assert.equal(terminals[0].text, "In 2024-25, Nikola Jokić averaged 29.6 points per game.");
});

test("client abort without budget expiry remains a client abort even with complete evidence", async () => {
    const controller = new AbortController();
    const events = await runCompositionScenario(playerQuestion, {
        async prompt({ options, session }) {
            const sql = options.tools.find(tool => tool.name === "sql_exec");
            await sql.execute("client-abort-evidence", { sql: "select player_name, _season, pts from silver_hist_player_seasons" });
            controller.abort();
            session.messages.push(assistantMessage());
        }
    }, { signal: controller.signal, runTimeoutMs: 60000 });
    const terminals = terminalEvents(events);
    assert.equal(terminals.length, 1, JSON.stringify(events));
    assert.equal(terminals[0].type, "client_abort");
    assert.equal(events.some(event => event.type === "answer"), false);
});
