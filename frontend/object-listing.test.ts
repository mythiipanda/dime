import test from "node:test";
import assert from "node:assert/strict";
import { listValidatedObjects } from "./components/object-listing";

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
