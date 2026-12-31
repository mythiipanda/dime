import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ObjectStore, validateObjectPayload } from "../dist/object-store.js";

function fixture() {
    const root = mkdtempSync(join(tmpdir(), "objstore-test-"));
    const store = new ObjectStore(join(root, "product.db"));
    return { store, root };
}

function cleanup(root) {
    rmSync(root, { recursive: true, force: true });
}

const capPayload = () => ({ team: "BOS", season: "2025-26", moves: [{ kind: "sign", player: "Alpha", amount: 10000000 }] });

test("create then get roundtrips kind, title, payload, owner namespace", () => {
    const { store, root } = fixture();
    try {
        const { object_id, owner_token } = store.create({ kind: "cap_scenario", owner: "alice", title: "My scenario", payload: capPayload() });
        assert.ok(object_id.startsWith("obj-"));
        assert.equal(owner_token.length, 64);
        const loaded = store.get(object_id);
        assert.equal(loaded.kind, "cap_scenario");
        assert.equal(loaded.title, "My scenario");
        assert.deepEqual(loaded.payload, capPayload());
        assert.equal(loaded.owner, "anon:alice");
    } finally {
        cleanup(root);
    }
});

test("create rejects malformed payloads at the store boundary", () => {
    const { store, root } = fixture();
    try {
        assert.throws(() => store.create({ kind: "cap_scenario", owner: "a", title: "x", payload: { team: 42 } }), /rejected at the store boundary/);
        assert.throws(() => store.create({ kind: "nonsense_kind", owner: "a", title: "x", payload: {} }), /rejected at the store boundary/);
        assert.throws(() => store.create({ kind: "cap_scenario", owner: "a", title: "x", payload: null }), /rejected at the store boundary/);
    } finally {
        cleanup(root);
    }
});

test("invalid payload error names the failing field and reason", () => {
    const message = validateObjectPayload("ranked_board", { population: "free_agency", season: "2026-27", entries: [{ name: "x", rank: 1 }] });
    assert.ok(message?.startsWith("invalid payload for kind"));
    assert.ok(message.includes("entries.0"));
    assert.ok(message.includes("tier"));
});

test("cap scenario evaluation_date rejects impossible calendar dates at the payload boundary", () => {
    assert.ok(validateObjectPayload("cap_scenario", { ...capPayload(), evaluation_date: "2026-02-31" })?.startsWith("invalid payload for kind"));
    assert.ok(validateObjectPayload("cap_scenario", { ...capPayload(), evaluation_date: "2026-13-01" })?.startsWith("invalid payload for kind"));
    assert.ok(validateObjectPayload("cap_scenario", { ...capPayload(), evaluation_date: "2026-02-29" })?.startsWith("invalid payload for kind"));
    assert.equal(validateObjectPayload("cap_scenario", { ...capPayload(), evaluation_date: "2024-02-29" }), null);
    assert.equal(validateObjectPayload("cap_scenario", { ...capPayload(), evaluation_date: "2026-12-15" }), null);
});

test("update rejects malformed replacement payloads but accepts valid ones", () => {
    const { store, root } = fixture();
    try {
        const { object_id } = store.create({ kind: "cap_scenario", owner: "a", title: "x", payload: capPayload() });
        const obj = store.get(object_id);
        assert.throws(() => store.update(obj, { payload: { garbage: true } }), /rejected at the store boundary/);
        const updated = { ...capPayload(), team: "DEN" };
        store.update(obj, { payload: updated });
        assert.deepEqual(store.get(object_id).payload, updated);
    } finally {
        cleanup(root);
    }
});

test("owner token verify is constant-time correct: right token passes, wrong fails", () => {
    const { store, root } = fixture();
    try {
        const { object_id, owner_token } = store.create({ kind: "cap_scenario", owner: "a", title: "x", payload: capPayload() });
        const obj = store.get(object_id);
        assert.equal(store.verify(obj, owner_token), true);
        assert.equal(store.verify(obj, owner_token.slice(0, -2) + "00"), false);
        assert.equal(store.verify(obj, ""), false);
    } finally {
        cleanup(root);
    }
});

