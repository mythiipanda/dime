import { execFile, spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { createServer } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createDurationTelemetry, playwrightFileRecords } from "./duration-telemetry.mjs";

const frontendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const npmCommand = process.platform === "win32" ? "npm.cmd" : "npm";
const npxCommand = process.platform === "win32" ? "npx.cmd" : "npx";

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
    if (child.exitCode === null) await new Promise(resolve => execFile("taskkill", ["/pid", String(child.pid), "/T", "/F"], () => resolve()));
    return;
  }
  const signalGroup = signal => {
    try {
      process.kill(-child.pid, signal);
    } catch {}
  };
  if (child.exitCode === null) signalGroup("SIGTERM");
  await new Promise(resolve => {
    const timer = setTimeout(resolve, 1500);
    child.once("exit", () => { clearTimeout(timer); resolve(); });
  });
  signalGroup("SIGKILL");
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

async function main() {
  const frontendPort = Number(process.env.DIME_REPLAY_FRONTEND_PORT ?? 3109);
  const frontendUrl = `http://127.0.0.1:${frontendPort}`;
  const artifactRoot = path.join(frontendRoot, "e2e", "artifacts", "replay");
  await rm(artifactRoot, { recursive: true, force: true });
  await mkdir(artifactRoot, { recursive: true });
  const telemetry = createDurationTelemetry({
    artifactPath: path.join(artifactRoot, "duration-telemetry.json"),
    runner: "browser-e2e",
    suite: "replay",
  });
  let frontend;
  let exitCode = 1;
  try {
    await telemetry.measure("phase", "frontend-start", async () => {
      await assertPortFree("frontend", frontendPort);
      const devCommand = wrapCmd(npmCommand, ["run", "dev", "--", "--hostname", "127.0.0.1", "--port", String(frontendPort)]);
      frontend = spawn(devCommand.command, devCommand.args, {
        cwd: frontendRoot,
        env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" },
        detached: process.platform !== "win32",
      });
      pipeLogs(frontend, path.join(artifactRoot, "frontend.log"));
      await waitHttp("frontend", frontendUrl, frontend, 90_000);
    });
    const resultsJsonPath = path.join(artifactRoot, "results.json");
    try {
      await telemetry.measure("phase", "playwright", () => run(npxCommand, ["playwright", "test", "e2e/tests/replay", ...process.argv.slice(2).filter(arg => arg.startsWith("--"))], {
        cwd: frontendRoot,
        env: {
          ...process.env,
          DIME_BROWSER_BACKEND_URL: "http://127.0.0.1:9",
          DIME_BROWSER_FRONTEND_URL: frontendUrl,
          DIME_BROWSER_EVIDENCE_DIR: path.join(artifactRoot, "evidence"),
          DIME_BROWSER_TEST_OUTPUT: path.join(artifactRoot, "test-results"),
          DIME_BROWSER_RESULTS_JSON: resultsJsonPath,
          DIME_BROWSER_HTML_REPORT: path.join(artifactRoot, "html-report"),
        },
      }));
    } finally {
      try {
        telemetry.addRecords(await playwrightFileRecords(resultsJsonPath, "browser-e2e", "replay"));
      } catch (error) {
        console.error(`duration telemetry playwright parsing failed: ${error instanceof Error ? error.message : error}`);
      }
    }
    exitCode = 0;
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
  } finally {
    await terminate(frontend);
    try {
      await telemetry.flush();
    } catch (error) {
      console.error(`duration telemetry write failed: ${error instanceof Error ? error.message : error}`);
    }
  }
  console.log(`replay browser artifacts: ${artifactRoot}`);
  process.exitCode = exitCode;
}

main().catch(error => {
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  process.exitCode = 1;
});
