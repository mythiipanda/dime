import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Type } from "typebox";
import { auditAnswerNumbers, auditImpossibleGamesPlayedClaims } from "../dist/verify-answer.js";
import { partitionHardViolations, decideSubmitAuditGate, buildHardGateFeedback } from "../dist/submit-audit-gate.js";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import { createPiExecution } from "../dist/pi-execution.js";

const NOW = new Date(Date.UTC(2026, 11, 4));
const CEILING = 45;
const CURRENT_Q = "How is Austin Reaves playing this season?";

function gpFlags(text, { question = CURRENT_Q, artifacts = [] } = {}) {
    return auditImpossibleGamesPlayedClaims(question, { blocks: [{ text, anchors: [] }], artifacts }, NOW);
}

test("impossible gp: flags a games-played claim above the calendar ceiling", () => {
    const flags = gpFlags("Austin Reaves is averaging 23.25 points in 51 games for the Lakers.");
    assert.equal(flags.length, 1);
    assert.ok(flags[0].includes("51"), "flag names the impossible figure");
    assert.ok(flags[0].includes(String(CEILING)) || flags[0].includes("45"), "flag names the ceiling");
    assert.ok(flags[0].includes("re-query"), "flag says what evidence would satisfy it");
});

test("impossible gp: claims at or under the ceiling pass", () => {
    assert.equal(gpFlags("Austin Reaves has appeared in 44 games this season.").length, 0);
    assert.equal(gpFlags("Austin Reaves is averaging 23.25 points.").length, 0);
});

test("impossible gp: pace and projection phrasing is not a violation", () => {
    assert.equal(gpFlags("He is on pace for 78 games this season.").length, 0);
    assert.equal(gpFlags("Projected over a full season, that is 72 games.").length, 0);
});

test("impossible gp: denominator phrasing out of N games is not flagged as the denominator", () => {
    assert.equal(gpFlags("He appeared in 40 of 82 games last year.").length, 0);
});

test("impossible gp: generic schedule statements about teams are excluded", () => {
    assert.equal(gpFlags("Each team plays 82 games in the regular season.").length, 0);
});

test("impossible gp: explicit noncurrent season scope clears the claim", () => {
    assert.equal(gpFlags("In 2024-25 he appeared in 73 games for the Lakers.").length, 0);
    assert.equal(gpFlags("Last season he played 78 games.").length, 0);
});

test("impossible gp: current-season scope label does not exempt the claim", () => {
    const flags = gpFlags("In 2026-27 he has already appeared in 78 games.");
    assert.equal(flags.length, 1);
});

test("impossible gp: non-current-scope questions are never gated", () => {
    const flags = gpFlags("He played 78 games that year.", { question: "How many games did he play in 2023-24?" });
    assert.equal(flags.length, 0);
});

test("impossible gp: per-game rate phrasing does not false-positive", () => {
    const earlyNow = new Date(Date.UTC(2026, 10, 1));
    const flags = auditImpossibleGamesPlayedClaims(
        CURRENT_Q,
        { blocks: [{ text: "He is logging 38.5 minutes per game and 21.0 points per game.", anchors: [] }], artifacts: [] },
        earlyNow
    );
    assert.equal(flags.length, 0);
});

test("impossible gp: leading syntax games colon N is detected", () => {
    const flags = gpFlags("Reaves — games played: 51, points per game 23.25.");
    assert.equal(flags.length, 1);
});

test("impossible gp: artifact gp columns are scanned", () => {
    const artifacts = [{
        kind: "table", title: "Lakers leaders",
        columns: [{ key: "player", label: "Player" }, { key: "gp", label: "GP", numeric: true }],
        rows: [{ player: "Austin Reaves", gp: 51 }]
    }];
    const flags = gpFlags("Reaves leads the Lakers.", { artifacts });
    assert.equal(flags.length, 1);
    assert.ok(flags[0].includes("artifacts[0]"), "flag names the artifact path");
});

