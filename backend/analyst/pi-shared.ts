import { parseUserSeason } from "./season-grammar.js";

const TEAM_ABBREV_TO_ID: Record<string, number> = {
    atl: 1610612737, bos: 1610612738, bkn: 1610612751, cha: 1610612766,
    chi: 1610612741, cle: 1610612739, dal: 1610612742, den: 1610612743,
    det: 1610612765, gsw: 1610612744, hou: 1610612745, ind: 1610612754,
    lac: 1610612746, lal: 1610612747, mem: 1610612763, mia: 1610612748,
    mil: 1610612749, min: 1610612750, nop: 1610612740, nyk: 1610612752,
    okc: 1610612760, orl: 1610612753, phi: 1610612755, phx: 1610612756,
    por: 1610612757, sac: 1610612758, sas: 1610612759, tor: 1610612761,
    uta: 1610612762, was: 1610612764,
};

const TEAM_ARG_KEYS = new Set(["team", "team_id", "team_abbr", "teams", "opponent", "opponent_team", "home_team", "away_team"]);

const TEAM_KEY_CANON: Record<string, string> = { team_id: "team", team_abbr: "team" };

function isSeasonKey(key: string): boolean {
    return key === "season" || key === "seasons" || key.endsWith("_season");
}

function normalizeSeasonArgValue(value: number | string): string | number {
    const text = typeof value === "number" && Number.isInteger(value) ? String(value) : typeof value === "string" ? value.trim() : null;
    if (!text)
        return value;
    const parsed = parseUserSeason(text);
    if (parsed.status === "label" && parsed.value)
        return parsed.value;
    if (parsed.status === "bare_year" && parsed.value)
        return `${parsed.value}-${String(Number(parsed.value) + 1).slice(2)}`;
    return value;
}

function normalizeTeamArgValue(raw: string): string | undefined {
    const lower = raw.trim().toLowerCase();
    if (!lower) return "";
    const single = TEAM_ABBREV_TO_ID[lower];
    if (single) return `tid:${single}`;
    if (/^\d{10}$/.test(lower)) return `tid:${Number(lower)}`;
    const parts = lower.split(",").map(part => part.trim()).filter(Boolean);
    if (parts.length > 1) {
        const ids = parts.map(part => TEAM_ABBREV_TO_ID[part]);
        if (ids.every(id => id !== undefined))
            return `tid:${(ids as number[]).sort((a, b) => a - b).join("+")}`;
    }
    return lower;
}

function normalizeLoopArgValue(key: string | null, value: unknown): unknown {
    if (typeof value === "string") {
        const trimmed = value.trim();
        if (key && TEAM_ARG_KEYS.has(key))
            return normalizeTeamArgValue(trimmed);
        if (key && isSeasonKey(key)) {
            const season = normalizeSeasonArgValue(trimmed);
            return typeof season === "string" ? season.toLowerCase() : season;
        }
        return trimmed.toLowerCase();
    }
    if (typeof value === "number" && key && TEAM_ARG_KEYS.has(key) && value > 1e9)
        return `tid:${value}`;
    if (typeof value === "number" && key && isSeasonKey(key))
        return normalizeSeasonArgValue(value);
    if (Array.isArray(value))
        return value.map(item => normalizeLoopArgValue(key, item));
    if (value !== null && typeof value === "object") {
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
            const normalized = normalizeLoopArgValue(k, v);
            if (normalized === "" || normalized === null || normalized === undefined)
                continue;
            out[TEAM_KEY_CANON[k] ?? k] = normalized;
        }
        return out;
    }
    return value;
}

export function normalizeLoopArgs(args: unknown): unknown {
    return normalizeLoopArgValue(null, args);
}

export function canonicalArgsKey(value: unknown): string {
    if (typeof value === "string")
        return JSON.stringify(value.trim().replace(/\s+/g, " "));
    if (value === null || typeof value !== "object")
        return JSON.stringify(value) ?? "null";
    if (Array.isArray(value))
        return "[" + value.map(item => canonicalArgsKey(item)).join(",") + "]";
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj).sort();
    const parts: string[] = [];
    for (const key of keys) {
        if (obj[key] !== undefined)
            parts.push(`${JSON.stringify(key)}:${canonicalArgsKey(obj[key])}`);
    }
    return "{" + parts.join(",") + "}";
}
