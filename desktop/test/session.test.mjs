import assert from "node:assert/strict";
import { test } from "node:test";
import { connectionSettings, modelSettings, startSession } from "../session.mjs";

async function open(t, port = 0) {
  const session = await startSession(port, async origin => ({
    api(req, res) { res.end(JSON.stringify({ path: req.url, cookie: req.headers.cookie })); },
    page(_req, res) { res.end(origin); },
    async close() {},
  }));
  t.after(() => session.close());
  const cookie = "dime_session=" + session.credential;
  const origin = "http://127.0.0.1:" + session.port;
  return { port: session.port, origin, cookie };
}

test("the desktop workspace requires its own private session, including for mutations", async t => {
  const { origin, cookie } = await open(t);
  for (const path of ["/project", "/_dime/api/workspaces", "/_dime/s/key"]) {
    for (const headers of [{}, { cookie: "dime_session=wrong" }, { cookie, origin: "https://other.example" },
      { cookie, origin: "null" }, { cookie: "other=" + cookie }]) {
      const response = await fetch(origin + path, { method: "POST", headers });
      assert.equal(response.status, 403);
    }
  }
  const page = await fetch(origin + "/project", { headers: { cookie } });
  assert.equal(await page.text(), origin);
  const policy = page.headers.get("content-security-policy")?.split("; ");
  assert.ok(policy?.includes("media-src 'self' blob:"), "the film player can use local clips without allowing remote media");
  assert.ok(policy.includes("connect-src 'self'"));
  const req = await fetch(origin + "/_dime/api/workspaces?name=A%20B", {
    method: "POST", headers: { cookie, origin },
  });
  assert.deepEqual(await req.json(), { path: "/api/workspaces?name=A%20B" });
});

test("a port conflict preserves the other process and isolates each new launch", async t => {
  const a = await open(t);
  const b = await open(t, a.port);
  assert.notEqual(a.port, b.port);
  assert.notEqual(a.cookie, b.cookie);
  for (const [target, other] of [[a, b], [b, a]]) {
    assert.equal((await fetch(target.origin, { headers: { cookie: other.cookie } })).status, 403);
    assert.equal((await fetch(target.origin, { headers: { cookie: target.cookie } })).status, 200);
  }
});

test("a connection update contains only the access tokens explicitly supplied", () => {
  assert.deepEqual(connectionSettings(), {});
  const settings = connectionSettings({
    google: " reader ", slackWrite: "poster", notion: " ", notionWrite: "editor",
    NODE_OPTIONS: "ignored", GEMINI_API_KEY: "ignored", DIME_WAREHOUSE: "ignored",
  });
  assert.deepEqual(settings, {
    DIME_GOOGLE_TOKEN: "reader", DIME_SLACK_WRITE_TOKEN: "poster", DIME_NOTION_WRITE_TOKEN: "editor",
  });
  assert.deepEqual(connectionSettings({ slack: "another-account" }), { DIME_SLACK_TOKEN: "another-account" });
});

test("offline is the default and provider selection cannot set arbitrary runtime options", () => {
  assert.deepEqual(modelSettings({}), {});
  assert.throws(() => modelSettings({ provider: "NODE_OPTIONS", key: "value" }));
  const local = modelSettings({ provider: "local", model: " user-model " });
  const [entry] = JSON.parse(local.DIME_CUSTOM_ENDPOINTS);
  assert.equal(entry.model, "user-model");
  assert.equal(entry.api_key, "");
  assert.equal(entry.base_url, "http://127.0.0.1:11434/v1");
});