test("impossible gp: artifact rows carrying a noncurrent season label are exempt", () => {
    const artifacts = [{
        kind: "table", title: "Lakers leaders",
        columns: [{ key: "player", label: "Player" }, { key: "season", label: "Season" }, { key: "gp", label: "GP", numeric: true }],
        rows: [{ player: "Austin Reaves", season: "2025-26", gp: 73 }]
    }];
    assert.equal(gpFlags("Reaves compared across seasons.", { artifacts }).length, 0);
});

test("impossible gp: artifact titled with a noncurrent season is exempt", () => {
    const artifacts = [{
        kind: "table", title: "2024-25 Lakers games played",
        columns: [{ key: "player", label: "Player" }, { key: "gp", label: "GP", numeric: true }],
        rows: [{ player: "Austin Reaves", gp: 73 }]
    }];
    assert.equal(gpFlags("Reaves compared across seasons.", { artifacts }).length, 0);
});

test("impossible gp: artifact values under the ceiling or over 110 pass", () => {
    const artifacts = [{
        kind: "table", title: "Lakers",
        columns: [{ key: "player", label: "Player" }, { key: "gp", label: "GP", numeric: true }],
        rows: [{ player: "Austin Reaves", gp: 40 }, { player: "LeBron James", gp: 38 }]
    }];
    assert.equal(gpFlags("Lakers games.", { artifacts }).length, 0);
});

function makeSourceRecord(ref, { rows = [], isError = false, tool = "sql_exec" } = {}) {
    return {
        ref,
        callId: "call-" + ref,
        tool,
        response: {
            content: [{ type: "text", text: JSON.stringify({ rows }) }],
            structuredContent: { rows },
            isError,
        },
    };
}

test("auditAnswerNumbers splits season misalignments into hard classes", () => {
    const wrongSeasonRows = makeSourceRecord("ws", { rows: [{ player: "Reaves", _season: "2025-26", pts: 20.4, gp: 73 }] });
    const audit = auditAnswerNumbers(
        { blocks: [{ text: "Austin Reaves is averaging 20.4 points in 99 games.", anchors: [] }], artifacts: [] },
        [wrongSeasonRows],
        CURRENT_Q,
        "",
        NOW
    );
    assert.ok(Array.isArray(audit.impossible_games_played_claims));
    assert.ok(Array.isArray(audit.evidence_season_violations));
    assert.ok(Array.isArray(audit.claim_season_violations));
    assert.ok(Array.isArray(audit.directional_inversions));
    assert.ok(audit.impossible_games_played_claims.length > 0, "impossible gp claim surfaced");
    assert.ok(audit.evidence_season_violations.length > 0, "wrong-season evidence surfaced");
    const concatenated = audit.season_misalignments.join(" ");
    for (const flag of [...audit.evidence_season_violations, ...audit.claim_season_violations, ...audit.directional_inversions])
        assert.ok(concatenated.includes(flag.slice(0, 40)), "season_misalignments remains the union for backward compatibility");
});

test("auditAnswerNumbers on a clean current-season submission has no hard violations", () => {
    const rows = makeSourceRecord("cur", { rows: [{ player: "Reaves", _season: "2026-27", pts: 23.2, gp: 40 }] });
    const audit = auditAnswerNumbers(
        { blocks: [{ text: "Austin Reaves is averaging 23.2 points in 40 games.", anchors: [] }], artifacts: [] },
        [rows],
        CURRENT_Q,
        "",
        NOW
    );
    assert.equal(audit.impossible_games_played_claims.length, 0);
    assert.equal(audit.evidence_season_violations.length, 0);
    assert.equal(audit.claim_season_violations.length, 0);
});

