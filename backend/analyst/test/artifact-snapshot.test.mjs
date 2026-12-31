import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAnalyst } from "../dist/analyst.js";
import { artifactEvidence } from "../dist/artifact-snapshot.js";
import { createProductServer } from "../dist/http.js";
import { resolveSharedArtifact } from "../dist/http-shared-objects.js";
import { ObjectStore } from "../dist/object-store.js";
import { resolvePlayerCard } from "../dist/player-card.js";
import { ProjectSession } from "../dist/project-session.js";
import { sourceResult } from "../dist/python-tools.js";
import { auditAnswerNumbers } from "../dist/verify-answer.js";

const owner = "anon:research";
const ref = "selected";
const rows = [
    { player: "Private player", pts: 90, ast: 3, note: "reserve", medical: "Private diagnosis" },
    { player: "A", pts: 0, ast: 77, note: "Private opinion", medical: "Private contract" }
];
const meta = { sql: "SELECT 'Private literal'", columns: ["medical"] };
const selector = { ref, rows: [1], columns: ["player", "pts"] };
const table = { kind: "table", title: "Scoring", columns: [{ key: "player", label: "Player" }, { key: "pts", label: "PTS", numeric: true }],
    rows: [["A", 0]], sources: [selector], provenance: { capability: "query_project_source", origin: "undeclared", sql: meta.sql } };
const payload = { owner, run_id: "run-one", thread: "thread", artifact_index: 0 };

function record(tool = "read_project_work") {
    return { ref, tool, callId: "read", args: { sql: meta.sql },
        response: { content: [{ type: "text", text: JSON.stringify({ rows, meta }) }] } };
}

function legacy(artifact = table, picked = [rows[1]]) {
    return { artifact, evidence: [{ ref, tool: "query_project_source", rows: picked, meta }], captured_at: "2026-12-29" };
}

