import { randomBytes, randomUUID, createHash, timingSafeEqual } from "node:crypto";
import { namespacedOwner } from "./product-store.js";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { artifactSnapshot, projectReportPayload } from "./artifact-snapshot.js";
import { dirname, join } from "node:path";
import { Type, type Static, type TSchema } from "typebox";
import { Value } from "typebox/value";
import { openProductDatabase } from "./product-store.js";
import { OBJECT_KINDS, artifactRefPayloadSchema, boardPayloadSchema, capScenarioPayloadSchema, comparisonBoardPayloadSchema, matchupDossierPayloadSchema, notebookPayloadSchema, rankedBoardPayloadSchema, reportPayloadSchema, threadGrantPayloadSchema, tradeScenarioPayloadSchema, workflowTemplatePayloadSchema, customWorkflowPayloadSchema, type ObjectKind } from "./object-payloads.js";
export { capScenarioMoveSchema, signingExceptionStateSchema, type ObjectKind } from "./object-payloads.js";


const payloadValidators: Record<ObjectKind, TSchema> = {
    cap_scenario: capScenarioPayloadSchema,
    trade_scenario: tradeScenarioPayloadSchema,
    thread_grant: threadGrantPayloadSchema,
    board: boardPayloadSchema,
    artifact_ref: artifactRefPayloadSchema,
    report: reportPayloadSchema,
    ranked_board: rankedBoardPayloadSchema,
    workflow_template: workflowTemplatePayloadSchema,
    notebook: notebookPayloadSchema,
    comparison_board: comparisonBoardPayloadSchema,
    matchup_dossier: matchupDossierPayloadSchema,
    custom_workflow: customWorkflowPayloadSchema
};

