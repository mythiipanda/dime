// Bundled next to the analyst's dist directory. No server, network or provider access.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Type } from "typebox";
import { Value } from "typebox/value";
import { validateAnswerArtifact } from "./dist/artifact-schemas.js";
import { artifactSnapshot, projectReportPayload } from "./dist/artifact-snapshot.js";
import { WorkspaceStore } from "./dist/catalog-stores.js";
import { tableData } from "./dist/integration-files.js";
import { linkId, safeLink } from "./dist/integration-remote.js";
import { integrationRequestSchema } from "./dist/integration-schema.js";
import { IntegrationStore, serializeSourceRows } from "./dist/integration-store.js";
import { capScenarioPayloadSchema, tradeScenarioPayloadSchema } from "./dist/object-payloads.js";
import { ObjectStore, validateObjectPayload } from "./dist/object-store.js";
import { openProductDatabase } from "./dist/product-store.js";

const maxBytes = 64 * 1024 * 1024;
const hash = data => createHash("sha256").update(data).digest("hex");
const object = fields => Type.Object(fields, { additionalProperties: false });
const text = maxLength => Type.String({ maxLength });
const choice = names => Type.Union(names.split(" ").map(value => Type.Literal(value)));
const id = Type.String({ pattern: "^[a-f0-9]{32}$" });
const itemID = Type.String({ pattern: "^obj-[a-f0-9]{32}$" });
const positive = Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER });
const nullable = schema => Type.Union([schema, Type.Null()]);
// captureBoardPin freezes evaluation results in reports. Editable scenarios only store the construction.
const capturedCap = object({
  ...capScenarioPayloadSchema.properties,
  pay_after: Type.Optional(nullable(Type.Number())),
});
const capturedTrade = object({
  ...tradeScenarioPayloadSchema.properties,
  verdict: Type.Optional(nullable(Type.Boolean())),
  issues: Type.Optional(Type.Array(Type.String())),
  provenance: Type.Optional(object({
    origin: Type.Literal("warehouse"), liveSources: Type.Tuple([]),
    season: tradeScenarioPayloadSchema.properties.season, capability: choice("get_trade_check get_trade_legality"),
    asOf: Type.Optional(text(40)),
  })),
});
const times = { created_at: text(40), updated_at: text(40) };
const version = object({
  seq: positive, revision: nullable(positive), restored_from_seq: nullable(positive),
  title: text(256), payload: Type.Unknown(), captured_at: text(40),
  trigger: choice("create edit share checkpoint fork migration restore"), actor: choice("user agent system"),
});
const document = object({
  format: Type.Literal("dime.saved-work"), version: Type.Literal(1), created: positive,
  projects: Type.Array(object({ id, name: text(256), member_object_ids: Type.Array(itemID), ...times })),
  sources: Type.Array(object({
    id, project_id: id, title: text(160), revision: positive, ...times,
    kind: choice("csv tsv xlsx md txt pdf note film drive sheets notion slack"),
    selection: text(512), url: nullable(text(2048)), row_count: positive,
    columns: Type.Array(text(80), { minItems: 1, maxItems: 50 }),
    rows: Type.Array(Type.Unknown(), { minItems: 1, maxItems: 1000 }),
  })),
  items: Type.Array(object({
    object_id: itemID, kind: text(40), title: text(256), payload: Type.Unknown(), ...times,
    revision: positive, pinned: Type.Boolean(), archived: Type.Boolean(),
    parent_id: nullable(itemID), root_id: nullable(itemID), forked_from_version: nullable(positive),
    versions: Type.Array(version), snapshot: Type.Optional(object({
      artifact: Type.Unknown(), evidence: Type.Array(Type.Unknown()), captured_at: text(40),
    })),
  })),
});

function check(condition, status = 2) {
  if (!condition) throw Object.assign(new Error("Invalid saved work"), { exitStatus: status });
}

function safeFields(value, depth = 0) {
  check(depth < 48);
  if (!value || typeof value !== "object") return;
  for (const key of Object.keys(value)) {
    check(!/^(?:__proto__|constructor|prototype|(?:owner|read|access|refresh|session)_?token(?:_hash)?|api[_-]?key|cookie|authorization|password|secret)$/i.test(key));
    safeFields(value[key], depth + 1);
  }
}

