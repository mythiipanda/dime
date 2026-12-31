import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ObjectStore } from "./dist/object-store.js";
import { createCompileReportTool } from "./dist/compile-tool.js";

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "dime-compile-"));
  return { root, path: join(root, "objects.sqlite") };
}

function makeSourceRecord(ref, { rows = [], isError = false, error } = {}) {
  const result = error !== undefined ? { rows, error } : { rows };
  return {
    ref,
    callId: "call-" + ref,
    tool: "sql_exec",
    response: {
      content: [{ type: "text", text: JSON.stringify(result) }],
      structuredContent: result,
      isError,
    },
  };
}

const identity = { owner: "anon:user", thread: "thread-1" };
const runArtifacts = {
  "run-1": [{ kind: "table", title: "Leaders table", columns: [], rows: [] }],
  "run-2": [{ kind: "memo", title: "Cap memo", sections: [] }, { kind: "chart", title: "Trend", series: [] }],
};

function makeTool(store, sources = []) {
  return createCompileReportTool(
    () => identity,
    store,
    (id, runId) => id.owner === identity.owner && id.thread === identity.thread ? (runArtifacts[runId] ?? null) : null,
    () => sources,
    "who led the league"
  );
}

async function callCompile(tool, args) {
  const result = await tool.execute("call-1", args);
  return result.content[0].text;
}

