import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ObjectStore } from "./dist/object-store.js";

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "dime-propstore-"));
  return { root, path: join(root, "objects.sqlite") };
}

function randPayload(rnd) {
  const nMoves = 1 + Math.floor(rnd() * 3);
  const moves = [];
  for (let i = 0; i < nMoves; i++) {
    const move = { kind: "signing", amount: 1 + Math.floor(rnd() * 40000000) };
    if (rnd() < 0.5) move.player = `P${Math.floor(rnd() * 500)}`;
    if (rnd() < 0.3) move.years = 1 + Math.floor(rnd() * 4);
    moves.push(move);
  }
  return { team: ["BOS", "ATL", "LAL", "NYK"][Math.floor(rnd() * 4)], season: "2026-27", moves };
}

function randomToken(rnd) {
  const chars = "abcdef0123456789";
  let out = "";
  for (let i = 0; i < 32; i++) out += chars[Math.floor(rnd() * 16)];
  return out;
}

function deepEqual(a, b) {
  try {
    assert.deepEqual(a, b);
    return true;
  } catch {
    return false;
  }
}

function checkInvariants(store, model, label) {
  for (const [id, m] of Object.entries(model.objects)) {
    const stored = store.get(id);
    assert.ok(stored, `${label}: object ${id} must exist`);
    const versions = store.versions(id);
    const seqs = versions.map((v) => v.seq).sort((a, b) => a - b);
    for (let i = 0; i < seqs.length; i++) {
      assert.equal(seqs[i], i + 1, `${label}: version seqs must be contiguous 1..n for ${id} (got ${versions.map((v) => v.seq)})`);
    }
    assert.equal(versions.length, m.versions.length, `${label}: version count for ${id} must match model (${versions.length} vs ${m.versions.length})`);
    for (let s = 1; s <= m.versions.length; s++) {
      const at = store.versionAt(id, s);
      assert.ok(at, `${label}: versionAt(${id}, ${s}) must exist`);
      assert.ok(deepEqual(at.payload, m.versions[s - 1]), `${label}: versionAt(${id}, ${s}) payload must be frozen as captured (history immutable)`);
    }
    assert.ok(deepEqual(stored.payload, m.current), `${label}: current payload of ${id} must equal latest model state`);
    if (m.snapshotContent) {
      const snap = store.readArtifactSnapshot(id);
      assert.ok(snap, `${label}: snapshot for ${id} must still exist`);
      assert.ok(deepEqual(snap.artifact, m.snapshotContent.artifact), `${label}: frozen snapshot for ${id} must NEVER change content`);
    }
  }
}

