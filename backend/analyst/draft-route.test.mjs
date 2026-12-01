import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAnalyst } from "./dist/analyst.js";
import { createProductServer } from "./dist/http.js";

test("Draft routes pass draft-class years and keep prospect names out of NBA player normalization", async () => {
  const root = mkdtempSync(join(tmpdir(), "dime-draft-route-"));
  const env = { ...process.env, DIME_CONVERSATION_STORE: join(root, "chat.sqlite"), DIME_PROJECT_STORE: join(root, "projects.sqlite"), DIME_WORKSPACE_STORE: join(root, "workspaces.sqlite") };
  const calls = [];
  const data = { close: async () => {}, call: async (name, args) => {
    calls.push({ name, args });
    return { ok: true };
  } };
  const analyst = createAnalyst({ env, resolveModel: () => { throw new Error("No provider required"); }, saveChat: async () => {}, saveRun: async () => {} });
  const server = createProductServer({ env, data, analyst, manifest: {} });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  try {
    const draft = await fetch(url + "/api/draft?team=NYK&class_year=2026");
    assert.equal(draft.status, 200);
    assert.deepEqual(calls.pop(), { name: "product_draft", args: { team: "NYK", season: "2026" } });
    const legacy = await fetch(url + "/api/draft?team=NYK&season=2026-27");
    assert.equal(legacy.status, 200);
    assert.deepEqual(calls.pop(), { name: "product_draft", args: { team: "NYK", season: "2027" } });
    const compare = await fetch(url + "/api/draft/prospects?class_year=2027&players=Tyran%20Stokes%2CCaleb%20Holt");
    assert.equal(compare.status, 200);
    assert.deepEqual(calls.pop(), { name: "product_prospect_compare", args: { prospect_names: "Tyran Stokes,Caleb Holt", draft_year: "2027" } });
    const before = calls.length;
    assert.equal((await fetch(url + "/api/draft?team=NYK&class_year=2026-27")).status, 422);
    assert.equal((await fetch(url + "/api/draft/prospects?class_year=bad&players=A%2CB")).status, 422);
    assert.equal((await fetch(url + "/api/draft?team=NYK&season=garbage")).status, 422);
    assert.equal(calls.length, before);
    const spec = await (await fetch(url + "/openapi.json")).json();
    assert.ok(spec.paths["/api/draft"]);
    assert.ok(spec.paths["/api/draft/prospects"]);
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    rmSync(root, { recursive: true, force: true });
  }
});