const kinds = JSON.parse(readFileSync(new URL("artifact-catalog.json", import.meta.url))).modelKinds;
function checkSnapshot(value) {
  // The host attaches provenance after validating the submitted artifact.
  const { provenance, source, ...artifact } = value.artifact;
  check(Object.hasOwn(kinds, artifact.kind) && Array.isArray(value.evidence));
  check(source === undefined || typeof source === "string");
  check(provenance === undefined || (provenance && typeof provenance === "object" && !Array.isArray(provenance)));
  validateAnswerArtifact(artifact, 0);
}

function checkedPayload(kind, payload, owner) {
  check(kind !== "thread_grant");
  if (kind === "artifact_ref") {
    check(!Object.hasOwn(payload, "owner"));
    payload = { ...payload, owner };
  }
  check(validateObjectPayload(kind, payload) === null);
  if (kind === "report") {
    for (const { captured } of payload.sections) {
      if (!captured) continue;
      if (captured.kind === "artifact_ref") {
        if (!captured.payload.unavailable) checkSnapshot(captured.payload);
      } else if (captured.kind === "cap_scenario") {
        check(Value.Check(capturedCap, captured.payload));
      } else if (captured.kind === "trade_scenario") {
        check(Value.Check(capturedTrade, captured.payload));
      } else {
        checkedPayload(captured.kind, captured.payload, owner);
      }
    }
  }
  return JSON.stringify(payload);
}

function validate(data) {
  safeFields(data);
  check(Value.Check(document, data) && Number.isFinite(new Date(data.created).getTime()));
  const projects = new Set(data.projects.map(p => p.id));
  const objects = new Set(data.items.map(item => item.object_id));
  check(projects.size === data.projects.length && objects.size === data.items.length);
  for (const rows of [data.projects, data.sources, data.items]) {
    for (const row of rows) check(Number.isFinite(Date.parse(row.created_at)) && Number.isFinite(Date.parse(row.updated_at)));
  }
  for (const project of data.projects) {
    check(project.name.trim() && project.member_object_ids.every(id => objects.has(id)));
  }
  const latest = new Map();
  for (const source of data.sources) {
    const { kind, id, project_id, revision, rows, columns, url } = source;
    check(projects.has(project_id) && source.title.trim() && source.row_count === rows.length);
    check((latest.get(id)?.revision ?? 0) + 1 === revision && (latest.get(id)?.project_id ?? project_id) === project_id);
    latest.set(id, source);
    if (url !== null) safeLink(url);
    if (["sheets", "drive", "notion", "slack"].includes(kind)) linkId(kind, url);
    if (kind === "film" || kind === "note") {
      check(rows.length === 1 && !Object.hasOwn(rows[0], "kind") && !Object.hasOwn(rows[0], "url"));
      check(kind !== "film" || source.selection === rows[0].timecode);
      check(Value.Check(integrationRequestSchema, {
        action: "import", project_id, title: source.title, source: { kind, ...rows[0], ...(url ? { url } : {}) },
      }));
    }
    if (columns.length === 1 && columns[0] === "notes" && rows.length === 1) {
      check(typeof rows[0].notes === "string" && rows[0].notes.length <= 32000 && Object.keys(rows[0]).length === 1);
    } else {
      tableData([columns, ...rows.map(row => {
        check(Object.keys(row).length === columns.length && columns.every(key => Object.hasOwn(row, key)));
        return columns.map(key => row[key]);
      })], source.selection);
    }
    serializeSourceRows(rows);
  }
  for (const item of data.items) {
    checkedPayload(item.kind, item.payload, "anon:validation");
    let sequence = 0;
    for (const entry of item.versions) {
      check(entry.seq > sequence && (!entry.revision || entry.revision <= item.revision));
      sequence = entry.seq;
      checkedPayload(item.kind, entry.payload, "anon:validation");
    }
    check((item.kind === "artifact_ref") === !!item.snapshot);
    if (item.snapshot) checkSnapshot(item.snapshot);
  }
  const count = kind => data.items.filter(item => item.kind === kind).length;
  return {
    created: data.created, projects: projects.size, sources: latest.size, sourceVersions: data.sources.length,
    notebooks: count("notebook"), dashboards: data.items.filter(item =>
      item.kind === "notebook" && item.payload.cells.some(cell => cell.dashboard)).length,
    boards: count("board") + count("ranked_board") + count("comparison_board"), reports: count("report"),
    items: objects.size, versions: data.items.reduce((total, item) => total + item.versions.length, 0),
  };
}