export function validateObjectPayload(kind: string, payload: unknown): string | null {
    if (!OBJECT_KINDS.includes(kind as ObjectKind))
        return "unknown object kind";
    const schema = payloadValidators[kind as ObjectKind];
    if (!Value.Check(schema, payload)) {
        const first = [...Value.Errors(schema, payload)][0] as { instancePath?: string; message?: string } | undefined;
        const where = first?.instancePath ? first.instancePath.replace(/^\//, "").replaceAll("/", ".") : "payload";
        const detail = first?.message ? ` (${where}: ${String(first.message).slice(0, 120)})` : "";
        return `invalid payload for kind${detail}`;
    }
    if (kind === "comparison_board" && payload && typeof payload === "object") {
        const board = payload as { entity_type?: unknown; entities?: unknown };
        if (Array.isArray(board.entities) && board.entities.some(entity => !!entity && typeof entity === "object" && (entity as { kind?: unknown }).kind !== board.entity_type))
            return "invalid payload for kind";
    }
    if (kind === "matchup_dossier" && payload && typeof payload === "object") {
        const dossier = payload as { team_a?: unknown; team_b?: unknown };
        if (dossier.team_a === dossier.team_b)
            return "invalid payload for kind";
    }
    if (kind === "notebook" && Value.Check(notebookPayloadSchema, payload)) {
        if (new Set(payload.cells.map(cell => cell.id)).size !== payload.cells.length)
            return "notebook cell IDs must be unique";
        if (payload.cells.some(cell => cell.kind !== "sql" && cell.result?.tables !== undefined))
            return "only SQL cells can record query tables";
        for (const { kind: cellKind, analysis } of payload.cells) {
            if (!analysis) continue;
            if (cellKind !== "sql") return "only SQL cells can reopen an analysis";
            if (analysis.kind === "payroll" && analysis.included && analysis.example)
                return "payroll plans require one roster selection";
            if (analysis.kind === "research") {
                if (analysis.output === "difference" && analysis.selected.length !== 2)
                    return "differences require two distinct names";
                const filters = analysis.view.filters;
                if (new Set(filters.map(filter => filter.column)).size !== filters.length)
                    return "each column can have only one filter";
            }
        }
    }
    const byteLimit = kind === "notebook" ? 262144 : 32768;
    if (new TextEncoder().encode(JSON.stringify(payload)).byteLength > byteLimit)
        return `payload exceeds ${byteLimit} bytes`;
    return null;
}

const rowSchema = Type.Object({
    object_id: Type.String(),
    kind: Type.String(),
    owner: Type.String(),
    owner_token_hash: Type.String(),
    read_token: Type.String(),
    title: Type.String(),
    payload: Type.String(),
    schema_version: Type.Integer(),
    revision: Type.Integer(),
    created_at: Type.String(),
    updated_at: Type.String(),
    archived: Type.Integer(),
    parent_id: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    root_id: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    forked_from_version: Type.Optional(Type.Union([Type.Integer(), Type.Null()])),
    shared_version_seq: Type.Optional(Type.Union([Type.Integer(), Type.Null()])),
    pinned: Type.Optional(Type.Union([Type.Integer(), Type.Null()]))
});

const versionRowSchema = Type.Object({
    version_id: Type.String(),
    object_id: Type.String(),
    seq: Type.Integer(),
    payload: Type.String(),
    title: Type.String(),
    trigger: Type.String(),
    captured_at: Type.String(),
    actor: Type.Union([Type.Literal("user"), Type.Literal("agent"), Type.Literal("system")]),
    run_id: Type.Union([Type.String(), Type.Null()]),
    revision: Type.Union([Type.Integer(), Type.Null()]),
    restored_from_seq: Type.Union([Type.Integer(), Type.Null()])
});

export type VersionTrigger = "create" | "edit" | "share" | "checkpoint" | "fork" | "migration" | "restore";

export type ObjectVersion = Omit<Static<typeof versionRowSchema>, "payload"> & { payload: unknown };

type Row = Static<typeof rowSchema>;
type Database = ReturnType<typeof openProductDatabase>;
type RevisionAuthor = { actor: ObjectVersion["actor"]; run_id?: string };

export function agentRevision(run?: string): RevisionAuthor {
    return run ? { actor: "agent", run_id: run } : { actor: "agent" };
}
type CreateObject = { kind: ObjectKind; owner: string; title: string; payload: unknown; lineage?: { parent_id: string; root_id: string; forked_from_version: number } };
type ShareReview = { expected_revision: number; expected_shared_version_seq: number | null };
type UpdateObject = { title?: string; payload?: unknown; archived?: boolean; pinned?: boolean; expected_revision?: number };

export class ObjectRevisionConflict extends Error {
    constructor(readonly revision: number) {
        super("The saved object changed. Load the latest version before editing again.");
        this.name = "ObjectRevisionConflict";
    }
}

function transaction<T>(db: Database, work: (db: Database) => T): T {
    db.exec("BEGIN IMMEDIATE");
    try {
        const result = work(db);
        db.exec("COMMIT");
        return result;
    }
    catch (error) {
        db.exec("ROLLBACK");
        throw error;
    }
}

export type StoredObject = Omit<Row, "payload" | "archived"> & { payload: unknown; archived: boolean };

const tokenHash = (objectId: string, token: string) => createHash("sha256").update(objectId + ":" + token).digest("hex");
const readToken = () => randomBytes(24).toString("base64url");

function omitSourceLinks(text: string) {
    return text.replace(/(?<![\w/])(?:\[([^\]\n]+)\]\()?(?:https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d+)?)?\/sources\?([^\s<>)]+)(\))?/gi,
        (link, label, query, close) => {
            const params = new URLSearchParams(query.replaceAll("&amp;", "&"));
            if (!/^[a-f0-9]{32}$/i.test(params.get("source") ?? "")) return link;
            const revision = params.get("sourceRevision");
            const suffix = revision && /^[1-9]\d*$/.test(revision) ? ` · version ${revision}` : "";
            const title = label || "Project source";
            return title + (title.endsWith(suffix) ? "" : suffix) + (!label && close ? close : "");
        });
}

function sharedNotebookPayload(objectId: string, payload: unknown) {
    if (!Value.Check(notebookPayloadSchema, payload)) throw new Error("Invalid notebook snapshot");
    const alias = (id: string) => createHash("sha256").update(`notebook:${objectId}:${id.toLowerCase()}`).digest("hex").slice(0, 32);
    const visibleText = (text: string) => omitSourceLinks(text)
        .replace(/\bsrc_([a-f0-9]{32})(?=\b|_v\d+\b)/gi, (_, id) => `src_${alias(id)}`);
    const result = structuredClone(payload);
    for (const cell of result.cells) {
        cell.source = visibleText(cell.source);
        if (cell.error) cell.error = visibleText(cell.error);
        if (cell.dashboard) cell.dashboard.title = visibleText(cell.dashboard.title);
        if (cell.analysis) delete cell.analysis;
        if (!cell.result) continue;
        if (cell.result.answer) cell.result.answer = visibleText(cell.result.answer);
        if (cell.result.tables) cell.result.tables = cell.result.tables.map(visibleText);
        for (const source of cell.result.sources ?? []) {
            source.id = alias(source.id);
            source.table = visibleText(source.table);
            source.project_id = "";
        }
    }
    return result;
}

