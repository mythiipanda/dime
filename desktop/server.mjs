import { once } from "node:events";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { isAbsolute, join } from "node:path";
import { createInterface } from "node:readline";
import { connectionSettings, dataPaths, modelSettings, startSession } from "./session.mjs";

const root = import.meta.dirname;
const web = join(root, "web");
const directory = process.argv[2];
const python = join(root, "python/bin/python3.11");

async function startApplication(settings, origin, input) {
  const warehouse = settings.warehouse;
  if (warehouse && !/^[-a-f0-9]{36}$/i.test(warehouse)) throw new Error("Invalid warehouse selection");
  const source = warehouse ? join(directory, "Warehouse", warehouse, "warehouse.duckdb") : null;
  const build = JSON.parse(await readFile(join(root, "assets.json"), "utf8"));
  Object.assign(process.env, dataPaths(directory, source), {
    NODE_ENV: "production",
    NEXT_TELEMETRY_DISABLED: "1",
    DIME_DESKTOP_ORIGIN: origin,
    CORS_ALLOWED_ORIGINS: origin,
    DIME_PI_PYTHON: python,
    DIME_PY_SANDBOX: "required",
    DIME_REVISION: build.revision,
    PYTHONDONTWRITEBYTECODE: "1",
  });
  const env = { ...process.env, ...modelSettings(settings) };
  const next = createRequire(join(web, "package.json"))("next");
  const app = next({ dev: false, dir: web, hostname: "127.0.0.1", port: Number(new URL(origin).port) });
  const { openProduct } = await import("./backend/analyst/dist/host.js");
  const { createProductServer } = await import("./backend/analyst/dist/http.js");
  const { runtimeManifest } = await import("./backend/analyst/dist/manifest.js");
  const [backend, frontend] = await Promise.allSettled([openProduct(env), app.prepare()]);
  const close = async () => {
    await Promise.allSettled([app.close(), backend.status === "fulfilled" && backend.value.data.close()]);
  };
  try {
    if (backend.status === "rejected") throw backend.reason;
    if (frontend.status === "rejected") throw frontend.reason;
    const product = backend.value;
    const manifest = await runtimeManifest(product.data, env);
    if (manifest.executable_sha256 !== build.executable_sha256)
      throw new Error("The installed analyst files do not match this version of Dime.");
    await writeFile(join(directory, "manifest.json"), JSON.stringify(manifest), { mode: 0o600 });
    const { IntegrationService, IntegrationStore } = await import("./backend/analyst/dist/integrations.js");
    const integrations = new IntegrationService(
      new IntegrationStore(env.DIME_INTEGRATION_STORE), connectionSettings(settings.connections), python,
    );
    const api = createProductServer({ ...product, env, integrations, manifest, cardsDir: join(directory, "Cards") });
    input.on("line", line => {
      try {
        const { connections } = JSON.parse(line);
        if (!connections || typeof connections !== "object") throw new Error();
        integrations.replaceCredentials(connectionSettings(connections));
        process.stdout.write("connectionsUpdated\n");
      } catch {
        process.stdout.write("connectionsRejected\n");
      }
    });
    const page = app.getRequestHandler();
    return {
      page: (req, res) => page(req, res).catch(() => {
        if (!res.headersSent) res.writeHead(500);
        res.end();
      }),
      api: (req, res) => api.emit("request", req, res),
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}

async function main() {
  process.umask(0o077);
  if (!directory || !isAbsolute(directory)) throw new Error("Select a local workspace folder.");
  await mkdir(directory, { mode: 0o700, recursive: true });
  const input = createInterface({ input: process.stdin });
  const stop = new Promise(resolve => {
    input.once("close", resolve);
    process.once("SIGINT", resolve);
    process.once("SIGTERM", resolve);
  });
  const options = await Promise.race([once(input, "line").then(([line]) => JSON.parse(line)), stop]);
  if (!options) return;
  const session = await startSession(options.port, origin => startApplication(options, origin, input));
  delete options.connections;
  delete options.key;
  process.stdout.write(JSON.stringify({ port: session.port, credential: session.credential }) + "\n");
  await stop;
  await session.close();
}

main().then(() => process.exit(0), error => {
  console.error(error.message);
  process.exit(1);
});