test("list isolates owners: objects never leak across namespaces", () => {
    const { store, root } = fixture();
    try {
        store.create({ kind: "cap_scenario", owner: "alice", title: "alice one", payload: capPayload() });
        store.create({ kind: "cap_scenario", owner: "bob", title: "bob one", payload: capPayload() });
        const aliceList = store.list("alice");
        assert.equal(aliceList.length, 1);
        assert.equal(aliceList[0].title, "alice one");
        assert.equal(store.list("bob").length, 1);
        assert.equal(store.list("carol").length, 0);
        assert.equal(aliceList[0].payload, undefined, "list must not leak payloads");
        assert.equal(aliceList[0].owner_token_hash, undefined, "list must not leak write tokens");
        assert.equal(aliceList[0].read_token, undefined, "list must not leak read tokens");
    } finally {
        cleanup(root);
    }
});

test("fork copies payload and records lineage; editing the fork never touches the source", () => {
    const { store, root } = fixture();
    try {
        const { object_id } = store.create({ kind: "cap_scenario", owner: "alice", title: "original", payload: capPayload() });
        const source = store.get(object_id);
        const { object_id: forkId } = store.fork(source, "bob");
        const forked = store.get(forkId);
        assert.deepEqual(forked.payload, capPayload());
        assert.equal(forked.title, "original");
        assert.equal(forked.parent_id, object_id);
        assert.equal(forked.root_id, object_id);
        assert.equal(typeof forked.forked_from_version, "number");
        store.update(forked, { payload: { ...capPayload(), team: "LAL" } });
        assert.deepEqual(store.get(object_id).payload, capPayload(), "source payload must be untouched by fork edits");
        assert.equal(store.get(forkId).payload.team, "LAL");
    } finally {
        cleanup(root);
    }
});

test("pinShare freezes a version; fork of a pinned share uses the pinned payload, not later edits", () => {
    const { store, root } = fixture();
    try {
        const { object_id } = store.create({ kind: "cap_scenario", owner: "alice", title: "v1", payload: capPayload() });
        let source = store.get(object_id);
        const seq = store.pinShare(source);
        assert.equal(typeof seq, "number");
        source = store.get(object_id);
        assert.equal(source.shared_version_seq, seq);
        store.update(source, { payload: { ...capPayload(), team: "NYK" }, title: "v2-edited-after-share" });
        source = store.get(object_id);
        assert.equal(source.payload.team, "NYK", "the live object carries the edit");
        const { object_id: forkId } = store.fork(source, "bob");
        const forked = store.get(forkId);
        assert.equal(forked.payload.team, "BOS", "fork of a pinned share must snapshot the pinned version, not the post-share edit");
    } finally {
        cleanup(root);
    }
});

test("title and payload edits capture versions monotonically", () => {
    const { store, root } = fixture();
    try {
        const { object_id } = store.create({ kind: "cap_scenario", owner: "a", title: "x", payload: capPayload() });
        const before = store.versions(object_id).length;
        const obj = store.get(object_id);
        store.update(obj, { title: "new title only" });
        assert.equal(store.versions(object_id)[0].title, "new title only");
        store.update(store.get(object_id), { payload: { ...capPayload(), team: "MIA" } });
        const afterEdit = store.versions(object_id);
        assert.equal(afterEdit.length, before + 2);
        const seqs = afterEdit.map(v => v.seq).sort((a, b) => a - b);
        for (let i = 1; i < seqs.length; i++)
            assert.equal(seqs[i], seqs[i - 1] + 1, "version seqs must be contiguous and monotonic");
    } finally {
        cleanup(root);
    }
});

test("updated_at is strictly monotonic even across same-millisecond interleaved updates", () => {
    const { store, root } = fixture();
    try {
        const { object_id } = store.create({ kind: "cap_scenario", owner: "a", title: "x", payload: capPayload() });
        const stamps = [];
        for (let i = 0; i < 5; i++) {
            const obj = store.get(object_id);
            store.update(obj, { title: "t" + i });
            stamps.push(store.get(object_id).updated_at);
        }
        for (let i = 1; i < stamps.length; i++)
            assert.ok(Date.parse(stamps[i]) > Date.parse(stamps[i - 1]), `updated_at must strictly increase: ${stamps[i - 1]} -> ${stamps[i]}`);
    } finally {
        cleanup(root);
    }
});

