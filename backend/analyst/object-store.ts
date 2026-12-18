import { randomBytes, randomUUID, createHash, timingSafeEqual } from "node:crypto";
import { namespacedOwner } from "./product-store.js";
import { constants, copyFileSync, mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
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
    captured_at: Type.String()
});

export type VersionTrigger = "create" | "edit" | "share" | "checkpoint" | "fork" | "migration";

export type ObjectVersion = Omit<Static<typeof versionRowSchema>, "payload"> & { payload: unknown };

type Row = Static<typeof rowSchema>;

export type StoredObject = Omit<Row, "payload" | "archived"> & { payload: unknown; archived: boolean };

const tokenHash = (objectId: string, token: string) => createHash("sha256").update(objectId + ":" + token).digest("hex");
const readToken = () => randomBytes(24).toString("base64url");

function materialize(row: Row): StoredObject {
    return { ...row, payload: JSON.parse(row.payload), archived: row.archived !== 0 };
}

export class ObjectStore {
    constructor(readonly path: string) { }
    private connect() {
        const db = openProductDatabase(this.path);
        db.exec(`CREATE TABLE IF NOT EXISTS objects (object_id TEXT PRIMARY KEY, kind TEXT NOT NULL, owner TEXT NOT NULL, owner_token_hash TEXT NOT NULL, read_token TEXT NOT NULL UNIQUE, title TEXT NOT NULL, payload TEXT NOT NULL, schema_version INTEGER NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, archived INTEGER NOT NULL DEFAULT 0)`);
        const columns = new Set((db.prepare("PRAGMA table_info(objects)").all() as { name: string }[]).map(column => column.name));
        for (const [column, ddl] of [
            ["parent_id", "ALTER TABLE objects ADD COLUMN parent_id TEXT"],
            ["root_id", "ALTER TABLE objects ADD COLUMN root_id TEXT"],
            ["forked_from_version", "ALTER TABLE objects ADD COLUMN forked_from_version INTEGER"],
            ["shared_version_seq", "ALTER TABLE objects ADD COLUMN shared_version_seq INTEGER"],
            ["pinned", "ALTER TABLE objects ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0"]
        ] as const) {
            if (!columns.has(column))
                db.exec(ddl);
        }
        db.exec(`CREATE TABLE IF NOT EXISTS object_versions (version_id TEXT PRIMARY KEY, object_id TEXT NOT NULL, seq INTEGER NOT NULL, payload TEXT NOT NULL, title TEXT NOT NULL, trigger TEXT NOT NULL, captured_at TEXT NOT NULL, UNIQUE(object_id, seq))`);
        db.exec("UPDATE objects SET owner='anon:'||owner WHERE instr(owner,':')=0");
        const unmigrated = db.prepare("SELECT o.object_id, o.payload, o.title FROM objects o WHERE NOT EXISTS (SELECT 1 FROM object_versions v WHERE v.object_id = o.object_id)").all() as { object_id: string; payload: string; title: string }[];
        for (const row of unmigrated)
            this.captureVersion(db, row.object_id, row.payload, row.title, "migration");
        return db;
    }
    private captureVersion(db: ReturnType<typeof openProductDatabase>, objectId: string, payload: string, title: string, trigger: VersionTrigger): number {
        const prior = db.prepare("SELECT MAX(seq) AS max_seq FROM object_versions WHERE object_id=?").get(objectId) as { max_seq: number | null };
        const seq = (prior.max_seq ?? 0) + 1;
        db.prepare("INSERT INTO object_versions VALUES(?,?,?,?,?,?,?)").run(
            "ver-" + randomUUID().replaceAll("-", ""), objectId, seq, payload, title, trigger, new Date().toISOString());
        return seq;
    }
    captureVersionOf(object: StoredObject, trigger: VersionTrigger, payloadOverride?: unknown): number {
        const db = this.connect();
        try {
            const payload = payloadOverride !== undefined ? JSON.stringify(payloadOverride) : JSON.stringify(object.payload);
            return this.captureVersion(db, object.object_id, payload, object.title, trigger);
        }
        finally {
            db.close();
        }
    }
    versions(objectId: string): Omit<ObjectVersion, "payload">[] {
        const db = this.connect();
        try {
            const rows = db.prepare("SELECT version_id, object_id, seq, title, trigger, captured_at FROM object_versions WHERE object_id=? ORDER BY seq DESC").all(objectId) as Record<string, unknown>[];
            return rows.map(row => {
                const value = { ...row, payload: "[]" };
                if (!Value.Check(versionRowSchema, value))
                    throw new Error("Invalid stored version");
                const { version_id, object_id, seq, title, trigger, captured_at } = value;
                return { version_id, object_id, seq, title, trigger, captured_at };
            });
        }
        finally {
            db.close();
        }
    }
    versionAt(objectId: string, seq: number): ObjectVersion | undefined {
        const db = this.connect();
        try {
            const row = db.prepare("SELECT * FROM object_versions WHERE object_id=? AND seq=?").get(objectId, seq);
            if (!row)
                return undefined;
            if (!Value.Check(versionRowSchema, row))
                throw new Error("Invalid stored version");
            return { ...(row as Static<typeof versionRowSchema>), payload: JSON.parse((row as { payload: string }).payload) };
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
    create(input: { kind: ObjectKind; owner: string; title: string; payload: unknown; lineage?: { parent_id: string; root_id: string; forked_from_version: number } }) {
        const invalid = validateObjectPayload(input.kind, input.payload);
        if (invalid)
            throw new Error(`object payload rejected at the store boundary: ${invalid}`);
        input = { ...input, owner: namespacedOwner(input.owner) };
        const objectId = "obj-" + randomUUID().replaceAll("-", "");
        const ownerToken = randomBytes(32).toString("hex");
        const now = new Date().toISOString();
        const db = this.connect();
        try {
            const serialized = JSON.stringify(input.payload);
            const title = input.title.trim().slice(0, 256);
            db.prepare("INSERT INTO objects (object_id, kind, owner, owner_token_hash, read_token, title, payload, schema_version, created_at, updated_at, archived, parent_id, root_id, forked_from_version) VALUES(?,?,?,?,?,?,?,?,?,?,0,?,?,?)").run(
                objectId, input.kind, input.owner.slice(0, 80), tokenHash(objectId, ownerToken), readToken(),
                title, serialized, 1, now, now,
                input.lineage?.parent_id ?? null, input.lineage?.root_id ?? null, input.lineage?.forked_from_version ?? null);
            this.captureVersion(db, objectId, serialized, title, "create");
        }
        finally {
            db.close();
        }
        return { object_id: objectId, owner_token: ownerToken };
    }
    fork(source: StoredObject, owner: string) {
        const pinSeq = typeof source.shared_version_seq === "number" ? source.shared_version_seq : null;
        const forked = pinSeq !== null ? this.versionAt(source.object_id, pinSeq) : null;
        const payload = forked ? forked.payload : source.payload;
        const title = forked ? forked.title : source.title;
        const latest = this.versions(source.object_id)[0];
        const fromVersion = pinSeq ?? latest?.seq ?? 1;
        const created = this.create({
            kind: source.kind as ObjectKind,
            owner,
            title,
            payload,
            lineage: {
                parent_id: source.object_id,
                root_id: (typeof source.root_id === "string" && source.root_id) ? source.root_id : source.object_id,
                forked_from_version: fromVersion
            }
        });
        const db = this.connect();
        try {
            this.captureVersion(db, source.object_id, JSON.stringify(source.payload), source.title, "fork");
        }
        finally {
            db.close();
        }
        return created;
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
                const { payload: _payload, owner_token_hash: _hash, read_token: _read, ...metadata } = value;
                return metadata;
            });
        }
        finally {
            db.close();
        }
    }
    update(object: StoredObject, input: { title?: string; payload?: unknown; archived?: boolean; pinned?: boolean }) {
        if (input.payload !== undefined) {
            const invalid = validateObjectPayload(object.kind, input.payload);
            if (invalid)
                throw new Error(`object payload rejected at the store boundary: ${invalid}`);
        }
        const updated = {
            title: input.title !== undefined ? input.title.trim().slice(0, 256) : object.title,
            payload: input.payload !== undefined ? JSON.stringify(input.payload) : JSON.stringify(object.payload),
            archived: input.archived !== undefined ? (input.archived ? 1 : 0) : (object.archived ? 1 : 0),
            pinned: input.pinned !== undefined ? (input.pinned ? 1 : 0) : ((object as { pinned?: number }).pinned ? 1 : 0),
            updated_at: new Date(Math.max(Date.now(), Date.parse(object.updated_at) + 1)).toISOString()
        };
        const db = this.connect();
        try {
            const payloadChanged = input.payload !== undefined && updated.payload !== JSON.stringify(object.payload);
            if (payloadChanged)
                this.captureVersion(db, object.object_id, JSON.stringify(object.payload), object.title, "edit");
            db.prepare("UPDATE objects SET title=?, payload=?, archived=?, pinned=?, updated_at=? WHERE object_id=?").run(updated.title, updated.payload, updated.archived, updated.pinned, updated.updated_at, object.object_id);
        }
        finally {
            db.close();
        }
        return updated;
    }
    private shareCapturePayload(db: ReturnType<ObjectStore["connect"]>, object: StoredObject): unknown {
        if (object.kind !== "report")
            return object.payload;
        const resolved = this.resolveReportTransitive(db, object);
        if (typeof resolved === "string")
            throw new Error(resolved);
        return resolved;
    }
    pinShare(object: StoredObject): number {
        const db = this.connect();
        try {
            const row = db.prepare("SELECT * FROM objects WHERE object_id=?").get(object.object_id);
            if (!row)
                throw new Error("object no longer exists");
            const fresh = materialize(this.row(db, row));
            const payload = this.shareCapturePayload(db, fresh);
            const seq = this.captureVersion(db, fresh.object_id, JSON.stringify(payload), fresh.title, "share");
            db.prepare("UPDATE objects SET shared_version_seq=? WHERE object_id=?").run(seq, fresh.object_id);
            return seq;
        }
        finally {
            db.close();
        }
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
                    return section;
                const target = db.prepare("SELECT * FROM objects WHERE object_id=?").get(shape.object_id) as Record<string, unknown> | undefined;
                if (!target)
                    return { ...shape, status: "missing" };
                if (target.archived)
                    return { ...shape, status: "archived" };
                let targetPayload: unknown = null;
                try {
                    targetPayload = JSON.parse(String(target.payload));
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
                out.push(section);
                continue;
            }
            const target = db.prepare("SELECT * FROM objects WHERE object_id=?").get(shape.object_id);
            if (!target)
                return `report capture failed: pinned object ${shape.object_id} no longer exists — remove or replace the section before sharing`;
            const targetRow = target as Record<string, unknown>;
            let targetPayload: unknown = null;
            try {
                targetPayload = JSON.parse(String(targetRow.payload));
            }
            catch {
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
        const db = this.connect();
        try {
            const seq = this.captureVersion(db, object.object_id, JSON.stringify(this.shareCapturePayload(db, object)), object.title, "share");
            db.prepare("UPDATE objects SET read_token=?, shared_version_seq=? WHERE object_id=?").run(token, seq, object.object_id);
        }
        finally {
            db.close();
        }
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
    getByReadToken(token: string): StoredObject | undefined {
        const db = this.connect();
        try {
            const row = db.prepare("SELECT * FROM objects WHERE read_token=?").get(token);
            return row ? materialize(this.row(db, row)) : undefined;
        }
        finally {
            db.close();
        }
    }
    private snapshotDir() {
        return join(dirname(this.path), "artifact-snapshots");
    }
    writeArtifactSnapshot(objectId: string, snapshot: unknown) {
        if (!/^obj-[a-f0-9]{32}$/.test(objectId))
            throw new Error("invalid object id for artifact snapshot");
        const serialized = JSON.stringify(snapshot);
        if (serialized.length > 4 * 1024 * 1024)
            throw new Error("artifact snapshot too large");
        mkdirSync(this.snapshotDir(), { recursive: true });
        writeFileSync(join(this.snapshotDir(), objectId + ".json"), serialized, { flag: "wx" });
    }
    copyArtifactSnapshot(sourceObjectId: string, targetObjectId: string) {
        if (!/^obj-[a-f0-9]{32}$/.test(sourceObjectId) || !/^obj-[a-f0-9]{32}$/.test(targetObjectId))
            throw new Error("invalid object id for artifact snapshot");
        const source = join(this.snapshotDir(), sourceObjectId + ".json");
        if (!existsSync(source))
            return false;
        mkdirSync(this.snapshotDir(), { recursive: true });
        copyFileSync(source, join(this.snapshotDir(), targetObjectId + ".json"), constants.COPYFILE_EXCL);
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
            return { artifact: data.artifact ?? null, evidence: data.evidence, captured_at: typeof data.captured_at === "string" ? data.captured_at : "" };
        }
        catch {
            return undefined;
        }
    }
}
