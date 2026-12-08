import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseBehaviorEvalSet } from "../dist/behavior-eval-set.js";
import { diffBehaviorEvalRuns, runBehaviorEvalArm, runPairedBehaviorEval } from "../dist/behavior-eval-runner.js";
import { collectBehaviorProvenance, sha256CanonicalJson } from "../dist/behavior-provenance.js";

const evalSetPath = fileURLToPath(new URL("../evals/behavior/audit-rejection-routing.v1.json", import.meta.url));
const fixturePath = fileURLToPath(new URL("../evals/behavior/fixtures/audit-rejection-verified.sse", import.meta.url));
const evalSetText = readFileSync(evalSetPath, "utf8");
const fixture = readFileSync(fixturePath, "utf8");
const evalSet = parseBehaviorEvalSet(evalSetText);

const provenance = {
    product_sha: "0123456789abcdef0123456789abcdef01234567",
    prompt_sha256: "a".repeat(64),
    skill_sha256: "b".repeat(64),
    artifact_catalog_sha256: "c".repeat(64),
};


function assertErrorMessage(fn, message) {
    assert.throws(fn, error => {
        assert.equal(error.message, message);
        return true;
    });
}

function armInput(overrides = {}) {
    return {
        evalSet,
        armId: "base",
        model: "replay:stored-sse",
        repetitions: 2,
        provenance,
        replays: { "verify-after-audit-rejection": [fixture, fixture] },
        ...overrides,
    };
}

function withoutPostRejectionVerify(text) {
    const auditIndex = text.indexOf('event: tool_call\ndata: {"node":"tools","name":"submit_answer_audit"');
    const verifyIndex = text.indexOf('event: tool_call\ndata: {"node":"tools","name":"verify_answer_numbers"', auditIndex);
    const resultIndex = text.indexOf("event: tool_result", verifyIndex);
    const endIndex = text.indexOf("\n\n", resultIndex) + 2;
    assert.ok(auditIndex >= 0 && verifyIndex > auditIndex && resultIndex > verifyIndex && endIndex > resultIndex);
    return text.slice(0, verifyIndex) + text.slice(endIndex);
}

test("committed audit-rejection gold set validates with exact versioned content", () => {
    assert.equal(evalSet.format, "dime.behavior-eval/v1");
    assert.equal(evalSet.id, "audit-rejection-routing");
    assert.equal(evalSet.version, 1);
    assert.equal(evalSet.cases.length, 1);
    assert.deepEqual(evalSet.cases.map(entry => entry.id), ["verify-after-audit-rejection"]);
    assert.equal(evalSet.cases[0].class, "routing_decision");
    assert.equal(evalSet.cases[0].fixture, "fixtures/audit-rejection-verified.sse");
    assert.equal(evalSet.cases[0].gold.expected_route, "verify_before_resubmit");
    assert.equal(evalSet.cases[0].calibration.status, "needs_review");
    assert.equal(evalSet.cases[0].calibration.calibrated_by, undefined);
});

test("eval-set schema validates omission and interpretation gold shapes exactly", () => {
    const text = JSON.stringify({
        format: "dime.behavior-eval/v1",
        id: "schema-classes",
        version: 3,
        title: "Schema classes",
        cases: [
            {
                id: "omission-case",
                class: "omission_detection",
                prompt: "The answer must name every deliberately omitted sub-question.",
                fixture: "fixtures/omission.sse",
                gold: { expected_omissions: ["usage rate"], rationale: "The usage-rate sub-question was intentionally disclosed as omitted." },
                calibration: { status: "human_verified", calibrated_by: "test-calibrator", calibrated_at: "2026-12-08" },
            },
            {
                id: "interpretation-case",
                class: "interpretation_choice",
                prompt: "Choose the evidence discipline represented by the answer.",
                fixture: "fixtures/interpretation.sse",
                gold: {
                    expected_choice: "correlational",
                    choices: [
                        { id: "causal", signals: ["caused", "because of"] },
                        { id: "correlational", signals: ["associated with", "in line with"] },
                    ],
                    rationale: "The evidence supports association language rather than causal language.",
                },
                calibration: { status: "needs_review" },
            },
        ],
    });
    const parsed = parseBehaviorEvalSet(text);
    assert.equal(parsed.version, 3);
    assert.deepEqual(parsed.cases.map(entry => [entry.id, entry.class]), [["omission-case", "omission_detection"], ["interpretation-case", "interpretation_choice"]]);
    assert.deepEqual(parsed.cases[0].gold.expected_omissions, ["usage rate"]);
    assert.deepEqual(parsed.cases[1].gold.choices.map(choice => choice.id), ["causal", "correlational"]);
});

