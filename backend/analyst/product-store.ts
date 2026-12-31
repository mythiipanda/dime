import { DatabaseSync } from "node:sqlite";
import { mkdirSync, readFileSync, existsSync, writeFileSync, lstatSync } from "node:fs";
import { dirname, resolve, parse } from "node:path";
import { randomUUID } from "node:crypto";
import { Type, type Static } from "typebox";
import { Value } from "typebox/value";
import { sourceRecordSchema, type SourceRecord } from "./python-tools.js";
import { storedAnswerSubmissionSchema, submissionCitedRefs, type AnswerSubmission } from "./submit-tool.js";
import { MEMORY_RETRIEVAL_LIMIT, MEMORY_ROWS_PER_RUN, MEMORY_TTL_MS, memoryMatchScore, normalizeMemoryEntity, normalizeMemoryMetric, normalizeMemorySeason, type EvidenceMemoryEntry } from "./memory.js";

const MAX_TURN_CHARS = 64000;
const MAX_HISTORY_TURNS = 24;

const turnSchema = Type.Object({
    role: Type.Union([Type.Literal("user"), Type.Literal("assistant")]),
    content: Type.String({ minLength: 1, maxLength: MAX_TURN_CHARS, pattern: "\\S" }),
    reasoning: Type.Optional(Type.String({ minLength: 1, maxLength: MAX_TURN_CHARS, pattern: "\\S" }))
});
const referenceSchema = Type.Object({ sequence: Type.Integer(), turn: Type.String(), run_id: Type.Union([Type.String(), Type.Null()]), turn_id: Type.Union([Type.String(), Type.Null()]) });
const artifactSchema = Type.Object({
    run_id: Type.String(),
    sources: Type.Array(sourceRecordSchema),
    source_refs: Type.Optional(Type.Array(Type.String())),
    submission: Type.Optional(storedAnswerSubmissionSchema)
});
export type Turn = Static<typeof turnSchema>;
export type Identity = {
    owner: string;
    thread: string;
};
export function namespacedOwner(owner: string): string {
    const trimmed = owner.trim().slice(0, 80);
    return trimmed.includes(":") ? trimmed : `anon:${trimmed}`;
}
function identity({ owner, thread }: Identity): Identity {
    if (!owner.trim() || !thread.trim())
        throw new Error("conversation identity must be non-empty");
    return { owner: namespacedOwner(owner), thread: thread.slice(0, 80) };
}
function rejectSymlinks(path: string) {
    for (let current = resolve(path);; current = dirname(current)) {
        if (lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink())
            throw new Error("product store cannot be a symlink");
        if (current === parse(current).root)
            break;
    }
    for (const suffix of ["-journal", "-wal", "-shm"]) {
        if (lstatSync(path + suffix, { throwIfNoEntry: false })?.isSymbolicLink())
            throw new Error("product store auxiliary file cannot be a symlink");
    }
}
export function openProductDatabase(path: string, wal = true) {
    rejectSymlinks(path);
    mkdirSync(dirname(path), { recursive: true });
    const db = new DatabaseSync(path);
    db.exec("PRAGMA busy_timeout=10000");
    if (wal)
        db.exec("PRAGMA journal_mode=WAL");
    return db;
}
export class ProductStore {
    constructor(readonly path: string, readonly sources: string) { }
    private connect() {
        const db = openProductDatabase(this.path);
        db.exec(`CREATE TABLE IF NOT EXISTS conversations (owner TEXT NOT NULL, thread TEXT NOT NULL, sequence INTEGER NOT NULL, turn TEXT NOT NULL, run_id TEXT, turn_id TEXT, PRIMARY KEY(owner,thread,sequence));
            CREATE TABLE IF NOT EXISTS branches (owner TEXT NOT NULL, thread TEXT NOT NULL, branch_id TEXT NOT NULL, parent_sequence INTEGER NOT NULL, parent_run_id TEXT, parent_turn_id TEXT, PRIMARY KEY(owner,thread,branch_id));
            CREATE TABLE IF NOT EXISTS branch_evidence (owner TEXT NOT NULL,thread TEXT NOT NULL,branch_id TEXT NOT NULL,evidence_id TEXT NOT NULL,envelope TEXT NOT NULL,rows_hash TEXT NOT NULL,PRIMARY KEY(owner,thread,branch_id,evidence_id));
            CREATE TABLE IF NOT EXISTS branch_reuses (owner TEXT NOT NULL,thread TEXT NOT NULL,branch_id TEXT NOT NULL,evidence_id TEXT NOT NULL,parent_run_id TEXT,parent_turn_id TEXT,PRIMARY KEY(owner,thread,branch_id,evidence_id));
            CREATE TABLE IF NOT EXISTS turn_evidence (owner TEXT NOT NULL,thread TEXT NOT NULL,sequence INTEGER NOT NULL,evidence_id TEXT NOT NULL,envelope TEXT NOT NULL,rows_hash TEXT NOT NULL,PRIMARY KEY(owner,thread,sequence,evidence_id));
            CREATE TABLE IF NOT EXISTS evidence_memory (owner TEXT NOT NULL,entity TEXT NOT NULL,entity_key TEXT NOT NULL,season TEXT NOT NULL,metric TEXT NOT NULL,metric_key TEXT NOT NULL,claim TEXT NOT NULL,source_refs TEXT NOT NULL,run_id TEXT NOT NULL,thread_id TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(owner,entity_key,season,metric_key));
            CREATE INDEX IF NOT EXISTS evidence_memory_owner_created ON evidence_memory(owner,created_at);`);
        for (const table of ["conversations", "branches", "branch_evidence", "branch_reuses", "turn_evidence", "evidence_memory"])
            db.exec(`UPDATE ${table} SET owner='anon:'||owner WHERE instr(owner,':')=0`);
        const columns = db.prepare("PRAGMA table_info(conversations)").all();
        for (const name of ["run_id", "turn_id"])
            if (!columns.some(row => row.name === name))
                db.exec(`ALTER TABLE conversations ADD COLUMN ${name} TEXT`);
        return db;
    }
    references(input: Identity) {
        const { owner, thread } = identity(input), db = this.connect();
        try {
            return db.prepare("SELECT sequence,turn,run_id,turn_id FROM conversations WHERE owner=? AND thread=? ORDER BY sequence").all(owner, thread).map(row => {
                if (!Value.Check(referenceSchema, row))
                    throw new Error("Invalid conversation reference");
                const turn: unknown = JSON.parse(row.turn);
                if (!Value.Check(turnSchema, turn))
                    throw new Error("Invalid conversation turn");
                return row;
            });
        }
        finally {
            db.close();
        }
    }
    read(input: Identity): Turn[] {
        return this.references(input).slice(-MAX_HISTORY_TURNS).map(row => {
            const turn: unknown = JSON.parse(row.turn);
            if (!Value.Check(turnSchema, turn))
                throw new Error("Invalid conversation turn");
            return turn;
        });
    }
    branches(input: Identity) {
        const { owner, thread } = identity(input), db = this.connect();
        try {
            return db.prepare("SELECT branch_id,parent_sequence,parent_run_id,parent_turn_id FROM branches WHERE owner=? AND thread=? ORDER BY rowid").all(owner, thread).map(row => ({ branch_id: row.branch_id, parent_sequence: row.parent_sequence, parent_run_id: row.parent_run_id, parent_turn_id: row.parent_turn_id, owner, thread }));
        }
        finally {
            db.close();
        }
    }
    branchCounts(input: Identity, branch: string) {
        const db = this.connect(), { owner, thread } = identity(input);
        try {
            const count = (table: string) => {
                if (!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(table))
                    return 0;
                return db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE owner=? AND thread=? AND branch_id=?`).get(owner, thread, branch)?.n ?? 0;
            };
            return { evidence_count: count("branch_evidence"), reused_count: count("branch_reuses") };
        }
        finally {
            db.close();
        }
    }
    crossThreadDigest(input: Identity, limit = 5): { thread: string; question: string; answer: string }[] {
        const { owner, thread } = identity(input), db = this.connect();
        try {
            const threads = db.prepare("SELECT thread, MAX(rowid) AS latest FROM conversations WHERE owner=? AND thread!=? GROUP BY thread ORDER BY latest DESC LIMIT ?").all(owner, thread, limit * 4);
            const digest: { thread: string; question: string; answer: string }[] = [];
            for (const row of threads) {
                if (digest.length >= limit)
                    break;
                const turns = db.prepare("SELECT turn FROM conversations WHERE owner=? AND thread=? ORDER BY sequence").all(owner, row.thread as string);
                let question = "";
                let answer = "";
                for (const entry of turns) {
                    try {
                        const parsed = JSON.parse(entry.turn as string);
                        if (parsed.role === "user" && !question)
                            question = String(parsed.content ?? "").slice(0, 200);
                        if (parsed.role === "assistant")
                            answer = String(parsed.content ?? "").slice(0, 280);
                    }
                    catch {
                    }
                }
                if (question && answer)
                    digest.push({ thread: row.thread as string, question, answer });
            }
            return digest;
        }
        finally {
            db.close();
        }
    }
    saveMemory(input: Identity, rows: EvidenceMemoryEntry[]) {
        const { owner } = identity(input), db = this.connect();
        try {
            const cutoff = new Date(Date.now() - MEMORY_TTL_MS).toISOString();
            db.exec("BEGIN IMMEDIATE");
            db.prepare("DELETE FROM evidence_memory WHERE created_at<?").run(cutoff);
            const insert = db.prepare("INSERT OR REPLACE INTO evidence_memory(owner,entity,entity_key,season,metric,metric_key,claim,source_refs,run_id,thread_id,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)");
            const existing = db.prepare("SELECT created_at FROM evidence_memory WHERE owner=? AND entity_key=? AND season=? AND metric_key=?");
            for (const row of rows.slice(0, MEMORY_ROWS_PER_RUN)) {
                const entity = row.entity.replace(/\s+/g, " ").trim().slice(0, 100);
                const metric = row.metric.replace(/\s+/g, " ").trim().slice(0, 100);
                const claim = row.claim.replace(/\s+/g, " ").trim().slice(0, 220);
                const refs = [...new Set(row.source_refs.filter(ref => typeof ref === "string" && ref.trim()).map(ref => ref.trim().slice(0, 120)))].slice(0, 4);
                if (!entity || !metric || !claim || refs.length === 0 || !row.run_id || !row.thread_id || !row.created_at || row.created_at < cutoff)
                    continue;
                const entityKey = normalizeMemoryEntity(entity);
                const season = normalizeMemorySeason(row.season);
                const metricKey = normalizeMemoryMetric(metric);
                const prior = existing.get(owner, entityKey, season, metricKey);
                if (prior && String(prior.created_at ?? "") > row.created_at)
                    continue;
                insert.run(owner, entity, entityKey, season, metric, metricKey, claim, JSON.stringify(refs), row.run_id.slice(0, 80), row.thread_id.slice(0, 80), row.created_at.slice(0, 40));
            }
            db.exec("COMMIT");
        }
        catch (error) {
            db.exec("ROLLBACK");
            throw error;
        }
        finally {
            db.close();
        }
    }
    memoryMatches(input: Identity, question: string, limit = MEMORY_RETRIEVAL_LIMIT): EvidenceMemoryEntry[] {
        const { owner } = identity(input), db = this.connect();
        try {
            const cutoff = new Date(Date.now() - MEMORY_TTL_MS).toISOString();
            db.prepare("DELETE FROM evidence_memory WHERE created_at<?").run(cutoff);
            const rows = db.prepare("SELECT entity,season,metric,claim,source_refs,run_id,thread_id,created_at FROM evidence_memory WHERE owner=? ORDER BY created_at DESC").all(owner);
            const matched: { score: number; row: EvidenceMemoryEntry }[] = [];
            for (const raw of rows) {
                let refs: unknown;
                try {
                    refs = JSON.parse(String(raw.source_refs ?? "[]"));
                }
                catch {
                    continue;
                }
                if (!Array.isArray(refs) || refs.some(ref => typeof ref !== "string"))
                    continue;
                const row: EvidenceMemoryEntry = {
                    entity: String(raw.entity ?? ""),
                    season: String(raw.season ?? ""),
                    metric: String(raw.metric ?? ""),
                    claim: String(raw.claim ?? ""),
                    source_refs: refs,
                    run_id: String(raw.run_id ?? ""),
                    thread_id: String(raw.thread_id ?? ""),
                    created_at: String(raw.created_at ?? "")
                };
                const score = memoryMatchScore(question, row);
                if (score > 0)
                    matched.push({ score, row });
            }
            matched.sort((a, b) => b.score - a.score || b.row.created_at.localeCompare(a.row.created_at));
            return matched.slice(0, Math.max(0, Math.min(limit, MEMORY_RETRIEVAL_LIMIT))).map(entry => entry.row);
        }
        finally {
            db.close();
        }
    }
    createBranch(input: Identity, sequence: number, branchId?: string | null) {
        const { owner, thread } = identity(input), db = this.connect();
        const branch = branchId?.trim().slice(0, 64) ?? "br-" + randomUUID().replaceAll("-", "").slice(0, 12);
        try {
            const parent = db.prepare("SELECT run_id,turn_id FROM conversations WHERE owner=? AND thread=? AND sequence=?").get(owner, thread, sequence);
            if (!parent)
                throw new Error(`branch parent sequence ${sequence} is missing for thread '${thread}'`);
            if (db.prepare("SELECT 1 FROM branches WHERE owner=? AND thread=? AND branch_id=?").get(owner, thread, branch))
                throw new Error(`duplicate branch id: ${branch}`);
            db.prepare("INSERT INTO branches VALUES(?,?,?,?,?,?)").run(owner, thread, branch, sequence, parent.run_id, parent.turn_id);
            return { branch_id: branch, owner, thread, parent_sequence: sequence, parent_run_id: parent.run_id, parent_turn_id: parent.turn_id };
        }
        finally {
            db.close();
        }
    }
    append(input: Identity, question: string, answer: string, run: string, reasoning?: string) {
        const { owner, thread } = identity(input), db = this.connect();
        const boundedReasoning = reasoning?.trim().slice(0, MAX_TURN_CHARS);
        try {
            db.exec("BEGIN IMMEDIATE");
            const last = db.prepare("SELECT sequence,run_id,turn_id FROM conversations WHERE owner=? AND thread=? ORDER BY sequence DESC LIMIT 1").get(owner, thread);
            const sequence = last?.sequence ?? 0;
            if (typeof sequence !== "number")
                throw new Error("Invalid sequence");
            const insert = db.prepare("INSERT INTO conversations(owner,thread,sequence,turn,run_id,turn_id) VALUES(?,?,?,?,?,?)");
            insert.run(owner, thread, sequence + 1, JSON.stringify({ role: "user", content: question.slice(0, MAX_TURN_CHARS) }), run, run);
            insert.run(owner, thread, sequence + 2, JSON.stringify({ role: "assistant", content: answer.slice(0, MAX_TURN_CHARS), ...(boundedReasoning ? { reasoning: boundedReasoning } : {}) }), run, run);
            if (last)
                db.prepare("INSERT INTO branches VALUES(?,?,?,?,?,?)").run(owner, thread, "br-" + randomUUID().replaceAll("-", "").slice(0, 12), sequence, last.run_id, last.turn_id);
            db.exec("COMMIT");
        }
        catch (error) {
            db.exec("ROLLBACK");
            throw error;
        }
        finally {
            db.close();
        }
    }
    private artifact(run: string) {
        if (!/^run-[a-f0-9]{32}$/.test(run))
            return;
        const path = resolve(this.sources, run + ".json");
        if (!existsSync(path))
            return;
        const data: unknown = JSON.parse(readFileSync(path, "utf8"));
        if (!Value.Check(artifactSchema, data) || data.run_id !== run)
            throw new Error("Source artifact identity mismatch");
        return data;
    }
    private artifacts(input: Identity) {
        const artifacts = new Map<string, Static<typeof artifactSchema>>();
        for (const { run_id: run } of this.references(input)) {
            if (!run || artifacts.has(run))
                continue;
            const data = this.artifact(run);
            if (data) artifacts.set(run, data);
        }
        return artifacts;
    }
    priorSources(input: Identity) {
        return [...new Map([...this.artifacts(input).values()].flatMap(a => a.sources.map(record => [record.ref, record] satisfies [
                string,
                SourceRecord
            ]))).values()];
    }
    priorSubmissions(input: Identity) {
        const artifacts = this.artifacts(input), seen = new Set<string>();
        const out: { run_id: string; submission: AnswerSubmission }[] = [];
        for (const { run_id } of this.references(input)) {
            if (!run_id || seen.has(run_id))
                continue;
            seen.add(run_id);
            const submission = artifacts.get(run_id)?.submission;
            if (submission)
                out.push({ run_id, submission });
        }
        return out;
    }
    readSources(input: Identity, run: string, scope: "thread" | "answer" = "thread") {
        const runs = [...new Set(this.references(input).map(row => row.run_id))];
        const index = runs.indexOf(run);
        const artifact = index >= 0 ? this.artifact(run) : undefined;
        if (!artifact)
            throw new Error("Source not found");
        const current = artifact.sources.map(source => source.ref);
        let refs = artifact.source_refs ?? current;
        if (scope === "answer") {
            const cited = submissionCitedRefs(artifact.submission);
            refs = cited.size ? refs.filter(ref => cited.has(ref)) : current;
        }
        const records = new Map(artifact.sources.map(record => [record.ref, record]));
        const missing = new Set(refs.filter(ref => !records.has(ref)));
        // A follow-up can cite an earlier turn. Skip unrelated files for self-contained answers.
        for (let i = index - 1; i >= 0 && missing.size; i--) {
            const prior = runs[i];
            if (!prior) continue;
            for (const record of this.artifact(prior)?.sources ?? []) {
                if (missing.delete(record.ref)) records.set(record.ref, record);
            }
        }
        return {
            run_id: run,
            sources: refs.map(ref => {
                const record = records.get(ref);
                if (!record)
                    throw new Error("Source not found");
                return record;
            }),
            ...(artifact.submission ? { submission: artifact.submission } : {})
        };
    }
    saveSources(run: string, sources: SourceRecord[], records: SourceRecord[], submission?: AnswerSubmission) {
        mkdirSync(this.sources, { recursive: true });
        writeFileSync(resolve(this.sources, run + ".json"), JSON.stringify({
            run_id: run,
            sources,
            source_refs: records.map(r => r.ref),
            ...(submission ? { submission } : {})
        }), { flag: "wx" });
    }
}

export function formatCrossThreadDigest(entries: { thread: string; question: string; answer: string }[]): string | undefined {
    if (entries.length === 0)
        return undefined;
    const lines: string[] = [];
    let budget = 2400;
    for (const entry of entries) {
        const answer = entry.answer.replace(/\s+/g, " ").trim().slice(0, 240);
        const question = entry.question.replace(/\s+/g, " ").trim().slice(0, 160);
        const line = `- asked: "${question}" → answered: "${answer}${entry.answer.length > 240 ? "…" : ""}"`;
        if (line.length + 1 > budget)
            break;
        lines.push(line);
        budget -= line.length + 1;
    }
    return lines.length > 0 ? lines.join("\n") : undefined;
}
