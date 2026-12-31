import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const [resources, cache] = process.argv.slice(2);
const root = mkdtempSync(join(cache, "saved-work-"));
const bundled = join(resources, "backend/analyst");
const load = name => import(pathToFileURL(join(bundled, "dist", name + ".js")));
const { WorkspaceStore } = await load("catalog-stores");
const { IntegrationStore } = await load("integration-store");
const { ObjectStore } = await load("object-store");
const helper = (...args) => JSON.parse(execFileSync(process.execPath, [join(bundled, "saved-work.mjs"), ...args], {
  env: { PATH: "/usr/bin:/bin" }, cwd: root, stdio: ["ignore", "pipe", "pipe"],
}));
const stores = dir => ({
  projects: new WorkspaceStore(join(dir, "workspaces.sqlite3")),
  sources: new IntegrationStore(join(dir, "sources.sqlite3")),
  objects: new ObjectStore(join(dir, "objects.sqlite3")),
});
const origin = join(root, "source");
mkdirSync(origin);
const source = stores(origin);
const client = randomUUID(), owner = "anon:" + client;
const { workspace, token } = source.projects.create("Roster", owner);
const project_id = workspace.id;
const imported = source.sources.save(owner, {
  kind: "csv", project_id, url: null, title: "Rotation", selection: "",
  columns: ["name", "grade"], rows: [{ name: "A", grade: 86.7 }],
});
source.sources.save(owner, { ...imported, rows: [{ name: "B", grade: 77.2 }] }, imported);
const film = source.sources.save(owner, {
  kind: "film", project_id, url: null, title: "Cut", selection: "00:37",
  columns: ["timecode", "notes", "file_name", "file_modified", "file_size"],
  rows: [{ timecode: "00:37", notes: "Weak side", file_name: "scrimmage.mov", file_size: 320, file_modified: 100 }],
});
const table = "src_" + imported.id + "_v1";
const cell = { id: "score", kind: "sql", source: "SELECT grade FROM " + table,
  result: { columns: ["grade"], rows: [[86.7]], tables: [table] }, dashboard: { title: "Grade", display: "metric" } };
const make = (kind, title, payload, client = owner) => source.objects.create({ kind, title, payload, owner: client });
const note = make("notebook", "Original", { cells: [cell] });
const current = source.objects.update(source.objects.get(note.object_id), { title: "Revised", pinned: true });
const chart = make("artifact_ref", "Chart", { owner, thread: "review", run_id: "run-fixture", artifact_index: 0 });
source.objects.writeArtifactSnapshot(chart.object_id, {
  artifact: { kind: "table", title: "Rating", columns: [{ key: "grade", label: "Grade" }], rows: [[86.7]],
    sources: [{ ref: "result", rows: [0], columns: ["grade"] }],
    provenance: { capability: "query_project_source", origin: "undeclared" } },
  evidence: [{ ref: "result", tool: "query_project_source", rows: [{ grade: 86.7 }] }],
  captured_at: current.created_at,
});
const board = make("board", "Rotation", { season: "2025-26", rows: [{ player_id: 1 }],
  columns: [{ metric_id: "pts" }], pins: [{ kind: "artifact_ref", object_id: chart.object_id }] });
function frozen(kind, payload) {
  const object_id = "pin-" + randomUUID();
  return { kind: "pin", object_id, captured: { object_id, kind, title: "Scenario", captured_at: current.created_at, payload } };
}
const cap = { team: "BOS", season: "2025-26", moves: [{ kind: "waive", player: "Example" }] };
const trade = { season: "2025-26", legs: [{ from: "DAL", to: "NYK", players: ["Example"], picks: [] }] };
const initialReport = { sections: [
  { kind: "pin", object_id: chart.object_id },
  frozen("cap_scenario", { ...cap, pay_after: 170000000 }),
  frozen("trade_scenario", { ...trade, verdict: false, issues: ["Synthetic rule"], tpes: [{ team: "NYK", amount: 3200000 }],
    provenance: { origin: "warehouse", liveSources: [], season: trade.season, capability: "get_trade_legality", asOf: "2025-12-31" } }),
] };
const report = make("report", "Summary", initialReport);
const revisedReport = { sections: [
  frozen("cap_scenario", { ...cap, pay_after: null }),
  frozen("trade_scenario", { ...trade, verdict: null, issues: [] }),
  frozen("trade_scenario", trade),
] };
source.objects.update(source.objects.get(report.object_id), { payload: revisedReport });
const grant = make("thread_grant", "Private access", { owner, thread: "private-chat", granted_before: current.created_at });
source.projects.update(workspace, { add_object_ids: [note.object_id, chart.object_id, board.object_id, report.object_id, grant.object_id],
  add_thread_ids: ["private-chat"], add_brief_ids: ["private-brief"] });