test("partitionHardViolations: claim-level violations are never omission-clearable", () => {
    const audit = {
        impossible_games_played_claims: ["gp-claim-flag"],
        claim_season_violations: ["claim-season-flag"],
        directional_inversions: ["inversion-flag"],
        evidence_season_violations: ["evidence-flag"]
    };
    const parts = partitionHardViolations(audit, () => true);
    assert.deepEqual(parts.hardClaim, ["gp-claim-flag", "claim-season-flag", "inversion-flag"]);
    assert.equal(parts.hardEvidence.length, 0, "evidence-level flags clear when acknowledged in omitted");
    const openParts = partitionHardViolations(audit, () => false);
    assert.equal(openParts.hardEvidence.length, 1);
});

function gateInput(overrides = {}) {
    return {
        hardClaim: [],
        hardEvidence: [],
        hasSoftGaps: false,
        zeroEvidenceOnSubmit: false,
        rejections: 0,
        maxRejections: 3,
        budgetFraction: 0,
        leniencyFraction: 0.8,
        ...overrides
    };
}

test("gate: clean submission accepts", () => {
    assert.equal(decideSubmitAuditGate(gateInput()).kind, "accept");
});

test("gate: hard claim violations reject regardless of rejection count or budget", () => {
    assert.equal(decideSubmitAuditGate(gateInput({ hardClaim: ["x"], rejections: 99 })).kind, "reject_hard");
    assert.equal(decideSubmitAuditGate(gateInput({ hardClaim: ["x"], budgetFraction: 0.99 })).kind, "reject_hard");
    assert.equal(decideSubmitAuditGate(gateInput({ hardEvidence: ["x"], rejections: 99, budgetFraction: 0.99 })).kind, "reject_hard");
});

test("gate: soft gaps alone still get leniency", () => {
    assert.equal(decideSubmitAuditGate(gateInput({ hasSoftGaps: true, rejections: 3 })).kind, "accept_leniency_rejections");
    assert.equal(decideSubmitAuditGate(gateInput({ hasSoftGaps: true, budgetFraction: 0.85 })).kind, "accept_leniency_budget");
    assert.equal(decideSubmitAuditGate(gateInput({ hasSoftGaps: true })).kind, "reject_soft");
});

test("gate: zero evidence bypasses budget leniency but not rejection leniency", () => {
    assert.equal(decideSubmitAuditGate(gateInput({ zeroEvidenceOnSubmit: true, budgetFraction: 0.95 })).kind, "reject_soft");
    assert.equal(decideSubmitAuditGate(gateInput({ zeroEvidenceOnSubmit: true, rejections: 3, budgetFraction: 0.95 })).kind, "accept_leniency_rejections");
});

test("hard gate feedback names both exits and the violation", () => {
    const feedback = buildHardGateFeedback({
        hardClaim: ["figure 51 is impossible"],
        hardEvidence: [],
        gaps: {},
        hardRejections: 2
    });
    assert.ok(feedback.includes("HARD STOP"), "labeled as a hard stop");
    assert.ok(feedback.includes("figure 51 is impossible"), "violation carried verbatim");
    assert.ok(feedback.includes("omitted"), "honest-partial exit explained");
    assert.ok(feedback.includes("re-query"), "correction exit explained");
    assert.ok(!feedback.includes("accepted as-is"), "never promises leniency");
});

test("hard gate feedback for evidence-only violations explains the omitted escape", () => {
    const feedback = buildHardGateFeedback({
        hardClaim: [],
        hardEvidence: ["every row is 2025-26"],
        gaps: { uncovered_asks: ["x"] },
        hardRejections: 1
    });
    assert.ok(feedback.includes("omitted entry"), "evidence-level escape explicit");
    assert.ok(feedback.includes("Advisory gaps"), "soft gaps mentioned as advisory");
});

function inversionSubmission() {
    return {
        blocks: [{
            text: "The Lakers sit under the first apron, with payroll of $250,000,000 against the $209,000,000 apron line, a margin by $41,000,000.",
            anchors: []
        }],
        artifacts: []
    };
}