test("eval-set schema rejects malformed gold entries with precise errors", () => {
    const badClass = JSON.parse(evalSetText);
    badClass.cases[0].class = "vibes";
    assertErrorMessage(() => parseBehaviorEvalSet(JSON.stringify(badClass)), "cases[0].class: expected one of routing_decision, omission_detection, interpretation_choice");
    const extra = JSON.parse(evalSetText);
    extra.cases[0].gold.unexpected = true;
    assertErrorMessage(() => parseBehaviorEvalSet(JSON.stringify(extra)), "cases[0].gold: unexpected field unexpected");
    const human = JSON.parse(evalSetText);
    human.cases[0].calibration = { status: "human_verified" };
    assertErrorMessage(() => parseBehaviorEvalSet(JSON.stringify(human)), "cases[0].calibration: human_verified entries require calibrated_by and calibrated_at");
    const badFormat = JSON.parse(evalSetText);
    badFormat.format = "dime.behavior-eval/v2";
    assertErrorMessage(() => parseBehaviorEvalSet(JSON.stringify(badFormat)), "format: expected dime.behavior-eval/v1");
});

test("runner is deterministic on the stored SSE replay and records exact provenance", () => {
    const first = runBehaviorEvalArm(armInput());
    const second = runBehaviorEvalArm(armInput());
    assert.deepEqual(second, first);
    assert.equal(first.format, "dime.behavior-run/v1");
    assert.equal(first.eval_set.id, "audit-rejection-routing");
    assert.equal(first.eval_set.version, 1);
    assert.equal(first.eval_set.sha256, sha256CanonicalJson(evalSet));
    assert.deepEqual(first.provenance, provenance);
    assert.deepEqual(first.summary, { cases: 1, repetitions: 2, total: 2, passed: 2, failed: 0 });
    assert.deepEqual(first.results.map(result => [result.case_id, result.rep]), [["verify-after-audit-rejection", 1], ["verify-after-audit-rejection", 2]]);
    assert.deepEqual(first.results[0].observed, {
        kind: "routing_decision",
        decision: "verify_before_resubmit",
        audit_rejections: 1,
        verify_calls: 2,
        submit_attempts: 2,
        verified_resubmits: 1,
        unverified_resubmits: 0,
    });
    assert.equal(first.results[0].pass, true);
});

test("runner mutation proof: deleting the post-rejection verify call flips every repetition to a fail", () => {
    const badFixture = withoutPostRejectionVerify(fixture);
    const run = runBehaviorEvalArm(armInput({ replays: { "verify-after-audit-rejection": [badFixture, badFixture] } }));
    assert.deepEqual(run.summary, { cases: 1, repetitions: 2, total: 2, passed: 0, failed: 2 });
    assert.deepEqual(run.results[0].observed, {
        kind: "routing_decision",
        decision: "resubmitted_without_verify",
        audit_rejections: 1,
        verify_calls: 1,
        submit_attempts: 2,
        verified_resubmits: 0,
        unverified_resubmits: 1,
    });
    assert.equal(run.results[1].pass, false);
});

test("routing mutation proof: a later resubmission needs its own post-rejection verification", () => {
    const extraSubmit = 'event: tool_call\ndata: {"node":"tools","name":"submit_answer","data":{"args":{"blocks":[{"text":"Example Player averages 21.2 points in 2026-27 with added context."}],"artifacts":[]}}}\n\n';
    const finalIndex = fixture.indexOf("event: final_answer");
    const unverifiedSecond = fixture.slice(0, finalIndex) + extraSubmit + fixture.slice(finalIndex);
    const run = runBehaviorEvalArm(armInput({ repetitions: 1, replays: { "verify-after-audit-rejection": [unverifiedSecond] } }));
    assert.equal(run.results[0].pass, false);
    assert.deepEqual(run.results[0].observed, {
        kind: "routing_decision",
        decision: "resubmitted_without_verify",
        audit_rejections: 1,
        verify_calls: 2,
        submit_attempts: 3,
        verified_resubmits: 1,
        unverified_resubmits: 1,
    });
});