const stranger = "anon:" + randomUUID();
source.projects.create("Foreign project", stranger);
make("notebook", "Foreign notebook", { cells: [] }, stranger);
source.sources.save(stranger, { ...imported, title: "Foreign source" });
const deleted = source.projects.create("Old project", owner).workspace;
source.sources.save(owner, { ...imported, title: "private-orphan", project_id: deleted.id });
source.projects.delete(deleted.id);
for (const name of ["profile.json", "state.duckdb", "warehouse.duckdb", "evidence-cache.sqlite3", "conversations.sqlite3", "scrimmage.mov"]) {
  writeFileSync(join(origin, name), "private-fixture");
}

const archive = join(root, "work.dimework");
const summary = helper("export", archive, origin, client);
assert.deepEqual(helper("inspect", archive), summary);
assert.equal(statSync(archive).mode & 0o077, 0);
assert.deepEqual([summary.projects, summary.items, summary.versions, summary.sources, summary.sourceVersions,
  summary.notebooks, summary.dashboards, summary.boards, summary.reports], [1, 4, 6, 2, 3, 1, 1, 1, 1]);
const text = readFileSync(archive, "utf8");
for (const secret of [client, token, workspace.owner_token_hash, note.owner_token, current.read_token, current.owner_token_hash,
  grant.object_id, "private-", "Foreign", "owner_token", "read_token"]) assert.ok(!text.includes(secret));

const target = join(root, "restored"), fresh = randomUUID(), next = "anon:" + fresh;
const restore = () => helper("import", archive, target, fresh, summary.digest);
writeFileSync(archive, text + "\n");
assert.throws(restore, { status: 5 });
assert.ok(!existsSync(target));
writeFileSync(archive, text);
assert.deepEqual(restore(), summary);
assert.throws(restore, "an existing workspace can never be overwritten");
const recovered = stores(target);
assert.deepEqual(recovered.projects.list(next)[0].member_object_ids, [note.object_id, chart.object_id, board.object_id, report.object_id]);
assert.deepEqual(recovered.projects.list(owner), []);
assert.deepEqual(recovered.sources.get(next, imported.id, 1).rows, imported.rows);
assert.equal(recovered.sources.get(next, imported.id).revision, 2);
assert.deepEqual(recovered.sources.get(next, film.id), film);
const copy = recovered.objects.get(note.object_id);
assert.deepEqual(copy.payload, current.payload);
assert.equal(copy.pinned, 1);
assert.equal(copy.revision, 2);
assert.deepEqual(recovered.objects.readArtifactSnapshot(chart.object_id), source.objects.readArtifactSnapshot(chart.object_id));
assert.deepEqual(recovered.objects.get(report.object_id).payload, revisedReport);
assert.deepEqual(recovered.objects.versionAt(report.object_id, 1).payload, initialReport);
assert.equal(recovered.objects.get(chart.object_id).payload.owner, next);
assert.equal(recovered.objects.getByReadToken(current.read_token), undefined);
assert.ok(!recovered.objects.verify(copy, note.owner_token));
assert.equal(recovered.objects.restore(copy, 1, 2).title, "Original");
assert.equal(source.objects.get(note.object_id).title, "Revised");

const bad = join(root, "invalid.dimework");
const savedReport = data => data.items.find(item => item.kind === "report");
const priorTrade = data => savedReport(data).versions[0].payload.sections[2].captured.payload;
const currentCap = data => savedReport(data).payload.sections[0].captured.payload;
for (const change of [
  data => { data.version = 99; },
  data => { data.projects[0].updated_at = "invalid"; },
  data => { data.sources[0].project_id = deleted.id; },
  data => { data.items[0].object_id = "../escape"; },
  data => { data.items[0].versions[0].payload.owner_token = "secret"; },
  data => { data.sources[0].url = "https://example.invalid/?access_token=private"; },
  data => { data.sources[0].rows[0].unexpected = 1; },
  data => { data.sources.find(source => source.kind === "film").rows[0].file_name = "../private.mov"; },
  data => { delete data.items.find(item => item.kind === "artifact_ref").snapshot; },
  data => { data.items.find(item => item.kind === "artifact_ref").snapshot.artifact.columns = []; },
  data => { data.items.find(item => item.kind === "notebook").payload.cells[0].kind = "script"; },
  data => { currentCap(data).pay_after = "170000000"; },
  data => { currentCap(data).moves = []; },
  data => { priorTrade(data).verdict = "false"; },
  data => { priorTrade(data).issues = [{}]; },
  data => { priorTrade(data).provenance.capability = "unknown"; },
  data => { priorTrade(data).provenance.extra = true; },
  data => { delete priorTrade(data).legs; },
  // A report can preserve an evaluation. Editable objects cannot supply their own results.
  data => Object.assign(savedReport(data), { kind: "trade_scenario", payload: priorTrade(data), versions: [] }),
  data => Object.assign(savedReport(data), { kind: "cap_scenario", payload: currentCap(data), versions: [] }),
]) {
  const data = JSON.parse(text);
  change(data);
  writeFileSync(bad, JSON.stringify(data));
  assert.throws(() => helper("inspect", bad), { status: 2 });
}
const link = join(root, "symlink.dimework");
symlinkSync(archive, link);
assert.throws(() => helper("inspect", link));
console.log("Saved work round trip, revision restore, capability isolation and invalid file checks passed.");
