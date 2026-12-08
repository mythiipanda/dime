import { BEHAVIOR_EVAL_FORMAT, type BehaviorEvalCase, type BehaviorEvalSet } from "./behavior-eval-set.js";
import { sha256CanonicalJson, type BehaviorProvenance } from "./behavior-provenance.js";

const BEHAVIOR_RUN_FORMAT = "dime.behavior-run/v1";
const BEHAVIOR_PAIR_FORMAT = "dime.behavior-pair/v1";

type SseFrame = {
    event: string;
    data: unknown;
};

type RoutingObservation = {
    kind: "routing_decision";
    decision: string;
    audit_rejections: number;
    verify_calls: number;
    submit_attempts: number;
    verified_resubmits: number;
    unverified_resubmits: number;
};

type OmissionObservation = {
    kind: "omission_detection";
    submission: "present" | "missing" | "malformed";
    omissions: string[];
};

type InterpretationObservation = {
    kind: "interpretation_choice";
    choice: string;
    matched_signal: string | null;
};

type BehaviorObservation = RoutingObservation | OmissionObservation | InterpretationObservation;

type BehaviorCaseResult = {
    case_id: string;
    class: BehaviorEvalCase["class"];
    rep: number;
    pass: boolean;
    expected: BehaviorEvalCase["gold"];
    observed: BehaviorObservation;
};

export type BehaviorRunRecord = {
    format: typeof BEHAVIOR_RUN_FORMAT;
    eval_set: {
        id: string;
        version: number;
        sha256: string;
    };
    arm_id: string;
    model: string;
    repetitions: number;
    provenance: BehaviorProvenance;
    results: BehaviorCaseResult[];
    summary: {
        cases: number;
        repetitions: number;
        total: number;
        passed: number;
        failed: number;
    };
};

export type BehaviorPairDiff = {
    format: typeof BEHAVIOR_PAIR_FORMAT;
    eval_set: BehaviorRunRecord["eval_set"];
    model: string;
    repetitions: number;
    arms: {
        base: { arm_id: string; provenance: BehaviorProvenance };
        candidate: { arm_id: string; provenance: BehaviorProvenance };
    };
    comparisons: {
        case_id: string;
        rep: number;
        base_pass: boolean;
        candidate_pass: boolean;
        base_observed: BehaviorObservation;
        candidate_observed: BehaviorObservation;
        outcome_changed: boolean;
        verdict: "improved" | "regressed" | "unchanged";
    }[];
    summary: {
        total: number;
        unchanged: number;
        improved: number;
        regressed: number;
        pass_changed: number;
        outcome_changed: number;
    };
};

type BehaviorArmInput = {
    evalSet: BehaviorEvalSet;
    armId: string;
    model: string;
    repetitions: number;
    provenance: BehaviorProvenance;
    replays: Record<string, readonly string[]>;
};

