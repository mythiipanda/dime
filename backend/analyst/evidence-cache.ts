import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const MAX_ENTRIES = 500;
const MAX_ENTRY_BYTES = 2_000_000;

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

export function warehouseFingerprint(path: string | undefined): string | undefined {
    if (!path)
        return undefined;
    try {
        const stat = statSync(path);
        if (!stat.isFile())
            return undefined;
        return `${stat.dev}:${stat.ino}:${stat.mtimeMs}:${stat.size}`;
    }
    catch {
        return undefined;
    }
}

export function evidenceCacheKey(revision: string, tool: string, canonicalArgs: string): string {
    return createHash("sha256").update(revision).update("\0").update(tool).update("\0").update(canonicalArgs).digest("hex");
}

export type EvidenceCacheEntry = {
    args?: Record<string, unknown>;
    response: unknown;
};

export type EvidenceCache = {
    lookup(key: string): EvidenceCacheEntry | undefined;
    store(key: string, revision: string, tool: string, entry: EvidenceCacheEntry): void;
};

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
            const row = select.get(key) as { payload: string; bytes: number } | undefined;
            if (!row)
                return undefined;
            touch.run(Date.now(), key);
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
            const payload = JSON.stringify(entry);
            if (payload.length > MAX_ENTRY_BYTES)
                return;
            const now = Date.now();
            insert.run(key, revision, tool, payload, payload.length, now, now);
            const rows = (count.get() as { n: number }).n;
            if (rows > maxEntries)
                evict.run(rows - maxEntries);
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
