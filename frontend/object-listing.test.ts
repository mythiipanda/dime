import test from "node:test";
import assert from "node:assert/strict";
import { listValidatedObjects } from "./lib/objects-client";
import { listStoredNotebooks } from "./lib/notebook-store";

const object = { object_id: "obj-1", kind: "notebook", title: "Cap ledger", created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-02T00:00:00Z", archived: false };

async function withFetch(payload: unknown, run: () => Promise<void>, status = 200) {
  const previous = globalThis.fetch;
  globalThis.fetch = (async () => Response.json(payload, { status })) as typeof fetch;
  try {
    await run();
  } finally {
    globalThis.fetch = previous;
  }
}

test("validated object listings accept empty and well-formed lists", async () => {
  await withFetch({ objects: [] }, async () => {
    assert.deepEqual(await listValidatedObjects("notebook", "load failed"), []);
  });
  await withFetch({ objects: [object] }, async () => {
    assert.deepEqual(await listValidatedObjects("notebook", "load failed"), [object]);
  });
});

test("validated object listings reject shapeless and malformed success payloads", async () => {
  for (const payload of [{ ok: true }, { objects: [{}] }, { objects: [{ ...object, kind: "artifact_ref" }] }, null]) {
    await withFetch(payload, async () => {
      await assert.rejects(() => listValidatedObjects("notebook", "load failed"), /load failed/);
    });
  }
});

test("Library can request mixed object kinds while rejecting malformed entries", async () => {
  const objects = [object, { ...object, object_id: "obj-2", kind: "report" }];
  await withFetch({ objects }, async () => {
    assert.deepEqual(await listValidatedObjects(undefined, "load failed"), objects);
  });
  await withFetch({ objects: [{ ...object, kind: null }] }, async () => {
    await assert.rejects(() => listValidatedObjects(undefined, "load failed"), /load failed/);
  });
});

test("validated object listings reject http failures", async () => {
  await withFetch({ objects: [] }, async () => {
    await assert.rejects(() => listValidatedObjects("notebook", "load failed"), /load failed/);
  }, 503);
});

test("validated object listings use the surface message for network failures", async () => {
  const previous = globalThis.fetch;
  globalThis.fetch = (async () => { throw new TypeError("Failed to fetch"); }) as typeof fetch;
  try {
    await assert.rejects(() => listValidatedObjects("notebook", "load failed"), /^Error: load failed$/);
  } finally {
    globalThis.fetch = previous;
  }
});

const page = Array.from({ length: 200 }, (_, i) => ({ ...object, object_id: `obj-${i}` }));

test("the notebook picker includes older projects beyond the first page and search stays bounded", async t => {
  const requests: URLSearchParams[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    const params = new URL(url, "http://localhost").searchParams;
    requests.push(params);
    const objects = params.has("search") ? page.slice(0, 8)
      : params.has("offset") ? [{ ...object, object_id: "obj-older" }] : page;
    return Response.json({ objects });
  });
  const notebooks = await listStoredNotebooks();
  assert.equal(notebooks.length, 201);
  assert.equal(notebooks[200].object_id, "obj-older");
  assert.equal(requests[1].get("offset"), "200");
  assert.equal(requests[1].get("kind"), "notebook");
  assert.equal((await listStoredNotebooks({ search: "Cap ledger", limit: 8 })).length, 8);
  assert.equal(requests.length, 3);
  assert.equal(requests[2].get("search"), "Cap ledger");
  assert.equal(requests[2].get("limit"), "8");
});

test("later pages that repeat or fail never masquerade as a complete picker", async t => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    if (++calls >= 4) return new Response(null, { status: 503 });
    return Response.json({ objects: page });
  });
  await assert.rejects(listStoredNotebooks(), /could not be loaded/);
  assert.equal(calls, 2);
  await assert.rejects(listStoredNotebooks(), /could not be loaded/);
  assert.equal(calls, 4);
});