test("property: randomized operation sequences preserve all substrate invariants", () => {
  const SEEDS = [11, 42, 137, 2026, 777];
  for (const seed of SEEDS) {
    const rnd = mulberry32(seed);
    const { root, path } = fixture();
    try {
      const store = new ObjectStore(path);
      const model = { objects: {} };
      const ids = [];
      const OPS = 60;
      for (let step = 0; step < OPS; step++) {
        const pick = rnd();
        const label = `seed ${seed} step ${step}`;
        if (pick < 0.25 || ids.length === 0) {
          const payload = randPayload(rnd);
          const created = store.create({ kind: "cap_scenario", owner: "prop-owner", title: `t${step}`, payload });
          ids.push(created.object_id);
          model.objects[created.object_id] = {
            versions: [payload], current: payload, ownerToken: created.owner_token, readToken: created.read_token, snapshotContent: null,
          };
        } else if (pick < 0.5) {
          const id = ids[Math.floor(rnd() * ids.length)];
          const m = model.objects[id];
          const stored = store.get(id);
          const payload = randPayload(rnd);
          store.update(stored, { payload });
          m.versions.push(m.current);
          m.current = payload;
        } else if (pick < 0.65) {
          const id = ids[Math.floor(rnd() * ids.length)];
          const stored = store.get(id);
          const forked = store.fork(stored, "prop-owner");
          if (forked) {
            ids.push(forked.object_id);
            model.objects[forked.object_id] = {
              versions: [JSON.parse(JSON.stringify(model.objects[id].current))],
              current: JSON.parse(JSON.stringify(model.objects[id].current)),
              ownerToken: forked.owner_token, readToken: forked.read_token, snapshotContent: null,
            };
            model.objects[id].versions.push(JSON.parse(JSON.stringify(model.objects[id].current)));
          }
        } else if (pick < 0.8) {
          const id = ids[Math.floor(rnd() * ids.length)];
          const m = model.objects[id];
          const content = { artifact: { kind: "table", rows: [[rnd()]] }, evidence: [], captured_at: new Date().toISOString() };
          if (!m.snapshotContent) {
            store.writeArtifactSnapshot(id, content);
            m.snapshotContent = content;
            let threw = false;
            try {
              store.writeArtifactSnapshot(id, { artifact: { kind: "table", rows: [[-1]] }, evidence: [], captured_at: new Date().toISOString() });
            } catch {
              threw = true;
            }
            assert.ok(threw, `${label}: second snapshot write for ${id} must throw (write-once freeze)`);
          }
        } else {
          const id = ids[Math.floor(rnd() * ids.length)];
          const m = model.objects[id];
          const stored = store.get(id);
          assert.ok(store.verify(stored, m.ownerToken), `${label}: correct owner token must verify for ${id}`);
          assert.ok(!store.verify(stored, randomToken(rnd)), `${label}: garbage token must NEVER verify for ${id}`);
          assert.ok(!store.verify(stored, m.readToken), `${label}: read token must NEVER verify as owner token for ${id}`);
          const otherIds = ids.filter((x) => x !== id);
          if (otherIds.length) {
            const otherToken = model.objects[otherIds[Math.floor(rnd() * otherIds.length)]].ownerToken;
            assert.ok(!store.verify(stored, otherToken), `${label}: another object's owner token must NEVER verify for ${id}`);
          }
        }
        checkInvariants(store, model, `${label} post-op`);
      }
      for (const id of ids) {
        const m = model.objects[id];
        const stored = store.get(id);
        assert.equal(typeof stored.created_at, "string");
        assert.ok(stored.updated_at >= stored.created_at, `seed ${seed}: updated_at must be non-decreasing vs created_at for ${id}`);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test("property: kind validation rejects malformed payloads in any shape", () => {
  const rnd = mulberry32(99);
  const { root, path } = fixture();
  try {
    const store = new ObjectStore(path);
    const malformed = [
      null, undefined, {}, { team: 42 }, { team: "BOS" }, { season: "2026-27" },
      { team: "BOS", season: 7, moves: [] }, { team: "BOS", season: "2026-27", moves: "x" },
      { team: "BOS", season: "2026-27", moves: [null] },
      [], "cap_scenario", 42,
    ];
    for (const bad of malformed) {
      let threw = false;
      try {
        store.create({ kind: "cap_scenario", owner: "o", title: "t", payload: bad });
      } catch {
        threw = true;
      }
      assert.ok(threw, `malformed payload ${JSON.stringify(bad)} must be rejected`);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("property: fork independence — edits never leak across the fork boundary", () => {
  const rnd = mulberry32(1234);
  const { root, path } = fixture();
  try {
    const store = new ObjectStore(path);
    const original = randPayload(rnd);
    const created = store.create({ kind: "cap_scenario", owner: "o", title: "t", payload: original });
    const sourceSnapshot = JSON.parse(JSON.stringify(original));
    const forked = store.fork(store.get(created.object_id), "o");
    for (let i = 0; i < 10; i++) {
      const editedPayload = randPayload(rnd);
      store.update(store.get(created.object_id), { payload: editedPayload });
      const forkNow = store.get(forked.object_id);
      assert.ok(deepEqual(forkNow.payload, sourceSnapshot), `fork must stay frozen at fork-time payload after source edit ${i}`);
    }
    for (let i = 0; i < 5; i++) {
      const editedPayload = randPayload(rnd);
      store.update(store.get(forked.object_id), { payload: editedPayload });
      const sourceNow = store.get(created.object_id);
      assert.ok(!deepEqual(sourceNow.payload, editedPayload), `source must never adopt fork edits`);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
