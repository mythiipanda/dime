export const SEASON_START_MONTH = 10;
export const SEASON_START_DAY = 20;

const ROLLOVER_MONTH = 7;
const MIN_END_YEAR = 1900;
const MAX_END_YEAR = 2200;
const SQL_MIN_END_YEAR = 1947;
const SQL_MAX_END_YEAR = 2100;
const STRICT_LABEL_RE = /^(\d{4})-(\d{2})$/;
const TEXT_LABEL_RE = /\b((?:19|20)\d\d)\s*[-/–—]\s*(\d{2,4})\b/;
const TEXT_SEASON_RE = /\b(?:19|20)\d\d\s*[-/–—]\s*\d{2,4}\b/g;
const FULL_INPUT_RE = /^(\d{4})(?:\s*[-–—/_.]\s*|\s+)?(\d{2,4})$/;
const SHORT_INPUT_RE = /^(\d{2})(?:\s*[-–—/_.]\s*|\s+)(\d{2})$/;
const YEAR_INPUT_RE = /^\d{4}$/;
const SQL_SEASON_LABEL_RE = /'(\d{4}-\d{2})'/g;
const SQL_SEASON_INT_RE = /\bseason\s*=\s*(\d{4})\b/gi;

function labelFromStart(start: number): string {
    return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

export function canonicalSeasonLabel(value: unknown): string | undefined {
    if (typeof value !== "string")
        return undefined;
    const match = STRICT_LABEL_RE.exec(value);
    if (!match || Number(match[2]) !== (Number(match[1]) + 1) % 100)
        return undefined;
    return value;
}

export function parseUserSeason(value: unknown): { status: "label" | "bare_year" | "range" | "invalid"; value: string | null; start: number | null; endRaw: string } {
    let text = String(value ?? "").trim();
    if (!text)
        return { status: "invalid", value: null, start: null, endRaw: "" };
    let low = text.toLowerCase();
    for (const prefix of ["the ", "season ", "nba "]) {
        if (low.startsWith(prefix)) {
            text = text.slice(prefix.length).trim();
            low = text.toLowerCase();
            break;
        }
    }
    if (low.endsWith(" season"))
        text = text.slice(0, -7).trim();
    const full = FULL_INPUT_RE.exec(text);
    if (full) {
        const start = Number(full[1]);
        const endRaw = full[2];
        let end = Number(endRaw) % 100;
        if (endRaw.length === 4 && !["19", "20"].includes(endRaw.slice(0, 2)))
            return { status: "invalid", value: null, start: null, endRaw: "" };
        if (endRaw.length === 4)
            end = Number(endRaw.slice(2));
        if (end === (start + 1) % 100)
            return { status: "label", value: `${start}-${String(end).padStart(2, "0")}`, start, endRaw };
        return { status: "range", value: null, start, endRaw };
    }
    const short = SHORT_INPUT_RE.exec(text);
    if (short) {
        const start = 2000 + Number(short[1]);
        const end = Number(short[2]);
        if (end === (start + 1) % 100)
            return { status: "label", value: `${start}-${String(end).padStart(2, "0")}`, start, endRaw: short[2] };
        return { status: "invalid", value: null, start: null, endRaw: "" };
    }
    if (YEAR_INPUT_RE.test(text))
        return { status: "bare_year", value: text, start: null, endRaw: "" };
    return { status: "invalid", value: null, start: null, endRaw: "" };
}

function normalizeSeasonLabel(raw: string): string | null {
    const match = raw.match(TEXT_LABEL_RE);
    if (!match)
        return null;
    const parsed = parseUserSeason(match[0]);
    return parsed.status === "label" ? parsed.value : null;
}



export function seasonTextRegex(): RegExp {
    return new RegExp(TEXT_SEASON_RE.source, "g");
}

export function seasonsNear(text: string): string[] {
    const out: string[] = [];
    for (const match of text.matchAll(TEXT_SEASON_RE)) {
        const label = normalizeSeasonLabel(match[0]);
        if (label && !out.includes(label))
            out.push(label);
    }
    return out;
}

export type SeasonMention = {
    season: string;
    index: number;
    length: number;
};

export function seasonMentions(text: string): SeasonMention[] {
    const out: SeasonMention[] = [];
    for (const match of text.matchAll(TEXT_SEASON_RE)) {
        const label = normalizeSeasonLabel(match[0]);
        if (label)
            out.push({ season: label, index: match.index ?? 0, length: match[0].length });
    }
    return out;
}

export function seasonFromEndYear(value: unknown): string | undefined {
    const text = String(value);
    if (!/^\d{4}$/.test(text))
        return undefined;
    const end = Number(text);
    if (end < MIN_END_YEAR || end > MAX_END_YEAR)
        return undefined;
    return `${end - 1}-${String(end % 100).padStart(2, "0")}`;
}

export function seasonFromStartYear(value: unknown): string | undefined {
    const text = String(value);
    if (!/^2\d{4}$/.test(text))
        return undefined;
    const start = Number(text.slice(1));
    if (start + 1 < MIN_END_YEAR || start + 1 > MAX_END_YEAR)
        return undefined;
    return labelFromStart(start);
}

export function currentSeason(today = new Date()): string {
    const year = today.getUTCFullYear();
    const start = today.getUTCMonth() + 1 >= ROLLOVER_MONTH ? year : year - 1;
    return labelFromStart(start);
}

export function seasonStartYear(season: string): number {
    return parseInt(season.slice(0, 4), 10);
}

function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function currentSeasonReferenceRegex(season = currentSeason()): RegExp {
    const label = escapeRegExp(season);
    return new RegExp(`\\b(?:this|current)(?:\\s+nba)?\\s+season\\b|\\bseason\\s+of\\s+${label}\\b|\\b${label}\\b`, "i");
}

export function extractSqlSeasonLabels(sql: string): string[] {
    const labels = new Set<string>();
    for (const match of sql.matchAll(SQL_SEASON_LABEL_RE)) {
        const label = canonicalSeasonLabel(match[1]);
        if (label)
            labels.add(label);
    }
    for (const match of sql.matchAll(SQL_SEASON_INT_RE)) {
        const endYear = Number(match[1]);
        if (endYear >= SQL_MIN_END_YEAR && endYear <= SQL_MAX_END_YEAR) {
            const label = seasonFromEndYear(endYear);
            if (label)
                labels.add(label);
        }
    }
    return [...labels];
}