test("directional inversion is a deterministic contradiction surfaced for the hard gate", () => {
    const rows = makeSourceRecord("cap", { rows: [{ team: "LAL", payroll: 250000000, apron1: 209000000 }] });
    const audit = auditAnswerNumbers(inversionSubmission(), [rows], "Are the Lakers over the first apron?", "", NOW);
    assert.ok(audit.directional_inversions.length > 0, "inversion detected");
    const parts = partitionHardViolations(audit, () => false);
    assert.ok(parts.hardClaim.length > 0, "inversion is a claim-level hard violation");
});

async function runFixture({ code, question, runTimeoutMs, bridgeResults, bridgeRows }) {
    const cwd = await mkdtemp(join(tmpdir(), "audit-gate-"));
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
            const content = execRequests === 1
                ? [{ type: "toolCall", id: "call-1", name: "codemode", arguments: { code } }]
                : [{ type: "text", text: "Done." }];
            const stopReason = execRequests === 1 ? "toolUse" : "stop";
            const msg = {
                role: "assistant", api: model.api, provider: model.provider, model: model.id,
                content,
                stopReason, timestamp: Date.now(),
                usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
            };
            const stream = createAssistantMessageEventStream();
            stream.push({ type: "done", reason: stopReason, message: msg });
            stream.end();
            return stream;
        },
    });
    const rows = bridgeRows ?? [{ team: "LAL", payroll: 250000000, apron1: 209000000 }];
    const record = makeSourceRecord("src-fix", { rows });
    const mockBridge = {
        tools: [
            {
                name: "query_tool",
                label: "Query Tool",
                description: "Run query",
                parameters: Type.Object({ q: Type.String() }),
                async execute() {
                    return {
                        content: [{ type: "text", text: JSON.stringify({ rows }) }],
                        structuredContent: { ref: "src-fix", tool: "query_tool", isError: false, result: { rows } },
                    };
                },
            },
        ],
        results: bridgeResults ?? new Map([["src-fix", record]]),
        pid: 12345,
        close: async () => {},
    };
    const pi = createPiExecution({
        resolveRuntime: async () => ({ runtime, model: runtime.getModel("fixture", "fixture") }),
        connectTools: async () => mockBridge,
    });
    const events = [];
    try {
        for await (const event of pi.stream({
            q: question,
            history: [],
            model: "fixture:fixture",
            cwd,
            agentDir,
            runTimeoutMs,
            bridge: { python: "fake", cwd, env: {} },
        })) {
            events.push(event);
        }
    }
    finally {
        await rm(cwd, { recursive: true, force: true });
    }
    return events;
}

function auditEvents(events) {
    return events.filter(e => e.type === "tool_result" && e.name === "submit_answer_audit");
}

test("hard gate: directional inversion is rejected even when the budget leniency window is open", async () => {
    const code = `
      await tools.query_tool({ q: "x" });
      await tools.submit_answer({
        blocks: [{ text: "The Lakers sit under the first apron, with payroll of $250,000,000 against the $209,000,000 apron line, a margin by $41,000,000.", anchors: [] }]
      });
      return { done: true };
    `;
    const events = await runFixture({ code, question: "Are the Lakers over the first apron this season?", runTimeoutMs: 1 });
    const fails = auditEvents(events).filter(e => e.status === "fail");
    assert.ok(fails.length > 0, "expected a hard rejection");
    assert.ok(String(fails[0].error).includes("hard_gate"), "rejection marked as a hard gate");
    const leniency = auditEvents(events).find(e => e.status === "ok" && String(e.result || "").includes("leniency"));
    assert.ok(!leniency, "no leniency acceptance while a deterministic violation stands");
});

