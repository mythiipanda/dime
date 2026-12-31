import { execFile, spawn } from "node:child_process";
import { createWriteStream, existsSync } from "node:fs";
import { mkdir, readFile, rm } from "node:fs/promises";
import { createServer } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createDurationTelemetry, playwrightFileRecords } from "./duration-telemetry.mjs";

const frontendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(frontendRoot, "..");
const backendRoot = path.join(repoRoot, "backend");
const analystRoot = path.join(backendRoot, "analyst");
const npmCommand = process.platform === "win32" ? "npm.cmd" : "npm";
const npxCommand = process.platform === "win32" ? "npx.cmd" : "npx";

function parseDotEnv(text) {
  const values = {};
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (!match || line.trimStart().startsWith("#")) continue;
    let value = match[2];
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    values[match[1]] = value;
  }
  return values;
}

function argsFor(argv) {
  const positional = [];
  const passthrough = [];
  const flags = { attach: false };
  for (const arg of argv) {
    if (arg === "--attach") flags.attach = true;
    else if (arg === "--update-snapshots" || arg === "--headed" || arg === "--debug") passthrough.push(arg);
    else if (arg.startsWith("--")) passthrough.push(arg);
    else positional.push(arg);
  }
  return { tier: positional[0] ?? "integration", flags, passthrough };
}

function wrapCmd(command, args) {
  if (!command.endsWith(".cmd")) return { command, args };
  return { command: process.env.ComSpec ?? "cmd.exe", args: ["/c", command, ...args] };
}

async function run(command, args, options) {
  const wrapped = wrapCmd(command, args);
  await new Promise((resolve, reject) => {
    const child = spawn(wrapped.command, wrapped.args, { stdio: "inherit", ...options });
    child.once("error", reject);
    child.once("exit", code => {
      if (code === 0) {
        resolve();
        return;
      }
      const error = new Error(`${command} ${args.join(" ")} exited ${code}`);
      error.exitCode = code;
      reject(error);
    });
  });
}

function pipeLogs(child, file) {
  const stream = createWriteStream(file);
  child.stdout?.pipe(stream);
  child.stderr?.pipe(stream);
  child.stdout?.pipe(process.stdout);
  child.stderr?.pipe(process.stderr);
}

async function terminate(child) {
  if (!child || child.exitCode !== null) return;
  if (process.platform === "win32") {
    await new Promise(resolve => execFile("taskkill", ["/pid", String(child.pid), "/T", "/F"], () => resolve()));
    return;
  }
  const signalGroup = signal => {
    try {
      process.kill(-child.pid, signal);
    } catch {
      try {
        child.kill(signal);
      } catch {}
    }
  };
  signalGroup("SIGTERM");
  await new Promise(resolve => {
    const timer = setTimeout(() => { signalGroup("SIGKILL"); resolve(); }, 4000);
    child.once("exit", () => { clearTimeout(timer); resolve(); });
  });
}

async function assertPortFree(name, port) {
  await new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", error => reject(new Error(`${name} port ${port} is already in use: ${error.message}`)));
    probe.listen(port, "127.0.0.1", () => probe.close(() => resolve()));
  });
}

