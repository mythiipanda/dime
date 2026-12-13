import { createHash } from "node:crypto";
import { closeSync, fstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const MAX_ENTRIES = 500;
const MAX_ENTRY_BYTES = 2_000_000;
const HASH_READ_BYTES = 1 << 20;
const UNCACHED_KEY_PREFIX = "uncacheable:";
const VOLATILE_SQL_MARKER = "dime-volatile-sql-never-cache";

const EXCLUDED_TOOLS = new Set([
    "run_python", "web_search", "web_fetch", "load_skill", "submit_answer", "verify_answer_numbers", "run_status",
    "get_today", "get_morning_briefing", "get_team_daily_brief", "get_news_feed", "get_rest", "get_rest_advantage",
    "get_warehouse_freshness", "get_dataset_freshness", "get_watchlist", "get_leaderboard_deltas", "get_game_prediction", "get_playoff_sim", "get_win_prob"
]);

function networkTools(): Set<string> {
    try {
        const manifest = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../tools/manifest.json"), "utf8")) as { tools?: { name?: string; network_source?: unknown }[] };
        return new Set((manifest.tools ?? []).filter(tool => typeof tool.name === "string" && tool.network_source !== undefined).map(tool => tool.name as string));
    }
    catch {
        return new Set();
    }
}

const NETWORK_TOOLS = networkTools();

export function evidenceCacheEligible(tool: string): boolean {
    return !EXCLUDED_TOOLS.has(tool) && !NETWORK_TOOLS.has(tool);
}

type FileShape = {
    dev: bigint;
    ino: bigint;
    size: bigint;
    mtimeNs: bigint;
    ctimeNs: bigint;
};

function shapeKey(shape: FileShape): string {
    return `${shape.dev}:${shape.ino}:${shape.size}:${shape.mtimeNs}:${shape.ctimeNs}`;
}

function hashStableFile(path: string): { digest: string; shape: string } | undefined {
    const buffer = Buffer.allocUnsafe(HASH_READ_BYTES);
    for (let attempt = 0; attempt < 3; attempt += 1) {
        let fd: number | undefined;
        try {
            fd = openSync(path, "r");
            const before = fstatSync(fd, { bigint: true });
            if (!before.isFile())
                return undefined;
            const hash = createHash("sha256");
            let bytes = 0;
            while ((bytes = readSync(fd, buffer, 0, buffer.length, null)) > 0)
                hash.update(buffer.subarray(0, bytes));
            const after = fstatSync(fd, { bigint: true });
            if (shapeKey(before) === shapeKey(after))
                return { digest: hash.digest("hex"), shape: shapeKey(before) };
        }
        catch {
            return undefined;
        }
        finally {
            if (fd !== undefined) {
                try {
                    closeSync(fd);
                }
                catch {
                }
            }
        }
    }
    return undefined;
}

function sidecarDigest(path: string, stat: FileShape): string | undefined {
    try {
        const text = readFileSync(`${path}.sha256cache`, "utf8");
        const freshness = /"freshness"\s*:\s*\[\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\]/.exec(text);
        const digest = /"digest"\s*:\s*"([0-9a-f]{64})"/.exec(text);
        if (!freshness || !digest)
            return undefined;
        const after = statSync(path, { bigint: true });
        if (shapeKey(after) !== shapeKey(stat))
            return undefined;
        const shape = [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].map(String);
        return freshness.slice(1, 6).every((part, index) => part === shape[index]) ? digest[1] : undefined;
    }
    catch {
        return undefined;
    }
}

function writeSidecarDigest(path: string, stat: FileShape, digest: string): void {
    try {
        const freshness = [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].map(value => value.toString()).join(", ");
        const sidecar = `${path}.sha256cache`;
        writeFileSync(`${sidecar}.tmp`, `{"freshness": [${freshness}], "digest": "${digest}"}`);
        renameSync(`${sidecar}.tmp`, sidecar);
    }
    catch {
    }
}

const warehouseDigests = new Map<string, { shape: string; digest: string }>();

function warehouseInputFingerprint(path: string, warehouseDigest: string): string | undefined {
    const hash = createHash("sha256");
    hash.update("warehouse-inputs-v1");
    hash.update("\0");
    hash.update(warehouseDigest);
    hash.update("\0");
    const dictionaryPath = join(dirname(path), "data_dictionary.json");
    try {
        const stat = statSync(dictionaryPath, { bigint: true });
        if (!stat.isFile()) {
            hash.update("data_dictionary:absent");
        }
        else {
            const shape = shapeKey(stat);
            let digest = warehouseDigests.get(dictionaryPath)?.shape === shape
                ? warehouseDigests.get(dictionaryPath)?.digest
                : undefined;
            if (!digest) {
                const hashed = hashStableFile(dictionaryPath);
                if (!hashed)
                    return undefined;
                warehouseDigests.set(dictionaryPath, hashed);
                digest = hashed.digest;
            }
            hash.update("data_dictionary:");
            hash.update(digest);
        }
    }
    catch {
        hash.update("data_dictionary:absent");
    }
    return hash.digest("hex");
}

export function warehouseFingerprint(path: string | undefined): string | undefined {
    if (!path)
        return undefined;
    try {
        const stat = statSync(path, { bigint: true });
        if (!stat.isFile())
            return undefined;
        const shape = shapeKey(stat);
        let digest: string | undefined;
        const cached = warehouseDigests.get(path);
        if (cached?.shape === shape) {
            digest = cached.digest;
        }
        else {
            const sidecar = sidecarDigest(path, stat);
            if (sidecar) {
                warehouseDigests.set(path, { shape, digest: sidecar });
                digest = sidecar;
            }
        }
        if (!digest) {
            const hashed = hashStableFile(path);
            if (!hashed || hashed.shape !== shape)
                return undefined;
            warehouseDigests.set(path, hashed);
            writeSidecarDigest(path, stat, hashed.digest);
            digest = hashed.digest;
        }
        return warehouseInputFingerprint(path, digest);
    }
    catch {
        return undefined;
    }
}

function hashTreeFiles(root: string, hash: ReturnType<typeof createHash>, base: string): void {
    let entries;
    try {
        entries = readdirSync(root, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    }
    catch {
        return;
    }
    for (const entry of entries) {
        const path = join(root, entry.name);
        if (entry.isDirectory()) {
            if (entry.name !== "node_modules" && entry.name !== "__pycache__")
                hashTreeFiles(path, hash, base);
            continue;
        }
        if (!entry.isFile() || !/\.(?:py|md|mjs|js|ts|json|csv|sql|ya?ml|toml|txt)$/.test(entry.name))
            continue;
        try {
            hash.update(relative(base, path));
            hash.update("\0");
            hash.update(readFileSync(path));
            hash.update("\0");
        }
        catch {
        }
    }
}

let implementationFingerprintValue: string | undefined;

export function evidenceImplementationFingerprint(): string {
    if (implementationFingerprintValue)
        return implementationFingerprintValue;
    const hash = createHash("sha256");
    const moduleDir = dirname(fileURLToPath(import.meta.url));
    const backendRoot = join(moduleDir, "..", "..");
    hashTreeFiles(join(backendRoot, "shared"), hash, backendRoot);
    hashTreeFiles(join(backendRoot, "analyst"), hash, backendRoot);
    for (const file of ["requirements.txt", "requirements-lock.txt", "requirements-test.txt"]) {
        try {
            const path = join(backendRoot, file);
            hash.update(file);
            hash.update("\0");
            hash.update(readFileSync(path));
            hash.update("\0");
        }
        catch {
        }
    }
    hash.update(process.version);
    hash.update("\0");
    for (const key of [
        "DIME_CAREER_CACHE_TTL_S",
        "DIME_CBB_CACHE_TTL_S",
        "DIME_COMBINE_CACHE_TTL_S",
        "DIME_INJURIES_CACHE_TTL_S",
        "DIME_REVISION",
        "DIME_SCOUT_PACK_TTL_S",
        "DIME_SQL_RESULT_BYTES",
        "DIME_STRICT_NONEMPTY_SQL",
        "PYTHONPATH"
    ]) {
        hash.update(key);
        hash.update("=");
        hash.update(process.env[key] ?? "");
        hash.update("\0");
    }
    implementationFingerprintValue = hash.digest("hex");
    return implementationFingerprintValue;
}

function evidenceCacheKeyWithImplementation(revision: string, tool: string, canonicalArgs: string, implementationRevision: string): string {
    const digest = createHash("sha256")
        .update("v2")
        .update("\0")
        .update(implementationRevision)
        .update("\0")
        .update(revision)
        .update("\0")
        .update(tool)
        .update("\0")
        .update(canonicalArgs)
        .digest("hex");
    return canonicalArgs.includes(VOLATILE_SQL_MARKER) ? `${UNCACHED_KEY_PREFIX}${digest}` : digest;
}

export function evidenceCacheKey(revision: string, tool: string, canonicalArgs: string): string {
    return evidenceCacheKeyWithImplementation(revision, tool, canonicalArgs, evidenceImplementationFingerprint());
}

export function scanSql(sql: string): { canonical: string; executable: string } {
    const canonical: string[] = [];
    const executable: string[] = [];
    let pendingWhitespace = false;
    let i = 0;
    while (i < sql.length) {
        const ch = sql[i];
        const next = sql[i + 1];
        if (ch === "-" && next === "-") {
            let end = sql.indexOf("\n", i + 2);
            if (end < 0)
                end = sql.length;
            executable.push(" ");
            pendingWhitespace = true;
            i = end;
            continue;
        }
        if (ch === "/" && next === "*") {
            const close = sql.indexOf("*/", i + 2);
            executable.push(" ");
            pendingWhitespace = true;
            i = close < 0 ? sql.length : close + 2;
            continue;
        }
        if (ch === "'" || ch === '"') {
            if (pendingWhitespace && canonical.length > 0) {
                canonical.push(" ");
                pendingWhitespace = false;
            }
            let end = i + 1;
            while (end < sql.length) {
                if (sql[end] === ch) {
                    if (sql[end + 1] === ch) {
                        end += 2;
                        continue;
                    }
                    end += 1;
                    break;
                }
                end += 1;
            }
            const quoted = sql.slice(i, Math.min(end, sql.length));
            canonical.push(quoted);
            if (ch === "\"") {
                executable.push(" ");
                executable.push(quoted.slice(1, Math.max(1, quoted.length - 1)));
                executable.push(" ");
            }
            else {
                executable.push(" ".repeat(quoted.length));
            }
            i = end;
            continue;
        }
        if (/\s/.test(ch)) {
            pendingWhitespace = canonical.length > 0;
            executable.push(" ");
            i += 1;
            continue;
        }
        if (pendingWhitespace && canonical.length > 0)
            canonical.push(" ");
        pendingWhitespace = false;
        canonical.push(ch.toLowerCase());
        executable.push(ch);
        i += 1;
    }
    return {
        canonical: compactCanonicalSql(canonical.join("")).replace(/[\s;]+$/, ""),
        executable: executable.join("")
    };
}

function sqlCanonicalPunctuation(ch: string | undefined): boolean {
    return ch !== undefined && "(),.=<>+-*/%".includes(ch);
}

function compactCanonicalSql(text: string): string {
    let out = "";
    let quote: string | undefined;
    for (let i = 0; i < text.length; i += 1) {
        const ch = text[i];
        if (ch === undefined)
            continue;
        if (quote) {
            out += ch;
            if (ch === quote) {
                if (text[i + 1] === quote) {
                    out += text[i + 1];
                    i += 1;
                }
                else {
                    quote = undefined;
                }
            }
            continue;
        }
        if (ch === "'" || ch === '"') {
            quote = ch;
            out += ch;
            continue;
        }
        if (/\s/.test(ch)) {
            const previous = out.at(-1);
            const next = text[i + 1];
            if (!sqlCanonicalPunctuation(previous) && !sqlCanonicalPunctuation(next) && previous !== undefined && previous !== " ")
                out += " ";
            continue;
        }
        if (sqlCanonicalPunctuation(ch)) {
            while (out.endsWith(" "))
                out = out.slice(0, -1);
        }
        out += ch;
    }
    return out;
}

function sqlWordChar(ch: string | undefined): boolean {
    return ch !== undefined && /[a-z0-9_$]/.test(ch);
}

function topLevelSqlKeywordIndex(text: string, keyword: string, start = 0): number {
    let depth = 0;
    let quote: string | undefined;
    for (let i = 0; i < text.length; i += 1) {
        const ch = text[i];
        if (quote) {
            if (ch === quote) {
                if (text[i + 1] === quote)
                    i += 1;
                else
                    quote = undefined;
            }
            continue;
        }
        if (ch === "'" || ch === '"') {
            quote = ch;
            continue;
        }
        if (ch === "(") {
            depth += 1;
            continue;
        }
        if (ch === ")") {
            depth = Math.max(0, depth - 1);
            continue;
        }
        if (depth === 0 && i >= start && text.startsWith(keyword, i) && !sqlWordChar(text[i - 1]) && !sqlWordChar(text[i + keyword.length]))
            return i;
    }
    return -1;
}

function topLevelSqlOrderByIndex(text: string): number {
    let start = 0;
    for (;;) {
        const index = topLevelSqlKeywordIndex(text, "order", start);
        if (index < 0)
            return -1;
        if (/^order\s+by(?:\s|$)/.test(text.slice(index)))
            return index;
        start = index + "order".length;
    }
}

const SQL_ALIAS_STOPWORDS = new Set([
    "and", "as", "by", "case", "cross", "distinct", "else", "end", "except", "from", "full", "group", "having",
    "inner", "intersect", "join", "left", "limit", "natural", "offset", "on", "or", "order", "qualify", "right",
    "select", "then", "union", "using", "when", "where", "window"
]);

function splitTopLevelSqlCommas(text: string): string[] {
    const parts: string[] = [];
    let depth = 0;
    let quote: string | undefined;
    let start = 0;
    for (let i = 0; i < text.length; i += 1) {
        const ch = text[i];
        if (quote) {
            if (ch === quote) {
                if (text[i + 1] === quote)
                    i += 1;
                else
                    quote = undefined;
            }
            continue;
        }
        if (ch === "'" || ch === '"') {
            quote = ch;
            continue;
        }
        if (ch === "(") {
            depth += 1;
            continue;
        }
        if (ch === ")") {
            depth = Math.max(0, depth - 1);
            continue;
        }
        if (ch === "," && depth === 0) {
            parts.push(text.slice(start, i));
            start = i + 1;
        }
    }
    parts.push(text.slice(start));
    return parts;
}

function normalizeSqlProjectionItem(item: string, tableAlias?: string): string {
    const trimmed = tableAlias ? stripSqlAliasQualifier(item.trim(), tableAlias) : item.trim();
    const asIndex = topLevelSqlKeywordIndex(trimmed, "as");
    if (asIndex > 0) {
        const expression = trimmed.slice(0, asIndex).trim();
        const alias = trimmed.slice(asIndex + "as".length).trim();
        if (expression && ((/^[a-z_][a-z0-9_$]*$/.test(alias) && !SQL_ALIAS_STOPWORDS.has(alias)) || /^"(?:[^"]|"")+"$/.test(alias)))
            return expression;
        return trimmed;
    }
    const implicit = /^((?:[a-z_][a-z0-9_$]*\.)*[a-z_][a-z0-9_$]*|\*)\s+([a-z_][a-z0-9_$]*)$/.exec(trimmed);
    if (!implicit || !implicit[1] || !implicit[2])
        return trimmed;
    return SQL_ALIAS_STOPWORDS.has(implicit[2]) ? trimmed : implicit[1];
}

function normalizeSqlProjection(projection: string, tableAlias?: string): string | undefined {
    const distinctless = projection.replace(/^distinct\s+/, "");
    const items = splitTopLevelSqlCommas(distinctless).map(item => normalizeSqlProjectionItem(item, tableAlias));
    if (items.some(item => !item))
        return undefined;
    return items.sort().join(",");
}

function stripSqlAliasQualifier(text: string, alias: string): string {
    let out = "";
    let quote: string | undefined;
    for (let i = 0; i < text.length; i += 1) {
        const ch = text[i];
        if (quote) {
            out += ch;
            if (ch === quote) {
                if (text[i + 1] === quote) {
                    out += text[i + 1];
                    i += 1;
                }
                else {
                    quote = undefined;
                }
            }
            continue;
        }
        if (ch === "'" || ch === '"') {
            quote = ch;
            out += ch;
            continue;
        }
        const before = text[i - 1];
        const afterDot = text[i + alias.length + 1];
        if (text.startsWith(`${alias}.`, i) && !sqlWordChar(before) && before !== "." && (sqlWordChar(afterDot) || afterDot === '"')) {
            i += alias.length;
            continue;
        }
        out += ch;
    }
    return out;
}

function simpleSqlTableAlias(rowCore: string): { table: string; rest: string; alias: string; explicit: boolean } | undefined {
    if (/[(),]/.test(rowCore) || topLevelSqlKeywordIndex(rowCore, "join") >= 0)
        return undefined;
    const clause = /\s+(?:where|group|having|qualify|window)\b/.exec(rowCore);
    const head = clause ? rowCore.slice(0, clause.index) : rowCore;
    const rest = clause ? rowCore.slice(clause.index) : "";
    const parts = head.split(/\s+/).filter(Boolean);
    if (parts.length !== 2 && parts.length !== 3)
        return undefined;
    const table = parts[0];
    const alias = parts.length === 2 ? parts[1] : parts[1] === "as" ? parts[2] : undefined;
    if (!table || !alias || !/^[a-z_][a-z0-9_$]*$/.test(alias) || SQL_ALIAS_STOPWORDS.has(alias))
        return undefined;
    return { table, rest, alias, explicit: parts.length === 3 };
}

export function sqlRowExistenceShape(sql: string): string | undefined {
    if (sqlVolatileFunctions(sql).length > 0)
        return undefined;
    const canonical = scanSql(sql).canonical.trim();
    if (!/^select\s/.test(canonical))
        return undefined;
    if (["union", "intersect", "except"].some(keyword => topLevelSqlKeywordIndex(canonical, keyword) >= 0))
        return undefined;
    const fromIndex = topLevelSqlKeywordIndex(canonical, "from");
    if (fromIndex < 0)
        return undefined;
    const rawProjection = canonical.slice("select".length, fromIndex).trim();
    const tail = canonical.slice(fromIndex + "from".length).trim();
    if (!tail || topLevelSqlKeywordIndex(tail, "offset") >= 0)
        return undefined;
    const orderIndex = topLevelSqlOrderByIndex(tail);
    const limitIndex = topLevelSqlKeywordIndex(tail, "limit");
    if (orderIndex >= 0 && limitIndex >= 0 && limitIndex < orderIndex)
        return undefined;
    const clauseEnds = [orderIndex, limitIndex].filter(index => index >= 0);
    const rowCore = tail.slice(0, clauseEnds.length > 0 ? Math.min(...clauseEnds) : tail.length).trim();
    if (!rowCore)
        return undefined;
    if (limitIndex >= 0) {
        const limitText = tail.slice(limitIndex + "limit".length).trim();
        if (!/^\d+$/.test(limitText) || Number(limitText) <= 0)
            return undefined;
    }
    if (orderIndex >= 0) {
        const orderEnd = limitIndex >= 0 ? limitIndex : tail.length;
        if (!/^order\s+by\s+\S/.test(tail.slice(orderIndex, orderEnd).trim()))
            return undefined;
    }
    const simpleTable = simpleSqlTableAlias(rowCore);
    const strippedRest = simpleTable ? stripSqlAliasQualifier(simpleTable.rest, simpleTable.alias) : undefined;
    const projectionUsesAlias = simpleTable ? stripSqlAliasQualifier(rawProjection, simpleTable.alias) !== rawProjection : false;
    const normalizeTableAlias = simpleTable !== undefined && (simpleTable.explicit || strippedRest !== simpleTable.rest || projectionUsesAlias);
    const normalizedCore = simpleTable && normalizeTableAlias && strippedRest !== undefined ? `${simpleTable.table}${strippedRest}` : rowCore;
    const projection = normalizeSqlProjection(rawProjection, simpleTable?.alias);
    if (!projection)
        return undefined;
    return `row-existence-v1:${exactBytesHash(`${projection.length}:${projection}\n${normalizedCore}`)}`;
}

const VOLATILE_ZERO_ARG_TOKENS = [
    "current_date",
    "current_time",
    "current_timestamp",
    "localtime",
    "localtimestamp",
    "current_localtime",
    "current_localtimestamp"
];

const VOLATILE_FUNCTION_NAMES = [
    "clock_timestamp",
    "current_connection_id",
    "current_query",
    "current_query_id",
    "current_transaction_id",
    "currval",
    "error",
    "gen_random_uuid",
    "get_current_timestamp",
    "now",
    "nextval",
    "rand",
    "random",
    "statement_timestamp",
    "today",
    "transaction_timestamp",
    "setseed",
    "sleep_ms",
    "stats",
    "uuid",
    "uuidv4",
    "uuidv7",
    "version",
    "write_log"
];

export function sqlVolatileFunctions(sql: string): string[] {
    const executable = scanSql(sql).executable.toLowerCase();
    const found = new Set<string>();
    for (const token of VOLATILE_ZERO_ARG_TOKENS) {
        if (new RegExp(`\\b${token}\\b`).test(executable))
            found.add(token);
    }
    const callRe = new RegExp(`\\b(${VOLATILE_FUNCTION_NAMES.join("|")})\\s*\\(`, "g");
    for (const match of executable.matchAll(callRe)) {
        if (match[1])
            found.add(match[1]);
    }
    return [...found].sort();
}

export function exactBytesHash(value: string): string {
    return createHash("sha256").update(value, "utf8").digest("hex");
}

export function sqlCacheIdentity(sql: string): string {
    const digest = exactBytesHash(scanSql(sql).canonical);
    const volatileFunctions = sqlVolatileFunctions(sql);
    return volatileFunctions.length > 0
        ? `${VOLATILE_SQL_MARKER}:${digest}:${volatileFunctions.join(".")}`
        : digest;
}

export type EvidenceCacheEntry = {
    args?: Record<string, unknown>;
    response: unknown;
};

export type EvidenceCache = {
    lookup(key: string): EvidenceCacheEntry | undefined;
    store(key: string, revision: string, tool: string, entry: EvidenceCacheEntry): void;
};

function cacheableKey(key: string): boolean {
    return !key.startsWith(UNCACHED_KEY_PREFIX);
}

export function createEvidenceCache(path: string, maxEntries = MAX_ENTRIES): EvidenceCache {
    mkdirSync(dirname(path), { recursive: true });
    const db = new DatabaseSync(path);
    db.exec("PRAGMA busy_timeout=10000");
    db.exec("CREATE TABLE IF NOT EXISTS evidence_cache (cache_key TEXT PRIMARY KEY, revision TEXT NOT NULL, tool TEXT NOT NULL, payload TEXT NOT NULL, bytes INTEGER NOT NULL, created_at INTEGER NOT NULL, last_hit_at INTEGER NOT NULL, hits INTEGER NOT NULL DEFAULT 0)");
    const select = db.prepare("SELECT payload, bytes FROM evidence_cache WHERE cache_key=?");
    const touch = db.prepare("UPDATE evidence_cache SET last_hit_at=?, hits=hits+1 WHERE cache_key=?");
    const insert = db.prepare("INSERT OR REPLACE INTO evidence_cache (cache_key, revision, tool, payload, bytes, created_at, last_hit_at, hits) VALUES (?,?,?,?,?,?,?,0)");
    const count = db.prepare("SELECT COUNT(*) AS n FROM evidence_cache");
    const evict = db.prepare("DELETE FROM evidence_cache WHERE cache_key IN (SELECT cache_key FROM evidence_cache ORDER BY last_hit_at ASC, rowid ASC LIMIT ?)");
    return {
        lookup(key: string) {
            if (!cacheableKey(key))
                return undefined;
            let row: { payload: string; bytes: number } | undefined;
            try {
                row = select.get(key) as { payload: string; bytes: number } | undefined;
                if (!row)
                    return undefined;
                touch.run(Date.now(), key);
            }
            catch {
                return undefined;
            }
            try {
                const parsed = JSON.parse(row.payload) as EvidenceCacheEntry;
                if (!parsed || typeof parsed !== "object" || parsed.response === undefined)
                    return undefined;
                return parsed;
            }
            catch {
                return undefined;
            }
        },
        store(key: string, revision: string, tool: string, entry: EvidenceCacheEntry) {
            if (!cacheableKey(key))
                return;
            const payload = JSON.stringify(entry);
            if (payload.length > MAX_ENTRY_BYTES)
                return;
            const now = Date.now();
            try {
                insert.run(key, revision, tool, payload, payload.length, now, now);
                const rows = (count.get() as { n: number }).n;
                if (rows > maxEntries)
                    evict.run(rows - maxEntries);
            }
            catch {
            }
        }
    };
}

const caches = new Map<string, EvidenceCache>();

export function evidenceCacheFor(path: string | undefined): EvidenceCache | undefined {
    if (!path)
        return undefined;
    const existing = caches.get(path);
    if (existing)
        return existing;
    try {
        const cache = createEvidenceCache(path);
        caches.set(path, cache);
        return cache;
    }
    catch {
        return undefined;
    }
}
