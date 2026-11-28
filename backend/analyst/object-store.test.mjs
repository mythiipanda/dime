import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { ObjectStore } from "./dist/object-store.js";

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "dime-objectstore-"));
  return { root, path: join(root, "objects.sqlite") };
}

test("fresh objects capture a create version at birth", () => {
  const { root, path } = fixture();
  try {
    const store = new ObjectStore(path);
    const created = store.create({ kind: "cap_scenario", owner: "owner", title: "scenario", payload: { team: "BOS", season: "2026-27", moves: [{ kind: "signing", amount: 1 }] } });
    const versions = store.versions(created.object_id);
    assert.equal(versions.length, 1);
    assert.equal(versions[0].seq, 1);
    assert.equal(versions[0].trigger, "create");
    const at = store.versionAt(created.object_id, 1);
    assert.equal(at.payload.team, "BOS");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("pre-migration databases gain lineage columns and a migration backfill", () => {
  const { root, path } = fixture();
  try {
    const db = new DatabaseSync(path);
    db.exec("CREATE TABLE objects (object_id TEXT PRIMARY KEY, kind TEXT NOT NULL, owner TEXT NOT NULL, owner_token_hash TEXT NOT NULL, read_token TEXT NOT NULL UNIQUE, title TEXT NOT NULL, payload TEXT NOT NULL, schema_version INTEGER NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, archived INTEGER NOT NULL DEFAULT 0)");
    db.prepare("INSERT INTO objects VALUES(?,?,?,?,?,?,?,?,?,?,0)").run(
      "obj-legacy00000000000000000000000a", "cap_scenario", "owner", "hash",
      "rtokenlegacy0000000000000000000a", "legacy", JSON.stringify({ team: "ATL", season: "2026-27", moves: [{ kind: "signing", amount: 2 }] }), 1,
      "2026-01-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z");
    db.close();
    const store = new ObjectStore(path);
    const object = store.get("obj-legacy00000000000000000000000a");
    assert.ok(object, "legacy object readable through the migrated schema");
    assert.equal(object.parent_id ?? null, null);
    assert.equal(object.shared_version_seq ?? null, null);
    const versions = store.versions(object.object_id);
    assert.equal(versions.length, 1);
    assert.equal(versions[0].trigger, "migration");
    assert.equal(store.versionAt(object.object_id, 1).payload.team, "ATL");
    const created = store.create({ kind: "cap_scenario", owner: "owner", title: "new", payload: { team: "BOS", season: "2026-27", moves: [{ kind: "signing", amount: 1 }] } });
    assert.equal(store.versions(created.object_id)[0].trigger, "create", "post-migration creates are not mistaken for legacy rows");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("version sequences are monotonic per object and captures are immutable snapshots", () => {
  const { root, path } = fixture();
  try {
    const store = new ObjectStore(path);
    const created = store.create({ kind: "cap_scenario", owner: "owner", title: "scenario", payload: { team: "BOS", season: "2026-27", moves: [{ kind: "signing", amount: 1 }] } });
    const object = store.get(created.object_id);
    const seq2 = store.captureVersionOf(object, "edit", { team: "BOS", season: "2026-27", moves: [{ kind: "signing", amount: 2 }] });
    const seq3 = store.captureVersionOf(object, "share");
    assert.equal(seq2, 2);
    assert.equal(seq3, 3);
    assert.equal(store.versionAt(created.object_id, 2).payload.moves[0].amount, 2);
    assert.equal(store.versionAt(created.object_id, 3).payload.moves[0].amount, 1, "share capture used the live payload, not the override");
    assert.deepEqual(store.versions(created.object_id).map(v => v.seq), [3, 2, 1]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