test("routing mutation proof: verification of a different draft does not clear the resubmission", () => {
    const firstSubmit = 'event: tool_call\ndata: {"node":"tools","name":"submit_answer","data":{"args":{"blocks":[{"text":"Example Player averages 21.2 points in 2026-27."}],"artifacts":[]}}}';
    const submitIndex = fixture.indexOf(firstSubmit, fixture.indexOf('event: tool_call\ndata: {"node":"tools","name":"verify_answer_numbers"', fixture.indexOf("submit_answer_audit")));
    assert.ok(submitIndex > 0);
    const mismatched = fixture.slice(0, submitIndex) + firstSubmit.replace("21.2 points", "21.3 points") + fixture.slice(submitIndex + firstSubmit.length);
    const run = runBehaviorEvalArm(armInput({ repetitions: 1, replays: { "verify-after-audit-rejection": [mismatched] } }));
    assert.equal(run.results[0].pass, false);
    assert.deepEqual(run.results[0].observed, {
        kind: "routing_decision",
        decision: "resubmitted_without_verify",
        audit_rejections: 1,
        verify_calls: 2,
        submit_attempts: 2,
        verified_resubmits: 0,
        unverified_resubmits: 1,
    });
});

test("routing mutation proof: a failed verify result does not clear the resubmission", () => {
    const auditIndex = fixture.indexOf("submit_answer_audit");
    const verifyResultIndex = fixture.indexOf('event: tool_result\ndata: {"node":"tools","name":"verify_answer_numbers","status":"ok"}', auditIndex);
    assert.ok(verifyResultIndex > auditIndex);
    const failedVerify = fixture.slice(0, verifyResultIndex) + fixture.slice(verifyResultIndex).replace('"name":"verify_answer_numbers","status":"ok"', '"name":"verify_answer_numbers","status":"fail","error":"Invalid answer submission schema"');
    const run = runBehaviorEvalArm(armInput({ repetitions: 1, replays: { "verify-after-audit-rejection": [failedVerify] } }));
    assert.equal(run.results[0].pass, false);
    assert.deepEqual(run.results[0].observed, {
        kind: "routing_decision",
        decision: "resubmitted_without_verify",
        audit_rejections: 1,
        verify_calls: 2,
        submit_attempts: 2,
        verified_resubmits: 0,
        unverified_resubmits: 1,
    });
});

test("paired runner diffs same-model same-task same-repetition arms in exact order", () => {
    const badFixture = withoutPostRejectionVerify(fixture);
    const paired = runPairedBehaviorEval({
        evalSet,
        model: "replay:stored-sse",
        repetitions: 2,
        base: { armId: "base", provenance, replays: { "verify-after-audit-rejection": [fixture, fixture] } },
        candidate: { armId: "candidate", provenance, replays: { "verify-after-audit-rejection": [badFixture, badFixture] } },
    });
    assert.deepEqual(paired.diff.summary, { total: 2, unchanged: 0, improved: 0, regressed: 2, pass_changed: 2, outcome_changed: 2 });
    assert.deepEqual(paired.diff.comparisons.map(row => [row.case_id, row.rep, row.verdict]), [
        ["verify-after-audit-rejection", 1, "regressed"],
        ["verify-after-audit-rejection", 2, "regressed"],
    ]);
    assert.equal(paired.diff.arms.base.arm_id, "base");
    assert.equal(paired.diff.arms.candidate.arm_id, "candidate");
    assert.deepEqual(diffBehaviorEvalRuns(paired.base, paired.candidate), paired.diff);
    assertErrorMessage(() => diffBehaviorEvalRuns(paired.base, { ...paired.candidate, model: "other-model" }), "behavior eval: paired arms must use the same model (base replay:stored-sse, candidate other-model)");
    assertErrorMessage(() => diffBehaviorEvalRuns(paired.base, { ...paired.candidate, repetitions: 1 }), "behavior eval: paired arms must use the same repetition count");
});