async function waitHttp(name, url, child, timeoutMs) {
  const started = Date.now();
  let exited = child ? child.exitCode !== null : false;
  child?.once("exit", () => { exited = true; });
  while (Date.now() - started < timeoutMs) {
    if (exited) throw new Error(`${name} exited before becoming healthy`);
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
      if (response.ok) return;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw new Error(`${name} did not become healthy at ${url}`);
}

function testPaths(tier) {
  if (tier === "integration" || tier === "smoke") return ["e2e/tests/integration"];
  if (tier === "regression") return ["e2e/tests/replay", "e2e/tests/integration", "e2e/tests/regression"];
  if (tier === "live") return ["e2e/tests/replay", "e2e/tests/integration", "e2e/tests/regression", "e2e/tests/live"];
  throw new Error(`unknown tier ${tier}; expected integration, regression, or live`);
}

async function main() {
  const { tier, flags, passthrough } = argsFor(process.argv.slice(2));
  const paths = testPaths(tier);
  const backendPort = Number(process.env.DIME_BROWSER_BACKEND_PORT ?? 8000);
  const frontendPort = Number(process.env.DIME_BROWSER_FRONTEND_PORT ?? 3000);
  const backendUrl = `http://127.0.0.1:${backendPort}`;
  const frontendUrl = `http://127.0.0.1:${frontendPort}`;
  const artifactRoot = path.join(frontendRoot, "e2e", "artifacts", tier);
  const runtimeRoot = path.join(artifactRoot, "runtime");
  await rm(artifactRoot, { recursive: true, force: true });
  await mkdir(runtimeRoot, { recursive: true });
  const telemetry = createDurationTelemetry({
    artifactPath: path.join(artifactRoot, "duration-telemetry.json"),
    runner: "browser-e2e",
    suite: tier,
  });

  let warehouse = process.env.DIME_WAREHOUSE ? path.resolve(process.env.DIME_WAREHOUSE) : path.join(backendRoot, "data", "warehouse.duckdb");
  if (!process.env.DIME_WAREHOUSE && (tier === "integration" || tier === "smoke")) {
    warehouse = path.join(runtimeRoot, "warehouse.duckdb");
    await run(process.env.DIME_PI_PYTHON ?? "python", [path.join(analystRoot, "python_fixture.py")], {
      cwd: analystRoot,
      env: { ...process.env, DIME_PI_TEST_ROOT: runtimeRoot, DIME_WAREHOUSE: warehouse, PYTHONDONTWRITEBYTECODE: "1" },
    });
  }
  if ((tier === "regression" || tier === "live") && !existsSync(warehouse)) {
    throw new Error(`warehouse not found at ${warehouse}; copy the local warehouse into backend/data or set DIME_WAREHOUSE`);
  }

  const envFile = path.join(backendRoot, ".env");
  const secrets = existsSync(envFile) ? parseDotEnv(await readFile(envFile, "utf8")) : {};
  const backendEnv = {
    // Integration users share a loopback address and one per-IP query budget.
    ...(tier === "integration" ? { DIME_SQL_RERUN_RATE_LIMIT: "120" } : {}),
    ...secrets,
    ...process.env,
    PORT: String(backendPort),
    DIME_WAREHOUSE: warehouse,
    DIME_STATE_DB: path.join(runtimeRoot, "state.duckdb"),
    DIME_OBJECT_STORE: path.join(runtimeRoot, "objects.sqlite3"),
    DIME_CONVERSATION_STORE: path.join(runtimeRoot, "conversations.sqlite3"),
    DIME_PROJECT_STORE: path.join(runtimeRoot, "projects.sqlite3"),
    DIME_WORKSPACE_STORE: path.join(runtimeRoot, "workspaces.sqlite3"),
    DIME_INTEGRATION_STORE: path.join(runtimeRoot, "sources.sqlite3"),
    DIME_EVIDENCE_CACHE_STORE: path.join(runtimeRoot, "evidence-cache.sqlite3"),
    DIME_PI_SOURCES_DIR: path.join(runtimeRoot, "pi-sources"),
    DIME_PI_PRIVATE_DIR: path.join(runtimeRoot, "pi-private"),
    CORS_ALLOWED_ORIGINS: process.env.CORS_ALLOWED_ORIGINS ?? frontendUrl,
  };

  let backend;
  let frontend;
  let exitCode = 1;
  try {
    if (!flags.attach) {
      await telemetry.measure("phase", "backend-start", async () => {
        await assertPortFree("backend", backendPort);
        await assertPortFree("frontend", frontendPort);
        await run(npmCommand, ["run", "build"], { cwd: analystRoot });
        const manifestPath = path.join(runtimeRoot, "expected_asset_manifest.json");
        await run(process.execPath, [path.join("analyst", "dist", "host.js"), "manifest", manifestPath], { cwd: backendRoot, env: backendEnv });
        backend = spawn(process.execPath, [path.join("analyst", "dist", "host.js")], {
          cwd: backendRoot,
          env: { ...backendEnv, DIME_EXPECTED_ASSET_MANIFEST: manifestPath },
          detached: process.platform !== "win32",
        });
        pipeLogs(backend, path.join(artifactRoot, "backend.log"));
        await waitHttp("backend", `${backendUrl}/api/health`, backend, 90_000);
      });

      await telemetry.measure("phase", "frontend-start", async () => {
        const devCommand = wrapCmd(npmCommand, ["run", "dev", "--", "--hostname", "127.0.0.1", "--port", String(frontendPort)]);
        frontend = spawn(devCommand.command, devCommand.args, {
          cwd: frontendRoot,
          env: { ...process.env, NEXT_PUBLIC_BACKEND_URL: backendUrl },
          detached: process.platform !== "win32",
        });
        pipeLogs(frontend, path.join(artifactRoot, "frontend.log"));
        await waitHttp("frontend", frontendUrl, frontend, 90_000);
      });
    }

    const resultsJsonPath = path.join(artifactRoot, "results.json");
    const testEnv = {
      ...process.env,
      DIME_BROWSER_BACKEND_URL: backendUrl,
      DIME_BROWSER_FRONTEND_URL: frontendUrl,
      DIME_BROWSER_EVIDENCE_DIR: path.join(artifactRoot, "evidence"),
      DIME_BROWSER_TEST_OUTPUT: path.join(artifactRoot, "test-results"),
      DIME_BROWSER_RESULTS_JSON: resultsJsonPath,
      DIME_BROWSER_HTML_REPORT: path.join(artifactRoot, "html-report"),
      ...(tier === "live" ? { DIME_BROWSER_LIVE: "1" } : {}),
    };
    try {
      await telemetry.measure("phase", "playwright", () => run(npxCommand, ["playwright", "test", ...paths, ...passthrough], { cwd: frontendRoot, env: testEnv }));
    } finally {
      try {
        telemetry.addRecords(await playwrightFileRecords(resultsJsonPath, "browser-e2e", tier));
      } catch (error) {
        console.error(`duration telemetry playwright parsing failed: ${error instanceof Error ? error.message : error}`);
      }
    }
    exitCode = 0;
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
  } finally {
    await terminate(frontend);
    await terminate(backend);
    try {
      await telemetry.flush();
    } catch (error) {
      console.error(`duration telemetry write failed: ${error instanceof Error ? error.message : error}`);
    }
  }
  console.log(`browser harness artifacts: ${artifactRoot}`);
  process.exitCode = exitCode;
}

main().catch(error => {
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  process.exitCode = 1;
});
