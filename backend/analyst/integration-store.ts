import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { namespacedOwner, openProductDatabase } from "./product-store.js";
import { IntegrationError, type SourceSnapshot, type SourceSummary } from "./integration-schema.js";

export function integrationStorePath(env: NodeJS.ProcessEnv, backendRoot: string) {
    return env.DIME_INTEGRATION_STORE ?? join(backendRoot, "data", "sources.sqlite3");
}

export function serializeSourceRows(rows: SourceSnapshot["rows"]) {
    const serialized = JSON.stringify(rows);
    if (Buffer.byteLength(serialized) > 1_048_576)
        throw new IntegrationError(413, "That table is too large. Select fewer rows or columns.");
    return serialized;
}

export class IntegrationStore {
    constructor(readonly path: string) {}

    private connect() {
        const db = openProductDatabase(this.path);
        db.exec(`CREATE TABLE IF NOT EXISTS imported_sources (
            owner TEXT NOT NULL, id TEXT NOT NULL, revision INTEGER NOT NULL, project_id TEXT NOT NULL,
            updated_at TEXT NOT NULL, summary TEXT NOT NULL, rows_json TEXT NOT NULL,
            PRIMARY KEY (owner,id,revision)
        )`);
        return db;
    }

    list(owner: string, projectId?: string): SourceSummary[] {
        const db = this.connect();
        try {
            return db.prepare(`SELECT summary FROM imported_sources AS s
                WHERE owner=? AND (? IS NULL OR project_id=?)
                AND revision=(SELECT MAX(revision) FROM imported_sources WHERE owner=s.owner AND id=s.id)
                ORDER BY updated_at DESC, id`)
                .all(namespacedOwner(owner), projectId ?? null, projectId ?? null)
                .map(row => JSON.parse(String(row.summary)));
        } finally {
            db.close();
        }
    }

    get(owner: string, id: string, revision?: number): SourceSnapshot | undefined {
        const db = this.connect();
        try {
            const row = db.prepare(`SELECT summary, rows_json FROM imported_sources
                WHERE owner=? AND id=? AND (? IS NULL OR revision=?)
                ORDER BY revision DESC LIMIT 1`).get(namespacedOwner(owner), id, revision ?? null, revision ?? null);
            if (!row) return undefined;
            return { ...JSON.parse(String(row.summary)), rows: JSON.parse(String(row.rows_json)) };
        } finally {
            db.close();
        }
    }

    save(owner: string, input: Pick<SourceSnapshot, "project_id" | "title" | "kind" | "url" | "selection" | "rows" | "columns">, prior?: SourceSummary): SourceSnapshot {
        const now = new Date().toISOString();
        const { rows, ...meta } = input;
        const summary: SourceSummary = {
            ...meta, id: prior?.id ?? randomUUID().replaceAll("-", ""), revision: (prior?.revision ?? 0) + 1,
            created_at: prior?.created_at ?? now, updated_at: now, row_count: rows.length,
        };
        const serialized = serializeSourceRows(rows);
        const db = this.connect();
        try {
            const insert = db.prepare(`INSERT INTO imported_sources VALUES (?,?,?,?,?,?,?)
                ON CONFLICT(owner,id,revision) DO NOTHING`);
            const result = insert.run(namespacedOwner(owner), summary.id, summary.revision, summary.project_id,
                now, JSON.stringify(summary), serialized);
            if (!result.changes) throw new IntegrationError(409, "The source changed. Reopen it before refreshing.");
            return { ...summary, rows };
        } finally {
            db.close();
        }
    }
}
