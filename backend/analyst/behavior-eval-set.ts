export const BEHAVIOR_EVAL_FORMAT = "dime.behavior-eval/v1";

const CASE_CLASSES = ["routing_decision", "omission_detection", "interpretation_choice"] as const;
type BehaviorEvalCaseClass = typeof CASE_CLASSES[number];

type RoutingGold = {
    expected_route: string;
    rationale: string;
};

type OmissionGold = {
    expected_omissions: string[];
    rationale: string;
};

type InterpretationChoice = {
    id: string;
    signals: string[];
};

type InterpretationGold = {
    expected_choice: string;
    choices: InterpretationChoice[];
    rationale: string;
};

export type BehaviorEvalCase = {
    id: string;
    class: BehaviorEvalCaseClass;
    prompt: string;
    fixture: string;
    gold: RoutingGold | OmissionGold | InterpretationGold;
    calibration: {
        status: "needs_review" | "human_verified";
        calibrated_by?: string;
        calibrated_at?: string;
    };
};

export type BehaviorEvalSet = {
    format: typeof BEHAVIOR_EVAL_FORMAT;
    id: string;
    version: number;
    title: string;
    cases: BehaviorEvalCase[];
};

function fail(path: string, detail: string): never {
    throw new Error(`${path}: ${detail}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[], path: string): void {
    const expected = new Set(keys);
    for (const key of Object.keys(value)) {
        if (!expected.has(key))
            fail(path, `unexpected field ${key}`);
    }
    for (const key of keys) {
        if (!(key in value))
            fail(path, `missing field ${key}`);
    }
}

function requiredString(value: unknown, path: string): string {
    if (typeof value !== "string" || value.trim() === "")
        fail(path, "expected a non-empty string");
    return value as string;
}

function slug(value: unknown, path: string): string {
    const text = requiredString(value, path);
    if (!/^[a-z][a-z0-9_-]*$/.test(text))
        fail(path, "expected a lowercase slug");
    return text;
}

function stringArray(value: unknown, path: string): string[] {
    if (!Array.isArray(value))
        fail(path, "expected an array of non-empty strings");
    return value.map((entry, index) => requiredString(entry, `${path}[${index}]`));
}

function validateCalibration(value: unknown, path: string): BehaviorEvalCase["calibration"] {
    if (!isRecord(value))
        fail(path, "expected an object");
    for (const key of Object.keys(value)) {
        if (!["status", "calibrated_by", "calibrated_at"].includes(key))
            fail(path, `unexpected field ${key}`);
    }
    if (!("status" in value))
        fail(path, "missing field status");
    const status = requiredString(value.status, `${path}.status`);
    if (status !== "needs_review" && status !== "human_verified")
        fail(`${path}.status`, "expected needs_review or human_verified");
    const calibratedBy = "calibrated_by" in value ? requiredString(value.calibrated_by, `${path}.calibrated_by`) : undefined;
    const calibratedAt = "calibrated_at" in value ? requiredString(value.calibrated_at, `${path}.calibrated_at`) : undefined;
    if (calibratedAt !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(calibratedAt))
        fail(`${path}.calibrated_at`, "expected YYYY-MM-DD");
    if (status === "human_verified" && (calibratedBy === undefined || calibratedAt === undefined))
        fail(path, "human_verified entries require calibrated_by and calibrated_at");
    return { status, ...(calibratedBy === undefined ? {} : { calibrated_by: calibratedBy }), ...(calibratedAt === undefined ? {} : { calibrated_at: calibratedAt }) };
}

function validateRoutingGold(value: Record<string, unknown>, path: string): RoutingGold {
    exactKeys(value, ["expected_route", "rationale"], path);
    return {
        expected_route: slug(value.expected_route, `${path}.expected_route`),
        rationale: requiredString(value.rationale, `${path}.rationale`),
    };
}

function validateOmissionGold(value: Record<string, unknown>, path: string): OmissionGold {
    exactKeys(value, ["expected_omissions", "rationale"], path);
    return {
        expected_omissions: stringArray(value.expected_omissions, `${path}.expected_omissions`),
        rationale: requiredString(value.rationale, `${path}.rationale`),
    };
}

function validateInterpretationGold(value: Record<string, unknown>, path: string): InterpretationGold {
    exactKeys(value, ["expected_choice", "choices", "rationale"], path);
    if (!Array.isArray(value.choices) || value.choices.length === 0)
        fail(`${path}.choices`, "expected a non-empty array");
    const choices = value.choices.map((entry, index) => {
        const choicePath = `${path}.choices[${index}]`;
        if (!isRecord(entry))
            fail(choicePath, "expected an object");
        exactKeys(entry, ["id", "signals"], choicePath);
        const signals = stringArray(entry.signals, `${choicePath}.signals`);
        if (signals.length === 0)
            fail(`${choicePath}.signals`, "expected at least one signal");
        return { id: slug(entry.id, `${choicePath}.id`), signals };
    });
    const ids = new Set(choices.map(choice => choice.id));
    if (ids.size !== choices.length)
        fail(`${path}.choices`, "choice ids must be unique");
    const expectedChoice = slug(value.expected_choice, `${path}.expected_choice`);
    if (!ids.has(expectedChoice))
        fail(`${path}.expected_choice`, "expected_choice must name a declared choice");
    return {
        expected_choice: expectedChoice,
        choices,
        rationale: requiredString(value.rationale, `${path}.rationale`),
    };
}

function validateGold(value: unknown, caseClass: BehaviorEvalCaseClass, path: string): BehaviorEvalCase["gold"] {
    if (!isRecord(value))
        fail(path, "expected an object");
    if (caseClass === "routing_decision")
        return validateRoutingGold(value, path);
    if (caseClass === "omission_detection")
        return validateOmissionGold(value, path);
    return validateInterpretationGold(value, path);
}

function validateCase(value: unknown, index: number): BehaviorEvalCase {
    const path = `cases[${index}]`;
    if (!isRecord(value))
        fail(path, "expected an object");
    exactKeys(value, ["id", "class", "prompt", "fixture", "gold", "calibration"], path);
    const caseClass = requiredString(value.class, `${path}.class`);
    if (!CASE_CLASSES.includes(caseClass as BehaviorEvalCaseClass))
        fail(`${path}.class`, `expected one of ${CASE_CLASSES.join(", ")}`);
    const typedClass = caseClass as BehaviorEvalCaseClass;
    return {
        id: slug(value.id, `${path}.id`),
        class: typedClass,
        prompt: requiredString(value.prompt, `${path}.prompt`),
        fixture: requiredString(value.fixture, `${path}.fixture`),
        gold: validateGold(value.gold, typedClass, `${path}.gold`),
        calibration: validateCalibration(value.calibration, `${path}.calibration`),
    };
}

export function parseBehaviorEvalSet(text: string): BehaviorEvalSet {
    let parsed: unknown;
    try {
        parsed = JSON.parse(text);
    }
    catch (error) {
        throw new Error(`behavior eval set is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (!isRecord(parsed))
        fail("root", "expected an object");
    exactKeys(parsed, ["format", "id", "version", "title", "cases"], "root");
    if (parsed.format !== BEHAVIOR_EVAL_FORMAT)
        fail("format", `expected ${BEHAVIOR_EVAL_FORMAT}`);
    const id = slug(parsed.id, "id");
    if (!Number.isInteger(parsed.version) || (parsed.version as number) < 1)
        fail("version", "expected a positive integer");
    const title = requiredString(parsed.title, "title");
    if (!Array.isArray(parsed.cases) || parsed.cases.length === 0)
        fail("cases", "expected a non-empty array");
    const cases = parsed.cases.map((entry, index) => validateCase(entry, index));
    const ids = new Set(cases.map(entry => entry.id));
    if (ids.size !== cases.length)
        fail("cases", "case ids must be unique");
    return { format: BEHAVIOR_EVAL_FORMAT, id, version: parsed.version as number, title, cases };
}