function readRegularFile(path, limit = maxBytes) {
  const file = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = fstatSync(file);
    check(info.isFile() && info.size > 0);
    check(info.size <= limit, 3);
    const bytes = Buffer.alloc(info.size);
    for (let offset = 0; offset < bytes.length;) {
      const n = readSync(file, bytes, offset, bytes.length - offset, offset);
      check(n > 0);
      offset += n;
    }
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } finally { closeSync(file); }
}

function collect(folder, owner) {
  const data = { format: "dime.saved-work", version: 1, created: Date.now(), projects: [], items: [], sources: [] };
  let bytes = 0;
  function add(list, row) {
    bytes += Buffer.byteLength(JSON.stringify(row));
    check(bytes <= maxBytes, 3);
    list.push(row);
  }
  function read(name, query) {
    const path = join(folder, name + ".sqlite3");
    const file = lstatSync(path, { throwIfNoEntry: false });
    if (!file) return;
    check(file.isFile());
    for (const suffix of ["-wal", "-shm", "-journal"]) check(!lstatSync(path + suffix, { throwIfNoEntry: false })?.isSymbolicLink());
    const db = new DatabaseSync(path, { readOnly: true });
    try { db.exec("BEGIN"); query(db); }
    finally { db.close(); }
  }
  read("objects", db => {
    const versions = db.prepare("SELECT seq,revision,restored_from_seq,title,payload,captured_at,trigger,actor FROM object_versions WHERE object_id=? ORDER BY seq");
    const select = db.prepare("SELECT object_id,kind,title,payload,schema_version,revision,created_at,updated_at,archived,pinned,parent_id,root_id,forked_from_version FROM objects WHERE owner=? AND kind!='thread_grant'");
    for (const { schema_version, ...row } of select.iterate(owner)) {
      check(schema_version === 1);
      const payload = text => {
        const value = JSON.parse(text);
        if (row.kind === "artifact_ref") delete value.owner;
        return row.kind === "report" ? projectReportPayload(value) : value;
      };
      const item = { ...row, archived: !!row.archived, pinned: !!row.pinned, payload: payload(row.payload), versions: [] };
      if (item.kind === "artifact_ref") {
        check(/^obj-[a-f0-9]{32}$/.test(item.object_id));
        const dir = join(folder, "artifact-snapshots");
        check(lstatSync(dir).isDirectory());
        const snapshot = JSON.parse(readRegularFile(join(dir, item.object_id + ".json"), 4 * 1024 * 1024));
        item.snapshot = { ...artifactSnapshot(snapshot.artifact, snapshot.evidence), captured_at: snapshot.captured_at };
      }
      add(data.items, item);
      for (const entry of versions.iterate(row.object_id)) add(item.versions, { ...entry, payload: payload(entry.payload) });
    }
  });
  const saved = new Set(data.items.map(item => item.object_id));
  read("workspaces", db => {
    const select = db.prepare("SELECT data FROM workspaces WHERE json_extract(data, '$.owner')=?");
    for (const row of select.iterate(owner)) {
      const { id, name, created_at, updated_at, member_object_ids = [] } = JSON.parse(row.data);
      add(data.projects, { id, name, created_at, updated_at, member_object_ids: member_object_ids.filter(key => saved.has(key)) });
    }
  });
  read("sources", db => {
    // Deleted projects can leave rows in the source store. Mirror the project's access check.
    const projects = new Set(data.projects.map(project => project.id));
    const select = db.prepare("SELECT project_id, summary, rows_json FROM imported_sources WHERE owner=? ORDER BY id, revision");
    for (const row of select.iterate(owner)) {
      if (!projects.has(row.project_id)) continue;
      const summary = JSON.parse(row.summary);
      check(summary.project_id === row.project_id);
      add(data.sources, { ...summary, rows: JSON.parse(row.rows_json) });
    }
  });
  return data;
}

