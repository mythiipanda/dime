import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { ObjectStore, validateObjectPayload } from "./dist/object-store.js";

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "dime-objectstore-"));
  return { root, path: join(root, "objects.sqlite") };
}

test("cap scenarios preserve projection protection set-off and extension inputs", () => {
  const { root, path } = fixture();
  try {
    const store = new ObjectStore(path);
    const move = {
      kind: "waive", player: "Example Player", stretch: true,
      protection_schedule: { "2026-27": 10000000 },
      subsequent_compensation_by_season: { "2026-27": 4185116 },
      subsequent_contract_years: 1, years_of_service_at_termination: 3,
      termination_season: "2026-27", extension_type: "veteran",
      higher_max_criteria_met: true, max_percentage: 30, years_of_service: 8,
      original_contract_end: "2027-28"
    };
    const created = store.create({ kind: "cap_scenario", owner: "owner", title: "scenario", payload: { team: "BOS", season: "2026-27", moves: [move] } });
    assert.deepEqual(store.get(created.object_id).payload.moves[0], move);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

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

test("each content change records a version and no-op patches capture nothing", () => {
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
    store.update(store.get(created.object_id), { title: "t" });
    assert.equal(store.versions(created.object_id).length, before);
    store.update(store.get(created.object_id), { title: "retitled" });
    assert.equal(store.versions(created.object_id).length, before + 1);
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
    const created = store.create({ kind: "cap_scenario", owner: "freshbrowser", title: "new", payload: { team: "BOS", season: "2026-27", moves: [{ kind: "signing", amount: 1 }] } });
    assert.equal(store.get(created.object_id).owner, "anon:freshbrowser", "new creates normalize at the boundary");
    assert.equal(store.list("freshbrowser").length, 1, "bare-owner list queries match the namespaced row");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function cap(team, amount) {
  return { team, season: "2026-27", moves: [{ kind: "signing", amount }] };
}
test("adversarial: rapid edit sequences capture every saved state exactly", () => {
  const { root, path } = fixture();
  try {
    const store = new ObjectStore(path);
    const obj = store.create({ kind: "cap_scenario", owner: "o", title: "t", payload: cap("BOS", 0) });
    for (let i = 1; i <= 20; i++) {
      store.update(store.get(obj.object_id), { payload: cap("BOS", i) });
    }
    const versions = store.versions(obj.object_id);
    assert.equal(versions.length, 21, `expected 21 versions, got ${versions.length}`);
    for (let seq = 1; seq <= 21; seq++) {
      const v = store.versionAt(obj.object_id, seq);
      const expected = seq - 1;
      assert.equal(v.payload.moves[0].amount, expected, `seq ${seq} should hold amount ${expected}`);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("adversarial: fork chains across generations keep root ancestry", () => {
  const { root, path } = fixture();
  try {
    const store = new ObjectStore(path);
    const a = store.create({ kind: "cap_scenario", owner: "o", title: "a", payload: cap("BOS", 1) });
    store.pinShare(store.get(a.object_id));
    const fa = store.get(a.object_id);
    const b = store.fork(fa, "o2");
    store.pinShare(store.get(b.object_id));
    const c = store.fork(store.get(b.object_id), "o3");
    const gc = store.get(c.object_id);
    assert.equal(gc.parent_id, b.object_id);
    assert.equal(gc.root_id, a.object_id, `root should be ${a.object_id}, got ${gc.root_id}`);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("adversarial: frozen pins survive transitive re-capture unchanged", () => {
  const { root, path } = fixture();
  try {
    const store = new ObjectStore(path);
    const target = store.create({ kind: "cap_scenario", owner: "other", title: "tgt", payload: cap("ATL", 5) });
    const frozenCaptured = { object_id: target.object_id, kind: "cap_scenario", title: "tgt", payload: cap("ATL", 5), captured_at: "2026-01-01T00:00:00.000Z" };
    const report = store.create({ kind: "report", owner: "o", title: "r", payload: { season: "2026-27", sections: [{ kind: "pin", object_id: target.object_id, captured: frozenCaptured }] } });
    store.update(store.get(target.object_id), { payload: cap("ATL", 99) });
    store.pinShare(store.get(report.object_id));
    const pinSeq = store.get(report.object_id).shared_version_seq;
    const pinned = store.versionAt(report.object_id, pinSeq);
    const section = pinned.payload.sections[0];
    assert.equal(section.captured.payload.moves[0].amount, 5, `frozen capture must stay 5, got ${section.captured.payload.moves[0].amount}`);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("adversarial: archived targets disclose honestly in transitive capture", () => {
  const { root, path } = fixture();
  try {
    const store = new ObjectStore(path);
    const target = store.create({ kind: "cap_scenario", owner: "o", title: "tgt", payload: cap("ATL", 5) });
    const report = store.create({ kind: "report", owner: "o", title: "r", payload: { season: "2026-27", sections: [{ kind: "pin", object_id: target.object_id }] } });
    store.update(store.get(target.object_id), { archived: true });
    let err = null;
    try {
      store.pinShare(store.get(report.object_id));
    } catch (e) { err = e; }
    if (err) {
      return;
    }
    const pinSeq = store.get(report.object_id).shared_version_seq;
    const pinned = store.versionAt(report.object_id, pinSeq);
    const section = pinned.payload.sections[0];
    assert.equal(section.captured.archived, true, "archived status must be disclosed in the capture");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("adversarial: pinShare never freezes a stale handle's superseded state", () => {
  const { root, path } = fixture();
  try {
    const store = new ObjectStore(path);
    const obj = store.create({ kind: "cap_scenario", owner: "o", title: "t", payload: cap("BOS", 1) });
    const staleHandle = store.get(obj.object_id);
    store.update(store.get(obj.object_id), { payload: cap("BOS", 2) });
    store.pinShare(staleHandle);
    const seq = store.get(obj.object_id).shared_version_seq;
    const pinned = store.versionAt(obj.object_id, seq);
    assert.equal(pinned.payload.moves[0].amount, 2, "pin must capture the latest committed state, not the caller's stale handle");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("adversarial: report capture over 256KB refuses honestly", () => {
  const { root, path } = fixture();
  try {
    const store = new ObjectStore(path);
    const target = store.create({ kind: "cap_scenario", owner: "o", title: "tgt", payload: cap("ATL", 1) });
    const fatMoves = Array.from({ length: 40 }, (_, i) => ({ kind: "signing", amount: 1000 + i, label: "fattening-label-".repeat(10) + i }));
    const fat = store.create({ kind: "cap_scenario", owner: "o", title: "fat", payload: { team: "ATL", season: "2026-27", moves: fatMoves } });
    const report = store.create({ kind: "report", owner: "o", title: "r", payload: { season: "2026-27", sections: Array.from({ length: 40 }, () => ({ kind: "pin", object_id: fat.object_id })) } });
    assert.throws(() => store.pinShare(store.get(report.object_id)), /256|large|size/i);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("adversarial: re-pin after edit advances the pin to the latest state", () => {
  const { root, path } = fixture();
  try {
    const store = new ObjectStore(path);
    const obj = store.create({ kind: "cap_scenario", owner: "o", title: "t", payload: cap("BOS", 1) });
    store.pinShare(store.get(obj.object_id));
    const seq1 = store.get(obj.object_id).shared_version_seq;
    store.update(store.get(obj.object_id), { payload: cap("BOS", 2) });
    store.pinShare(store.get(obj.object_id));
    const seq2 = store.get(obj.object_id).shared_version_seq;
    assert.ok(seq2 > seq1, `seq should advance: ${seq1} -> ${seq2}`);
    assert.equal(store.versionAt(obj.object_id, seq2).payload.moves[0].amount, 2);
    assert.equal(store.versionAt(obj.object_id, seq1).payload.moves[0].amount, 1);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("adversarial: a report of text-only sections captures trivially", () => {
  const { root, path } = fixture();
  try {
    const store = new ObjectStore(path);
    const report = store.create({ kind: "report", owner: "o", title: "r", payload: { season: "2026-27", sections: [{ kind: "text", body: "narrative" }] } });
    store.pinShare(store.get(report.object_id));
    const seq = store.get(report.object_id).shared_version_seq;
    const pinned = store.versionAt(report.object_id, seq);
    assert.equal(pinned.payload.sections[0].kind, "text");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("adversarial: missing pin targets refuse capture with an honest error", () => {
  const { root, path } = fixture();
  try {
    const store = new ObjectStore(path);
    const report = store.create({ kind: "report", owner: "o", title: "r", payload: { season: "2026-27", sections: [{ kind: "pin", object_id: "obj-doesnotexist" }] } });
    assert.throws(() => store.pinShare(store.get(report.object_id)), /no longer exists/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("adversarial: edit immediately after pin leaves the frozen pin intact", () => {
  const { root, path } = fixture();
  try {
    const store = new ObjectStore(path);
    const obj = store.create({ kind: "cap_scenario", owner: "o", title: "t", payload: cap("BOS", 1) });
    store.pinShare(store.get(obj.object_id));
    const seq = store.get(obj.object_id).shared_version_seq;
    store.update(store.get(obj.object_id), { payload: cap("BOS", 2) });
    const pinned = store.versionAt(obj.object_id, seq);
    assert.equal(pinned.payload.moves[0].amount, 1, "the pin is immutable against later edits");
    assert.equal(store.get(obj.object_id).shared_version_seq, seq, "the pin pointer is unmoved by edits");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("adversarial: fork of an unpinned object copies live state with honest lineage", () => {
  const { root, path } = fixture();
  try {
    const store = new ObjectStore(path);
    const a = store.create({ kind: "cap_scenario", owner: "o", title: "a", payload: cap("BOS", 1) });
    store.update(store.get(a.object_id), { payload: cap("BOS", 7) });
    const b = store.fork(store.get(a.object_id), "o2");
    const gb = store.get(b.object_id);
    assert.equal(gb.payload.moves[0].amount, 7, "unpinned fork copies the live state");
    assert.equal(gb.parent_id, a.object_id);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("ranked boards round-trip entries tiers and population; malformed payloads reject", () => {
  const { root, path } = fixture();
  try {
    const store = new ObjectStore(path);
    const payload = {
      population: "draft",
      season: "2026",
      entries: [
        { name: "Ace Prospect", tier: 1, note: "franchise ceiling" },
        { name: "Second Prospect", tier: 1 },
        { name: "Steal Candidate", tier: 3, note: "shooting variance" }
      ],
      tiers: [{ label: "franchise" }, { label: "starter" }, { label: "rotation" }]
    };
    const created = store.create({ kind: "ranked_board", owner: "owner", title: "2026 big board", payload });
    const loaded = store.get(created.object_id);
    assert.deepEqual(loaded.payload, payload);
    assert.equal(loaded.payload.entries[0].name, "Ace Prospect");
    assert.equal(typeof validateObjectPayload, "function");
    const badPopulation = validateObjectPayload("ranked_board", { population: "mock", season: "2026", entries: [{ name: "x", tier: 1 }] });
    assert.ok(badPopulation, "unknown populations reject");
    const badTier = validateObjectPayload("ranked_board", { population: "draft", season: "2026", entries: [{ name: "x", tier: 0 }] });
    assert.ok(badTier, "tier zero rejects");
    const good = validateObjectPayload("ranked_board", payload);
    assert.equal(good, null, "the valid payload passes validation");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("workflow templates round-trip durable workflow state and reject malformed payloads", () => {
  const { root, path } = fixture();
  try {
    const store = new ObjectStore(path);
    const payload = { workflow_id: "opponent-scouting", values: { team: "BOS", focus: "drop coverage", game_date: "next week" } };
    const created = store.create({ kind: "workflow_template", owner: "owner", title: "Boston scout", payload });
    const loaded = store.get(created.object_id);
    assert.equal(loaded.kind, "workflow_template");
    assert.deepEqual(loaded.payload, payload);
    assert.equal(validateObjectPayload("workflow_template", payload), null);
    assert.ok(validateObjectPayload("workflow_template", { workflow_id: "Opponent Scouting", values: {} }), "workflow identifiers stay machine-safe");
    assert.ok(validateObjectPayload("workflow_template", { workflow_id: "opponent-scouting", values: { team: 34 } }), "workflow values must be strings");
    assert.ok(validateObjectPayload("workflow_template", { workflow_id: "opponent-scouting", values: {}, unexpected: true }), "unknown payload keys reject");
    assert.equal(store.list("owner", "workflow_template").length, 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("pre-edit history upgrades once, retaining published snapshots and the live unsnapshotted draft", () => {
  const { root, path } = fixture();
  try {
    const id = "obj-legacy";
    const notebook = source => ({ cells: [{ id: "cell", kind: "markdown", source }] });
    const db = new DatabaseSync(path);
    db.exec("CREATE TABLE objects (object_id TEXT PRIMARY KEY, kind TEXT NOT NULL, owner TEXT NOT NULL, owner_token_hash TEXT NOT NULL, read_token TEXT NOT NULL UNIQUE, title TEXT NOT NULL, payload TEXT NOT NULL, schema_version INTEGER NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, archived INTEGER NOT NULL DEFAULT 0, shared_version_seq INTEGER)");
    db.exec("CREATE TABLE object_versions (version_id TEXT PRIMARY KEY, object_id TEXT NOT NULL, seq INTEGER NOT NULL, payload TEXT NOT NULL, title TEXT NOT NULL, trigger TEXT NOT NULL, captured_at TEXT NOT NULL, UNIQUE(object_id, seq))");
    const stamp = "2026-01-01T00:00:00.000Z";
    db.prepare("INSERT INTO objects VALUES(?,?,?,?,?,?,?,?,?,?,0,2)").run(id, "notebook", "owner", "hash", "token", "Live", JSON.stringify(notebook("Draft")), 1, stamp, stamp);
    const insert = db.prepare("INSERT INTO object_versions VALUES(?,?,?,?,?,?,?)");
    for (const [i, trigger] of ["create", "share", "edit"].entries())
      insert.run("snapshot-" + i, id, i + 1, JSON.stringify(notebook("Initial")), "Shared", trigger, stamp);
    db.close();
    const store = new ObjectStore(path);
    const current = store.getByReadToken("token");
    assert.equal(current.revision, 1);
    assert.equal(current.shared_version_seq, 2);
    assert.equal(store.versionAt(id, 2).version_id, "snapshot-1");
    assert.deepEqual(store.versionAt(id, 4).payload, notebook("Draft"));
    assert.equal(store.versionAt(id, 4).actor, "system");
    const reopened = new ObjectStore(path);
    assert.equal(reopened.versions(id).length, 4);
    assert.equal(reopened.restore(current, 2, 1).title, "Shared");
    assert.equal(reopened.restore(current, 4, 2).title, "Live");
    assert.deepEqual(reopened.versionAt(id, 2).payload, notebook("Initial"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
