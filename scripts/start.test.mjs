import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";

// Exercise the actual launcher with local HTTP listeners and no package downloads.
function checkout(t) {
  const root = mkdtempSync(join(tmpdir(), "Dime test "));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  function write(file, text = "") {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text, { mode: 0o700 });
  }
  const service = `
    if (process.argv[2] !== "manifest") {
      const web = process.argv[2] === "dev";
      if (!web && process.env.STOP_FILE) setInterval(() => {
        if (require("node:fs").existsSync(process.env.STOP_FILE)) process.exit(1);
      }, 50);
      require("node:http").createServer((req, res) => {
        if (web) {
          console.log("Requested", req.url);
          if (process.env.BROKEN) res.statusCode = 500;
        }
        res.end("ok");
      }).listen(Number(web ? process.argv.at(-1) : process.env.PORT), "127.0.0.1");
    }
  `;
  write("backend/analyst/dist/host.js", service);
  write("frontend/node_modules/next/dist/bin/next", service);
  write("backend/requirements.txt");
  write("backend/.venv/.dime-requirements");
  write("backend/.venv/bin/python");
  write("backend/analyst/package-lock.json", "1");
  write("frontend/package-lock.json", "1");
  mkdirSync(join(root, "other/frontend"), { recursive: true });
  write("bin/uv", "#!/bin/sh\nexit 1");
  write("bin/npm", `#!/bin/sh
set -eu
[ "$1" = ci ] || exit 0
echo "$(basename "$PWD") $*" >> "$INSTALLS"
if [ "$(basename "$PWD")" = analyst ]; then bin=tsc; else bin=next; fi
mkdir -p node_modules/.bin
touch "node_modules/.bin/$bin"
chmod +x "node_modules/.bin/$bin"
if [ "$bin" = next ] && [ "$FAIL_INSTALL" = 1 ]; then exit 1; fi
`);
  mkdirSync(join(root, "scripts"));
  copyFileSync(new URL("./start.sh", import.meta.url), join(root, "scripts/start.sh"));
  return root;
}

async function launch(root, env = {}, stop = "interrupt") {
  const servers = [createServer(), createServer()];
  await Promise.all(servers.map(server => once(server.listen(0, "127.0.0.1"), "listening")));
  const [api, web] = servers.map(server => String(server.address().port));
  await Promise.all(servers.map(server => once(server.close(), "close")));
  const stopFile = join(root, "stop-host");
  const child = spawn("/bin/sh", [join(root, "scripts/start.sh")], {
    cwd: tmpdir(), detached: true,
    env: {
      PATH: [join(root, "bin"), dirname(process.execPath), "/usr/bin", "/bin"].join(":"),
      HOME: root, CDPATH: join(root, "other"), INSTALLS: join(root, "installs"),
      STOP_FILE: stop === "host" ? stopFile : "", FAIL_INSTALL: "",
      DIME_API_PORT: api, DIME_WEB_PORT: web, ...env,
    },
  });
  let stdout = "", stderr = "", announced = false;
  child.stderr.on("data", chunk => { stderr += chunk; });
  child.stdout.on("data", chunk => {
    stdout += chunk;
    if (announced || !stdout.includes("Press Ctrl+C")) return;
    announced = true;
    if (stop === "host") writeFileSync(stopFile, "");
    else child.kill("SIGINT");
  });
  const timeout = setTimeout(() => process.kill(-child.pid, "SIGKILL"), 12000);
  try {
    const [code, signal] = await once(child, "close");
    assert.equal(signal, null, stdout + stderr);
    return { code, stdout, stderr, url: "http://127.0.0.1:" + web + "/project" };
  } finally {
    clearTimeout(timeout);
  }
}

test("rejects duplicate ports and Node option strings before preparing dependencies", async t => {
  const root = checkout(t);
  const duplicate = await launch(root, { DIME_WEB_PORT: "32321", DIME_API_PORT: "32321" });
  assert.equal(duplicate.code, 1);
  assert.match(duplicate.stderr, /must be different/);
  const bad = await launch(root, { DIME_API_PORT: "--help" });
  assert.equal(bad.code, 1);
  assert.match(bad.stderr, /DIME_API_PORT.*1.*65535/);
  assert.throws(() => readFileSync(join(root, "installs")), { code: "ENOENT" });
});

test("a browser-blocked port cannot pass readiness even if curl accepts it", async t => {
  const root = checkout(t);
  for (const key of ["DIME_API_PORT", "DIME_WEB_PORT"]) {
    const blocked = await launch(root, { [key]: "6000" });
    assert.equal(blocked.code, 1);
    assert.match(blocked.stderr, /browser/i);
    assert.ok(blocked.stderr.includes(key));
    assert.doesNotMatch(blocked.stdout, /Open http/);
  }
  assert.throws(() => readFileSync(join(root, "installs")), { code: "ENOENT" });
});

test("identifies the occupied port without contacting the listening service", async t => {
  const root = checkout(t);
  let contacted = false;
  const busy = createServer(socket => { contacted = true; socket.destroy(); });
  t.after(() => busy.close());
  await once(busy.listen(0, "127.0.0.1"), "listening");
  const port = String(busy.address().port);
  const occupied = await launch(root, { DIME_WEB_PORT: port });
  assert.equal(occupied.code, 1);
  assert.match(occupied.stderr, /DIME_WEB_PORT.*unavailable/);
  assert.ok(occupied.stderr.includes(port));
  assert.equal(contacted, false);
  assert.throws(() => readFileSync(join(root, "installs")), { code: "ENOENT" });
});

test("retries partial installs, detects lock changes and stops both services", async t => {
  const root = checkout(t);
  const installs = () => readFileSync(join(root, "installs"), "utf8").trim().split("\n");
  const failed = await launch(root, { FAIL_INSTALL: "1" });
  assert.equal(failed.code, 1);
  assert.doesNotMatch(failed.stdout, /Open http/);
  const started = await launch(root);
  assert.equal(started.code, 130, started.stdout + started.stderr);
  assert.match(started.stdout, /Requested \/project[\s\S]*Open http/);
  assert.doesNotMatch(started.stderr, /\.env not found/);
  assert.ok(started.stdout.includes(started.url));
  assert.deepEqual(installs(), [
    "analyst ci --include=dev --ignore-scripts", "frontend ci --include=dev", "frontend ci --include=dev",
  ]);

  const interrupted = await launch(root, {}, "host");
  assert.equal(interrupted.code, 1);
  assert.equal(installs().length, 3, "unchanged packages were reinstalled");

  writeFileSync(join(root, "frontend/package-lock.json"), "2");
  const broken = await launch(root, { BROKEN: "1" });
  assert.equal(broken.code, 1);
  assert.match(broken.stderr, /Could not load/);
  assert.doesNotMatch(broken.stdout, /Open http/);
  assert.equal(installs().length, 4);
  assert.match(installs().at(-1), /^frontend ci/);
});
