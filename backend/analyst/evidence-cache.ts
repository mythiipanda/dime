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

function evidenceImplementationFingerprint(): string {
    if (implementationFingerprintValue)
        return implementationFingerprintValue;
    const hash = createHash("sha256");
    const moduleDir = dirname(fileURLToPath(import.meta.url));
    const backendRoot = join(moduleDir, "..", "..");
    hashTreeFiles(join(backendRoot, "shared"), hash, backendRoot);
    hashTreeFiles(join(backendRoot, "analyst"), hash, backendRoot);
    for (const file of ["requirements.txt", "requirements-test.txt"]) {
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

function scanSql(sql: string): { canonical: string; executable: string } {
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
        canonical: canonical.join("").replace(/[\s;]+$/, ""),
        executable: executable.join("")
    };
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

function sqlVolatileFunctions(sql: string): string[] {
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
            let payload: string;
            try {
                payload = JSON.stringify(entry);
            }
            catch {
                return;
            }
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
