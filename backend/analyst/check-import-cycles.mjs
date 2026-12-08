import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
const SKIPPED_DIRS = new Set(["node_modules", "dist", ".git"]);

export function listTypescriptFiles(root) {
    const out = [];
    const walk = dir => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            if (entry.isDirectory()) {
                if (!SKIPPED_DIRS.has(entry.name))
                    walk(join(dir, entry.name));
                continue;
            }
            if (entry.isFile() && extname(entry.name) === ".ts")
                out.push(join(dir, entry.name));
        }
    };
    walk(root);
    return out.sort();
}

function resolveImport(file, specifier) {
    let target = resolve(dirname(file), specifier);
    if (target.endsWith(".js"))
        target = target.slice(0, -3) + ".ts";
    if (!extname(target))
        target += ".ts";
    return target;
}

export function importGraph(files, reader = readFileSync) {
    const graph = new Map();
    for (const file of files) {
        const text = reader(file, "utf8");
        const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
        const deps = [];
        for (const statement of source.statements) {
            if (!(ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)))
                continue;
            if (statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier) && statement.moduleSpecifier.text.startsWith("."))
                deps.push(resolveImport(file, statement.moduleSpecifier.text));
        }
        graph.set(file, [...new Set(deps)].sort());
    }
    return graph;
}

function canonicalCycle(cycle) {
    const nodes = cycle.slice(0, -1);
    let best = nodes;
    for (let index = 1; index < nodes.length; index += 1) {
        const rotated = [...nodes.slice(index), ...nodes.slice(0, index)];
        if (rotated.join("\0") < best.join("\0"))
            best = rotated;
    }
    return [...best, best[0]];
}

export function cyclesInGraph(graph) {
    const state = new Map();
    const stack = [];
    const found = new Map();
    const visit = file => {
        state.set(file, "visiting");
        stack.push(file);
        for (const dep of graph.get(file) ?? []) {
            if (!graph.has(dep))
                continue;
            if (state.get(dep) === "visiting") {
                const start = stack.indexOf(dep);
                const cycle = canonicalCycle([...stack.slice(start), dep]);
                found.set(cycle.join("\0"), cycle);
            }
            else if (!state.has(dep))
                visit(dep);
        }
        stack.pop();
        state.set(file, "done");
    };
    for (const file of [...graph.keys()].sort())
        if (!state.has(file))
            visit(file);
    return [...found.values()].sort((left, right) => left.join("\0").localeCompare(right.join("\0")));
}

export function findImportCycles(root) {
    const files = listTypescriptFiles(root).filter(file => {
        try {
            return statSync(file).isFile();
        }
        catch {
            return false;
        }
    });
    return cyclesInGraph(importGraph(files));
}

function formatPath(root, file) {
    return file.startsWith(root + "/") ? file.slice(root.length + 1) : file;
}

export function runImportCycleCheck(root) {
    const cycles = findImportCycles(root);
    if (cycles.length === 0) {
        console.log("import cycle check passed: no TypeScript import cycles");
        return 0;
    }
    console.error("import cycle check failed:");
    for (const cycle of cycles)
        console.error(` - ${cycle.map(file => formatPath(root, file)).join(" > ")}`);
    return 1;
}

const invokedAs = process.argv[1] ? resolve(process.argv[1]) : "";
if (invokedAs === fileURLToPath(import.meta.url))
    process.exitCode = runImportCycleCheck(dirname(fileURLToPath(import.meta.url)));