test("compile mints a report with authored text sections and artifact pins", async () => {
  const { root, path } = fixture();
  try {
    const store = new ObjectStore(path);
    const tool = makeTool(store, [makeSourceRecord("s1", { rows: [{ pts: 33.9 }] })]);
    const text = await callCompile(tool, {
      title: "Scoring brief",
      intro: "Weekly look.",
      sections: [
        { kind: "text", heading: "Context", body: "Luka averaged 33.9 points." },
        { kind: "artifact", run_id: "run-1", artifact_index: 0, note: "the board" },
      ],
    });
    assert.match(text, /Report draft compiled/);
    const objectId = text.match(/object (obj-[a-f0-9]+)/)[1];
    const report = store.get(objectId);
    assert.equal(report.kind, "report");
    const sections = report.payload.sections;
    assert.equal(sections.length, 2);
    assert.equal(sections[0].kind, "text");
    assert.equal(sections[0].authored, "agent", "agent authorship is structural");
    assert.equal(sections[1].kind, "pin");
    const pinTarget = store.get(sections[1].object_id);
    assert.equal(pinTarget.kind, "artifact_ref");
    assert.equal(pinTarget.payload.run_id, "run-1");
    assert.equal(pinTarget.payload.artifact_index, 0);
    assert.equal(pinTarget.payload.thread, "thread-1");
    assert.equal(pinTarget.title, "Leaders table");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("compiled report pins retain only the artifact and its selected evidence after the run is gone", async () => {
  const { root, path } = fixture();
  try {
    const store = new ObjectStore(path);
    const artifact = {
      kind: "table", title: "Fictional leaders", columns: [{ key: "pts", label: "Points" }],
      rows: [[24.6]], sources: [{ ref: "leaders", rows: [1] }],
    };
    const sources = [makeSourceRecord("leaders", { rows: [{ pts: 0 }, { player: "Alex Example", pts: 24.6 }] })];
    const tool = createCompileReportTool(() => identity, store, () => [artifact], () => sources);
    const result = await tool.execute("case", {
      title: "Scoring brief",
      sections: [{ kind: "artifact", run_id: "private-run", artifact_index: 0, note: "Selected evidence" }],
    });
    const report = store.get(result.details.object_id);
    const expected = { artifact, evidence: [{ ref: "leaders", tool: "sql_exec", rows: [{ player: "Alex Example", pts: 24.6 }] }] };
    assert.deepEqual(store.resolveReportLive(report).sections[0].captured.payload, expected);
    const reopened = new ObjectStore(path);
    const captured = reopened.versionAt(report.object_id, reopened.pinShare(report)).payload.sections[0];
    assert.equal(captured.note, "Selected evidence");
    assert.deepEqual(captured.captured.payload, expected);
    assert.doesNotMatch(JSON.stringify(captured), /private-run|thread-1|anon:user/);
    const fork = reopened.fork(report, "reader");
    const copy = reopened.get(fork.object_id);
    assert.deepEqual(reopened.resolveReportLive(copy).sections[0].captured.payload, expected);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("legacy artifact pins use the immutable target only and reject shares when the source is lost", () => {
  const { root, path } = fixture();
  try {
    const owner = identity.owner;
    const artifact = { kind: "memo", title: "Original memo", text: "A fictional result." };
    const payload = { run_id: "private-run", thread: identity.thread, owner, artifact_index: 0 };
    const store = new ObjectStore(path, ref => {
      assert.deepEqual(ref, payload);
      return { artifact, evidence: [] };
    });
    const { object_id } = store.create({ kind: "artifact_ref", title: artifact.title, owner, payload });
    const pin = { kind: "pin", object_id };
    const live = store.get(store.create({ kind: "report", owner, title: "Brief", payload: { sections: [pin] } }).object_id);
    assert.deepEqual(store.resolveReportLive(live).sections[0].captured.payload.artifact, artifact);
    const lost = new ObjectStore(path);
    assert.equal(lost.resolveReportLive(live).sections[0].status, "missing");
    assert.throws(() => lost.pinShare(live), /artifact .*unavailable/);
    const legacy = { ...pin, captured: { kind: "artifact_ref", object_id, title: artifact.title, captured_at: live.created_at, payload } };
    const old = { ...live, payload: { sections: [legacy] } };
    assert.deepEqual(store.resolveReportLive(old).sections[0].captured.payload, { artifact, evidence: [] });
    const forged = store.resolveReportLive({ ...old, owner: "anon:someone-else" });
    assert.deepEqual(forged.sections[0].captured.payload, { artifact: null, evidence: [], unavailable: true });
    assert.doesNotMatch(JSON.stringify(forged), /private-run|thread-1|anon:user/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("compile rejects artifact references that do not resolve in the thread", async () => {
  const { root, path } = fixture();
  try {
    const store = new ObjectStore(path);
    const tool = makeTool(store);
    const text = await callCompile(tool, {
      title: "Bad refs",
      sections: [
        { kind: "artifact", run_id: "run-nope", artifact_index: 0 },
        { kind: "artifact", run_id: "run-1", artifact_index: 7 },
      ],
    });
    assert.match(text, /Compile rejected/);
    assert.match(text, /run-nope#0/);
    assert.match(text, /run-1#7/);
    assert.equal(store.list("anon:user").length, 0, "rejection mints nothing");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("compile rejects narrative figures that trace to no tool output", async () => {
  const { root, path } = fixture();
  try {
    const store = new ObjectStore(path);
    const tool = makeTool(store, [makeSourceRecord("s1", { rows: [{ pts: 33.9 }] })]);
    const text = await callCompile(tool, {
      title: "Ungrounded",
      sections: [
        { kind: "text", body: "He averaged 33.9 points but the team scored 128.4 per game overall in total." },
      ],
    });
    assert.match(text, /Compile rejected/);
    assert.match(text, /trace to no tool output/);
    assert.equal(store.list("anon:user").length, 0, "rejection mints nothing");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("grounded narrative passes the honesty audit", async () => {
  const { root, path } = fixture();
  try {
    const store = new ObjectStore(path);
    const tool = makeTool(store, [makeSourceRecord("s1", { rows: [{ pts: 33.9, gp: 76 }] })]);
    const text = await callCompile(tool, {
      title: "Grounded",
      sections: [{ kind: "text", body: "33.9 points over 76 games." }],
    });
    assert.match(text, /Report draft compiled/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("compile without identity reports honest unavailability", async () => {
  const { root, path } = fixture();
  try {
    const store = new ObjectStore(path);
    const tool = createCompileReportTool(() => undefined, store, () => null, () => [], undefined);
    const text = await callCompile(tool, { title: "x", sections: [{ kind: "text", body: "no figures here" }] });
    assert.match(text, /unavailable/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("authored marker survives payload validation in the store", async () => {
  const { root, path } = fixture();
  try {
    const store = new ObjectStore(path);
    const tool = makeTool(store);
    const text = await callCompile(tool, {
      title: "Marker check",
      sections: [{ kind: "text", body: "plain prose, no numbers at all." }],
    });
    const objectId = text.match(/object (obj-[a-f0-9]+)/)[1];
    const stored = store.get(objectId);
    assert.equal(stored.payload.sections[0].authored, "agent");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("onCompiled fires on successful mint and stays silent on rejection", async () => {
  const { root, path } = fixture();
  try {
    const store = new ObjectStore(path);
    const calls = [];
    const tool = createCompileReportTool(
      () => identity,
      store,
      (id, runId) => id.owner === identity.owner && id.thread === identity.thread ? (runArtifacts[runId] ?? null) : null,
      () => [makeSourceRecord("s1", { rows: [{ pts: 33.9 }] })],
      "who led the league",
      (compiled) => calls.push(compiled)
    );
    await callCompile(tool, {
      title: "Scoring brief",
      sections: [{ kind: "text", body: "Luka averaged 33.9 points." }],
    });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].title, "Scoring brief");
    assert.ok(calls[0].object_id.startsWith("obj-"));
    assert.equal(typeof calls[0].owner_token, "string");
    assert.ok(calls[0].owner_token.length >= 32, "the composer capability rides the callback");
    await callCompile(tool, {
      title: "Bad refs",
      sections: [{ kind: "artifact", run_id: "run-9", artifact_index: 0 }],
    });
    assert.equal(calls.length, 1, "rejections never mint, so the callback never fires");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("pinless compile rejects with guidance when the thread has pinnable artifacts", async () => {
  const { root, path } = fixture();
  const store = new ObjectStore(path);
  try {
    const tool = createCompileReportTool(
      () => identity,
      store,
      (id, runId) => (runArtifacts[runId] ?? null),
      () => [],
      "who led the league",
      undefined,
      () => [{ run_id: "run-1", artifact_index: 0, title: "Leaders table" }]
    );
    const text = await callCompile(tool, {
      title: "Narrative only",
      sections: [{ kind: "text", body: "Just prose about the analysis." }],
    });
    assert.match(text, /Compile rejected — no artifact pins/);
    assert.match(text, /run-1#0/);
  } finally {
    store.close?.();
    rmSync(root, { recursive: true, force: true });
  }
});

test("pinless compile stands when the thread produced no artifacts", async () => {
  const { root, path } = fixture();
  const store = new ObjectStore(path);
  try {
    const tool = createCompileReportTool(
      () => identity,
      store,
      () => null,
      () => [],
      "a pure narrative ask",
      undefined,
      () => []
    );
    const text = await callCompile(tool, {
      title: "Pure narrative brief",
      sections: [{ kind: "text", body: "Prose with no figures." }],
    });
    assert.match(text, /compiled|report|obj-/i);
  } finally {
    store.close?.();
    rmSync(root, { recursive: true, force: true });
  }
});
