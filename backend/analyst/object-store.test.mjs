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

test("edit patches capture the prior state; no-op patches capture nothing", () => {
  const { root, path } = fixture();
  try {
    const store = new ObjectStore(path);
    const created = store.create({ kind: "cap_scenario", owner: "owner", title: "t", payload: { team: "BOS", season: "2026-27", moves: [{ kind: "signing", amount: 1 }] } });
    store.update(store.get(created.object_id), { payload: { team: "BOS", season: "2026-27", moves: [{ kind: "signing", amount: 2 }] } });
    const versions = store.versions(created.object_id);
    assert.equal(versions.length, 2);
    assert.equal(versions[0].trigger, "edit");
    assert.equal(store.versionAt(created.object_id, 1).payload.moves[0].amount, 1, "the pre-edit state is preserved");
    const before = store.versions(created.object_id).length;
    store.update(store.get(created.object_id), { archived: false });
    store.update(store.get(created.object_id), { title: "retitled" });
    assert.equal(store.versions(created.object_id).length, before, "metadata-only patches capture nothing");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("share pinning freezes the pinned version while edits continue", () => {
  const { root, path } = fixture();
  try {
    const store = new ObjectStore(path);
    const created = store.create({ kind: "cap_scenario", owner: "owner", title: "t", payload: { team: "BOS", season: "2026-27", moves: [{ kind: "signing", amount: 1 }] } });
    store.update(store.get(created.object_id), { payload: { team: "BOS", season: "2026-27", moves: [{ kind: "signing", amount: 2 }] } });
    const seq = store.pinShare(store.get(created.object_id));
    store.update(store.get(created.object_id), { payload: { team: "BOS", season: "2026-27", moves: [{ kind: "signing", amount: 3 }] } });
    const object = store.get(created.object_id);
    assert.equal(object.shared_version_seq, seq);
    assert.equal(store.versionAt(created.object_id, seq).payload.moves[0].amount, 2, "the pin serves the shared state, not the latest edit");
    const token = store.rotateShare(object);
    assert.ok(token.length > 20);
    const rotated = store.get(created.object_id);
    assert.ok(rotated.shared_version_seq > seq, "rotation re-pins at the rotation state");
    assert.equal(store.versionAt(created.object_id, rotated.shared_version_seq).payload.moves[0].amount, 3);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("fork copies the pinned state, records lineage, and traces ancestry to the root", () => {
  const { root, path } = fixture();
  try {
    const store = new ObjectStore(path);
    const created = store.create({ kind: "cap_scenario", owner: "author", title: "t", payload: { team: "BOS", season: "2026-27", moves: [{ kind: "signing", amount: 1 }] } });
    store.update(store.get(created.object_id), { payload: { team: "BOS", season: "2026-27", moves: [{ kind: "signing", amount: 2 }] } });
    store.pinShare(store.get(created.object_id));
    store.update(store.get(created.object_id), { payload: { team: "BOS", season: "2026-27", moves: [{ kind: "signing", amount: 3 }] } });
    const forked = store.fork(store.get(created.object_id), "recipient");
    const copy = store.get(forked.object_id);
    assert.equal(copy.payload.moves[0].amount, 2, "the fork copies the pinned capture, not the latest edit");
    assert.equal(copy.parent_id, created.object_id);
    assert.equal(copy.root_id, created.object_id);
    assert.ok(typeof copy.forked_from_version === "number" && copy.forked_from_version >= 3);
    assert.equal(store.versions(created.object_id)[0].trigger, "fork", "the fork event is captured on the source");
    const grandchild = store.fork(copy, "other");
    const gc = store.get(grandchild.object_id);
    assert.equal(gc.root_id, created.object_id, "ancestry traces to the root across generations");
    assert.equal(gc.parent_id, forked.object_id);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("report share capture is transitive — pin sections embed current target state", () => {
  const { root, path } = fixture();
  try {
    const store = new ObjectStore(path);
    const scen = store.create({ kind: "cap_scenario", owner: "author", title: "s", payload: { team: "BOS", season: "2026-27", moves: [{ kind: "signing", amount: 1 }] } });
    const report = store.create({ kind: "report", owner: "author", title: "r", payload: { sections: [{ kind: "text", body: "intro" }, { kind: "pin", object_id: scen.object_id }] } });
    store.update(store.get(scen.object_id), { payload: { team: "BOS", season: "2026-27", moves: [{ kind: "signing", amount: 2 }] } });
    const seq = store.pinShare(store.get(report.object_id));
    const capture = store.versionAt(report.object_id, seq);
    const pinSection = capture.payload.sections[1];
    assert.equal(pinSection.captured.kind, "cap_scenario");
    assert.equal(pinSection.captured.payload.moves[0].amount, 2, "the capture embeds the target state at share time, not compose time");
    assert.equal(capture.payload.sections[0].body, "intro", "text sections pass through untouched");
    assert.equal(store.get(report.object_id).payload.sections[1].captured, undefined, "the live composition stays live — capture lives only in the version");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("owner strings normalize into the anon: scheme and legacy rows migrate", () => {
  const { root, path } = fixture();
  try {
    const db = new DatabaseSync(path);
    db.exec("CREATE TABLE objects (object_id TEXT PRIMARY KEY, kind TEXT NOT NULL, owner TEXT NOT NULL, owner_token_hash TEXT NOT NULL, read_token TEXT NOT NULL UNIQUE, title TEXT NOT NULL, payload TEXT NOT NULL, schema_version INTEGER NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, archived INTEGER NOT NULL DEFAULT 0)");
    db.prepare("INSERT INTO objects VALUES(?,?,?,?,?,?,?,?,?,?,0)").run(
      "obj-legacyns00000000000000000000000a", "cap_scenario", "barebrowserid", "hash",
      "rtokennslegacy000000000000000000a", "legacy", JSON.stringify({ team: "BOS", season: "2026-27", moves: [] }), 1,
      "2026-01-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z");
    db.close();
    const store = new ObjectStore(path);
    const migrated = store.get("obj-legacyns00000000000000000000000a");
    assert.equal(migrated.owner, "anon:barebrowserid", "legacy bare owners gain the anon: scheme");
    const created = store.create({ kind: "cap_scenario", owner: "freshbrowser", title: "new", payload: { team: "BOS", season: "2026-27", moves: [] } });
    assert.equal(store.get(created.object_id).owner, "anon:freshbrowser", "new creates normalize at the boundary");
    assert.equal(store.list("freshbrowser").length, 1, "bare-owner list queries match the namespaced row");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
