import { execFileSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve, dirname, join } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { backendRoot, createAnalyst, dataEnvironment, productPaths } from "./analyst.js";
import { connectDirectData } from "./direct-data.js";
import { createProductServer } from "./http.js";
import { runtimeManifest, preflight } from "./manifest.js";
type ResolveModel = NonNullable<Parameters<typeof createAnalyst>[0]["resolveModel"]>;
export function warehouseInventoryScriptPath(): string | null {
    for (const rel of ["../scripts/build_warehouse_inventory.py", "../../scripts/build_warehouse_inventory.py"]) {
        const candidate = fileURLToPath(new URL(rel, import.meta.url));
        if (existsSync(candidate))
            return candidate;
    }
    return null;
}
export function warehouseInventoryWarehousePath(env: NodeJS.ProcessEnv): string {
    return productPaths(env).warehouse;
}
export function ensureWarehouseInventory(python: string, env: NodeJS.ProcessEnv): void {
    if (env.DIME_IMPORTS_ONLY === "1")
        return;
    const warehouse = warehouseInventoryWarehousePath(env);
    if (!existsSync(warehouse))
        return;
    const inventory = join(dirname(warehouse), "warehouse-inventory.json");
    if (existsSync(inventory) && statSync(inventory).mtimeMs >= statSync(warehouse).mtimeMs)
        return;
    const script = warehouseInventoryScriptPath();
    if (!script) {
        process.stderr.write("warehouse inventory build failed — limitation challenges inactive: build_warehouse_inventory.py not found under backend/scripts\n");
        return;
    }
    try {
        execFileSync(python, ["-B", script], {
            encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 120000,
            env: { PATH: process.env.PATH, ...dataEnvironment(env, productPaths(env).private) },
        });
    }
    catch (error) {
        process.stderr.write("warehouse inventory build failed — limitation challenges inactive: " + String(error instanceof Error ? error.message : error) + "\n");
    }
}
export function resolvePython(env: NodeJS.ProcessEnv): string {
    if (env.DIME_PI_PYTHON)
        return env.DIME_PI_PYTHON;
    const venvPython = join(backendRoot, ".venv", "bin", "python");
    if (existsSync(venvPython))
        return venvPython;
    try {
        return execFileSync("python", ["-c", "import sys; print(sys.executable)"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    }
    catch {
        throw new Error(`No python interpreter found on PATH and no backend virtualenv at ${venvPython} — create it with backend/requirements.txt or set DIME_PI_PYTHON to an interpreter that has the backend requirements installed`);
    }
}
export function probePythonBridge(python: string): void {
    try {
        execFileSync(python, ["-B", "-c", "import mcp"], { stdio: ["ignore", "pipe", "pipe"], timeout: 15000 });
    }
    catch (cause) {
        throw new Error(`Python bridge unusable: ${python} cannot import the MCP package — point DIME_PI_PYTHON at the backend virtualenv (backend/.venv/bin/python) or install backend/requirements.txt into it`, { cause });
    }
}
export async function openProduct(env: NodeJS.ProcessEnv, resolveModel?: ResolveModel) {
    const python = resolvePython(env);
    try {
        return await startProduct(env, python, resolveModel);
    }
    catch (error) {
        probePythonBridge(python);
        throw error;
    }
}
async function startProduct(env: NodeJS.ProcessEnv, python: string, resolveModel?: ResolveModel) {
    ensureWarehouseInventory(python, env);
    const paths = productPaths(env);
    await mkdir(paths.private, { recursive: true });
    const warehouse = paths.warehouse;
    if (env.DIME_IMPORTS_ONLY === "1") {
        if (env.DIME_WAREHOUSE && resolve(env.DIME_WAREHOUSE) === warehouse)
            throw new Error("The configured warehouse conflicts with the reserved imports-only path.");
        try {
            execFileSync(python, ["-I", "-B", join(backendRoot, "analyst", "imports_only.py"), warehouse], {
                env: dataEnvironment(env, paths.private), timeout: 15000, stdio: "pipe",
            });
        }
        catch (cause) {
            throw new Error(`Could not prepare an empty imports-only database at ${warehouse}. Use a writable private directory with no existing warehouse or links there.`, { cause });
        }
    }
    else if (!existsSync(warehouse))
        process.stderr.write(`warehouse missing at ${warehouse} — analyst data operations will fail until the warehouse artifact is downloaded
`);
    let data: Awaited<ReturnType<typeof connectDirectData>>;
    try {
        data = await connectDirectData({ python, cwd: paths.private, env: dataEnvironment(env, paths.private) });
    }
    catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        throw new Error(`Python bridge failed to start (interpreter: ${python}, warehouse: ${warehouse}) — check that the warehouse file exists and the interpreter has the backend requirements installed: ${detail}`);
    }
    const analyst = createAnalyst({ env, python, data, resolveModel, saveChat: async (thread, role, content, owner) => { await data.call("product_save_chat", { thread, role, content, owner }); }, saveRun: async (thread, question, answer, owner, run_id, durationMs, reasoning) => { await data.call("product_save_run", { thread, question, answer, owner, run_id, duration_ms: durationMs ?? 0, ...(reasoning ? { reasoning } : {}) }); } });
    return { data, analyst, python };
}
export async function main(args: string[], env = process.env, resolveModel?: ResolveModel) {
    process.on("unhandledRejection", (reason) => {
        console.error("[host-crash-guard] unhandled rejection — host stays up, run may have errored:", reason instanceof Error ? reason.stack ?? reason.message : reason);
    });
    process.on("uncaughtException", (error) => {
        console.error("[host-crash-guard] uncaught exception — host stays up, run may have errored:", error.stack ?? error.message);
    });
    const product = await openProduct(env, resolveModel);
    let server: ReturnType<typeof createProductServer> | undefined;
    try {
        if (args[0] === "chat") {
            const { values, positionals } = parseArgs({ args: args.slice(1), options: { model: { type: "string" } }, allowPositionals: true });
            const question = positionals[0];
            if (positionals.length !== 1)
                throw new Error("Usage: node host.js chat <question> [--model provider:model]");
            const controller = new AbortController();
            const cancel = () => controller.abort();
            process.once("SIGINT", cancel);
            process.once("SIGTERM", cancel);
            try {
                let settled = false;
                for await (const event of product.analyst.stream({ q: question, ...(values.model ? { model: values.model } : {}) }, controller.signal)) {
                    if (event.type === "final_answer") {
                        settled = true;
                        process.stdout.write(String(event.data.text) + "\n");
                        const carry = event.data.carry;
                        if (carry && typeof carry === "object" && "source_refs" in carry && Array.isArray(carry.source_refs))
                            for (const ref of carry.source_refs)
                                process.stderr.write("source: " + String(ref) + "\n");
                    }
                    if (event.type === "work_log")
                        process.stderr.write("run: " + String(event.data.run_id) + "\n");
                    if (event.type === "failure")
                        throw new Error(String(event.data.message));
                }
                if (!settled)
                    throw new Error("Dime could not finish this run.");
            }
            finally {
                process.off("SIGINT", cancel);
                process.off("SIGTERM", cancel);
            }
            return;
        }
        const manifest = await runtimeManifest(product.data, env);
        if (args[0] === "manifest") {
            if (!args[1])
                throw new Error("Manifest output path required");
            const path = resolve(args[1]);
            await mkdir(dirname(path), { recursive: true });
            await writeFile(path, JSON.stringify(manifest, null, 2) + "\n");
            return;
        }
        preflight(manifest, env.DIME_EXPECTED_ASSET_MANIFEST);
        server = createProductServer({ ...product, env, manifest });
        await new Promise<void>(resolve => server?.listen(Number(env.PORT ?? 8000), env.DIME_HOST || "127.0.0.1", resolve));
        process.stdout.write(JSON.stringify({ ts: new Date().toISOString(), event: "listening", port: Number(env.PORT ?? 8000) }) + "\n");
        await new Promise<void>(resolve => { const stop = () => { server?.close(() => resolve()); server?.closeAllConnections(); }; process.once("SIGTERM", stop); process.once("SIGINT", stop); });
    }
    finally {
        await product.data.close();
    }
}
export function reportBootstrapFailure(error: unknown, write: (text: string) => void = text => { process.stderr.write(text); }) {
    const detail = error instanceof Error ? error : new Error(String(error));
    write(`Dime host failed: ${detail.message}\n${detail.stack ?? ""}\n`);
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    main(process.argv.slice(2)).catch(error => { reportBootstrapFailure(error); process.exitCode = 1; });
}