// Create schemas via the existing stores. Preserve stable IDs for references and SQL.
// Credentials and share grants never cross the boundary. Owner access uses the app's regrant route.
function install(data, folder, owner) {
  mkdirSync(folder, { mode: 0o700 });
  try {
    const workspace = new WorkspaceStore(join(folder, "workspaces.sqlite3"));
    const sources = new IntegrationStore(join(folder, "sources.sqlite3"));
    const objects = new ObjectStore(join(folder, "objects.sqlite3"));
    function populate(store, write) {
      store.list(owner);
      const db = openProductDatabase(store.path);
      try { db.exec("BEGIN"); write(db); db.exec("COMMIT"); }
      finally { db.close(); }
    }
    populate(workspace, db => {
      const insert = db.prepare("INSERT INTO workspaces(id,data) VALUES(?,?)");
      for (const project of data.projects) insert.run(project.id, JSON.stringify({
        ...project, owner, member_thread_ids: [], member_brief_ids: [], owner_token_hash: randomBytes(32).toString("hex"),
      }));
    });
    populate(sources, db => {
      const insert = db.prepare("INSERT INTO imported_sources(owner,id,revision,project_id,updated_at,summary,rows_json) VALUES(?,?,?,?,?,?,?)");
      for (const { rows, ...s } of data.sources) insert.run(owner, s.id, s.revision, s.project_id, s.updated_at, JSON.stringify(s), serializeSourceRows(rows));
    });
    populate(objects, db => {
      const insert = db.prepare("INSERT INTO objects(object_id,kind,owner,owner_token_hash,read_token,title,payload,schema_version,revision,created_at,updated_at,archived,pinned,parent_id,root_id,forked_from_version) VALUES(?,?,?,?,?,?,?,1,?,?,?,?,?,?,?,?)");
      const version = db.prepare("INSERT INTO object_versions(version_id,object_id,seq,title,payload,trigger,captured_at,actor,revision,restored_from_seq) VALUES(?,?,?,?,?,?,?,?,?,?)");
      for (const item of data.items) {
        const { object_id, kind, title, revision, created_at, updated_at, archived, pinned } = item;
        insert.run(object_id, kind, owner, randomBytes(32).toString("hex"), randomBytes(24).toString("base64url"),
          title, checkedPayload(kind, item.payload, owner), revision, created_at, updated_at, +archived, +pinned,
          item.parent_id, item.root_id, item.forked_from_version);
        for (const v of item.versions) version.run("ver-" + randomUUID().replaceAll("-", ""), object_id, v.seq,
          v.title, checkedPayload(kind, v.payload, owner), v.trigger, v.captured_at, v.actor, v.revision, v.restored_from_seq);
        if (item.snapshot) objects.writeArtifactSnapshot(object_id, item.snapshot);
      }
    });
  } catch (error) {
    rmSync(folder, { recursive: true, force: true });
    throw error;
  }
}

function main([action, file, folder, client, expected]) {
  process.umask(0o077);
  if (action !== "inspect") check(/^[a-f0-9-]{36}$/.test(client));
  const owner = "anon:" + client;
  const writing = action === "export";
  const content = writing ? JSON.stringify(collect(folder, owner)) : readRegularFile(file);
  const bytes = Buffer.byteLength(content);
  check(bytes <= maxBytes, 3);
  const digest = hash(content);
  if (action === "import") check(expected === digest, 5);
  const data = JSON.parse(content);
  const summary = validate(data);
  check(summary.projects + summary.items > 0, 4);
  if (writing) writeFileSync(file, content, { flag: "wx", mode: 0o600 });
  else if (action === "import") install(data, folder, owner);
  else check(action === "inspect");
  process.stdout.write(JSON.stringify({ ...summary, bytes, digest }));
}

try { main(process.argv.slice(2)); }
catch (error) { process.exitCode = error.exitStatus ?? 2; }
