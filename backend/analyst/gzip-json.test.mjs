import assert from "node:assert/strict";
import { test } from "node:test";
import { gunzipSync } from "node:zlib";
import { get as httpGet } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAnalyst } from "./dist/analyst.js";
import { createProductServer } from "./dist/http.js";

test("gzip content negotiation: large JSON compresses for gzip clients only", async () => {
  const root = mkdtempSync(join(tmpdir(), "dime-gzip-"));
  const env = { ...process.env, DIME_CONVERSATION_STORE: join(root, "chat.sqlite"), DIME_PROJECT_STORE: join(root, "projects.sqlite"), DIME_WORKSPACE_STORE: join(root, "workspaces.sqlite") };
  const big = Array.from({ length: 60 }, (_, i) => ({ id: "metric_" + i, label: "x".repeat(80) }));
  const small = [{ id: "ppg" }];
  let rows = big;
  const data = { close: async () => {}, call: async () => ({ ok: true, metrics: rows }) };
  const analyst = createAnalyst({ env, resolveModel: () => { throw new Error("No provider required"); }, saveChat: async () => {}, saveRun: async () => {} });
  const server = createProductServer({ env, data, analyst, manifest: {} });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  const get = (headers) => new Promise((resolve, reject) => {
    const req = httpGet(url + "/api/boards/metrics", { headers }, res => {
      const chunks = [];
      res.on("data", c => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on("error", reject);
  });
  try {
    const compressed = await get({ "accept-encoding": "gzip, deflate" });
    assert.equal(compressed.headers["content-encoding"], "gzip");
    assert.deepEqual(JSON.parse(gunzipSync(compressed.body).toString()).metrics, big);
    assert(compressed.body.length < JSON.stringify({ ok: true, metrics: big }).length / 2);

    const plain = await get({});
    assert.equal(plain.headers["content-encoding"], undefined);
    assert.deepEqual(JSON.parse(plain.body.toString()).metrics, big);

    rows = small;
    const smallRes = await get({ "accept-encoding": "gzip" });
    assert.equal(smallRes.headers["content-encoding"], undefined);
    assert.deepEqual(JSON.parse(smallRes.body.toString()).metrics, small);
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    rmSync(root, { recursive: true, force: true });
  }
});