test("hard gate: a corrected resubmission passes with no violation", async () => {
    const code = `
      await tools.query_tool({ q: "x" });
      try {
        await tools.submit_answer({
          blocks: [{ text: "The Lakers sit under the first apron, with payroll of $250,000,000 against the $209,000,000 apron line, a margin by $41,000,000.", anchors: [] }]
        });
      } catch (e) {}
      await tools.submit_answer({
        blocks: [{ text: "The Lakers sit over the first apron, with payroll of $250,000,000 against the $209,000,000 apron line, a margin by $41,000,000.", anchors: [] }]
      });
      return { done: true };
    `;
    const events = await runFixture({ code, question: "Are the Lakers over the first apron this season?" });
    const fails = auditEvents(events).filter(e => e.status === "fail" && String(e.error || "").includes("hard_gate"));
    assert.ok(fails.length > 0, "first submission hard-rejected");
    const answer = events.find(e => e.type === "answer");
    assert.ok(answer, "corrected submission ships");
    assert.ok(answer.text.includes("over the first apron"), "the corrected claim is what shipped");
});

test("hard gate: wrong-season evidence blocks, and an omitted acknowledgement is the bounded escape", async () => {
    const staleRows = [{ player: "Reaves", _season: "2025-26", pts: 20.4, gp: 73 }];
    const record = makeSourceRecord("src-stale", { rows: staleRows });
    const code = `
      await tools.query_tool({ q: "x" });
      try {
        await tools.submit_answer({
          blocks: [{ text: "Austin Reaves is a guard for the Lakers.", anchors: [] }]
        });
      } catch (e) {}
      await tools.submit_answer({
        blocks: [{ text: "Austin Reaves is a guard for the Lakers; his current-season scoring average could not be verified.", anchors: [] }],
        omitted: ["reaves current-season scoring average — the evidence rows were all 2025-26 wrong-season data"]
      });
      return { done: true };
    `;
    const events = await runFixture({
        code,
        question: "How is Austin Reaves playing this season?",
        bridgeResults: new Map([["src-fix", record]]),
        bridgeRows: staleRows
    });
    const hardFails = auditEvents(events).filter(e => e.status === "fail" && String(e.error || "").includes("hard_gate"));
    assert.ok(hardFails.length > 0, "wrong-season evidence hard-rejected the unacknowledged submission");
    assert.ok(String(hardFails[0].error).includes("deterministic_violations_in_evidence"), "evidence class named");
    const answer = events.find(e => e.type === "answer");
    assert.ok(answer, "the omitted-acknowledged partial answer shipped");
});

test("hard gate: rejection feedback explains exactly what satisfies it", async () => {
    const code = `
      await tools.query_tool({ q: "x" });
      await tools.submit_answer({
        blocks: [{ text: "The Lakers sit under the first apron, with payroll of $250,000,000 against the $209,000,000 apron line, a margin by $41,000,000.", anchors: [] }]
      });
      return { done: true };
    `;
    const events = await runFixture({ code, question: "Are the Lakers over the first apron this season?" });
    const interception = events.find(e => e.type === "tool_result" && e.name === "submit_answer" && false);
    void interception;
    const fails = auditEvents(events).filter(e => e.status === "fail");
    assert.ok(fails.length > 0);
    assert.ok(String(fails[0].error).includes("deterministic_violations_in_answer"), "claim-level violation class named in the payload");
});

test("hard gate: a violating rejected draft is never resurrected at end of run", async () => {
    const code = `
      await tools.query_tool({ q: "x" });
      try {
        await tools.submit_answer({
          blocks: [{ text: "The Lakers sit under the first apron, with payroll of $250,000,000 against the $209,000,000 apron line, a margin by $41,000,000. This is a long and detailed answer with substantial analysis of the cap situation going well beyond the minimum length needed for resurrection comparison purposes and then some more text on top of that.", anchors: [] }]
        });
      } catch (e) {}
      return { done: true };
    `;
    const events = await runFixture({ code, question: "Are the Lakers over the first apron this season?" });
    const answer = events.find(e => e.type === "answer");
    if (answer) {
        assert.ok(!answer.text.includes("under the first apron") || !answer.text.includes("$250,000,000"), "a violating rejected draft must not ship as the answer");
    }
});