function fixture(t) {
    const root = mkdtempSync(join(tmpdir(), "dime-snapshot-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const objects = new ObjectStore(join(root, "objects.sqlite"));
    const { object_id } = objects.create({ owner, title: "Scoring", kind: "artifact_ref", payload });
    const dir = join(root, "artifact-snapshots");
    mkdirSync(dir);
    const path = id => join(dir, id + ".json");
    writeFileSync(path(object_id), JSON.stringify(legacy()));
    return { root, objects, object_id, path };
}

function check(snapshot) {
    assert.doesNotMatch(JSON.stringify(snapshot), /Private|medical/);
    assert.deepEqual(snapshot.evidence, [{ ref, tool: "query_project_source", rows: [{ player: "A", pts: 0 }] }]);
}

test("project evidence follows each selector exactly and warehouse evidence is unchanged", () => {
    const artifact = { ...table, sources: [selector, { ref, rows: [0], columns: ["ast"] }] };
    for (const tool of ["read_project_work", "query_project_source"]) {
        const source = record(tool);
        assert.deepEqual(artifactEvidence(artifact, [source]), [
            { ref, tool, rows: [{ player: "A", pts: 0 }] }, { ref, tool, rows: [{ ast: 3 }] }
        ]);
        assert.deepEqual(sourceResult(source).structuredContent.result.rows, rows);
    }
    assert.deepEqual(artifactEvidence(table, [record("sql_exec")]), [{ ref, tool: "sql_exec", meta, rows: [rows[1]] }]);
    assert.deepEqual(artifactEvidence(table, []), [{ ref, missing: true }]);
});

test("snapshot privacy leaves the source available for metric-specific verification", () => {
    for (const tool of ["read_project_work", "query_project_source"]) {
        const source = record(tool);
        source.response.structuredContent = { rows: [{ player: "Luka Doncic", pts: 33.9, reb: 8.1 }] };
        const evidence = artifactEvidence({ sources: [{ ref, rows: [0], columns: ["player", "reb"] }] }, [source]);
        assert.deepEqual(evidence[0].rows, [{ player: "Luka Doncic", reb: 8.1 }]);
        const audit = text => auditAnswerNumbers({ blocks: [{ text }], artifacts: [] }, [source]).unsupported.map(item => item.raw);
        assert.deepEqual(audit("Luka Doncic scored 33.9 points per game this season."), []);
        assert.deepEqual(audit("Luka Doncic grabbed 33.9 rebounds per game this season."), ["33.9"]);
    }
});

test("historical evidence is already in selector order and mismatched entries disclose no cells", t => {
    const { objects, path, object_id } = fixture(t);
    const artifact = { ...table, sources: [{ ref, rows: [1, 0, 1], columns: ["pts"] }, { ref, rows: [0], columns: ["ast"] }] };
    const capture = legacy(artifact, [rows[1], rows[0], rows[1]]);
    capture.evidence.push(legacy(table, [rows[0]]).evidence[0]);
    const replay = () => {
        writeFileSync(path(object_id), JSON.stringify(capture));
        return objects.readArtifactSnapshot(object_id).evidence.map(entry => entry.rows);
    };
    assert.deepEqual(replay(), [[{ pts: 0 }, { pts: 90 }, { pts: 0 }], [{ ast: 3 }]]);
    capture.evidence[0].rows.pop();
    capture.evidence[1].ref = "other";
    assert.deepEqual(replay(), [[], []]);
});

test("broad or partial project refs do not authorize raw rows", () => {
    for (const source of [{ ref }, { ref, rows: [1] }, { ref, columns: ["pts"] }]) {
        const evidence = artifactEvidence({ ...table, sources: [source] }, [record()]);
        assert.deepEqual(evidence, [{ ref, tool: "read_project_work", rows: [] }]);
    }
});

test("generated cards combine columns only on the same row and replay preselected historical rows in capture order", t => {
    const { objects, path, object_id } = fixture(t);
    const source = record("query_project_source");
    const card = resolvePlayerCard({
        kind: "player_card", title: "Scoring", ref, row: 1, nameColumn: "player",
        metrics: [{ column: "pts", label: "PTS" }], sections: [
            { ref, row: 0, label: "Reserve", metrics: [{ column: "ast", label: "AST" }] },
            { ref, row: 0, label: "Role", fields: [{ column: "note", label: "Role" }] }
        ]
    }, () => source);
    const expected = [{ ref, tool: source.tool, rows: [{ player: "A", pts: 0 }, { ast: 3, note: "reserve" }] }];
    assert.deepEqual(artifactEvidence(card, [source]), expected);
    writeFileSync(path(object_id), JSON.stringify(legacy(card, [rows[1], rows[0]])));
    const snapshot = objects.readArtifactSnapshot(object_id);
    assert.deepEqual(snapshot.evidence, expected);
    assert.doesNotMatch(JSON.stringify(snapshot), /Private|medical/);
});

test("live fallback redacts project SQL and unselected values without changing the private run", () => {
    const source = record("query_project_source");
    const store = { readSources: () => ({ submission: { artifacts: [table] }, sources: [source] }) };
    check(resolveSharedArtifact(store, payload));
    assert.equal(table.provenance.sql, meta.sql);
    assert.equal(source.args.sql, meta.sql);
    const warehouse = { capability: "sql_exec", origin: "warehouse", sql: "SELECT pts FROM box_scores" };
    const combined = { ...table, provenance: { origin: "mixed", evidence: [{ provenance: warehouse }, { provenance: table.provenance }] } };
    const mixed = resolveSharedArtifact({ readSources: () => ({ submission: { artifacts: [combined] }, sources: [source] }) }, payload);
    check(mixed);
    assert.deepEqual(mixed.artifact.provenance.evidence[0].provenance, warehouse);
});

test("stored, historical and forked artifacts and frozen reports keep only selected project cells", async t => {
    const { objects, path, object_id } = fixture(t);
    const session = new ProjectSession(owner, "project", "run", { objects, workspaces: { get: () => ({ owner }) } });
    const read = async id => (await session.read({ kind: "object", id })).payload;
    check(await read(object_id));
    const fresh = objects.create({ owner, title: "Fresh", kind: "artifact_ref", payload });
    objects.writeArtifactSnapshot(fresh.object_id, legacy());
    check(JSON.parse(readFileSync(path(fresh.object_id), "utf8")));
    const fork = objects.create({ owner, title: "Fork", kind: "artifact_ref", payload });
    assert.ok(objects.copyArtifactSnapshot(object_id, fork.object_id));
    check(JSON.parse(readFileSync(path(fork.object_id), "utf8")));
    const captured = { object_id, title: "Scoring", kind: "artifact_ref", captured_at: "2026-12-29", payload: legacy() };
    const report = objects.create({ owner, title: "Recap", kind: "report", payload: { sections: [{ kind: "pin", object_id, captured }] } });
    const from = data => data.sections[0].captured.payload;
    check(from(await read(report.object_id)));
    check(from(objects.versionAt(report.object_id, 1).payload));
    check(from(objects.resolveReportLive(objects.get(report.object_id))));
});

test("public token reads project only the selected cells from a legacy snapshot and a pinned report", async t => {
    const { objects, root, object_id } = fixture(t);
    const env = { ...process.env, DIME_OBJECT_STORE: objects.path, DIME_CONVERSATION_STORE: join(root, "chat.sqlite"),
        DIME_WORKSPACE_STORE: join(root, "workspaces.sqlite"), DIME_PROJECT_STORE: join(root, "projects.sqlite") };
    const analyst = createAnalyst({ env, resolveModel: () => { throw new Error("Unexpected provider"); } });
    const server = createProductServer({ env, data: { close: async () => {} }, analyst, manifest: {} });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    t.after(() => server.close());
    const share = async id => {
        const response = await fetch(`http://127.0.0.1:${server.address().port}/s/${objects.get(id).read_token}`);
        assert.equal(response.status, 200);
        return response.json();
    };
    check(await share(object_id));
    const report = objects.create({ owner, title: "Recap", kind: "report", payload: { sections: [{ kind: "pin", object_id }] } });
    objects.pinShare(objects.get(report.object_id));
    check((await share(report.object_id)).payload.sections[0].captured.payload);
});