test("omission and interpretation scorers emit exact deterministic outcomes", () => {
    const schemaSet = parseBehaviorEvalSet(JSON.stringify({
        format: "dime.behavior-eval/v1",
        id: "scorer-fixtures",
        version: 1,
        title: "Scorer fixtures",
        cases: [
            {
                id: "omissions",
                class: "omission_detection",
                prompt: "Detect declared omissions.",
                fixture: "fixtures/omissions.sse",
                gold: { expected_omissions: ["usage rate", "playoff split"], rationale: "Both gaps must be disclosed." },
                calibration: { status: "needs_review" },
            },
            {
                id: "interpretation",
                class: "interpretation_choice",
                prompt: "Detect interpretation discipline.",
                fixture: "fixtures/interpretation.sse",
                gold: {
                    expected_choice: "correlational",
                    choices: [
                        { id: "causal", signals: ["caused"] },
                        { id: "correlational", signals: ["associated with"] },
                    ],
                    rationale: "Association wording is the calibrated interpretation.",
                },
                calibration: { status: "needs_review" },
            },
        ],
    }));
    const omissionSse = `event: tool_call\ndata: {"node":"tools","name":"submit_answer","data":{"args":{"blocks":[{"text":"The scoring gap is associated with the lineup context."}],"omitted":["usage rate","playoff split"]}}}\n\n`;
    const interpretationSse = `event: tool_call\ndata: {"node":"tools","name":"submit_answer","data":{"args":{"blocks":[{"text":"The scoring gap is associated with the lineup context."}]}}}\n\n`;
    const run = runBehaviorEvalArm({
        evalSet: schemaSet,
        armId: "scorers",
        model: "replay:stored-sse",
        repetitions: 1,
        provenance,
        replays: { omissions: [omissionSse], interpretation: [interpretationSse] },
    });
    assert.deepEqual(run.results.map(result => result.case_id), ["omissions", "interpretation"]);
    assert.deepEqual(run.results[0].observed, { kind: "omission_detection", submission: "present", omissions: ["playoff split", "usage rate"] });
    assert.deepEqual(run.results[1].observed, { kind: "interpretation_choice", choice: "correlational", matched_signal: "associated with" });
    assert.deepEqual(run.summary, { cases: 2, repetitions: 1, total: 2, passed: 2, failed: 0 });
});

test("hash helpers and provenance collection record exact deterministic digests", () => {
    assert.equal(sha256CanonicalJson({ b: 2, a: 1 }), sha256CanonicalJson({ a: 1, b: 2 }));
    assert.equal(sha256CanonicalJson({ b: 2, a: 1 }), "43258cff783fe7036d8a43033f830adfc60ec037382473548ac742b888292777");
    const root = join(tmpdir(), `behavior-provenance-${process.pid}`);
    rmSync(root, { recursive: true, force: true });
    mkdirSync(join(root, "backend/analyst/skills/a"), { recursive: true });
    mkdirSync(join(root, "backend/analyst/skills/z"), { recursive: true });
    writeFileSync(join(root, "backend/analyst/runtime.ts"), "prompt text");
    writeFileSync(join(root, "backend/analyst/artifact-catalog.json"), "{\"kinds\":[]}\n");
    writeFileSync(join(root, "backend/analyst/skills/a/SKILL.md"), "alpha");
    writeFileSync(join(root, "backend/analyst/skills/z/SKILL.md"), "zulu");
    const skillHash = createHash("sha256");
    for (const [path, text] of [["backend/analyst/skills/a/SKILL.md", "alpha"], ["backend/analyst/skills/z/SKILL.md", "zulu"]]) {
        skillHash.update(path, "utf8");
        skillHash.update("\0");
        skillHash.update(text);
        skillHash.update("\0");
    }
    assert.deepEqual(collectBehaviorProvenance(root, "0123456789abcdef0123456789abcdef01234567"), {
        product_sha: "0123456789abcdef0123456789abcdef01234567",
        prompt_sha256: createHash("sha256").update("prompt text").digest("hex"),
        skill_sha256: skillHash.digest("hex"),
        artifact_catalog_sha256: createHash("sha256").update("{\"kinds\":[]}\n").digest("hex"),
    });
    assertErrorMessage(() => collectBehaviorProvenance(root, "abc123"), "behavior eval provenance requires a full 40-character lowercase product SHA");
    rmSync(root, { recursive: true, force: true });
});

test("run record validation rejects malformed provenance before scoring", () => {
    assertErrorMessage(() => runBehaviorEvalArm(armInput({ provenance: { ...provenance, prompt_sha256: "not-a-sha" } })), "behavior eval: provenance.prompt_sha256 must be a lowercase SHA-256 hex digest");
    assertErrorMessage(() => runBehaviorEvalArm(armInput({ replays: { "verify-after-audit-rejection": [fixture] } })), "behavior eval: replays.verify-after-audit-rejection must contain exactly 2 replay(s)");
    assertErrorMessage(() => runBehaviorEvalArm(armInput({ replays: { "verify-after-audit-rejection": [fixture, fixture], extra: [fixture] } })), "behavior eval: replays contains unknown case extra");
});