function materialize(row: Row): StoredObject {
    const payload = JSON.parse(row.payload);
    return { ...row, payload: row.kind === "report" ? projectReportPayload(payload) : payload, archived: row.archived !== 0 };
}

export class ObjectStore {
    constructor(readonly path: string, private readonly resolveReportArtifact?: (payload: unknown) => { artifact: unknown; evidence: unknown[] }) { }
    private initialized = false;
    private connect() {
        const db = openProductDatabase(this.path);
        if (!this.initialized) {
            try {
                transaction(db, () => this.initialize(db));
                this.initialized = true;
            }
            catch (error) {
                db.close();
                throw error;
            }
        }
        return db;
    }
    private write<T>(work: (db: Database) => T): T {
        const db = this.connect();
        try {
            return transaction(db, work);
        }
        finally {
            db.close();
        }
    }
    private initialize(db: Database) {
        db.exec(`CREATE TABLE IF NOT EXISTS objects (object_id TEXT PRIMARY KEY, kind TEXT NOT NULL, owner TEXT NOT NULL, owner_token_hash TEXT NOT NULL, read_token TEXT NOT NULL UNIQUE, title TEXT NOT NULL, payload TEXT NOT NULL, schema_version INTEGER NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, archived INTEGER NOT NULL DEFAULT 0)`);
        const columns = new Set((db.prepare("PRAGMA table_info(objects)").all() as { name: string }[]).map(column => column.name));
        for (const [column, ddl] of [
            ["parent_id", "ALTER TABLE objects ADD COLUMN parent_id TEXT"],
            ["root_id", "ALTER TABLE objects ADD COLUMN root_id TEXT"],
            ["forked_from_version", "ALTER TABLE objects ADD COLUMN forked_from_version INTEGER"],
            ["shared_version_seq", "ALTER TABLE objects ADD COLUMN shared_version_seq INTEGER"],
            ["pinned", "ALTER TABLE objects ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0"],
            ["revision", "ALTER TABLE objects ADD COLUMN revision INTEGER NOT NULL DEFAULT 1"]
        ] as const) {
            if (!columns.has(column))
                db.exec(ddl);
        }
        db.exec(`CREATE TABLE IF NOT EXISTS object_versions (version_id TEXT PRIMARY KEY, object_id TEXT NOT NULL, seq INTEGER NOT NULL, payload TEXT NOT NULL, title TEXT NOT NULL, trigger TEXT NOT NULL, captured_at TEXT NOT NULL, UNIQUE(object_id, seq))`);
        if (columns.has("revision"))
            return;
        db.exec("ALTER TABLE object_versions ADD COLUMN actor TEXT NOT NULL DEFAULT 'system'");
        db.exec("ALTER TABLE object_versions ADD COLUMN run_id TEXT");
        db.exec("ALTER TABLE object_versions ADD COLUMN revision INTEGER");
        db.exec("ALTER TABLE object_versions ADD COLUMN restored_from_seq INTEGER");
        db.exec("UPDATE objects SET owner='anon:'||owner WHERE instr(owner,':')=0");
        const legacy = db.prepare("SELECT object_id, title, payload FROM objects").all() as { object_id: string; title: string; payload: string }[];
        for (const row of legacy) {
            const last = db.prepare("SELECT * FROM object_versions WHERE object_id=? AND trigger IN ('create','edit','migration') ORDER BY seq DESC LIMIT 1").get(row.object_id);
            if (last?.payload === row.payload && last.title === row.title)
                db.prepare("UPDATE object_versions SET revision=1 WHERE version_id=?").run(String(last.version_id));
            else
                this.captureVersion(db, row.object_id, row.payload, row.title, "migration", { actor: "system" }, 1);
        }
    }
    private current(db: Database, objectId: string): StoredObject {
        const row = db.prepare("SELECT * FROM objects WHERE object_id=?").get(objectId);
        if (!row)
            throw new Error("object no longer exists");
        return materialize(this.row(db, row));
    }
    private captureVersion(db: Database, objectId: string, payload: string, title: string, trigger: VersionTrigger, author: RevisionAuthor = { actor: "user" }, revision?: number, restoredFrom?: number): number {
        const prior = db.prepare("SELECT MAX(seq) AS max_seq FROM object_versions WHERE object_id=?").get(objectId) as { max_seq: number | null };
        const seq = (prior.max_seq ?? 0) + 1;
        db.prepare("INSERT INTO object_versions (version_id, object_id, seq, payload, title, trigger, captured_at, actor, run_id, revision, restored_from_seq) VALUES(?,?,?,?,?,?,?,?,?,?,?)").run(
            "ver-" + randomUUID().replaceAll("-", ""), objectId, seq, payload, title, trigger, new Date().toISOString(), author.actor, author.run_id ?? null, revision ?? null, restoredFrom ?? null);
        return seq;
    }
    captureVersionOf(object: StoredObject, trigger: VersionTrigger, payloadOverride?: unknown): number {
        return this.write(db => {
            const fresh = this.current(db, object.object_id);
            const payload = payloadOverride !== undefined ? payloadOverride : fresh.payload;
            return this.captureVersion(db, fresh.object_id, JSON.stringify(payload), fresh.title, trigger);
        });
    }
    versions(objectId: string): Omit<ObjectVersion, "payload">[] {
        const db = this.connect();
        try {
            const rows = db.prepare("SELECT version_id, object_id, seq, title, trigger, captured_at, actor, run_id, revision, restored_from_seq FROM object_versions WHERE object_id=? ORDER BY seq DESC").all(objectId) as Record<string, unknown>[];
            return rows.map(row => {
                const value = { ...row, payload: "[]" };
                if (!Value.Check(versionRowSchema, value))
                    throw new Error("Invalid stored version");
                const { payload: _, ...metadata } = value;
                return metadata;
            });
        }
        finally {
            db.close();
        }
    }
    private version(db: Database, objectId: string, seq: number): ObjectVersion | undefined {
        const row = db.prepare("SELECT * FROM object_versions WHERE object_id=? AND seq=?").get(objectId, seq);
        if (!row)
            return undefined;
        if (!Value.Check(versionRowSchema, row))
            throw new Error("Invalid stored version");
        return { ...row, payload: projectReportPayload(JSON.parse(row.payload)) };
    }
    versionAt(objectId: string, seq: number): ObjectVersion | undefined {
        const db = this.connect();
        try {
            return this.version(db, objectId, seq);
        }
        finally {
            db.close();
        }
    }
    private row(db: ReturnType<ObjectStore["connect"]>, value: unknown): Row {
        if (!Value.Check(rowSchema, value))
            throw new Error("Invalid stored object");
        return value;
    }
    create(input: CreateObject, author: RevisionAuthor = { actor: "user" }) {
        return this.write(db => this.insert(db, input, author));
    }
    private insert(db: Database, input: CreateObject, author: RevisionAuthor) {
        const invalid = validateObjectPayload(input.kind, input.payload);
        if (invalid)
            throw new Error(`object payload rejected at the store boundary: ${invalid}`);
        input = { ...input, owner: namespacedOwner(input.owner) };
        const objectId = "obj-" + randomUUID().replaceAll("-", "");
        const ownerToken = randomBytes(32).toString("hex");
        const now = new Date().toISOString();
        const serialized = JSON.stringify(input.payload);
        const title = input.title.trim().slice(0, 256);
        db.prepare("INSERT INTO objects (object_id, kind, owner, owner_token_hash, read_token, title, payload, schema_version, created_at, updated_at, archived, parent_id, root_id, forked_from_version) VALUES(?,?,?,?,?,?,?,?,?,?,0,?,?,?)").run(
            objectId, input.kind, input.owner.slice(0, 80), tokenHash(objectId, ownerToken), readToken(),
            title, serialized, 1, now, now,
            input.lineage?.parent_id ?? null, input.lineage?.root_id ?? null, input.lineage?.forked_from_version ?? null);
        this.captureVersion(db, objectId, serialized, title, "create", author, 1);
        return { object_id: objectId, owner_token: ownerToken };
    }
    fork(source: StoredObject, owner: string, access: "share" | "owner" = "share", expectedSharedSeq?: number) {
        return this.write(db => {
            const fresh = this.current(db, source.object_id);
            if (access === "share" && (fresh.archived || fresh.read_token !== source.read_token ||
                (expectedSharedSeq !== undefined && fresh.shared_version_seq !== expectedSharedSeq)))
                throw new ObjectRevisionConflict(fresh.revision);
            const live = db.prepare("SELECT seq FROM object_versions WHERE object_id=? AND revision=?").get(fresh.object_id, fresh.revision);
            const duplicate = access === "owner" && fresh.kind === "notebook" && fresh.owner === namespacedOwner(owner);
            const fromVersion = (duplicate ? null : fresh.shared_version_seq) ?? Number(live?.seq);
            const snapshot = this.version(db, fresh.object_id, fromVersion);
            if (!snapshot)
                throw new Error("fork version missing");
            const payload = !duplicate && fresh.kind === "notebook" ? sharedNotebookPayload(fresh.object_id, snapshot.payload) : snapshot.payload;
            const created = this.insert(db, {
                kind: fresh.kind as ObjectKind, owner, title: snapshot.title, payload,
                lineage: { parent_id: fresh.object_id, root_id: fresh.root_id || fresh.object_id, forked_from_version: fromVersion }
            }, { actor: "user" });
            this.captureVersion(db, fresh.object_id, JSON.stringify(fresh.payload), fresh.title, "fork");
            return created;
        });
    }
    get(objectId: string): StoredObject | undefined {
        const db = this.connect();
        try {
            const row = db.prepare("SELECT * FROM objects WHERE object_id=?").get(objectId);
            return row ? materialize(this.row(db, row)) : undefined;
        }
        finally {
            db.close();
        }
    }
    verify(object: StoredObject, token: string) {
        const expected = Buffer.from(object.owner_token_hash);
        const actual = Buffer.from(tokenHash(object.object_id, token));
        return expected.length === actual.length && timingSafeEqual(expected, actual);
    }
    list(owner: string, kind?: string, includeArchived = false, options: { search?: string; sort?: string; order?: string; limit?: number; offset?: number } = {}): Omit<StoredObject, "payload" | "owner_token_hash" | "read_token">[] {
        const db = this.connect();
        try {
            const namespaced = namespacedOwner(owner);
            const sortColumn = { updated_at: "updated_at", created_at: "created_at", title: "title" }[options.sort ?? "updated_at"] ?? "updated_at";
            const direction = options.order === "asc" ? "ASC" : "DESC";
            const limit = Math.min(Math.max(options.limit ?? 200, 1), 500);
            const offset = Math.max(options.offset ?? 0, 0);
            const conditions = ["owner=?"];
            const bindings: (string | number)[] = [namespaced];
            if (kind) { conditions.push("kind=?"); bindings.push(kind); }
            if (!includeArchived) conditions.push("archived=0");
            if (options.search) { conditions.push("instr(lower(title), lower(?)) > 0"); bindings.push(options.search.slice(0, 256)); }
            const collate = sortColumn === "title" ? " COLLATE NOCASE" : "";
            const rows = db.prepare(`SELECT * FROM objects WHERE ${conditions.join(" AND ")} ORDER BY COALESCE(pinned,0) DESC, ${sortColumn}${collate} ${direction}, object_id ASC LIMIT ? OFFSET ?`).all(...bindings, limit, offset);
            return rows.map(row => {
                const value = materialize(this.row(db, row));
                const { payload, owner_token_hash: _hash, read_token: _read, ...metadata } = value;
                if (value.kind !== "notebook" || !Value.Check(notebookPayloadSchema, payload)) return metadata;
                return { ...metadata, dashboard_cells: payload.cells.filter(cell => cell.dashboard).length };
            });
        }
        finally {
            db.close();
        }
    }
    update(object: StoredObject, input: UpdateObject, author: RevisionAuthor = { actor: "user" }) {
        return this.write(db => this.applyUpdate(db, object.object_id, input, author));
    }
    restore(object: StoredObject, seq: number, expectedRevision: number, author: RevisionAuthor = { actor: "user" }) {
        return this.write(db => {
            const version = this.version(db, object.object_id, seq);
            if (!version)
                throw new Error("version not found");
            return this.applyUpdate(db, object.object_id, { title: version.title, payload: version.payload, expected_revision: expectedRevision }, author, seq);
        });
    }
    private applyUpdate(db: Database, objectId: string, input: UpdateObject, author: RevisionAuthor, restoredFrom?: number) {
        const current = this.current(db, objectId);
        const archivedNotebook = current.kind === "notebook" && current.archived;
        if ((input.expected_revision !== undefined && input.expected_revision !== current.revision)
            || (archivedNotebook && (input.payload !== undefined || input.title !== undefined)))
            throw new ObjectRevisionConflict(current.revision);
        if (input.pinned !== undefined && input.archived === undefined && input.title === undefined && input.payload === undefined) {
            if (archivedNotebook) throw new ObjectRevisionConflict(current.revision);
            db.prepare("UPDATE objects SET pinned=? WHERE object_id=?").run(Number(input.pinned), objectId);
            return this.current(db, objectId);
        }
        if (input.payload !== undefined) {
            if (current.kind === "thread_grant" || current.kind === "artifact_ref")
                throw new Error("grant and artifact ref payloads are immutable");
            const invalid = validateObjectPayload(current.kind, input.payload);
            if (invalid)
                throw new Error(`object payload rejected at the store boundary: ${invalid}`);
        }
        const title = input.title === undefined ? current.title : input.title.trim().slice(0, 256);
        const previous = JSON.stringify(current.payload);
        const payload = input.payload === undefined ? previous : JSON.stringify(input.payload);
        const archived = Number(input.archived ?? current.archived);
        const pinned = Number(input.pinned ?? current.pinned ?? 0);
        const changed = restoredFrom !== undefined || title !== current.title || payload !== previous;
        const revision = current.revision + Number(changed);
        if (changed)
            this.captureVersion(db, objectId, payload, title, restoredFrom === undefined ? "edit" : "restore", author, revision, restoredFrom);
        const updatedAt = new Date(Math.max(Date.now(), Date.parse(current.updated_at) + 1)).toISOString();
        db.prepare("UPDATE objects SET title=?, payload=?, archived=?, pinned=?, updated_at=?, revision=? WHERE object_id=?")
            .run(title, payload, archived, pinned, updatedAt, revision, objectId);
        if (archivedNotebook && !archived)
            db.prepare("UPDATE objects SET read_token=?, shared_version_seq=NULL WHERE object_id=?").run(readToken(), objectId);
        return this.current(db, objectId);
    }
    private shareCapturePayload(db: ReturnType<ObjectStore["connect"]>, object: StoredObject): unknown {
        if (object.kind !== "report")
            return object.payload;
        const resolved = this.resolveReportTransitive(db, object);
        if (typeof resolved === "string")
            throw new Error(resolved);
        return resolved;
    }
    sharedRevision(object: StoredObject): number | null {
        if (!object.shared_version_seq) return null;
        const db = this.connect();
        try {
            const row = db.prepare("SELECT revision FROM object_versions WHERE object_id=? AND seq<=? AND revision IS NOT NULL ORDER BY seq DESC LIMIT 1")
                .get(object.object_id, object.shared_version_seq);
            return typeof row?.revision === "number" ? row.revision : null;
        }
        finally {
            db.close();
        }
    }
    retireNotebookShare(object: StoredObject, expectedSeq: number) {
        this.write(db => {
            const current = this.current(db, object.object_id);
            if (current.kind !== "notebook" || current.shared_version_seq !== expectedSeq)
                throw new ObjectRevisionConflict(current.revision);
            db.prepare("UPDATE objects SET read_token=?, shared_version_seq=NULL WHERE object_id=?").run(readToken(), object.object_id);
        });
    }
    pinShare(object: StoredObject, review?: ShareReview): number {
        return this.write(db => this.captureShare(db, object.object_id, undefined, review));
    }
    private captureShare(db: Database, objectId: string, token?: string, review?: ShareReview): number {
        const current = this.current(db, objectId);
        if ((current.kind === "notebook" && current.archived) || (review && (review.expected_revision !== current.revision ||
            review.expected_shared_version_seq !== current.shared_version_seq)))
            throw new ObjectRevisionConflict(current.revision);
        const payload = this.shareCapturePayload(db, current);
        const seq = this.captureVersion(db, objectId, JSON.stringify(payload), current.title, "share");
        db.prepare("UPDATE objects SET shared_version_seq=?, read_token=? WHERE object_id=?").run(seq, token ?? current.read_token, objectId);
        return seq;
    }
    private reportPinPayload(target: Record<string, unknown>): unknown {
        const payload = JSON.parse(String(target.payload));
        if (target.kind !== "artifact_ref")
            return target.kind === "report" ? projectReportPayload(payload) : payload;
        const snapshot = this.readArtifactSnapshot(String(target.object_id)) ?? this.resolveReportArtifact?.(payload);
        if (!snapshot?.artifact)
            throw new Error("artifact unavailable");
        return artifactSnapshot(snapshot.artifact, snapshot.evidence);
    }
    private frozenReportPin(db: Database, owner: string, section: Record<string, unknown>) {
        const captured = section.captured as Record<string, unknown>;
        if (captured.kind !== "artifact_ref")
            return section;
        const data = captured.payload as Record<string, unknown> | null;
        if (data?.artifact)
            return { ...section, captured: { ...captured, payload: artifactSnapshot(data.artifact, data.evidence) } };
        if (data?.run_id && section.object_id === captured.object_id) {
            const target = db.prepare("SELECT * FROM objects WHERE object_id=? AND owner=? AND kind='artifact_ref'").get(String(section.object_id), owner);
            if (target) {
                try {
                    return { ...section, captured: { ...captured, payload: this.reportPinPayload(target) } };
                }
                catch {}
            }
        }
        return { ...section, captured: { ...captured, payload: { artifact: null, evidence: [], unavailable: true } } };
    }
    resolveReportLive(object: StoredObject): Record<string, unknown> {
        const payload = object.payload && typeof object.payload === "object" ? object.payload as Record<string, unknown> : {};
        const sections = Array.isArray(payload.sections) ? payload.sections : [];
        const db = this.connect();
        try {
            const out = sections.map(section => {
                const shape = section && typeof section === "object" ? section as Record<string, unknown> : {};
                if (shape.kind !== "pin" || typeof shape.object_id !== "string")
                    return section;
                if (shape.captured && typeof shape.captured === "object")
                    return this.frozenReportPin(db, object.owner, shape);
                const target = db.prepare("SELECT * FROM objects WHERE object_id=?").get(shape.object_id) as Record<string, unknown> | undefined;
                if (!target)
                    return { ...shape, status: "missing" };
                if (target.archived)
                    return { ...shape, status: "archived" };
                let targetPayload: unknown = null;
                try {
                    targetPayload = this.reportPinPayload(target);
                }
                catch {
                    return { ...shape, status: "missing" };
                }
                return { ...shape, status: "ok", captured: { object_id: shape.object_id, kind: target.kind, title: target.title, payload: targetPayload, captured_at: target.updated_at } };
            });
            return { ...payload, sections: out };
        }
        finally {
            db.close();
        }
    }
    private resolveReportTransitive(db: ReturnType<ObjectStore["connect"]>, object: StoredObject): Record<string, unknown> | string {
        const payload = object.payload && typeof object.payload === "object" ? object.payload as Record<string, unknown> : {};
        const sections = Array.isArray(payload.sections) ? payload.sections : [];
        const out: unknown[] = [];
        for (const section of sections) {
            const shape = section && typeof section === "object" ? section as Record<string, unknown> : {};
            if (shape.kind !== "pin" || typeof shape.object_id !== "string") {
                out.push(section);
                continue;
            }
            if (shape.captured && typeof shape.captured === "object") {
                out.push(this.frozenReportPin(db, object.owner, shape));
                continue;
            }
            const target = db.prepare("SELECT * FROM objects WHERE object_id=?").get(shape.object_id);
            if (!target)
                return `report capture failed: pinned object ${shape.object_id} no longer exists — remove or replace the section before sharing`;
            const targetRow = target as Record<string, unknown>;
            let targetPayload: unknown = null;
            try {
                targetPayload = this.reportPinPayload(targetRow);
            }
            catch {
                if (targetRow.kind === "artifact_ref")
                    return `report capture failed: pinned artifact ${shape.object_id} is unavailable — remove or replace the section before sharing`;
                return `report capture failed: pinned object ${shape.object_id} payload unreadable`;
            }
            out.push({
                ...shape,
                captured: {
                    object_id: shape.object_id,
                    kind: targetRow.kind,
                    title: targetRow.title,
                    payload: targetPayload,
                    captured_at: targetRow.updated_at,
                    ...(targetRow.archived ? { archived: true } : {})
                }
            });
        }
        const compiled = { ...payload, sections: out };
        if (JSON.stringify(compiled).length > 262144)
            return "report capture too large — the transitive capture exceeds 256KB; reduce the number of pinned sections before sharing";
        return compiled;
    }
    rotateShare(object: StoredObject) {
        const token = readToken();
        this.write(db => this.captureShare(db, object.object_id, token));
        return token;
    }
    rotateOwner(object: StoredObject) {
        const token = randomBytes(32).toString("hex");
        const db = this.connect();
        try {
            db.prepare("UPDATE objects SET owner_token_hash=? WHERE object_id=?").run(tokenHash(object.object_id, token), object.object_id);
        }
        finally {
            db.close();
        }
        return token;
    }
    readShare(token: string) {
        const object = this.getByReadToken(token);
        if (!object) return;
        const seq = object.shared_version_seq;
        if (typeof seq !== "number") return { value: object };
        const pinned = this.versionAt(object.object_id, seq);
        if (!pinned) return;
        const payload = object.kind === "notebook" ? sharedNotebookPayload(object.object_id, pinned.payload) : pinned.payload;
        return {
            value: { ...object, payload, title: pinned.title },
            snapshot: {
                pinned: true, pinned_at: pinned.captured_at,
                newer_exists: object.revision > (this.sharedRevision(object) ?? 0),
                ...(object.kind === "notebook" ? { shared_version_seq: seq } : {}),
            },
        };
    }
    getByReadToken(token: string): StoredObject | undefined {
        const db = this.connect();
        try {
            const row = db.prepare("SELECT * FROM objects WHERE read_token=?").get(token);
            if (!row || (row.kind === "notebook" && row.shared_version_seq == null)) return;
            return materialize(this.row(db, row));
        }
        finally {
            db.close();
        }
    }
    private snapshotDir() {
        return join(dirname(this.path), "artifact-snapshots");
    }
    writeArtifactSnapshot(objectId: string, snapshot: { artifact: unknown; evidence: unknown[]; captured_at: string }) {
        if (!/^obj-[a-f0-9]{32}$/.test(objectId))
            throw new Error("invalid object id for artifact snapshot");
        const serialized = JSON.stringify({ ...artifactSnapshot(snapshot.artifact, snapshot.evidence), captured_at: snapshot.captured_at });
        if (serialized.length > 4 * 1024 * 1024)
            throw new Error("artifact snapshot too large");
        mkdirSync(this.snapshotDir(), { recursive: true });
        writeFileSync(join(this.snapshotDir(), objectId + ".json"), serialized, { flag: "wx" });
    }
    copyArtifactSnapshot(sourceObjectId: string, targetObjectId: string) {
        if (!/^obj-[a-f0-9]{32}$/.test(sourceObjectId) || !/^obj-[a-f0-9]{32}$/.test(targetObjectId))
            throw new Error("invalid object id for artifact snapshot");
        const source = this.readArtifactSnapshot(sourceObjectId);
        if (!source)
            return false;
        this.writeArtifactSnapshot(targetObjectId, source);
        return true;
    }
    readArtifactSnapshot(objectId: string): { artifact: unknown; evidence: unknown[]; captured_at: string } | undefined {
        if (!/^obj-[a-f0-9]{32}$/.test(objectId))
            return undefined;
        const file = join(this.snapshotDir(), objectId + ".json");
        if (!existsSync(file))
            return undefined;
        try {
            const data = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
            if (!data || typeof data !== "object" || !Array.isArray(data.evidence))
                return undefined;
            return { ...artifactSnapshot(data.artifact ?? null, data.evidence), captured_at: typeof data.captured_at === "string" ? data.captured_at : "" };
        }
        catch {
            return undefined;
        }
    }
}
