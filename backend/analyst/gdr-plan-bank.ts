import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { scanSql, sqlVolatileFunctions } from "./evidence-cache.js";

export const GDR_POLICY_VERSION = "gdr-plan-bank-v1";
export const GDR_MAX_SQL_CHARS = 32000;

const MAX_ENTRIES = 1000;
const MAX_ENTRY_BYTES = 2_000_000;
const WRITE_RE = /\b(insert|update|delete|drop|alter|create|pragma|attach|copy|vacuum|detach|replace|merge|truncate|grant|revoke|begin|commit|rollback|transaction|install|load|export|import)\b/i;
const UNSAFE_RE = /\b(?:read|write|parquet_scan|csv_scan|json_scan|sqlite_scan|glob|pragma_table_info)[a-z0-9_]*\s*\(/i;
const SAMPLE_RE = /\b(tablesample|using\s+sample)\b/i;
const NONDETERMINISTIC_AGGREGATE_RE = /\b(any_value|first|last|list|listagg|array_agg|string_agg|group_concat|json_group_array|json_group_object|arg_min|arg_max|min_by|max_by|approx_quantile|approx_count_distinct|approx_top_k|mode)\s*\(/i;
const SESSION_RE = /\b(current_setting|getvariable|setvariable|txid_current)\s*\(/i;
const WINDOW_RE = /\bover\s*\(/i;
const SELECT_RE = /^\s*(select|with)\b/i;
const AGGREGATE_RE = /^\s*select\s+(?:count|sum|avg|min|max)\s*\(/i;

export type GdrSqlEligibility = {
    eligible: boolean;
    reason?: string;
};

export function gdrPilotEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
    const value = (env.DIME_GDR_PILOT ?? "").trim().toLowerCase();
    return value === "1" || value === "true" || value === "yes";
}

export function exactSqlHash(sql: string): string {
    return createHash("sha256").update(sql, "utf8").digest("hex");
}

function singleStatement(executable: string): boolean {
    const trimmed = executable.trim().replace(/;+\s*$/, "");
    return !trimmed.includes(";");
}


function clauseDepths(executable: string): number[] {
    const depths: number[] = [];
    let depth = 0;
    for (let index = 0; index < executable.length; index += 1) {
        depths[index] = depth;
        if (executable[index] === "(")
            depth += 1;
        else if (executable[index] === ")")
            depth = Math.max(0, depth - 1);
    }
    return depths;
}

function hasTopLevelClause(executable: string, pattern: RegExp): boolean {
    const depths = clauseDepths(executable);
    for (const match of executable.toLowerCase().matchAll(pattern))
        if (match.index !== undefined && depths[match.index] === 0)
            return true;
    return false;
}

function hasNestedClause(executable: string, pattern: RegExp): boolean {
    const depths = clauseDepths(executable);
    for (const match of executable.toLowerCase().matchAll(pattern))
        if (match.index !== undefined && (depths[match.index] ?? 0) > 0)
            return true;
    return false;
}

function deterministicShape(executable: string): boolean {
    if (hasTopLevelClause(executable, /\border\s+by\b/g))
        return true;
    if (hasTopLevelClause(executable, /\bgroup\s+by\b/g))
        return false;
    return AGGREGATE_RE.test(executable);
}

function topLevelMatch(executable: string, pattern: RegExp, start = 0): { index: number; length: number } | undefined {
    const depths = clauseDepths(executable);
    const lowered = executable.toLowerCase();
    pattern.lastIndex = start;
    for (let match = pattern.exec(lowered); match; match = pattern.exec(lowered)) {
        if (match.index < start)
            continue;
        if (depths[match.index] === 0)
            return { index: match.index, length: match[0].length };
    }
    return undefined;
}

function splitTopLevelList(text: string): string[] {
    const parts: string[] = [];
    let depth = 0;
    let start = 0;
    for (let index = 0; index < text.length; index += 1) {
        if (text[index] === "(")
            depth += 1;
        else if (text[index] === ")")
            depth = Math.max(0, depth - 1);
        else if (text[index] === "," && depth === 0) {
            parts.push(text.slice(start, index));
            start = index + 1;
        }
    }
    parts.push(text.slice(start));
    return parts;
}

function normalizedOrderKey(term: string, columns: string[]): string | undefined {
    let value = term.trim().toLowerCase();
    value = value.replace(/\s+nulls\s+(?:first|last)\s*$/i, "");
    value = value.replace(/\s+(?:asc|desc)\s*$/i, "");
    value = value.replace(/\s+nulls\s+(?:first|last)\s*$/i, "");
    if (/^\d+$/.test(value)) {
        const index = Number(value) - 1;
        const column = index >= 0 && index < columns.length ? columns[index] : undefined;
        return column?.toLowerCase();
    }
    return undefined;
}

export function gdrDeterministicResultShape(sql: string, domain: unknown): boolean {
    const data = domain && typeof domain === "object" && !Array.isArray(domain) ? domain as Record<string, unknown> : undefined;
    const rows = Array.isArray(data?.rows) ? data.rows : undefined;
    if (!rows)
        return false;
    if (rows.length <= 1)
        return true;
    const executable = scanSql(sql).executable;
    const order = topLevelMatch(executable, /\border\s+by\b/g);
    if (!order)
        return false;
    const orderStart = order.index + order.length;
    const endMatch = topLevelMatch(executable, /\b(?:limit|offset|fetch)\b/g, orderStart);
    const orderText = executable.slice(orderStart, endMatch?.index ?? executable.length).replace(/[\s;]+$/, "");
    const declared = Array.isArray(data?.columns) && data.columns.every(item => typeof item === "string")
        ? data.columns as string[]
        : rows[0] && typeof rows[0] === "object" && !Array.isArray(rows[0]) ? Object.keys(rows[0] as Record<string, unknown>) : [];
    const columns = declared.map(String);
    if (columns.length === 0 || new Set(columns.map(item => item.toLowerCase())).size !== columns.length)
        return false;
    const keys = new Set<string>();
    for (const part of splitTopLevelList(orderText)) {
        const key = normalizedOrderKey(part, columns);
        if (!key || !columns.some(column => column.toLowerCase() === key))
            return false;
        keys.add(key);
    }
    return keys.size === columns.length;
}

export function gdrSqlEligibility(sql: unknown): GdrSqlEligibility {
    if (typeof sql !== "string" || sql.trim().length === 0)
        return { eligible: false, reason: "missing_sql" };
    if (sql.length > GDR_MAX_SQL_CHARS)
        return { eligible: false, reason: "sql_too_long" };
    const executable = scanSql(sql).executable;
    if (!SELECT_RE.test(executable))
        return { eligible: false, reason: "not_select_or_with" };
    if (!singleStatement(executable))
        return { eligible: false, reason: "stacked_statement" };
    if (WRITE_RE.test(executable))
        return { eligible: false, reason: "mutation_surface" };
    if (UNSAFE_RE.test(executable))
        return { eligible: false, reason: "external_surface" };
    if (SAMPLE_RE.test(executable))
        return { eligible: false, reason: "sampling_surface" };
    if (NONDETERMINISTIC_AGGREGATE_RE.test(executable))
        return { eligible: false, reason: "nondeterministic_aggregate" };
    if (SESSION_RE.test(executable))
        return { eligible: false, reason: "session_state" };
    if (WINDOW_RE.test(executable))
        return { eligible: false, reason: "window_ordering" };
    if (hasNestedClause(executable, /\b(?:limit|offset|fetch)\b/g))
        return { eligible: false, reason: "nested_limit" };
    if (sqlVolatileFunctions(sql).length > 0)
        return { eligible: false, reason: "volatile_sql" };
    if (!/\bfrom\b/i.test(executable))
        return { eligible: false, reason: "warehouse_table_required" };
    if (!deterministicShape(executable))
        return { eligible: false, reason: "unordered_rows" };
    return { eligible: true };
}

function stableHash(parts: readonly string[]): string {
    const hash = createHash("sha256");
    for (const part of parts) {
        hash.update(part);
        hash.update("\0");
    }
    return hash.digest("hex");
}

export function gdrContextKey(queryHash: string, warehouseIdentity: string, implementationIdentity: string, policyVersion = GDR_POLICY_VERSION): string {
    return stableHash(["gdr-context-v1", policyVersion, implementationIdentity, warehouseIdentity, queryHash]);
}

export function gdrDecisionKey(queryHash: string, schemaFingerprint: string, warehouseIdentity: string, implementationIdentity: string, policyVersion = GDR_POLICY_VERSION): string {
    return stableHash(["gdr-decision-v1", policyVersion, implementationIdentity, warehouseIdentity, schemaFingerprint, queryHash]);
}


function stripRuntimeMeasurements(value: unknown): void {
    if (!value || typeof value !== "object")
        return;
    if (Array.isArray(value)) {
        for (const item of value)
            stripRuntimeMeasurements(item);
        return;
    }
    const record = value as Record<string, unknown>;
    const meta = record.meta;
    if (meta && typeof meta === "object" && !Array.isArray(meta)) {
        const metaRecord = meta as Record<string, unknown>;
        delete metaRecord.ms;
        delete metaRecord.budget_remaining_ms;
    }
    for (const item of Object.values(record))
        stripRuntimeMeasurements(item);
}

function stripTextPayloads(value: unknown): void {
    if (!value || typeof value !== "object" || Array.isArray(value))
        return;
    const record = value as Record<string, unknown>;
    const content = record.content;
    if (Array.isArray(content)) {
        for (const item of content) {
            if (!item || typeof item !== "object" || Array.isArray(item))
                continue;
            const text = (item as Record<string, unknown>).text;
            if (typeof text !== "string")
                continue;
            try {
                const parsed = JSON.parse(text) as unknown;
                stripRuntimeMeasurements(parsed);
                (item as Record<string, unknown>).text = JSON.stringify(parsed);
            }
            catch {
            }
        }
    }
    for (const item of Object.values(record))
        stripTextPayloads(item);
}

export function gdrBankableResponse(response: unknown): unknown | undefined {
    try {
        const clone = JSON.parse(JSON.stringify(response)) as unknown;
        stripRuntimeMeasurements(clone);
        stripTextPayloads(clone);
        return clone;
    }
    catch {
        return undefined;
    }
}

export type GdrReceipt = {
    args?: Record<string, unknown>;
    response: unknown;
};

type ReceiptRow = {
    payload: string;
    bytes: number;
};

export type GdrPlanBank = {
    lookupSchemaFingerprint(contextKey: string): string | undefined;
    storeSchemaFingerprint(contextKey: string, schemaFingerprint: string, tables: readonly string[]): void;
    lookupReceipt(decisionKey: string): GdrReceipt | undefined;
    storeReceipt(decisionKey: string, receipt: GdrReceipt, meta: { queryHash: string; schemaFingerprint: string; warehouseIdentity: string; implementationIdentity: string; policyVersion: string; tables: readonly string[] }): void;
};

function validHash(value: unknown): value is string {
    return typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
}

export function createGdrPlanBank(path: string, maxEntries = MAX_ENTRIES): GdrPlanBank {
    mkdirSync(dirname(path), { recursive: true });
    const db = new DatabaseSync(path);
    db.exec("PRAGMA busy_timeout=10000");
    db.exec("CREATE TABLE IF NOT EXISTS gdr_query_contexts (context_key TEXT PRIMARY KEY, schema_fingerprint TEXT NOT NULL, tables_json TEXT NOT NULL, created_at INTEGER NOT NULL, last_seen_at INTEGER NOT NULL)");
    db.exec("CREATE TABLE IF NOT EXISTS gdr_receipts (decision_key TEXT PRIMARY KEY, query_hash TEXT NOT NULL, schema_fingerprint TEXT NOT NULL, warehouse_identity TEXT NOT NULL, implementation_identity TEXT NOT NULL, policy_version TEXT NOT NULL, tables_json TEXT NOT NULL, payload TEXT NOT NULL, bytes INTEGER NOT NULL, created_at INTEGER NOT NULL, last_hit_at INTEGER NOT NULL, hits INTEGER NOT NULL DEFAULT 0)");
    const selectContext = db.prepare("SELECT schema_fingerprint FROM gdr_query_contexts WHERE context_key=?");
    const writeContext = db.prepare("INSERT OR REPLACE INTO gdr_query_contexts (context_key, schema_fingerprint, tables_json, created_at, last_seen_at) VALUES (?,?,?,?,?)");
    const selectReceipt = db.prepare("SELECT payload, bytes FROM gdr_receipts WHERE decision_key=?");
    const insertReceipt = db.prepare("INSERT OR REPLACE INTO gdr_receipts (decision_key, query_hash, schema_fingerprint, warehouse_identity, implementation_identity, policy_version, tables_json, payload, bytes, created_at, last_hit_at, hits) VALUES (?,?,?,?,?,?,?,?,?,?,?,0)");
    const countReceipts = db.prepare("SELECT COUNT(*) AS n FROM gdr_receipts");
    const evictReceipts = db.prepare("DELETE FROM gdr_receipts WHERE decision_key IN (SELECT decision_key FROM gdr_receipts ORDER BY last_hit_at ASC, rowid ASC LIMIT ?)");
    return {
        lookupSchemaFingerprint(contextKey) {
            try {
                const row = selectContext.get(contextKey) as { schema_fingerprint?: unknown } | undefined;
                return validHash(row?.schema_fingerprint) ? row.schema_fingerprint : undefined;
            }
            catch {
                return undefined;
            }
        },
        storeSchemaFingerprint(contextKey, schemaFingerprint, tables) {
            if (!validHash(schemaFingerprint) || !tables.every(table => typeof table === "string" && table.length > 0))
                return;
            try {
                const now = Date.now();
                writeContext.run(contextKey, schemaFingerprint, JSON.stringify([...tables].sort()), now, now);
            }
            catch {
            }
        },
        lookupReceipt(decisionKey) {
            try {
                const row = selectReceipt.get(decisionKey) as ReceiptRow | undefined;
                if (!row || row.bytes > MAX_ENTRY_BYTES)
                    return undefined;
                const parsed = JSON.parse(row.payload) as GdrReceipt;
                if (!parsed || typeof parsed !== "object" || parsed.response === undefined)
                    return undefined;
                return parsed;
            }
            catch {
                return undefined;
            }
        },
        storeReceipt(decisionKey, receipt, meta) {
            if (!validHash(meta.queryHash) || !validHash(meta.schemaFingerprint) || !validHash(meta.warehouseIdentity) || !validHash(meta.implementationIdentity) || meta.policyVersion !== GDR_POLICY_VERSION)
                return;
            try {
                const payload = JSON.stringify(receipt);
                if (payload.length > MAX_ENTRY_BYTES)
                    return;
                const now = Date.now();
                insertReceipt.run(decisionKey, meta.queryHash, meta.schemaFingerprint, meta.warehouseIdentity, meta.implementationIdentity, meta.policyVersion, JSON.stringify([...meta.tables].sort()), payload, payload.length, now, now);
                const rows = (countReceipts.get() as { n: number }).n;
                if (rows > maxEntries)
                    evictReceipts.run(rows - maxEntries);
            }
            catch {
            }
        }
    };
}

const banks = new Map<string, GdrPlanBank>();

export function gdrPlanBankFor(path: string | undefined): GdrPlanBank | undefined {
    if (!path)
        return undefined;
    const existing = banks.get(path);
    if (existing)
        return existing;
    try {
        const bank = createGdrPlanBank(path);
        banks.set(path, bank);
        return bank;
    }
    catch {
        return undefined;
    }
}

export function schemaIdentityFromSqlResult(domain: unknown): { fingerprint: string; tables: string[] } | undefined {
    if (!domain || typeof domain !== "object" || Array.isArray(domain))
        return undefined;
    const meta = (domain as Record<string, unknown>).meta;
    if (!meta || typeof meta !== "object" || Array.isArray(meta))
        return undefined;
    const identity = (meta as Record<string, unknown>).gdr_schema;
    if (!identity || typeof identity !== "object" || Array.isArray(identity))
        return undefined;
    const record = identity as Record<string, unknown>;
    const tables = Array.isArray(record.tables) ? record.tables.filter((table): table is string => typeof table === "string" && table.length > 0) : [];
    return validHash(record.fingerprint) && tables.length > 0
        ? { fingerprint: record.fingerprint, tables: [...new Set(tables)].sort() }
        : undefined;
}