test("concurrent interleaved writes from two store instances both land and stay consistent", () => {
    const root = mkdtempSync(join(tmpdir(), "objstore-test-"));
    try {
        const path = join(root, "product.db");
        const a = new ObjectStore(path);
        const b = new ObjectStore(path);
        const { object_id } = a.create({ kind: "cap_scenario", owner: "alice", title: "shared", payload: capPayload() });
        const objA = a.get(object_id);
        const objB = b.get(object_id);
        a.update(objA, { title: "from-a" });
        b.update(objB, { payload: { ...capPayload(), team: "DEN" } });
        const final = a.get(object_id);
        assert.equal(final.payload.team, "DEN");
        assert.equal(final.title, "from-a");
        assert.ok(final.object_id === object_id);
        const versions = a.versions(object_id);
        const seqs = versions.map(v => v.seq);
        assert.equal(new Set(seqs).size, seqs.length, "no duplicate version seqs under interleaving");
    } finally {
        cleanup(root);
    }
});

test("archived objects keep payload but flag archived; update can archive and unarchive", () => {
    const { store, root } = fixture();
    try {
        const { object_id } = store.create({ kind: "cap_scenario", owner: "a", title: "x", payload: capPayload() });
        store.update(store.get(object_id), { archived: true });
        assert.equal(store.get(object_id).archived, true);
        store.update(store.get(object_id), { archived: false });
        assert.equal(store.get(object_id).archived, false);
    } finally {
        cleanup(root);
    }
});

test("oversized payloads reject at the byte limit for the kind", () => {
    const { store, root } = fixture();
    try {
        const big = { team: "BOS", season: "2025-26", moves: [{ kind: "sign", player: "A".repeat(40000), amount: 1 }] };
        assert.throws(() => store.create({ kind: "cap_scenario", owner: "a", title: "x", payload: big }), /byte/);
    } finally {
        cleanup(root);
    }
});

test("two handles preserve concurrent edits and reject stale revisions", () => {
    const { store, root } = fixture();
    try {
        const other = new ObjectStore(store.path);
        const { object_id } = store.create({ kind: "cap_scenario", owner: "a", title: "Draft", payload: capPayload() });
        const stale = other.get(object_id);
        const payload = { ...capPayload(), team: "DEN" };
        store.update(store.get(object_id), { payload, pinned: true, expected_revision: 1 }, { actor: "agent", run_id: "run-42" });
        other.update(stale, { title: "Renamed" });
        assert.deepEqual(store.get(object_id).payload, payload);
        assert.equal(store.get(object_id).pinned, 1);
        assert.equal(store.get(object_id).revision, 3);
        assert.throws(() => other.update(stale, { expected_revision: 1, payload: stale.payload }),
            error => error.name === "ObjectRevisionConflict" && error.revision === 3);
        assert.deepEqual(store.versions(object_id).map(v => [v.seq, v.trigger, v.actor, v.run_id, v.revision]), [
            [3, "edit", "user", null, 3], [2, "edit", "agent", "run-42", 2], [1, "create", "user", null, 1]
        ]);
        assert.deepEqual(store.versionAt(object_id, 2).payload, payload);
        const seq = other.pinShare(stale);
        assert.deepEqual(store.versionAt(object_id, seq).payload, payload);
        assert.throws(() => store.restore(stale, 1, 2), { name: "ObjectRevisionConflict" });
        const restored = store.restore(stale, 1, 3);
        assert.deepEqual(restored.payload, capPayload());
        assert.equal(restored.revision, 4);
        assert.equal(restored.pinned, 1);
        assert.equal(restored.shared_version_seq, seq);
        assert.equal(restored.read_token, stale.read_token);
        assert.equal(store.versions(object_id)[0].restored_from_seq, 1);
        assert.deepEqual(other.get(other.fork(stale, "b").object_id).payload, payload);
    } finally {
        cleanup(root);
    }
});

test("failed edits roll back both current content and history", async () => {
    const { DatabaseSync } = await import("node:sqlite");
    const { store, root } = fixture();
    try {
        const { object_id } = store.create({ kind: "cap_scenario", owner: "a", title: "Draft", payload: capPayload() });
        const before = store.get(object_id);
        const db = new DatabaseSync(store.path);
        db.exec("CREATE TRIGGER fail_write BEFORE UPDATE ON objects BEGIN SELECT RAISE(ABORT, 'write failed'); END");
        db.close();
        assert.throws(() => store.update(before, { payload: { ...capPayload(), team: "DEN" } }), /write failed/);
        assert.deepEqual(store.get(object_id), before);
        assert.equal(store.versions(object_id).length, 1);
    } finally {
        cleanup(root);
    }
});