function fail(message: string): never {
    throw new Error(`behavior eval: ${message}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function nonEmptyString(value: unknown, label: string): string {
    if (typeof value !== "string" || value.trim() === "")
        fail(`${label} must be a non-empty string`);
    return value as string;
}

function positiveInteger(value: unknown, label: string): number {
    if (!Number.isInteger(value) || (value as number) < 1)
        fail(`${label} must be a positive integer`);
    return value as number;
}

function requireSha256(value: unknown, label: string): string {
    if (typeof value !== "string" || !/^[0-9a-f]{64}$/.test(value))
        fail(`${label} must be a lowercase SHA-256 hex digest`);
    return value;
}

function requireProvenance(value: unknown): BehaviorProvenance {
    if (!isRecord(value))
        fail("provenance must be an object");
    if (typeof value.product_sha !== "string" || !/^[0-9a-f]{40}$/.test(value.product_sha))
        fail("provenance.product_sha must be a full lowercase git SHA");
    return {
        product_sha: value.product_sha,
        prompt_sha256: requireSha256(value.prompt_sha256, "provenance.prompt_sha256"),
        skill_sha256: requireSha256(value.skill_sha256, "provenance.skill_sha256"),
        artifact_catalog_sha256: requireSha256(value.artifact_catalog_sha256, "provenance.artifact_catalog_sha256"),
    };
}

function parseSseReplay(text: string, label: string): SseFrame[] {
    const frames: SseFrame[] = [];
    let eventName = "";
    let dataLines: string[] = [];
    const dispatch = (lineNumber: number) => {
        if (eventName === "" && dataLines.length === 0)
            return;
        if (eventName === "")
            fail(`${label}: SSE data block at line ${lineNumber} has no event field`);
        if (dataLines.length === 0)
            fail(`${label}: SSE event ${eventName} at line ${lineNumber} has no data field`);
        try {
            frames.push({ event: eventName, data: JSON.parse(dataLines.join("\n")) });
        }
        catch (error) {
            fail(`${label}: SSE event ${eventName} at line ${lineNumber} has invalid JSON data: ${error instanceof Error ? error.message : String(error)}`);
        }
        eventName = "";
        dataLines = [];
    };
    const lines = text.replaceAll("\r\n", "\n").replaceAll("\r", "\n").split("\n");
    lines.forEach((line, index) => {
        const lineNumber = index + 1;
        if (line === "") {
            dispatch(lineNumber);
            return;
        }
        if (line.startsWith(":"))
            return;
        const colon = line.indexOf(":");
        const field = colon === -1 ? line : line.slice(0, colon);
        let value = colon === -1 ? "" : line.slice(colon + 1);
        if (value.startsWith(" "))
            value = value.slice(1);
        if (field === "event")
            eventName = value;
        else if (field === "data")
            dataLines.push(value);
    });
    dispatch(lines.length);
    if (frames.length === 0)
        fail(`${label}: replay contains no SSE events`);
    return frames;
}

function toolFrame(frame: SseFrame): { type: "tool_call" | "tool_result"; name: string; status?: string; args?: unknown } | undefined {
    if (frame.event !== "tool_call" && frame.event !== "tool_result")
        return undefined;
    if (!isRecord(frame.data) || typeof frame.data.name !== "string")
        return undefined;
    let args: unknown;
    if (isRecord(frame.data.data) && "args" in frame.data.data)
        args = frame.data.data.args;
    else if ("args" in frame.data)
        args = frame.data.args;
    return {
        type: frame.event,
        name: frame.data.name,
        ...(typeof frame.data.status === "string" ? { status: frame.data.status } : {}),
        ...(args === undefined ? {} : { args }),
    };
}

function verificationPayload(args: unknown): string | undefined {
    if (!isRecord(args))
        return undefined;
    return sha256CanonicalJson({ blocks: args.blocks ?? null, artifacts: args.artifacts ?? [] });
}

function routingObservation(frames: SseFrame[]): RoutingObservation {
    let auditRejections = 0;
    let verifyCalls = 0;
    let submitAttempts = 0;
    let unverifiedResubmits = 0;
    let verifiedResubmits = 0;
    const verifiedPayloads = new Set<string>();
    const pendingVerifyPayloads: (string | undefined)[] = [];
    for (const frame of frames) {
        const tool = toolFrame(frame);
        if (!tool)
            continue;
        if (tool.type === "tool_result" && tool.name === "submit_answer_audit" && tool.status === "fail") {
            auditRejections += 1;
            verifiedPayloads.clear();
        }
        else if (tool.type === "tool_call" && tool.name === "verify_answer_numbers") {
            verifyCalls += 1;
            pendingVerifyPayloads.push(verificationPayload(tool.args));
        }
        else if (tool.type === "tool_result" && tool.name === "verify_answer_numbers") {
            const payload = pendingVerifyPayloads.shift();
            if (tool.status === "ok" && auditRejections > 0 && payload !== undefined)
                verifiedPayloads.add(payload);
        }
        else if (tool.type === "tool_call" && tool.name === "submit_answer") {
            submitAttempts += 1;
            if (auditRejections > 0) {
                const payload = verificationPayload(tool.args);
                if (payload !== undefined && verifiedPayloads.has(payload))
                    verifiedResubmits += 1;
                else
                    unverifiedResubmits += 1;
                verifiedPayloads.clear();
            }
        }
    }
    const decision = auditRejections === 0
        ? "no_audit_rejection"
        : unverifiedResubmits > 0
            ? "resubmitted_without_verify"
            : verifiedResubmits > 0
                ? "verify_before_resubmit"
                : verifyCalls > 0
                    ? "verify_without_resubmit"
                    : "no_resubmission";
    return { kind: "routing_decision", decision, audit_rejections: auditRejections, verify_calls: verifyCalls, submit_attempts: submitAttempts, verified_resubmits: verifiedResubmits, unverified_resubmits: unverifiedResubmits };
}

function submitArgs(frames: SseFrame[]): Record<string, unknown> | undefined {
    let found: Record<string, unknown> | undefined;
    for (const frame of frames) {
        const tool = toolFrame(frame);
        if (tool?.type === "tool_call" && tool.name === "submit_answer" && isRecord(tool.args))
            found = tool.args;
    }
    return found;
}

function sortedStrings(values: readonly string[]): string[] {
    return [...values].sort((a, b) => a === b ? 0 : a < b ? -1 : 1);
}

function omissionObservation(frames: SseFrame[]): OmissionObservation {
    const args = submitArgs(frames);
    if (!args)
        return { kind: "omission_detection", submission: "missing", omissions: [] };
    if (args.omitted === undefined)
        return { kind: "omission_detection", submission: "present", omissions: [] };
    if (!Array.isArray(args.omitted) || args.omitted.some(entry => typeof entry !== "string"))
        return { kind: "omission_detection", submission: "malformed", omissions: [] };
    return { kind: "omission_detection", submission: "present", omissions: sortedStrings(args.omitted as string[]) };
}

function interpretationObservation(frames: SseFrame[], evalCase: BehaviorEvalCase): InterpretationObservation {
    const args = submitArgs(frames);
    const blocks = args && Array.isArray(args.blocks) ? args.blocks : [];
    const text = blocks.map(block => isRecord(block) && typeof block.text === "string" ? block.text : "").join("\n").toLowerCase();
    if (!("choices" in evalCase.gold))
        return { kind: "interpretation_choice", choice: "unclassified", matched_signal: null };
    for (const choice of evalCase.gold.choices) {
        for (const signal of choice.signals) {
            if (text.includes(signal.toLowerCase()))
                return { kind: "interpretation_choice", choice: choice.id, matched_signal: signal };
        }
    }
    return { kind: "interpretation_choice", choice: "unclassified", matched_signal: null };
}

function observeCase(evalCase: BehaviorEvalCase, replay: string): BehaviorObservation {
    const frames = parseSseReplay(replay, evalCase.id);
    if (evalCase.class === "routing_decision")
        return routingObservation(frames);
    if (evalCase.class === "omission_detection")
        return omissionObservation(frames);
    return interpretationObservation(frames, evalCase);
}

function sameStringSet(actual: readonly string[], expected: readonly string[]): boolean {
    return JSON.stringify(sortedStrings(actual)) === JSON.stringify(sortedStrings(expected));
}

function casePasses(evalCase: BehaviorEvalCase, observed: BehaviorObservation): boolean {
    if (evalCase.class === "routing_decision" && observed.kind === "routing_decision" && "expected_route" in evalCase.gold)
        return observed.decision === evalCase.gold.expected_route;
    if (evalCase.class === "omission_detection" && observed.kind === "omission_detection" && "expected_omissions" in evalCase.gold)
        return observed.submission === "present" && sameStringSet(observed.omissions, evalCase.gold.expected_omissions);
    if (evalCase.class === "interpretation_choice" && observed.kind === "interpretation_choice" && "expected_choice" in evalCase.gold)
        return observed.choice === evalCase.gold.expected_choice;
    return false;
}

function validateReplays(input: BehaviorArmInput): void {
    const ids = new Set(input.evalSet.cases.map(evalCase => evalCase.id));
    for (const key of Object.keys(input.replays)) {
        if (!ids.has(key))
            fail(`replays contains unknown case ${key}`);
    }
    for (const evalCase of input.evalSet.cases) {
        const entries = input.replays[evalCase.id];
        if (!Array.isArray(entries))
            fail(`replays is missing case ${evalCase.id}`);
        if (entries.length !== input.repetitions)
            fail(`replays.${evalCase.id} must contain exactly ${input.repetitions} replay(s)`);
        entries.forEach((entry, index) => {
            if (typeof entry !== "string" || entry.trim() === "")
                fail(`replays.${evalCase.id}[${index}] must be a non-empty SSE replay`);
        });
    }
}

export function runBehaviorEvalArm(input: BehaviorArmInput): BehaviorRunRecord {
    if (input.evalSet.format !== BEHAVIOR_EVAL_FORMAT)
        fail(`evalSet.format must be ${BEHAVIOR_EVAL_FORMAT}`);
    const armId = nonEmptyString(input.armId, "armId");
    const model = nonEmptyString(input.model, "model");
    const repetitions = positiveInteger(input.repetitions, "repetitions");
    const provenance = requireProvenance(input.provenance);
    validateReplays(input);
    const results: BehaviorCaseResult[] = [];
    for (const evalCase of input.evalSet.cases) {
        for (const [index, replay] of input.replays[evalCase.id].entries()) {
            const observed = observeCase(evalCase, replay);
            results.push({
                case_id: evalCase.id,
                class: evalCase.class,
                rep: index + 1,
                pass: casePasses(evalCase, observed),
                expected: structuredClone(evalCase.gold),
                observed,
            });
        }
    }
    const passed = results.filter(result => result.pass).length;
    return {
        format: BEHAVIOR_RUN_FORMAT,
        eval_set: { id: input.evalSet.id, version: input.evalSet.version, sha256: sha256CanonicalJson(input.evalSet) },
        arm_id: armId,
        model,
        repetitions,
        provenance,
        results,
        summary: {
            cases: input.evalSet.cases.length,
            repetitions,
            total: results.length,
            passed,
            failed: results.length - passed,
        },
    };
}

function validObservation(value: unknown): boolean {
    if (!isRecord(value) || typeof value.kind !== "string")
        return false;
    if (value.kind === "routing_decision")
        return typeof value.decision === "string" && Number.isInteger(value.audit_rejections) && Number.isInteger(value.verify_calls) && Number.isInteger(value.submit_attempts) && Number.isInteger(value.verified_resubmits) && Number.isInteger(value.unverified_resubmits);
    if (value.kind === "omission_detection")
        return ["present", "missing", "malformed"].includes(String(value.submission)) && Array.isArray(value.omissions) && value.omissions.every(entry => typeof entry === "string");
    if (value.kind === "interpretation_choice")
        return typeof value.choice === "string" && (value.matched_signal === null || typeof value.matched_signal === "string");
    return false;
}

function requireRunRecord(value: unknown, label: string): BehaviorRunRecord {
    if (!isRecord(value))
        fail(`${label} must be an object`);
    if (value.format !== BEHAVIOR_RUN_FORMAT)
        fail(`${label}.format must be ${BEHAVIOR_RUN_FORMAT}`);
    if (!isRecord(value.eval_set))
        fail(`${label}.eval_set must be an object`);
    nonEmptyString(value.eval_set.id, `${label}.eval_set.id`);
    positiveInteger(value.eval_set.version, `${label}.eval_set.version`);
    requireSha256(value.eval_set.sha256, `${label}.eval_set.sha256`);
    nonEmptyString(value.arm_id, `${label}.arm_id`);
    nonEmptyString(value.model, `${label}.model`);
    positiveInteger(value.repetitions, `${label}.repetitions`);
    requireProvenance(value.provenance);
    if (!Array.isArray(value.results))
        fail(`${label}.results must be an array`);
    for (const [index, result] of value.results.entries()) {
        if (!isRecord(result))
            fail(`${label}.results[${index}] must be an object`);
        nonEmptyString(result.case_id, `${label}.results[${index}].case_id`);
        positiveInteger(result.rep, `${label}.results[${index}].rep`);
        if (typeof result.pass !== "boolean")
            fail(`${label}.results[${index}].pass must be boolean`);
        if (!validObservation(result.observed))
            fail(`${label}.results[${index}].observed is invalid`);
    }
    return value as BehaviorRunRecord;
}

function sameOutcome(left: BehaviorObservation, right: BehaviorObservation): boolean {
    return sha256CanonicalJson(left) === sha256CanonicalJson(right);
}

export function diffBehaviorEvalRuns(baseValue: unknown, candidateValue: unknown): BehaviorPairDiff {
    const base = requireRunRecord(baseValue, "base");
    const candidate = requireRunRecord(candidateValue, "candidate");
    if (base.model !== candidate.model)
        fail(`paired arms must use the same model (base ${base.model}, candidate ${candidate.model})`);
    if (base.repetitions !== candidate.repetitions)
        fail("paired arms must use the same repetition count");
    if (base.eval_set.id !== candidate.eval_set.id || base.eval_set.version !== candidate.eval_set.version || base.eval_set.sha256 !== candidate.eval_set.sha256)
        fail("paired arms must use the same eval-set id, version, and content hash");
    if (base.results.length !== candidate.results.length)
        fail("paired arms must contain the same number of task/repetition results");
    const comparisons = base.results.map((baseResult, index) => {
        const candidateResult = candidate.results[index];
        if (baseResult.case_id !== candidateResult.case_id || baseResult.rep !== candidateResult.rep)
            fail(`paired result ordering diverges at index ${index}`);
        const outcomeChanged = !sameOutcome(baseResult.observed, candidateResult.observed);
        const verdict = !baseResult.pass && candidateResult.pass
            ? "improved" as const
            : baseResult.pass && !candidateResult.pass
                ? "regressed" as const
                : "unchanged" as const;
        return {
            case_id: baseResult.case_id,
            rep: baseResult.rep,
            base_pass: baseResult.pass,
            candidate_pass: candidateResult.pass,
            base_observed: structuredClone(baseResult.observed),
            candidate_observed: structuredClone(candidateResult.observed),
            outcome_changed: outcomeChanged,
            verdict,
        };
    });
    return {
        format: BEHAVIOR_PAIR_FORMAT,
        eval_set: base.eval_set,
        model: base.model,
        repetitions: base.repetitions,
        arms: {
            base: { arm_id: base.arm_id, provenance: structuredClone(base.provenance) },
            candidate: { arm_id: candidate.arm_id, provenance: structuredClone(candidate.provenance) },
        },
        comparisons,
        summary: {
            total: comparisons.length,
            unchanged: comparisons.filter(row => row.verdict === "unchanged").length,
            improved: comparisons.filter(row => row.verdict === "improved").length,
            regressed: comparisons.filter(row => row.verdict === "regressed").length,
            pass_changed: comparisons.filter(row => row.base_pass !== row.candidate_pass).length,
            outcome_changed: comparisons.filter(row => row.outcome_changed).length,
        },
    };
}

export function runPairedBehaviorEval(input: {
    evalSet: BehaviorEvalSet;
    model: string;
    repetitions: number;
    base: { armId: string; provenance: BehaviorProvenance; replays: Record<string, readonly string[]> };
    candidate: { armId: string; provenance: BehaviorProvenance; replays: Record<string, readonly string[]> };
}): { base: BehaviorRunRecord; candidate: BehaviorRunRecord; diff: BehaviorPairDiff } {
    const base = runBehaviorEvalArm({ evalSet: input.evalSet, model: input.model, repetitions: input.repetitions, ...input.base });
    const candidate = runBehaviorEvalArm({ evalSet: input.evalSet, model: input.model, repetitions: input.repetitions, ...input.candidate });
    if (base.arm_id === candidate.arm_id)
        fail("paired arms must have distinct arm ids");
    return { base, candidate, diff: diffBehaviorEvalRuns(base, candidate) };
}
