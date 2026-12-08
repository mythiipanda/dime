import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { parseBehaviorEvalSet, type BehaviorEvalSet } from "./behavior-eval-set.js";
import { diffBehaviorEvalRuns, runBehaviorEvalArm, runPairedBehaviorEval } from "./behavior-eval-runner.js";
import { collectBehaviorProvenance, type BehaviorProvenance } from "./behavior-provenance.js";

const USAGE = `Usage:
  node dist/behavior-evals-cli.js run --set EVAL_SET.json --arm ARM_ID --model MODEL --reps N [--fixtures DIR] [--repo-root DIR] [--output RUN.json]
  node dist/behavior-evals-cli.js diff --base RUN.json --candidate RUN.json [--output DIFF.json]
  node dist/behavior-evals-cli.js run-paired --set EVAL_SET.json --model MODEL --reps N [--base-fixtures DIR] [--candidate-fixtures DIR] [--repo-root DIR] [--output PAIR.json]
`;

function repoRoot(): string {
    return fileURLToPath(new URL("../../..", import.meta.url));
}

function required(value: string | undefined, name: string): string {
    if (!value)
        throw new Error(`missing required --${name}\n${USAGE}`);
    return value;
}

function outputJson(text: string, output: string | undefined): void {
    if (!output) {
        process.stdout.write(text);
        return;
    }
    mkdirSync(dirname(resolve(output)), { recursive: true });
    writeFileSync(resolve(output), text);
}

function loadEvalSet(path: string): { evalSet: BehaviorEvalSet; directory: string } {
    const resolved = resolve(path);
    return { evalSet: parseBehaviorEvalSet(readFileSync(resolved, "utf8")), directory: dirname(resolved) };
}

function fixturePath(evalDirectory: string, fixtureRoot: string | undefined, fixture: string): string {
    if (isAbsolute(fixture))
        return fixture;
    return resolve(fixtureRoot ? resolve(fixtureRoot) : evalDirectory, fixture);
}

function loadReplays(evalSet: BehaviorEvalSet, evalDirectory: string, repetitions: number, fixtureRoot: string | undefined): Record<string, string[]> {
    const replays: Record<string, string[]> = {};
    for (const evalCase of evalSet.cases) {
        const text = readFileSync(fixturePath(evalDirectory, fixtureRoot, evalCase.fixture), "utf8");
        replays[evalCase.id] = Array.from({ length: repetitions }, () => text);
    }
    return replays;
}

function provenance(root: string): BehaviorProvenance {
    return collectBehaviorProvenance(root);
}

function parseReps(value: string | undefined): number {
    const repetitions = Number(required(value, "reps"));
    if (!Number.isInteger(repetitions) || repetitions < 1)
        throw new Error("--reps must be a positive integer");
    return repetitions;
}

async function main(args: string[]): Promise<void> {
    const command = args[0];
    if (command === "run") {
        const { values } = parseArgs({
            args: args.slice(1),
            options: {
                set: { type: "string" },
                arm: { type: "string" },
                model: { type: "string" },
                reps: { type: "string" },
                fixtures: { type: "string" },
                "repo-root": { type: "string" },
                output: { type: "string" },
            },
        });
        const { evalSet, directory } = loadEvalSet(required(values.set, "set"));
        const repetitions = parseReps(values.reps);
        const record = runBehaviorEvalArm({
            evalSet,
            armId: required(values.arm, "arm"),
            model: required(values.model, "model"),
            repetitions,
            provenance: provenance(resolve(values["repo-root"] ?? repoRoot())),
            replays: loadReplays(evalSet, directory, repetitions, values.fixtures),
        });
        outputJson(JSON.stringify(record, null, 2) + "\n", values.output);
        return;
    }
    if (command === "diff") {
        const { values } = parseArgs({
            args: args.slice(1),
            options: {
                base: { type: "string" },
                candidate: { type: "string" },
                output: { type: "string" },
            },
        });
        const base = JSON.parse(readFileSync(resolve(required(values.base, "base")), "utf8"));
        const candidate = JSON.parse(readFileSync(resolve(required(values.candidate, "candidate")), "utf8"));
        outputJson(JSON.stringify(diffBehaviorEvalRuns(base, candidate), null, 2) + "\n", values.output);
        return;
    }
    if (command === "run-paired") {
        const { values } = parseArgs({
            args: args.slice(1),
            options: {
                set: { type: "string" },
                model: { type: "string" },
                reps: { type: "string" },
                "base-fixtures": { type: "string" },
                "candidate-fixtures": { type: "string" },
                "repo-root": { type: "string" },
                output: { type: "string" },
            },
        });
        const { evalSet, directory } = loadEvalSet(required(values.set, "set"));
        const repetitions = parseReps(values.reps);
        const root = resolve(values["repo-root"] ?? repoRoot());
        const current = provenance(root);
        const paired = runPairedBehaviorEval({
            evalSet,
            model: required(values.model, "model"),
            repetitions,
            base: { armId: "base", provenance: current, replays: loadReplays(evalSet, directory, repetitions, values["base-fixtures"]) },
            candidate: { armId: "candidate", provenance: current, replays: loadReplays(evalSet, directory, repetitions, values["candidate-fixtures"]) },
        });
        outputJson(JSON.stringify(paired, null, 2) + "\n", values.output);
        return;
    }
    throw new Error(USAGE);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    main(process.argv.slice(2)).catch(error => {
        process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
        process.exitCode = 1;
    });
}
